import { localDb } from './db.js';
import { cloudDb, teamConfig } from './cloud.js';
import { detectClaude } from './platform.js';
import {
  formatMoney, parseAmount, amountToInput, formatDate, longDate, todayISO,
  summarize, uid, compressImage, blobToDataURL, dataURLToBlob, slug,
} from './util.js';
import { buildPdf, buildCsv } from './export.js';
import { scanReceipt, ScanError } from './scan.js';

const DEFAULT_CATEGORIES = [
  'Alimentación', 'Transporte', 'Combustible', 'Peajes y estacionamiento',
  'Alojamiento', 'Materiales e insumos', 'Otros',
];

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

const state = {
  expenses: [],
  reports: [],
  settings: { name: '', currency: 'CLP', categories: DEFAULT_CATEGORIES, apiKey: '', autoScan: true },
  filter: 'pendiente',
  editing: null,       // gasto en edición (o null si es nuevo)
  photo: null,         // { blob, width, height } de la foto en el formulario
  photoChanged: false,
  touched: new Set(),  // campos que el usuario editó a mano (la lectura automática no los pisa)
  scanSeq: 0,
};

// Dentro de Claude, las fotos de una rendición cerrada se borran pasados estos meses
// desde el cierre, para liberar espacio (los datos del gasto se mantienen).
// No aplica al dueño de la app: sus fotos se guardan siempre.
const PHOTO_KEEP_MONTHS = 2;
const photoExpiry = r => { const d = new Date(r.createdAt); d.setMonth(d.getMonth() + PHOTO_KEEP_MONTHS); return d; };
const purgeOn = () => db.mode === 'claude' && !claudeCaps.isOwner;
const shortDate = d => d.toLocaleDateString('es-CL');

let db = localDb;     // se cambia a cloudDb si la app corre dentro de Claude
let claudeCaps = { inClaude: false };
let team = null;      // configuración común del equipo (categorías), solo dentro de Claude

const money = v => formatMoney(v, state.settings.currency);
const objectUrls = new Map();
const hasPhoto = e => !!(e.photo || e.photoId || e.photoDb);
const getPhoto = e => db.photoBlob(e);
function photoUrl(e) {
  if (e.photoId) return db.photoSrc(e);
  if (e.photoDb) return objectUrls.get(e.id) || null; // se carga aparte (loadPhotoUrl)
  if (!e.photo) return null;
  if (!objectUrls.has(e.id)) objectUrls.set(e.id, URL.createObjectURL(e.photo));
  return objectUrls.get(e.id);
}
// Para fotos que no tienen URL directa: las carga y devuelve una URL local.
async function loadPhotoUrl(e) {
  if (objectUrls.has(e.id)) return objectUrls.get(e.id);
  const blob = await getPhoto(e).catch(() => null);
  if (!blob) return null;
  objectUrls.set(e.id, URL.createObjectURL(blob));
  return objectUrls.get(e.id);
}
function dropPhotoUrl(id) {
  if (objectUrls.has(id)) { URL.revokeObjectURL(objectUrls.get(id)); objectUrls.delete(id); }
}

// ---------------------------------------------------------------- carga
async function load() {
  const [expenses, reports, settings] = await Promise.all([
    db.all('expenses'), db.all('reports'), db.get('settings', 'main'),
  ]);
  state.expenses = expenses;
  state.reports = reports.sort((a, b) => b.createdAt - a.createdAt);
  if (settings) {
    state.settings = { ...state.settings, ...settings };
  } else if (db.mode === 'claude') {
    // Primera vez de esta persona: parte con las categorías del equipo.
    state.firstRun = true;
    if (state.team?.categories?.length) state.settings.categories = [...state.team.categories];
  }
}
async function saveSettings() {
  await db.put('settings', state.settings, 'main');
  // Las categorías del dueño de la app son las que reciben las personas nuevas del equipo.
  if (team && claudeCaps.isOwner && JSON.stringify(state.team?.categories) !== JSON.stringify(state.settings.categories)) {
    state.team = { ...(state.team || {}), categories: [...state.settings.categories] };
    team.set(state.team).catch(err => console.warn('No se pudieron compartir las categorías', err));
  }
}

// ---------------------------------------------------------------- navegación
const TITLES = { gastos: 'Gastos', resumen: 'Resumen', ajustes: 'Ajustes' };
function showView(name) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
  $('#view-title').textContent = TITLES[name];
  $('#fab').hidden = name === 'ajustes';
  render();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- render
function render() {
  renderList();
  renderSummary();
  renderReports();
  renderSettings();
}

