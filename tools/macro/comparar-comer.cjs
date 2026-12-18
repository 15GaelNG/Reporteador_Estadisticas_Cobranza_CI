#!/usr/bin/env node
/**
 * Corre el paso 1 de la macro sin VBA (src/core/MacroComer.js) sobre la «Hoja 1» de cada COMER de un mes y lo compara,
 * renglón por renglón, con la hoja «Editado» que dejó Control Interno (macro + lo que se haya editado a mano).
 *
 *   node tools/macro/comparar-comer.cjs 2026-11 "<carpeta con los COMER>" [--correcciones che,acentos,ti] [salida]
 *
 * Escribe en reporteador-datos/pruebas/macro-comer/<mes>/ (o en [salida]):
 *   diferencias.csv   cada renglón donde Obs CI 1, Obs CI 2, DESARROLLO o CuentaBanco no coinciden
 *   resumen.json      cruces Obs CI 1 de CI → nuestro (n y monto) por empresa
 * En pantalla solo salen totales (sin nombres).
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');

const argv = process.argv.slice(2);
const iCor = argv.indexOf('--correcciones');
const correcciones = {};
if (iCor >= 0) String(argv[iCor + 1] || '').split(',').filter(Boolean).forEach((k) => { correcciones[k.trim()] = true; });
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--correcciones'));
const [mes, carpeta, salidaArg] = pos;
if (!/^\d{4}-\d{2}$/.test(mes || '') || !carpeta || !fs.existsSync(carpeta)) {
  console.error('uso: node tools/macro/comparar-comer.cjs AAAA-MM "<carpeta>" [--correcciones che,acentos,ti] [salida]'); process.exit(2);
}
const sufijo = Object.keys(correcciones).length ? '-' + Object.keys(correcciones).sort().join('-') : '';
const salida = salidaArg || path.join(__dirname, '..', '..', '..', 'reporteador-datos', 'pruebas', 'macro-comer', mes + sufijo);
fs.mkdirSync(salida, { recursive: true });

const N = nucleo();
const t = (x) => String(x == null ? '' : x).trim();
const num = (x) => (typeof x === 'number' ? x : parseFloat(t(x).replace(/[$,\s]/g, '')) || 0);
const m = (x) => (Math.round(x * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const csv = (filas, cols) => '\ufeff' + [cols.join(',')].concat(filas.map((f) => cols.map((c) => {
  const v = f[c] == null ? '' : String(f[c]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}).join(','))).join('\n');

const difs = [], resumen = { mes, correcciones, porRs: {} };
for (const n of fs.readdirSync(carpeta)) {
  const r = Fuentes.reconocer(n);
  if (!r || r.fuente.tipo !== 'comer') continue;
  const L = Fuentes.lectorLocal(path.join(carpeta, n));
  let h1, ed;
  try {
    h1 = N.Xlsx.hoja(L, /^Hoja ?1$/i, { filas: Infinity, cols: 80 });
    ed = N.Xlsx.hoja(L, /^Editado$/i, { filas: Infinity, cols: 40 });
  } finally { L.cerrar(); }
  if (!h1 || !ed) { console.log(r.rs, 'sin «Hoja 1» o «Editado»: se salta'); continue; }
  const res = N.MacroComer.editado(h1.valores, Object.keys(correcciones).length ? { mes, rs: r.rs, correcciones } : { mes, rs: r.rs, replica: true });
  const E = res.encabezado, ie = (k) => E.indexOf(k);
  const ce = ed.valores[0].map(t), ic = (k) => ce.indexOf(k);
  const ciRows = ed.valores.slice(1).filter((f) => f && f.some((x) => t(x) !== ''));
  const o = resumen.porRs[r.rs] = { nuestros: res.filas.length, ci: ciRows.length, alineados: 0, obs1: 0, obs2: 0, desarrollo: 0, cuenta: 0, cruce: {} };
  // alinear por posición; si el número de renglones no coincide, por llave folio|contrato|monto en orden
  let pares;
  if (ciRows.length === res.filas.length) pares = res.filas.map((f, i) => [f, ciRows[i]]);
  else {
    const llave = (folio, contrato, monto) => t(folio) + '|' + t(contrato) + '|' + Math.round(num(monto) * 100);
    const idx = {};
    ciRows.forEach((f) => { const k = llave(f[ic('Folio')], f[ic('Contrato')], f[ic('MontoTotalAplicadoDocumento')]); (idx[k] = idx[k] || []).push(f); });
    pares = res.filas.map((f) => { const k = llave(f[ie('Folio')], f[ie('Contrato')], f[ie('MontoTotalAplicadoDocumento')]); return [f, idx[k] && idx[k].length ? idx[k].shift() : null]; });
  }
  for (const [f, c] of pares) {
    const nuestro1 = t(f[ie('Obs CI 1')]), ci1 = c ? t(c[ic('Obs CI 1')]) : '(sin pareja)';
    const monto = num(f[ie('MontoTotalAplicadoDocumento')]);
    if (c && t(c[ic('Folio')]) === t(f[ie('Folio')])) o.alineados++;
    const k = (ci1 || '(vacía)') + ' → ' + (nuestro1 || '(vacía)');
    const x = o.cruce[k] = o.cruce[k] || { n: 0, monto: 0 }; x.n++; x.monto += monto;
    if (!c) { difs.push({ rs: r.rs, folio: f[ie('Folio')], que: 'sin pareja', ci: '', nuestro: nuestro1, regla: f[ie('Regla CI')], monto }); continue; }
    const comp = [['obs1', 'Obs CI 1'], ['obs2', 'Obs CI 2'], ['desarrollo', 'DESARROLLO'], ['cuenta', 'CuentaBanco']];
    for (const [campo, col] of comp) {
      const a = t(c[ic(col)]), b = t(f[ie(col)]);
      if (ic(col) < 0) continue;
      if (a.toUpperCase() === b.toUpperCase()) o[campo]++;
      else difs.push({ rs: r.rs, folio: f[ie('Folio')], que: col, ci: a, nuestro: b, regla: f[ie('Regla CI')], monto,
        doc: t(f[ie('DescripcionDocumento')]).slice(0, 60), obs_deposito: t(f[ie('ObservacionesDeposito')]).slice(0, 60), banco: t(f[ie('Banco')]) });
    }
  }
}

fs.writeFileSync(path.join(salida, 'diferencias.csv'), csv(difs, ['rs', 'folio', 'que', 'ci', 'nuestro', 'regla', 'monto', 'doc', 'obs_deposito', 'banco']));
for (const o of Object.values(resumen.porRs)) for (const x of Object.values(o.cruce)) x.monto = Math.round(x.monto * 100) / 100;
fs.writeFileSync(path.join(salida, 'resumen.json'), JSON.stringify(resumen, null, 1));

const pct = (a, b) => (b ? (100 * a / b).toFixed(2) + '%' : '—');
console.log('Mes', mes, Object.keys(correcciones).length ? '· correcciones ' + Object.keys(correcciones).join(',') : '· réplica exacta');
for (const [rs, o] of Object.entries(resumen.porRs)) {
  console.log(' ', rs, 'renglones', o.nuestros, '/', o.ci, '· Obs CI 1', pct(o.obs1, o.nuestros), '· Obs CI 2', pct(o.obs2, o.nuestros), '· DESARROLLO', pct(o.desarrollo, o.nuestros), '· Cuenta', pct(o.cuenta, o.nuestros));
  Object.entries(o.cruce).filter(([k]) => { const [a, b] = k.split(' → '); return a !== b; }).sort((a, b) => Math.abs(b[1].monto) - Math.abs(a[1].monto)).slice(0, 8)
    .forEach(([k, x]) => console.log('      ', String(x.n).padStart(6), m(x.monto).padStart(16), ' CI:', k));
}
console.log('→', salida);
