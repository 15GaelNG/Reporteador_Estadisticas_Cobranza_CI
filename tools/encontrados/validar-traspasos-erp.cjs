// ¿La salida de cada traspaso interno está en el ERP (Hoja1) como abono? → si sí, el reporte ya la netea.
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const j = require(D + 'analisis/pagos_2026-11.json');
const H = j.encabezado, c = (n) => H.indexOf(n);
const R = require(D + 'analisis/encontrados-final.json');
const cent = (x) => Math.round(Number(x) * 100);
const nov = require(D + 'bancos/2026/nov.json').filas.concat(require(D + 'bancos/2026/dic.json').filas);
const ab = {}; j.filas.forEach((f) => { const a = cent(f[c('Abono')]); if (a > 0) (ab[a] = ab[a] || []).push(f); });
const ca = {}; j.filas.forEach((f) => { const a = cent(f[c('Cargo')]); if (a > 0) (ca[a] = ca[a] || []).push(f); });
let si = 0, ms = 0; const etq = {};
for (const r of R.filter((x) => x.producto === 'TRASPASO INTERNO')) {
  const fila = nov.find((f) => f.libro === r.libro && f.fila === r.libro_fila);
  const tot = String(fila && fila.DESCRIPCION || '').match(/por \$?([\d,]+\.\d{2})/i); const total = tot ? cent(tot[1].replace(/,/g, '')) : cent(r.monto);
  const a = (ab[total] || []).concat(total !== cent(r.monto) ? (ab[cent(r.monto)] || []) : []);
  if (a.length) { si++; ms += r.monto; a.forEach((f) => { const k = f[c('Empresa')] + ' ' + f[c('TipoPoliza')] + ' · ' + f[c('Etiqueta')] + ' · ' + f[c('Renglón del reporte')]; etq[k] = (etq[k] || 0) + 1; }); }
  else console.log('  sin abono en ERP:', r.empresa, r.monto, 'total', total / 100, r.libro_lote);
}
console.log('traspasos con abono en Hoja1:', si, ms.toFixed(2));
Object.entries(etq).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('   ', v, k));
console.log('\nEtiquetas que existen en Hoja1:'); const e = {}; j.filas.forEach((f) => { const k = f[c('Etiqueta')] + ' → ' + f[c('Renglón del reporte')]; e[k] = (e[k] || 0) + 1; }); Object.entries(e).forEach(([k, v]) => console.log('   ', v, k));
