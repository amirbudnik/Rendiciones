export const CURRENCY_DECIMALS = { CLP: 0, COP: 0, ARS: 2, USD: 2, EUR: 2, PEN: 2, MXN: 2, UYU: 2 };

export function formatMoney(value, currency = 'CLP') {
  const d = CURRENCY_DECIMALS[currency] ?? 2;
  try {
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(value || 0);
  } catch {
    return `${currency} ${(value || 0).toFixed(d)}`;
  }
}

// Interpreta lo que el usuario escribe ("12.990", "12990", "15,50").
export function parseAmount(text, currency = 'CLP') {
  const d = CURRENCY_DECIMALS[currency] ?? 2;
  let s = String(text).trim().replace(/[^\d.,]/g, '');
  if (!s) return NaN;
  if (d === 0) return Number(s.replace(/[.,]/g, ''));
  // Con decimales: el último separador (si tiene 1-2 dígitos después) es el decimal.
  const m = s.match(/^(.*)[.,](\d{1,2})$/);
  if (m) return Number(m[1].replace(/[.,]/g, '') + '.' + m[2]);
  return Number(s.replace(/[.,]/g, ''));
}

export function amountToInput(value, currency = 'CLP') {
  const d = CURRENCY_DECIMALS[currency] ?? 2;
  return new Intl.NumberFormat('es-CL', { minimumFractionDigits: 0, maximumFractionDigits: d }).format(value);
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

export function longDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function todayISO() {
  const n = new Date();
  return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function summarize(expenses) {
  const map = new Map();
  for (const e of expenses) {
    const r = map.get(e.category) || { category: e.category, count: 0, total: 0 };
    r.count++;
    r.total += e.amount;
    map.set(e.category, r);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export function blobToDataURL(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

export async function dataURLToBlob(url) {
  return (await fetch(url)).blob();
}

// Reduce la foto (máx. 1600 px, JPEG) para que ocupe poco y el PDF sea liviano.
export async function compressImage(file, maxSide = 1600, quality = 0.72) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }
  const w0 = bitmap.width, h0 = bitmap.height;
  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.round(w0 * scale), h = Math.round(h0 * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
  return { blob, width: w, height: h };
}

export function slug(s) {
  return (s || 'rendicion').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '_').replace(/^_|_$/g, '').toLowerCase();
}
