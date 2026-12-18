#!/usr/bin/env node
/**
 * Cuánto mueve cada corrección del paso 1 (MacroComer.CORRECCIONES) contra la réplica exacta de la macro.
 *
 *   node tools/macro/medir-correcciones-comer.cjs 2026-11 "<carpeta con los COMER>"
 *
 * Para cada corrección, sola: cuántos renglones y cuánto dinero cambian de Obs CI 1 (de → a), por empresa.
 * Solo lee; en pantalla solo totales.
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');

const [mes, carpeta] = process.argv.slice(2);
if (!/^\d{4}-\d{2}$/.test(mes || '') || !carpeta) { console.error('uso: medir-correcciones-comer.cjs AAAA-MM "<carpeta>"'); process.exit(2); }
const N = nucleo();
const m = (x) => (Math.round(x * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (x) => (typeof x === 'number' ? x : parseFloat(String(x || '').replace(/[$,\s]/g, '')) || 0);

const hojas = [];
for (const n of fs.readdirSync(carpeta)) {
  const r = Fuentes.reconocer(n);
  if (!r || r.fuente.tipo !== 'comer') continue;
  const L = Fuentes.lectorLocal(path.join(carpeta, n));
  try { const h = N.Xlsx.hoja(L, /^Hoja ?1$/i, { filas: Infinity, cols: 80 }); if (h) hojas.push({ rs: r.rs, valores: h.valores }); } finally { L.cerrar(); }
}
const base = hojas.map((h) => N.MacroComer.editado(h.valores, { mes, rs: h.rs, replica: true }));
console.log('Mes', mes);
for (const k of Object.keys(N.MacroComer.CORRECCIONES)) {
  const cruce = {};
  hojas.forEach((h, j) => {
    const res = N.MacroComer.editado(h.valores, { mes, rs: h.rs, correcciones: { [k]: true } });
    const E = res.encabezado, io = E.indexOf('Obs CI 1'), it = E.indexOf('MontoTotalAplicadoDocumento');
    res.filas.forEach((f, i) => {
      const a = base[j].filas[i][io] || '(vacía)', b = f[io] || '(vacía)';
      if (a === b) return;
      const c = h.rs + ' · ' + a + ' → ' + b, o = cruce[c] = cruce[c] || { n: 0, monto: 0 };
      o.n++; o.monto += num(f[it]);
    });
  });
  const tot = Object.values(cruce).reduce((s, o) => [s[0] + o.n, s[1] + o.monto], [0, 0]);
  console.log('\n' + k + ':', N.MacroComer.CORRECCIONES[k]);
  console.log('  total', tot[0], 'renglones', m(tot[1]));
  Object.entries(cruce).sort((a, b) => Math.abs(b[1].monto) - Math.abs(a[1].monto)).slice(0, 12).forEach(([c, o]) => console.log('   ', String(o.n).padStart(6), m(o.monto).padStart(16), c));
}
