// Almacenamiento en la cuenta de Claude (cuando la app corre como artifact en claude.ai).
// Los datos van en el subárbol privado del usuario (data/users/<id>/...) y las fotos
// como assets del artifact. Misma interfaz que localDb (db.js).

export function cloudDb(store, assets, uid) {
  const root = store.doc(`data/users/${uid}/app`);
  const col = name => root.collection(name);
  const blobCache = new Map();

  // Quita lo que no es JSON (undefined, Blob) y sube la foto si viene como Blob.
  async function toDoc(value) {
    const v = { ...value };
    if (v.photo instanceof Blob) {
      const up = await assets.upload(v.photo, { type: 'image/jpeg' });
      blobCache.set(up.id, v.photo);
      v.photoId = up.id;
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
    photoSrc: e => (e.photoId ? '/_blob/' + e.photoId : null),
    async photoBlob(e) {
      if (!e.photoId) return null;
      if (!blobCache.has(e.photoId)) {
        const res = await fetch('/_blob/' + e.photoId);
        if (!res.ok) return null;
        blobCache.set(e.photoId, await res.blob());
      }
      return blobCache.get(e.photoId);
    },
    async dropPhoto(id) {
      if (!id) return;
      blobCache.delete(id);
      try { await assets.delete(id); } catch (err) { console.warn('No se pudo borrar la foto', err); }
    },
  };
  return api;
}