function renderList() {
  const list = state.expenses
    .filter(e => state.filter === 'todos' || e.status === state.filter)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  const total = list.reduce((s, e) => s + e.amount, 0);
  $('#list-total').textContent = money(total);
  $('#list-total-label').textContent = { pendiente: 'Total pendiente', rendido: 'Total rendido', todos: 'Total' }[state.filter];
  $('#list-count').textContent = `${list.length} ${list.length === 1 ? 'gasto' : 'gastos'}`;

  const ul = $('#expense-list');
  ul.innerHTML = '';
  let lastDate = null;
  for (const e of list) {
    if (e.date !== lastDate) {
      const h = document.createElement('li');
      h.className = 'day-header';
      h.textContent = longDate(e.date);
      ul.append(h);
      lastDate = e.date;
    }
    const li = document.createElement('li');
    li.className = 'expense-item';
    const url = photoUrl(e);
    const thumb = document.createElement('div');
    thumb.className = 'thumb' + (url || hasPhoto(e) ? '' : ' missing');
    if (url) thumb.style.backgroundImage = `url("${url}")`;
    else if (hasPhoto(e)) loadPhotoUrl(e).then(u => { if (u) thumb.style.backgroundImage = `url("${u}")`; });
    else if (e.photoPurged) { thumb.classList.remove('missing'); thumb.classList.add('purged'); thumb.textContent = '🗑️'; thumb.title = 'Foto borrada (rendición de hace más de 2 meses)'; }
    else { thumb.textContent = '⚠️'; thumb.title = 'Falta la foto de la boleta'; }
    const main = document.createElement('div');
    main.className = 'item-main';
    const c = document.createElement('div');
    c.className = 'concept';
    c.textContent = e.concept;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = e.category + (e.docNumber ? ` · N° ${e.docNumber}` : '');
    if (state.filter === 'todos' && e.status === 'rendido') {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = 'rendido';
      meta.append(b);
    }
    main.append(c, meta);
    const amt = document.createElement('div');
    amt.className = 'item-amount';
    amt.textContent = money(e.amount);
    li.append(thumb, main, amt);
    li.addEventListener('click', () => openForm(e));
    ul.append(li);
  }
  $('#empty-state').hidden = list.length > 0;
}

const pending = () => state.expenses.filter(e => e.status === 'pendiente');

function renderSummary() {
  const p = pending();
  const rows = summarize(p);
  const tbody = $('#summary-body');
  tbody.innerHTML = '';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="3" class="hint">No hay gastos pendientes.</td></tr>';
  }
  for (const r of rows) {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td'); td1.textContent = r.category;
    const td2 = document.createElement('td'); td2.className = 'num'; td2.textContent = r.count;
    const td3 = document.createElement('td'); td3.className = 'num copyable'; td3.textContent = money(r.total);
    td3.addEventListener('click', () => copy(amountToInput(r.total, state.settings.currency).replace(/\./g, ''), `${r.category}: ${money(r.total)} copiado`));
    tr.append(td1, td2, td3);
    tbody.append(tr);
  }
  const total = p.reduce((s, e) => s + e.amount, 0);
  $('#summary-count').textContent = p.length;
  $('#report-title').placeholder = defaultTitle();
  $('#summary-total').textContent = money(total);
  ['#btn-pdf', '#btn-csv', '#btn-mark'].forEach(s => { $(s).disabled = p.length === 0; });
}

function renderReports() {
  const ul = $('#report-list');
  ul.innerHTML = '';
  $('#report-empty').hidden = state.reports.length > 0;
  for (const r of state.reports) {
    const items = state.expenses.filter(e => e.reportId === r.id);
    const total = items.reduce((s, e) => s + e.amount, 0);
    const li = document.createElement('li');
    li.className = 'report-item';
    li.innerHTML = `
      <div class="row"><strong></strong><strong class="num"></strong></div>
      <div class="hint" style="margin:2px 0"></div>
      <div class="actions">
        <button class="btn" data-a="pdf">📄 PDF</button>
        <button class="btn" data-a="csv">📊 CSV</button>
        <button class="btn" data-a="reopen">↩️ Reabrir</button>
      </div>`;
    li.querySelector('.row strong').textContent = r.title;
    li.querySelector('.row .num').textContent = money(total);
    let hint = `${items.length} gastos · cerrada el ${shortDate(new Date(r.createdAt))}`;
    if (purgeOn()) {
      hint += r.photosPurged ? ' · fotos ya borradas' : ` · fotos se borran el ${shortDate(photoExpiry(r))}`;
    }
    li.querySelector('.hint').textContent = hint;
    li.querySelector('[data-a=pdf]').onclick = () => exportPdf(items, r.title);
    li.querySelector('[data-a=csv]').onclick = () => exportCsv(items, r.title);
    li.querySelector('[data-a=reopen]').onclick = () => reopenReport(r, items);
    ul.append(li);
  }
}

