// Cada traspaso interno (entrada IC en Encontrados) ¿tiene su salida TEA (abono a 1120) en el ERP?
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const R = require(D + 'analisis/encontrados-final.json');
const T = require(D + 'analisis/traspasos-sheet1.json').filter((f) => f.TipoPoliza === 'TEA' && f.lado === 'Abono' && /^1120/.test(String(f.Cuenta)));
const nov = require(D + 'bancos/2026/nov.json').filas.concat(require(D + 'bancos/2026/dic.json').filas);
const cent = (x) => Math.round(Number(x) * 100);
const usados = new Set(); let si = 0, ms = 0, no = 0, mn = 0; const tipos = {};
for (const r of R.filter((x) => x.producto === 'TRASPASO INTERNO')) {
  const f = nov.find((x) => x.libro === r.libro && x.fila === r.libro_fila);
  const t = String(f && f.DESCRIPCION || '').match(/por \$?([\d,]+\.\d{2})/i); const total = t ? cent(t[1].replace(/,/g, '')) : cent(r.monto);
  const hit = T.find((x) => !usados.has(x) && (cent(x.Abono) === total || cent(x.Abono) === cent(r.monto)));
  if (hit) { if (cent(hit.Abono) === total && total !== cent(r.monto)) {/* salida agregada: compartida */} else usados.add(hit); si++; ms += r.monto; const k = hit.archivo + ' TEA ' + String(hit.DescripcionCuenta).slice(0, 34); tipos[k] = (tipos[k] || 0) + 1; }
  else { no++; mn += r.monto; console.log('  sin TEA:', r.empresa, r.monto, 'total', total / 100, r.libro_lote, '| origen libro:', r.contrapartida); }
}
console.log('con TEA', si, ms.toFixed(2), '| sin TEA', no, mn.toFixed(2));
Object.entries(tipos).forEach(([k, v]) => console.log('   ', v, k));
