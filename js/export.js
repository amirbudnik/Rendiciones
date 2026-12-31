// Generación del PDF de rendición (tabla resumen + detalle + fotos de boletas) y CSV.
import { formatMoney, formatDate, summarize, blobToDataURL } from './util.js';

export async function buildPdf({ expenses, title, name, currency, getPhoto }) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const accent = [15, 118, 110];
  const money = v => formatMoney(v, currency);

  const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const dates = sorted.map(e => e.date);
  const period = dates.length ? `${formatDate(dates[0])} – ${formatDate(dates[dates.length - 1])}` : '';
  const total = sorted.reduce((s, e) => s + e.amount, 0);

  // ---- Encabezado
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...accent);
  doc.text(title || 'Rendición de gastos', M, 20);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(60);
  const info = [
    name ? `Nombre: ${name}` : null,
    period ? `Período: ${period}` : null,
    `Fecha de emisión: ${formatDate(new Date().toISOString().slice(0, 10))}`,
    `N° de documentos: ${sorted.length}    Total: ${money(total)}`,
  ].filter(Boolean);
  doc.text(info, M, 28);
  let y = 28 + info.length * 5 + 4;

  // ---- Resumen por categoría
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(20);
  doc.text('Resumen por categoría', M, y);
  const summary = summarize(sorted);
  doc.autoTable({
    startY: y + 3,
    margin: { left: M, right: M },
    head: [['Categoría', 'N° docs', 'Monto']],
    body: summary.map(r => [r.category, r.count, money(r.total)]),
    foot: [['Total', { content: sorted.length, styles: { halign: 'center' } }, { content: money(total), styles: { halign: 'right' } }]],
    theme: 'grid',
    headStyles: { fillColor: accent },
    footStyles: { fillColor: [230, 242, 240], textColor: 20, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'center', cellWidth: 25 }, 2: { halign: 'right', cellWidth: 40 } },
    styles: { fontSize: 10 },
  });
  y = doc.lastAutoTable.finalY + 10;

  // ---- Detalle de gastos
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Detalle de gastos', M, y);
  doc.autoTable({
    startY: y + 3,
    margin: { left: M, right: M },
    head: [['N°', 'Fecha', 'Concepto', 'Categoría', 'N° boleta', 'Monto']],
    body: sorted.map((e, i) => [i + 1, formatDate(e.date), e.concept, e.category, e.docNumber || '', money(e.amount)]),
    foot: [['', '', '', '', 'Total', { content: money(total), styles: { halign: 'right' } }]],
    theme: 'striped',
    headStyles: { fillColor: accent },
    footStyles: { fillColor: [230, 242, 240], textColor: 20, fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 22 },
      4: { cellWidth: 22 },
      5: { halign: 'right', cellWidth: 30 },
    },
    styles: { fontSize: 9 },
  });

  // ---- Fotos de boletas (una por página)
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    doc.addPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...accent);
    doc.text(`Boleta N° ${i + 1}`, M, 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(60);
    const caption = `${formatDate(e.date)}  ·  ${e.category}  ·  ${money(e.amount)}${e.docNumber ? '  ·  Doc. ' + e.docNumber : ''}`;
    doc.text(caption, M, 22);
    doc.text(doc.splitTextToSize(e.concept, W - 2 * M)[0], M, 27);

    const top = 32, maxW = W - 2 * M, maxH = H - top - M;
    const photo = await getPhoto(e).catch(() => null);
    if (photo) {
      const dataUrl = await blobToDataURL(photo);
      const iw = e.photoW || 1000, ih = e.photoH || 1400;
      const scale = Math.min(maxW / iw, maxH / ih);
      const w = iw * scale, h = ih * scale;
      doc.addImage(dataUrl, 'JPEG', M + (maxW - w) / 2, top, w, h, undefined, 'FAST');
    } else {
      doc.setDrawColor(180);
      doc.setLineDashPattern([2, 2], 0);
      doc.rect(M, top, maxW, 60);
      doc.setLineDashPattern([], 0);
      doc.text(e.photoPurged ? 'Foto eliminada (más de 2 meses desde el cierre)' : 'Sin foto de boleta', W / 2, top + 32, { align: 'center' });
    }
  }

  // ---- Numeración de páginas
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Página ${p} de ${pages}`, W - M, H - 6, { align: 'right' });
  }

  return doc.output('blob');
}

export function buildCsv({ expenses, currency }) {
  const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const esc = v => {
    const s = String(v ?? '');
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // Separador ";" y decimales con coma: así Excel en español lo abre bien en columnas.
  const num = v => String(Math.round(v * 100) / 100).replace('.', ',');
  const rows = [['N°', 'Fecha', 'Concepto', 'Categoría', 'N° boleta', `Monto (${currency})`]];
  sorted.forEach((e, i) => rows.push([i + 1, formatDate(e.date), e.concept, e.category, e.docNumber || '', num(e.amount)]));
  rows.push([]);
  rows.push(['', '', 'RESUMEN POR CATEGORÍA', '', 'N° docs', `Monto (${currency})`]);
  summarize(sorted).forEach(r => rows.push(['', '', r.category, '', r.count, num(r.total)]));
  rows.push(['', '', 'TOTAL', '', sorted.length, num(sorted.reduce((s, e) => s + e.amount, 0))]);
  const csv = '﻿' + rows.map(r => r.map(esc).join(';')).join('\r\n');
  return new Blob([csv], { type: 'text/csv;charset=utf-8' });
}