function renderSettings() {
  $('#set-name').value = state.settings.name || '';
  $('#set-currency').value = state.settings.currency;
  $('#set-apikey').value = state.settings.apiKey || '';
  $('#set-autoscan').checked = state.settings.autoScan !== false;
  $('#set-autoscan-claude').checked = state.settings.autoScan !== false;
  $('#apikey-status').textContent = state.settings.apiKey
    ? '✅ Lectura automática activada.'
    : 'Sin clave: tendrás que escribir los datos a mano.';
  $('#scan-claude').hidden = !claudeCaps.sample;
  $('#scan-apikey').hidden = !!claudeCaps.sample;
  renderAccount();
  $('#local-backup-hint').hidden = db.mode === 'claude';
  $('#cloud-backup-hint').hidden = db.mode !== 'claude';
  const ul = $('#cat-list');
  ul.innerHTML = '';
  state.settings.categories.forEach((cat, i) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = cat;
    const up = btn('↑', 'Subir', () => moveCat(i, -1));
    const ren = btn('✏️', 'Renombrar', () => renameCat(i));
    const del = btn('✕', 'Eliminar', () => deleteCat(i));
    up.disabled = i === 0;
    li.append(span, up, ren, del);
    ul.append(li);
  });
  if (db.mode === 'claude') {
    $('#storage-info').textContent = `${state.expenses.length} gastos guardados en tu cuenta de Claude`;
  } else if (navigator.storage?.estimate) {
    navigator.storage.estimate().then(({ usage }) => {
      $('#storage-info').textContent = `${state.expenses.length} gastos guardados · ${(usage / 1048576).toFixed(1)} MB usados`;
    });
  }
}
function renderAccount() {
  const inCloud = db.mode === 'claude';
  $('#account-card').hidden = !inCloud;
  $('#account-chip').hidden = !inCloud;
  if (!inCloud) return;
  const name = claudeCaps.name || 'Tu cuenta';
  $('#account-name').textContent = name.split(' ')[0];
  $('#account-card-name').textContent = name;
  for (const img of [$('#account-avatar'), $('#account-card-avatar')]) {
    img.hidden = !claudeCaps.avatarUrl;
    if (claudeCaps.avatarUrl) img.src = claudeCaps.avatarUrl;
  }
  $('#account-owner').hidden = !claudeCaps.isOwner;
  $('#account-purge').hidden = claudeCaps.isOwner;
  const teamCats = state.team?.categories;
  const differs = teamCats?.length && JSON.stringify(teamCats) !== JSON.stringify(state.settings.categories);
  $('#btn-team-cats').hidden = claudeCaps.isOwner || !differs;
}
async function useTeamCategories() {
  const cats = state.team?.categories;
  if (!cats?.length) return;
  if (!(await ask('¿Reemplazar tus categorías por las del equipo? Tus gastos conservan la categoría que ya tienen.', { ok: 'Usar las del equipo' }))) return;
  state.settings.categories = [...cats];
  await saveSettings();
  render();
  toast('Categorías del equipo aplicadas');
}

// Pantallas que bloquean la app cuando la persona no puede usarla.
function showGate(kind) {
  const texts = {
    signin: ['Entra con tu cuenta de Claude', 'Para registrar tus rendiciones necesitas tu propia cuenta de Claude. Inicia sesión y vuelve a abrir este enlace. Si ya entraste, tu cuenta debe pertenecer al mismo equipo de Claude que la persona que te compartió la app.'],
    readonly: ['Tienes acceso solo para ver', 'Pide a quien te compartió Rendiciones que te dé acceso para editar (o de colaborador). Luego vuelve a abrir el enlace.'],
    offline: ['No se pudo conectar', 'No pudimos conectar con tu cuenta de Claude. Revisa tu conexión y vuelve a abrir la app.'],
  };
  const [title, body] = texts[kind];
  $('#gate-title').textContent = title;
  $('#gate-body').textContent = body;
  $('#gate').hidden = false;
  $('#fab').hidden = true;
}

// Bienvenida la primera vez que alguien del equipo abre la app.
function showWelcome() {
  const first = (claudeCaps.name || '').split(' ')[0];
  $('#welcome-title').textContent = first ? `Hola, ${first}` : 'Hola';
  $('#welcome-name').value = state.settings.name || claudeCaps.name || '';
  $('#welcome-team').hidden = !state.team?.categories?.length || claudeCaps.isOwner;
  $('#welcome').showModal();
}
async function finishWelcome(ev) {
  ev.preventDefault();
  state.settings.name = $('#welcome-name').value.trim();
  try {
    await saveSettings();
  } catch (err) {
    console.error(err);
    $('#welcome').close();
    return showGate(err?.code === 'invalid_argument' ? 'readonly' : 'offline');
  }
  state.firstRun = false;
  $('#welcome').close();
  render();
  toast('¡Listo! Toca ＋ para agregar tu primera boleta');
}

