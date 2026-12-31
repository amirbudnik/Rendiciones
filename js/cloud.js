// Almacenamiento en la cuenta de Claude (cuando la app corre como artifact en claude.ai).
// Cada persona guarda sus datos en su subárbol privado (data/users/<id>/...): nadie más
// los ve, ni siquiera el dueño de la app. Las fotos van como assets del artifact; si esta
// persona no puede subir assets, se guardan en trozos dentro de su propio subárbol.
// Misma interfaz que localDb (db.js).
import { blobToDataURL, dataURLToBlob } from './util.js';

const CHUNK = 180_000; // caracteres por documento (límite de 256 KiB por documento)

export function cloudDb(store, assets, uid) {
  const root = store.doc(`data/users/${uid}/app`);
  const col = name => root.collection(name);
  const photos = () => col('photos');
  const blobCache = new Map();

  async function savePhotoChunks(blob) {
    const pid = (crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
    const data = await blobToDataURL(blob);
    const n = Math.ceil(data.length / CHUNK);
    for (let i = 0; i < n; i++) {
      await photos().doc(`${pid}_${i}`).set({ i, n, data: data.slice(i * CHUNK, (i + 1) * CHUNK) });
    }
    blobCache.set('db:' + pid, blob);
    return { id: pid, n };
  }

  // Quita lo que no es JSON (undefined, Blob) y guarda la foto si viene como Blob.
  async function toDoc(value) {
    const v = { ...value };
    if (v.photo instanceof Blob) {
      if (assets) {
        const up = await assets.upload(v.photo, { type: 'image/jpeg' });
        blobCache.set(up.id, v.photo);
        v.photoId = up.id;
      } else {
        v.photoDb = await savePhotoChunks(v.photo);
      }
    }
    delete v.photo;
    return JSON.parse(JSON.stringify(v));
  }

  const api = {
    mode: 'claude',
    async all(name) {
      const snap = await col(name).limit(1000).get();
      return snap.docs.map(d => ({ ...d.data() }));
    },
    async get(name, key) {
      const d = await col(name).doc(key).get();
      return d.exists ? { ...d.data() } : undefined;
    },
    async put(name, value, key) {
      const doc = await toDoc(value);
      await col(name).doc(key ?? doc.id).set(doc);
      return doc;
    },
    async putMany(name, values) {
      const out = [];
      for (const v of values) out.push(await api.put(name, v)); // una escritura a la vez
      return out;
    },
    async del(name, key) {
      await col(name).doc(key).delete();
    },
    async clear(name) {
      const snap = await col(name).limit(1000).get();
      for (const d of snap.docs) await col(name).doc(d.id).delete();
    },
    // URL directa (solo fotos guardadas como asset); las demás se cargan con photoBlob.
    photoSrc: e => (e.photoId ? '/_blob/' + e.photoId : null),
    async photoBlob(e) {
      if (e.photoId) {
        if (!blobCache.has(e.photoId)) {
          const res = await fetch('/_blob/' + e.photoId);
          if (!res.ok) return null;
          blobCache.set(e.photoId, await res.blob());
        }
        return blobCache.get(e.photoId);
      }
      if (e.photoDb) {
        const key = 'db:' + e.photoDb.id;
        if (!blobCache.has(key)) {
          let data = '';
          for (let i = 0; i < e.photoDb.n; i++) {
            const d = await photos().doc(`${e.photoDb.id}_${i}`).get();
            if (!d.exists) return null;
            data += d.data().data;
          }
          blobCache.set(key, await dataURLToBlob(data));
        }
        return blobCache.get(key);
      }
      return null;
    },
    // Borra la foto de un gasto ({photoId} o {photoDb}).
    async dropPhoto(e) {
      try {
        if (e?.photoId) {
          blobCache.delete(e.photoId);
          if (assets) await assets.delete(e.photoId);
        }
        if (e?.photoDb) {
          blobCache.delete('db:' + e.photoDb.id);
          for (let i = 0; i < e.photoDb.n; i++) await photos().doc(`${e.photoDb.id}_${i}`).delete();
        }
      } catch (err) {
        console.warn('No se pudo borrar la foto', err);
      }
    },
  };
  return api;
}

// Configuración común del equipo (la escribe solo el dueño de la app).
export function teamConfig(store) {
  const ref = store.doc('team/config');
  return {
    async get() {
      try {
        const d = await ref.get();
        return d.exists ? d.data() : null;
      } catch {
        return null;
      }
    },
    set: data => ref.set(JSON.parse(JSON.stringify(data))),
  };
}
