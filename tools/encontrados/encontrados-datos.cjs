// Prepara las filas del Excel de Encontrados (con evidencia) y el resumen.
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const R = require(D + 'analisis/encontrados-cruce-final.json');
const todo = []; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => { f._mes = m; todo.push(f); });
const cent = (x) => Math.round(Number(x) * 100);
// salida de cada traspaso (contrapartida)
const egr = {}; for (const f of todo) if (typeof f.EGRESOS === 'number' && f.EGRESOS > 0) (egr[cent(f.EGRESOS)] = egr[cent(f.EGRESOS)] || []).push(f);
for (const r of R) {
  r.clase = r.producto === 'TRASPASO INTERNO' ? 'Traspaso interno (no es dinero nuevo)' : r.producto === 'POR IDENTIFICAR' ? 'Sin identificar' : 'Ingreso de cliente';
  r.contrapartida = '';
  if (r.producto === 'TRASPASO INTERNO') {
    const fila = todo.find((f) => f.libro === r.libro && f.fila === r.libro_fila && f._mes === r.libro_mes);
    const desc = String(fila && fila.DESCRIPCION || '');
    const tot = desc.match(/por \$?([\d,]+\.\d{2})/i); const total = tot ? cent(tot[1].replace(/,/g, '')) : cent(r.monto);
    const origen = (desc.match(/de la cuenta (\d+)/i) || [])[1] || '';
    const s = (egr[total] || []).filter((f) => f.libro !== r.libro && (!origen || f.libro.replace(/\D/g, ' ').split(' ').some((n) => n && (n.startsWith(origen) || origen.startsWith(n.replace(/^0+/, ''))))));
    r.producto_lote = /^MMCQRO/.test(r.libro_lote) ? 'MEMORIAL' : 'LOTES';
    r.contrapartida = s.length ? s[0].razon + ' · ' + s[0].libro + ' · ' + s[0]._mes + ' fila ' + s[0].fila + (total !== cent(r.monto) ? ' (salida total ' + (total / 100).toFixed(2) + ')' : '') : 'SIN SALIDA ENCONTRADA (origen ' + origen + ')';
  }
  // caso visto a mano: renglón del libro con mismo monto, fecha y póliza; lote CMML (Jalisco) sin concepto
  if (r.base.startsWith('Sin renglón') && r.empresa === 'VME' && cent(r.monto) === 608300) {
    const f = todo.find((x) => x.razon === 'VME' && cent(x.INGRESOS) === 608300 && String(x['POLIZA IC']) === '7667');
    if (f) Object.assign(r, { producto: 'LOTES', clase: 'Ingreso de cliente', base: 'Lote del libro Admon (sin concepto)', libro: f.libro, libro_mes: f._mes, libro_fila: f.fila, libro_lote: f.LOTE, cruce_libro: 'póliza IC + monto (revisado a mano)' });
  }
  if (r.libro_concepto === 'NO IDENTIFICADOS' && r.producto === 'POR IDENTIFICAR') r.base = 'Libro Admon: NO IDENTIFICADOS (Admon tampoco lo sabe)';
}
fs.writeFileSync(D + 'analisis/encontrados-final.json', JSON.stringify(R));
const S = (a) => a.reduce((s, r) => s + r.monto, 0);
const g = (fn) => { const m = {}; R.forEach((r) => { const k = fn(r); (m[k] = m[k] || []).push(r); }); return Object.entries(m).sort((a, b) => S(b[1]) - S(a[1])); };
g((r) => r.clase + ' | ' + r.producto).forEach(([k, a]) => console.log(String(a.length).padStart(5), S(a).toFixed(2).padStart(14), k));
console.log('total', R.length, S(R).toFixed(2));
console.log('traspasos sin contrapartida', R.filter((r) => /SIN SALIDA/.test(r.contrapartida)).length);