// Borra las fotos de las rendiciones cerradas hace más de PHOTO_KEEP_MONTHS meses.
// Cada persona lo hace con sus propios datos al abrir la app.
async function purgeOldPhotos() {
  if (!purgeOn()) return;
  const now = new Date();
  let count = 0;
  for (const r of state.reports) {
    if (r.photosPurged || photoExpiry(r) > now) continue;
    let ok = true;
    for (const e of state.expenses.filter(x => x.reportId === r.id && (x.photoId || x.photoDb))) {
      if (!(await db.dropPhoto(e))) { ok = false; continue; }
      e.photoId = null; e.photoDb = null; e.photoPurged = true;
      dropPhotoUrl(e.id);
      await db.put('expenses', e);
      count++;
    }
    if (ok) { r.photosPurged = true; await db.put('reports', r); }
  }
  if (count) {
    render();
    toast(`Se borraron ${count} foto(s) de rendiciones de hace más de ${PHOTO_KEEP_MONTHS} meses`);
  }
}

function btn(text, label, onclick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.onclick = onclick;
  return b;
}

// ---------------------------------------------------------------- formulario
function renderCategoryChips(selected) {
  const box = $('#f-category');
  box.innerHTML = '';
  const cats = [...state.settings.categories];
  if (selected && !cats.includes(selected)) cats.push(selected);
  for (const c of cats) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (c === selected ? ' active' : '');
    b.textContent = c;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', c === selected);
    b.onclick = () => {
      $$('#f-category .chip').forEach(x => { x.classList.remove('active'); x.setAttribute('aria-checked', 'false'); });
      b.classList.add('active');
      b.setAttribute('aria-checked', 'true');
      state.touched.add('category');
    };
    box.append(b);
  }
}
const selectedCategory = () => $('#f-category .chip.active')?.textContent || null;

function setPhotoPreview(url) {
  $('#photo-preview').hidden = !url;
  $('#photo-placeholder').hidden = !!url;
  $('#btn-photo-remove').hidden = !url;
  if (url) $('#photo-preview').src = url;
  else $('#photo-preview').removeAttribute('src');
}

function openForm(expense = null) {
  state.editing = expense;
  state.photo = null;
  state.photoChanged = false;
  state.touched = new Set(expense ? ['amount', 'date', 'concept', 'category', 'doc'] : []);
  state.scanSeq++;
  setScanStatus(null);
  $('#form-title').textContent = expense ? 'Editar gasto' : 'Nuevo gasto';
  $('#f-amount').value = expense ? amountToInput(expense.amount, state.settings.currency) : '';
  $('#f-date').value = expense?.date || todayISO();
  $('#f-concept').value = expense?.concept || '';
  $('#f-doc').value = expense?.docNumber || '';
  $('#f-status').value = expense?.status || 'pendiente';
  $('#btn-delete').hidden = !expense;
  renderCategoryChips(expense?.category || null);
  setPhotoPreview(expense ? photoUrl(expense) : null);
  if (expense && !photoUrl(expense) && hasPhoto(expense)) {
    loadPhotoUrl(expense).then(u => { if (u && state.editing === expense && !state.photoChanged) setPhotoPreview(u); });
  }
  updateScanButton();

  // Sugerencias de concepto a partir de gastos anteriores
  const dl = $('#concept-suggestions');
  dl.innerHTML = '';
  [...new Set(state.expenses.map(e => e.concept))].slice(0, 30).forEach(c => {
    const o = document.createElement('option');
    o.value = c;
    dl.append(o);
  });

  $('#expense-dialog').showModal();
  $('#expense-dialog').scrollTop = 0;
}

async function onPhotoSelected(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  try {
    busy('Procesando foto…');
    state.photo = await compressImage(file);
    state.photoChanged = true;
    setPhotoPreview(URL.createObjectURL(state.photo.blob));
    updateScanButton();
  } catch (err) {
    console.error(err);
    toast('No se pudo leer la imagen');
    return;
  } finally {
    busy(false);
  }
  if (scanAvailable() && state.settings.autoScan !== false) runScan(false);
}

// ---------------------------------------------------------------- lectura automática
async function currentPhotoBlob() {
  if (state.photoChanged) return state.photo?.blob || null;
  return state.editing ? getPhoto(state.editing) : null;
}
const scanAvailable = () => !!(claudeCaps.sample || state.settings.apiKey);
function updateScanButton() {
  const has = state.photoChanged ? !!state.photo : !!(state.editing && hasPhoto(state.editing));
  $('#btn-scan').hidden = !has;
}
function setScanStatus(text, kind = '') {
  const el = $('#scan-status');
  el.hidden = !text;
  el.textContent = text || '';
  el.className = 'scan-status ' + kind;
}
function flash(el) {
  el.classList.remove('autofilled');
  void el.offsetWidth;
  el.classList.add('autofilled');
}

