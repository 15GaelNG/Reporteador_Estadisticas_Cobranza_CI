#!/usr/bin/env node
/**
 * Corre la macro nueva (src/core/Macro.js) sobre el Sheet1 de cada ERP de un mes y la compara, renglón por renglón,
 * con la Hoja1 que dejó la macro vieja (y lo que Admon agregó a mano).
 *
 *   node tools/macro/comparar.cjs 2026-11 "<carpeta con los .xlsx del mes>" [carpeta de salida]
 *
 * Solo lee los Excel. Escribe en la carpeta de salida (por omisión reporteador-datos/pruebas/macro/<mes>/):
 *   hoja1-nueva.csv     la Hoja1 nueva, con regla, contrapartida y la etiqueta que traía la Hoja1 vieja
 *   solo-vieja.csv      renglones de la Hoja1 vieja que la nueva no produce
 *   resumen.json        cruces de etiqueta vieja → nueva (n y monto) y totales por empresa
 * En pantalla solo salen totales (nada de nombres).
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');

const [mes, carpeta, salidaArg] = process.argv.slice(2);
if (!/^\d{4}-\d{2}$/.test(mes || '') || !carpeta || !fs.existsSync(carpeta)) {
  console.error('uso: node tools/macro/comparar.cjs AAAA-MM "<carpeta con los .xlsx>" [salida]'); process.exit(2);
}
const salida = salidaArg || path.join(__dirname, '..', '..', '..', 'reporteador-datos', 'pruebas', 'macro', mes);
fs.mkdirSync(salida, { recursive: true });

const N = nucleo();
const r2 = (x) => Math.round(x * 100) / 100;
const m = (x) => r2(x).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const t = (x) => String(x == null ? '' : x).trim();
const cent = (x) => Math.round((typeof x === 'number' ? x : parseFloat(t(x).replace(/[$,\s]/g, '')) || 0) * 100);
const csv = (filas, cols) => '\ufeff' + [cols.join(',')].concat(filas.map((f) => cols.map((c) => {
  const v = f[c] == null ? '' : String(f[c]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}).join(','))).join('\n');

const archivos = fs.readdirSync(carpeta);
const comerDe = {};
for (const n of archivos) {
  const r = Fuentes.reconocer(n);
  if (r && r.fuente.tipo === 'comer') comerDe[r.rs] = Fuentes.leer(path.join(carpeta, n), n, N).tablas.comer;
}

const nuevas = [], soloVieja = [], cruce = {}, porRs = {};
for (const n of archivos) {
  const r = Fuentes.reconocer(n);
  if (!r || r.fuente.tipo !== 'erp') continue;
  const L = Fuentes.lectorLocal(path.join(carpeta, n));
  const s1 = N.Xlsx.hoja(L, /^Sheet1$/i, { filas: Infinity, cols: 41 });
  const h1 = N.Xlsx.hoja(L, /^Hoja ?1$/i, { filas: Infinity, cols: 60 });
  L.cerrar();
  if (!s1) { console.log(r.rs, 'sin Sheet1: no se puede'); continue; }
  const comer = comerDe[r.rs] ? N.Macro.foliosComer(comerDe[r.rs], r.rs) : null;
  const res = N.Macro.hoja1(s1.valores, r.rs, { comer });

  // Hoja1 vieja: llave tipo|póliza|cuenta contable|cargo|abono (puede repetirse: se empareja en orden)
  const vieja = {};
  if (h1 && h1.valores.length) {
    const e = h1.valores[0].map(t), ix = (k) => e.indexOf(k), et = e.findIndex((x) => /^descripci.n$/i.test(x));
    for (const f of h1.valores.slice(1)) {
      if (!f || !t(f[ix('TipoPoliza')])) continue;
      const k = [t(f[ix('TipoPoliza')]).toUpperCase(), t(f[ix('NumPoliza')]), t(f[ix('Cuenta')]), cent(f[ix('Cargo')]), cent(f[ix('Abono')])].join('|');
      (vieja[k] = vieja[k] || []).push({ etiqueta: t(f[et]) || '(vacía)', buscador: t(f[ix('Buscador')]), cargo: cent(f[ix('Cargo')]) / 100, tipo: t(f[ix('TipoPoliza')]), cuenta: t(f[ix('Cta. Banco')]), num_poliza: t(f[ix('NumPoliza')]) });
    }
  }
  const tot = porRs[r.rs] = { lineas: res.resumen.lineas, filas_nueva: res.filas.length, filas_vieja: Object.values(vieja).reduce((a, x) => a + x.length, 0), con_comer: !!comer, orden: res.resumen.orden };
  for (const f of res.filas) {
    const k = [f.tipo, f.num_poliza, f.cuenta_contable, Math.round(f.cargo_bruto * 100), Math.round(f.abono * 100)].join('|');
    const v = vieja[k] && vieja[k].length ? vieja[k].shift() : null;
    f.etiqueta_vieja = v ? v.etiqueta : '(no estaba)';
    f.buscador_viejo = v ? v.buscador : '';
    nuevas.push(f);
    const c = f.etiqueta_vieja + ' → ' + f.etiqueta;
    const o = cruce[c] = cruce[c] || { n: 0, monto: 0, tipos: {} };
    o.n++; o.monto += f.cargo; o.tipos[f.tipo] = (o.tipos[f.tipo] || 0) + 1;
  }
  for (const lista of Object.values(vieja)) for (const v of lista) { soloVieja.push(Object.assign({ rs: r.rs }, v)); const c = v.etiqueta + ' → (no la produce)'; const o = cruce[c] = cruce[c] || { n: 0, monto: 0, tipos: {} }; o.n++; o.monto += v.cargo; o.tipos[v.tipo] = (o.tipos[v.tipo] || 0) + 1; }
}

const COLS = ['rs', 'cuenta', 'cuenta_contable', 'moneda', 'tipo', 'num_poliza', 'fecha', 'dia1', 'folio', 'cargo', 'cargo_bruto', 'abono', 'etiqueta', 'regla', 'etiqueta_vieja', 'buscador_viejo', 'monto_comer', 'contrapartida', 'proyecto', 'desc_poliza', 'fila_sheet1'];
fs.writeFileSync(path.join(salida, 'hoja1-nueva.csv'), csv(nuevas, COLS));
fs.writeFileSync(path.join(salida, 'solo-vieja.csv'), csv(soloVieja, ['rs', 'tipo', 'num_poliza', 'cuenta', 'cargo', 'etiqueta', 'buscador']));
const resumen = { mes, porRs, cruce: Object.fromEntries(Object.entries(cruce).map(([k, o]) => [k, { n: o.n, monto: r2(o.monto), tipos: o.tipos }])) };
fs.writeFileSync(path.join(salida, 'resumen.json'), JSON.stringify(resumen, null, 1));

console.log('Empresas:'); for (const [rs, o] of Object.entries(porRs)) console.log(' ', rs, JSON.stringify(o));
console.log('\nEtiqueta vieja → nueva (n · monto neto · tipos):');
Object.entries(cruce).sort((a, b) => Math.abs(b[1].monto) - Math.abs(a[1].monto))
  .forEach(([k, o]) => console.log(' ', String(o.n).padStart(6), m(o.monto).padStart(18), ' ', k, ' ', JSON.stringify(o.tipos)));
console.log('\n→', salida);
