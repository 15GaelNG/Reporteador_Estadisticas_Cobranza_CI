const fs = require('fs');
const j = require('C:/Users/Ciudad Maderas/reporteador-datos/analisis/pagos_2026-11.json');
const H = j.encabezado, c = (n) => H.indexOf(n);
const R = require('C:/Users/Ciudad Maderas/reporteador-datos/analisis/cruce-encontrados-libros.json');
const re = /\b([A-Z]{2,4}[0-9]?[A-Z]{2,4}-[A-Z0-9Ñ]{3,5}-\d{2,4})\b/;
const s = new Set();
for (const r of R) {
  const a = String(r.lote || '').toUpperCase().replace(/\s+/g, '-').match(re); if (a) s.add(a[1]);
  const b = String(j.filas[r.i][c('Contrato')] || '').match(re); if (b) s.add(b[1]);
}
const lotes = [...s].filter((x) => !/^MMCQRO/.test(x));
fs.writeFileSync('C:/Users/Ciudad Maderas/reporteador-datos/analisis/lotes-encontrados.txt', lotes.join('\n'));
console.log(lotes.length, lotes.slice(0, 5));