// force = true cuando el usuario toca "Leer boleta": reemplaza también lo que escribió.
async function runScan(force) {
  if (!scanAvailable()) {
    setScanStatus(claudeCaps.inClaude
      ? 'Esta vista no puede enviar fotos a Claude. Abre la app en claude.ai o en la app de Claude.'
      : 'Para leer boletas automáticamente, abre la app desde Claude o agrega una clave de API en Ajustes.', 'error');
    return;
  }
  const seq = ++state.scanSeq;
  setScanStatus('✨ Leyendo la boleta…', 'loading');
  $('#btn-scan').disabled = true;
  try {
    const blob = await currentPhotoBlob();
    if (!blob) throw new ScanError('No se pudo cargar la foto.');
    const r = await scanReceipt(blob, {
      sample: claudeCaps.sample,
      apiKey: state.settings.apiKey,
      categories: state.settings.categories,
      currency: state.settings.currency,
    });
    if (seq !== state.scanSeq || !$('#expense-dialog').open) return; // el formulario cambió mientras tanto
    const can = f => force || !state.touched.has(f);
    const filled = [];
    if (r.amount && can('amount')) { $('#f-amount').value = amountToInput(r.amount, state.settings.currency); flash($('#f-amount')); filled.push('monto'); }
    if (r.date && can('date')) { $('#f-date').value = r.date; flash($('#f-date')); filled.push('fecha'); }
    if (r.concept && can('concept')) { $('#f-concept').value = r.concept; flash($('#f-concept')); filled.push('concepto'); }
    if (r.docNumber && can('doc')) { $('#f-doc').value = r.docNumber; flash($('#f-doc')); filled.push('N° boleta'); }
    if (r.category && can('category')) {
      renderCategoryChips(r.category);
      flash($('#f-category .chip.active'));
      filled.push('categoría');
    }
    setScanStatus(filled.length
      ? `✨ Completé: ${filled.join(', ')}. Revisa que esté todo bien antes de guardar.`
      : '✨ Boleta leída, pero no cambié nada de lo que ya ingresaste. Toca "Leer boleta" para reemplazar.', 'ok');
  } catch (err) {
    if (seq !== state.scanSeq) return;
    console.error(err);
    setScanStatus(err instanceof ScanError ? err.message : 'No se pudo leer la boleta. Completa los datos a mano.', 'error');
  } finally {
    if (seq === state.scanSeq) $('#btn-scan').disabled = false;
  }
}

async function saveForm(ev) {
  ev.preventDefault();
  const currency = state.settings.currency;
  const amount = parseAmount($('#f-amount').value, currency);
  const category = selectedCategory();
  const concept = $('#f-concept').value.trim();
  const date = $('#f-date').value;
  if (!(amount > 0)) return toast('Ingresa un monto válido'), $('#f-amount').focus();
  if (!date) return toast('Ingresa la fecha');
  if (!concept) return toast('Ingresa el concepto'), $('#f-concept').focus();
  if (!category) return toast('Elige una categoría');

  const prev = state.editing;
  const e = prev ? { ...prev } : { id: uid(), createdAt: Date.now(), photo: null };
  Object.assign(e, { amount, date, concept, category, docNumber: $('#f-doc').value.trim(), status: $('#f-status').value });
  const oldPhoto = state.photoChanged ? { photoId: e.photoId, photoDb: e.photoDb } : null;
  if (state.photoChanged) {
    e.photo = state.photo?.blob || null;
    e.photoId = null;
    e.photoDb = null;
    e.photoW = state.photo?.width ?? null;
    e.photoH = state.photo?.height ?? null;
    dropPhotoUrl(e.id);
  }
  if (e.status === 'pendiente') delete e.reportId;

  let stored;
  try {
    busy('Guardando…');
    stored = await db.put('expenses', e);
  } catch (err) {
    console.error(err);
    if (err?.code === 'invalid_argument' && db.mode === 'claude') return showGate('readonly');
    if (err?.code === 'no_assets') return toast('Tu acceso no permite subir fotos. Pide a quien te compartió la app acceso de colaborador o editor.');
    return toast(storageError(err));
  } finally {
    busy(false);
  }
  if (oldPhoto) db.dropPhoto(oldPhoto);
  const i = state.expenses.findIndex(x => x.id === stored.id);
  if (i >= 0) state.expenses[i] = stored; else state.expenses.push(stored);
  $('#expense-dialog').close();
  render();
  toast(hasPhoto(stored) ? 'Gasto guardado' : 'Gasto guardado (sin foto de boleta)');
}

