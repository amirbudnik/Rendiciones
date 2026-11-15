import { db } from './db.js';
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

const money = v => formatMoney(v, state.settings.currency);
const objectUrls = new Map();
function photoUrl(e) {
  if (!e.photo) return null;
  if (!objectUrls.has(e.id)) objectUrls.set(e.id, URL.createObjectURL(e.photo));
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
  if (settings) state.settings = { ...state.settings, ...settings };
}
const saveSettings = () => db.put('settings', state.settings, 'main');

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
    thumb.className = 'thumb' + (url ? '' : ' missing');
    if (url) thumb.style.backgroundImage = `url("${url}")`;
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
    li.querySelector('.hint').textContent = `${items.length} gastos · cerrada el ${new Date(r.createdAt).toLocaleDateString('es-CL')}`;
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
  $('#apikey-status').textContent = state.settings.apiKey
    ? '✅ Lectura automática activada.'
    : 'Sin clave: tendrás que escribir los datos a mano.';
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
  if (navigator.storage?.estimate) {
    navigator.storage.estimate().then(({ usage }) => {
      $('#storage-info').textContent = `${state.expenses.length} gastos guardados · ${(usage / 1048576).toFixed(1)} MB usados`;
    });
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
  if (state.settings.apiKey && state.settings.autoScan) runScan(false);
}

// ---------------------------------------------------------------- lectura automática
function currentPhotoBlob() {
  if (state.photoChanged) return state.photo?.blob || null;
  return state.editing?.photo || null;
}
function updateScanButton() {
  $('#btn-scan').hidden = !currentPhotoBlob();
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
  const blob = currentPhotoBlob();
  if (!blob) return;
  if (!state.settings.apiKey) {
    setScanStatus('Para leer boletas automáticamente, agrega tu clave de API en Ajustes.', 'error');
    return;
  }
  const seq = ++state.scanSeq;
  setScanStatus('✨ Leyendo la boleta…', 'loading');
  $('#btn-scan').disabled = true;
  try {
    const r = await scanReceipt(blob, {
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
  if (state.photoChanged) {
    e.photo = state.photo?.blob || null;
    e.photoW = state.photo?.width;
    e.photoH = state.photo?.height;
    dropPhotoUrl(e.id);
  }
  if (e.status === 'pendiente') delete e.reportId;

  await db.put('expenses', e);
  const i = state.expenses.findIndex(x => x.id === e.id);
  if (i >= 0) state.expenses[i] = e; else state.expenses.push(e);
  $('#expense-dialog').close();
  render();
  toast(e.photo ? 'Gasto guardado' : 'Gasto guardado (sin foto de boleta)');
}

async function deleteExpense() {
  const e = state.editing;
  if (!e || !confirm(`¿Eliminar "${e.concept}" por ${money(e.amount)}?`)) return;
  await db.del('expenses', e.id);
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
  const missing = expenses.filter(e => !e.photo).length;
  if (missing && !confirm(`${missing} gasto(s) no tienen foto de boleta. ¿Generar el PDF igual?`)) return;
  try {
    busy('Generando PDF…');
    const blob = await buildPdf({ expenses, title, name: state.settings.name, currency: state.settings.currency });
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
  if (!confirm(`¿Cerrar "${title}" y marcar ${p.length} gasto(s) por ${money(p.reduce((s, e) => s + e.amount, 0))} como rendidos?`)) return;
  const report = { id: uid(), title, createdAt: Date.now() };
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
  if (!confirm(`¿Reabrir "${report.title}"? Sus ${items.length} gastos volverán a quedar pendientes.`)) return;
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
  const name = prompt('Nuevo nombre de la categoría', old)?.trim();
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
  if (!confirm(`¿Quitar la categoría "${cat}"? Los gastos existentes la conservan.`)) return;
  state.settings.categories = state.settings.categories.filter((_, j) => j !== i);
  await saveSettings();
  renderSettings();
}

// ---------------------------------------------------------------- respaldo
async function backup() {
  busy('Preparando respaldo…');
  try {
    const expenses = await Promise.all(state.expenses.map(async e => ({
      ...e, photo: e.photo ? await blobToDataURL(e.photo) : null,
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
    if (!confirm(`El respaldo tiene ${data.expenses.length} gastos. Se combinarán con los actuales (los repetidos se reemplazan). ¿Continuar?`)) return;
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
  if (!confirm('¿Borrar TODOS los gastos, fotos y rendiciones de este teléfono? Esta acción no se puede deshacer.')) return;
  if (prompt('Escribe BORRAR para confirmar') !== 'BORRAR') return;
  await Promise.all([db.clear('expenses'), db.clear('reports')]);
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
    prompt('Copia este monto:', text);
  }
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
  $('#set-autoscan').addEventListener('change', async ev => { state.settings.autoScan = ev.target.checked; await saveSettings(); });
  $('#cat-form').addEventListener('submit', addCat);
  $('#btn-backup').addEventListener('click', backup);
  $('#restore-input').addEventListener('change', restore);
  $('#btn-wipe').addEventListener('click', wipe);
}

// ---------------------------------------------------------------- inicio
(async function init() {
  bind();
  await load();
  $('#report-title').placeholder = defaultTitle();
  render();
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