async function deleteExpense() {
  const e = state.editing;
  if (!e || !(await ask(`¿Eliminar "${e.concept}" por ${money(e.amount)}?`, { ok: 'Eliminar', danger: true }))) return;
  await db.del('expenses', e.id);
  db.dropPhoto(e);
  dropPhotoUrl(e.id);
  state.expenses = state.expenses.filter(x => x.id !== e.id);
  $('#expense-dialog').close();
  render();
  toast('Gasto eliminado');
}

// ---------------------------------------------------------------- exportar
function defaultTitle() {
  const p = pending();
  if (!p.length) return 'Rendición de gastos';
  const d = p.map(e => e.date).sort().pop();
  const [y, m] = d.split('-').map(Number);
  const month = new Date(y, m - 1, 1).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' });
  return `Rendición ${month}`;
}
const currentTitle = () => $('#report-title').value.trim() || defaultTitle();

async function deliver(blob, filename, title) {
  if (claudeCaps.downloads) {
    try {
      await claudeCaps.downloads.save({ filename, data: blob });
    } catch (err) {
      if (err?.code !== 'declined') toast('No se pudo descargar el archivo');
    }
    return;
  }
  if (claudeCaps.inClaude) return toast('Las descargas no están disponibles en esta vista');
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function exportPdf(expenses, title) {
  if (!window.jspdf) return toast('El generador de PDF aún está cargando, intenta de nuevo');
  const missing = expenses.filter(e => !hasPhoto(e) && !e.photoPurged).length;
  if (missing && !(await ask(`${missing} gasto(s) no tienen foto de boleta. ¿Generar el PDF igual?`, { ok: 'Generar PDF' }))) return;
  try {
    busy('Generando PDF…');
    const blob = await buildPdf({ expenses, title, name: state.settings.name || claudeCaps.name || '', currency: state.settings.currency, getPhoto });
    busy(false);
    await deliver(blob, `${slug(title)}.pdf`, title);
    return true;
  } catch (err) {
    console.error(err);
    toast('Error al generar el PDF');
  } finally {
    busy(false);
  }
}

async function exportCsv(expenses, title) {
  const blob = buildCsv({ expenses, currency: state.settings.currency });
  await deliver(blob, `${slug(title)}.csv`, title);
}

async function closeReport() {
  const p = pending();
  if (!p.length) return;
  const title = currentTitle();
  const report = { id: uid(), title, createdAt: Date.now() };
  const purgeNote = purgeOn() ? ` Guarda el PDF: las fotos de esta rendición se borrarán el ${shortDate(photoExpiry(report))}.` : '';
  if (!(await ask(`¿Cerrar "${title}" y marcar ${p.length} gasto(s) por ${money(p.reduce((s, e) => s + e.amount, 0))} como rendidos?${purgeNote}`, { ok: 'Marcar como rendidos' }))) return;
  p.forEach(e => { e.status = 'rendido'; e.reportId = report.id; });
  await db.put('reports', report);
  await db.putMany('expenses', p);
  state.reports.unshift(report);
  $('#report-title').value = '';
  $('#report-title').placeholder = defaultTitle();
  render();
  toast('Rendición cerrada');
}

async function reopenReport(report, items) {
  if (!(await ask(`¿Reabrir "${report.title}"? Sus ${items.length} gastos volverán a quedar pendientes.`, { ok: 'Reabrir' }))) return;
  items.forEach(e => { e.status = 'pendiente'; delete e.reportId; });
  await db.putMany('expenses', items);
  await db.del('reports', report.id);
  state.reports = state.reports.filter(r => r.id !== report.id);
  render();
  toast('Rendición reabierta');
}

// ---------------------------------------------------------------- categorías
async function addCat(ev) {
  ev.preventDefault();
  const name = $('#cat-new').value.trim();
  if (!name) return;
  if (state.settings.categories.some(c => c.toLowerCase() === name.toLowerCase())) return toast('Esa categoría ya existe');
  state.settings.categories = [...state.settings.categories, name];
  $('#cat-new').value = '';
  await saveSettings();
  renderSettings();
}
async function moveCat(i, d) {
  const c = [...state.settings.categories];
  [c[i], c[i + d]] = [c[i + d], c[i]];
  state.settings.categories = c;
  await saveSettings();
  renderSettings();
}
async function renameCat(i) {
  const old = state.settings.categories[i];
  const name = (await ask('Nuevo nombre de la categoría', { input: old, ok: 'Guardar' }))?.trim?.();
  if (!name || name === old) return;
  state.settings.categories = state.settings.categories.map((c, j) => (j === i ? name : c));
  const affected = state.expenses.filter(e => e.category === old);
  affected.forEach(e => { e.category = name; });
  await db.putMany('expenses', affected);
  await saveSettings();
  render();
}
async function deleteCat(i) {
  const cat = state.settings.categories[i];
  if (!(await ask(`¿Quitar la categoría "${cat}"? Los gastos existentes la conservan.`, { ok: 'Quitar', danger: true }))) return;
  state.settings.categories = state.settings.categories.filter((_, j) => j !== i);
  await saveSettings();
  renderSettings();
}

// ---------------------------------------------------------------- respaldo
async function backup() {
  busy('Preparando respaldo…');
  try {
    const expenses = await Promise.all(state.expenses.map(async e => ({
      ...e, photoId: undefined, photoDb: undefined, photo: hasPhoto(e) ? await getPhoto(e).then(b => (b ? blobToDataURL(b) : null)).catch(() => null) : null,
    })));
    const data = { app: 'rendiciones', version: 1, exportedAt: new Date().toISOString(), settings: { ...state.settings, apiKey: undefined }, reports: state.reports, expenses };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    busy(false);
    await deliver(blob, `respaldo_rendiciones_${todayISO()}.json`, 'Respaldo rendiciones');
  } finally {
    busy(false);
  }
}

async function restore(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'rendiciones') throw new Error('formato');
    if (!(await ask(`El respaldo tiene ${data.expenses.length} gastos. Se combinarán con los actuales (los repetidos se reemplazan). ¿Continuar?`, { ok: 'Restaurar' }))) return;
    busy('Restaurando…');
    const expenses = await Promise.all(data.expenses.map(async e => ({ ...e, photo: e.photo ? await dataURLToBlob(e.photo) : null })));
    await db.putMany('expenses', expenses);
    await db.putMany('reports', data.reports || []);
    if (data.settings) {
      const cats = [...new Set([...state.settings.categories, ...(data.settings.categories || [])])];
      state.settings = { ...state.settings, ...data.settings, apiKey: state.settings.apiKey, categories: cats };
      await saveSettings();
    }
    objectUrls.forEach(u => URL.revokeObjectURL(u));
    objectUrls.clear();
    await load();
    render();
    toast('Respaldo restaurado');
  } catch (err) {
    console.error(err);
    toast('El archivo no es un respaldo válido');
  } finally {
    busy(false);
  }
}

async function wipe() {
  const where = db.mode === 'claude' ? 'de tu cuenta' : 'de este teléfono';
  const typed = await ask(`¿Borrar TODOS los gastos, fotos y rendiciones ${where}? Esta acción no se puede deshacer. Escribe BORRAR para confirmar.`, { input: '', ok: 'Borrar todo', danger: true });
  if (typed?.trim?.().toUpperCase() !== 'BORRAR') return;
  busy('Borrando…');
  try {
    for (const e of state.expenses) if (e.photoId || e.photoDb) await db.dropPhoto(e);
    await db.clear('expenses');
    await db.clear('reports');
  } finally {
    busy(false);
  }
  state.expenses = [];
  state.reports = [];
  render();
  toast('Datos borrados');
}

// ---------------------------------------------------------------- utilidades UI
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}
function busy(msg) {
  let el = $('#busy');
  if (!msg) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'busy';
    el.className = 'busy';
    document.body.append(el);
  }
  el.textContent = msg;
}
async function copy(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast(`Monto: ${text} (cópialo a mano)`);
  }
}

function storageError(err) {
  const code = err?.code;
  if (code === 'quota_exceeded' || code === 'quota_or_state') return 'Se llenó el espacio de la app. Borra rendiciones antiguas.';
  if (code === 'too_large') return 'La foto es demasiado grande.';
  return 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.';
}

// Diálogo propio (los confirm/prompt del navegador no funcionan dentro de Claude).
// Devuelve true/false, o el texto escrito si se pasa `input`; null si se cancela.
function ask(message, { ok = 'Aceptar', input = null, danger = false } = {}) {
  const dlg = $('#ask-dialog');
  $('#ask-message').textContent = message;
  const field = $('#ask-input');
  field.hidden = input === null;
  field.value = input ?? '';
  const okBtn = $('#ask-ok');
  okBtn.textContent = ok;
  okBtn.classList.toggle('danger-fill', danger);
  return new Promise(resolve => {
    const done = val => {
      dlg.removeEventListener('close', onClose);
      okBtn.onclick = null;
      $('#ask-cancel').onclick = null;
      if (dlg.open) dlg.close();
      resolve(val);
    };
    const onClose = () => done(input === null ? false : null);
    dlg.addEventListener('close', onClose);
    okBtn.onclick = ev => { ev.preventDefault(); done(input === null ? true : field.value); };
    $('#ask-cancel').onclick = () => done(input === null ? false : null);
    dlg.showModal();
    if (input !== null) field.focus();
  });
}

// ---------------------------------------------------------------- eventos
function bind() {
  $$('.tab').forEach(t => t.addEventListener('click', () => showView(t.dataset.view)));
  $$('.seg').forEach(s => s.addEventListener('click', () => {
    state.filter = s.dataset.filter;
    $$('.seg').forEach(x => x.classList.toggle('active', x === s));
    renderList();
  }));
  $('#fab').addEventListener('click', () => openForm());
  $('#btn-cancel').addEventListener('click', () => $('#expense-dialog').close());
  $('#expense-form').addEventListener('submit', saveForm);
  $('#btn-delete').addEventListener('click', deleteExpense);
  $('#photo-camera').addEventListener('change', onPhotoSelected);
  $('#photo-gallery').addEventListener('change', onPhotoSelected);
  $('#btn-photo-remove').addEventListener('click', () => {
    state.photo = null;
    state.photoChanged = true;
    setPhotoPreview(null);
    updateScanButton();
    state.scanSeq++;
    setScanStatus(null);
  });
  $('#btn-scan').addEventListener('click', () => runScan(true));
  [['#f-amount', 'amount'], ['#f-date', 'date'], ['#f-concept', 'concept'], ['#f-doc', 'doc']].forEach(([sel, f]) =>
    $(sel).addEventListener('input', () => state.touched.add(f)));
  $('#photo-preview').addEventListener('click', () => {
    $('#viewer-img').src = $('#photo-preview').src;
    $('#viewer').showModal();
  });
  $('#viewer-close').addEventListener('click', () => $('#viewer').close());
  $('#f-amount').addEventListener('blur', () => {
    const v = parseAmount($('#f-amount').value, state.settings.currency);
    if (v > 0) $('#f-amount').value = amountToInput(v, state.settings.currency);
  });

  $('#btn-pdf').addEventListener('click', async () => {
    const title = currentTitle();
    const ok = await exportPdf(pending(), title);
    if (ok) setTimeout(() => closeReport(), 300);
  });
  $('#btn-csv').addEventListener('click', () => exportCsv(pending(), currentTitle()));
  $('#btn-mark').addEventListener('click', closeReport);

  $('#set-name').addEventListener('change', async ev => { state.settings.name = ev.target.value.trim(); await saveSettings(); });
  $('#set-currency').addEventListener('change', async ev => { state.settings.currency = ev.target.value; await saveSettings(); render(); });
  $('#set-apikey').addEventListener('change', async ev => { state.settings.apiKey = ev.target.value.trim(); await saveSettings(); renderSettings(); });
  ['#set-autoscan', '#set-autoscan-claude'].forEach(sel => $(sel).addEventListener('change', async ev => { state.settings.autoScan = ev.target.checked; await saveSettings(); renderSettings(); }));
  $('#cat-form').addEventListener('submit', addCat);
  $('#btn-team-cats').addEventListener('click', useTeamCategories);
  $('#account-chip').addEventListener('click', () => showView('ajustes'));
  $('#welcome-form').addEventListener('submit', finishWelcome);
  $('#welcome').addEventListener('cancel', ev => ev.preventDefault());
  $('#btn-backup').addEventListener('click', backup);
  $('#restore-input').addEventListener('change', restore);
  $('#btn-wipe').addEventListener('click', wipe);
}

// ---------------------------------------------------------------- inicio
(async function init() {
  bind();
  if (window.claude?.use) {
    busy('Conectando con tu cuenta de Claude…');
    claudeCaps = await detectClaude().catch(() => ({ inClaude: false }));
    document.documentElement.classList.toggle('in-claude', claudeCaps.inClaude);
    if (claudeCaps.inClaude) {
      // Dentro de Claude cada persona entra con su cuenta; sin cuenta o sin permiso no se puede usar.
      const gate = !claudeCaps.uid ? 'signin' : claudeCaps.canWrite === false ? 'readonly' : !claudeCaps.store ? 'offline' : null;
      if (gate) {
        busy(false);
        return showGate(gate);
      }
      db = cloudDb(claudeCaps.store, claudeCaps.assets, claudeCaps.uid);
      team = teamConfig(claudeCaps.store);
      state.team = await team.get();
    }
  }
  try {
    busy('Cargando…');
    await load();
  } catch (err) {
    console.error(err);
    toast('No se pudieron cargar tus gastos. Recarga la app.');
  } finally {
    busy(false);
  }
  $('#report-title').placeholder = defaultTitle();
  render();
  // El dueño publica sus categorías para el equipo (si aún no están o cambiaron).
  if (team && claudeCaps.isOwner && !state.firstRun &&
      JSON.stringify(state.team?.categories) !== JSON.stringify(state.settings.categories)) {
    state.team = { ...(state.team || {}), categories: [...state.settings.categories] };
    team.set(state.team).catch(err => console.warn('No se pudieron compartir las categorías', err));
  }
  if (state.firstRun) showWelcome();
  else purgeOldPhotos().catch(err => console.warn('Limpieza de fotos', err));
  if (db.mode === 'local') navigator.storage?.persist?.();
  if (!window.claude && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
