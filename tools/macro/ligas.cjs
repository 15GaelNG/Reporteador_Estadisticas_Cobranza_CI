#!/usr/bin/env node
/**
 * Ligas entre empresas y entre meses (src/core/Ligas.js) desde una carpeta completa: todos los ERP (Sheet1) y todos los
 * COMER (hoja Resultado de Macro COMER) de un mes, más los ERP de meses anteriores si se dan. La pantalla Macro ERP y
 * excel.cjs solo ven un archivo; aquí salen además los préstamos entre empresas, la cobranza cruzada y las reubicaciones.
 *
 *   node tools/macro/ligas.cjs --carpeta "<carpeta del mes>" [--antes "<carpeta de un mes anterior>" …] [--salida "<Ligas.xlsx>"]
 *
 * --carpeta  ERP y COMER del mes (como PRUEBA 4: los COMER ya con su hoja Resultado).
 * --antes    carpetas con ERP de meses anteriores (solo se leen sus Sheet1): el depósito original o la póliza que revierte
 *            una inversa pueden ser de otro mes. Se puede repetir.
 * --salida   por omisión «Ligas entre empresas.xlsx» dentro de --carpeta.
 * Usa el catálogo de empresas del grupo de reporteador-datos/config/empresas-grupo.json (no va en el repositorio).
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');
const { empresasGrupo } = require('./config-local.cjs');
const { libroNuevo } = require('./libro.cjs');

function opciones(argv, nombre) { const out = []; argv.forEach((a, i) => { if (a === nombre && argv[i + 1]) out.push(argv[i + 1]); }); return out; }

function leerErps(N, carpeta, empresas, aviso) {
  const movs = [];
  for (const n of fs.readdirSync(carpeta).sort()) {
    const r = Fuentes.reconocer(n);
    if (!r || r.fuente.tipo !== 'erp') continue;
    const L = Fuentes.lectorLocal(path.join(carpeta, n));
    let h;
    try { h = N.Xlsx.hoja(L, /^Sheet1$/i, { filas: Infinity, cols: 41 }); } finally { L.cerrar(); }
    if (!h) { aviso(n + ': sin Sheet1, se omite'); continue; }
    const m = N.Ligas.movimientos(N.Ligas.polizas(h.valores, r.rs), { empresas });
    aviso(r.rs + ' · ' + path.basename(carpeta) + ' · ' + m.length + ' movimientos de banco');
    movs.push(...m);
  }
  return movs;
}

function leerComers(N, carpeta, aviso) {
  const comer = {};
  for (const n of fs.readdirSync(carpeta).sort()) {
    const r = Fuentes.reconocer(n);
    if (!r || r.fuente.tipo !== 'comer') continue;
    const L = Fuentes.lectorLocal(path.join(carpeta, n));
    try {
      const res = N.Xlsx.hoja(L, /^Resultado$/i, { filas: Infinity, cols: 30 });
      if (!res) { aviso(n + ': sin hoja Resultado (pásalo antes por Macro COMER); se omite'); continue; }
      // TipoObservacion de la «Hoja 1» cruda: marca los TRASPASO INTERNO que el texto no dice (C1)
      const tipoObs = {};
      const h1 = N.Xlsx.hoja(L, /^Hoja ?1$/i, { filas: Infinity, cols: 80 });
      if (h1) {
        const e = h1.valores[0].map(String), iF = e.indexOf('Folio'), iT = e.indexOf('TipoObservacion');
        if (iF >= 0 && iT >= 0) for (let i = 1; i < h1.valores.length; i++) { const t = String(h1.valores[i][iT] || ''); if (t) tipoObs[String(parseInt(String(h1.valores[i][iF]).replace(/\D/g, ''), 10))] = t; }
      }
      comer[r.rs] = N.Ligas.foliosComer(res.valores, r.rs, tipoObs);
      aviso(r.rs + ' · COMER · ' + comer[r.rs].length + ' folios (' + comer[r.rs].filter((f) => f.ti).length + ' TRASPASO INTERNO)');
    } finally { L.cerrar(); }
  }
  return comer;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const carpeta = opciones(argv, '--carpeta')[0];
  if (!carpeta || !fs.existsSync(carpeta)) { console.error('uso: node tools/macro/ligas.cjs --carpeta "<carpeta del mes>" [--antes "<carpeta>" …] [--salida "<Ligas.xlsx>"]'); process.exit(2); }
  const salida = opciones(argv, '--salida')[0] || path.join(carpeta, 'Ligas entre empresas.xlsx');
  const N = nucleo(), t0 = Date.now(), aviso = (t) => console.log('  ', t);
  const empresas = empresasGrupo();
  if (!empresas.length) console.log('   (sin catálogo de empresas: no habrá ligas de préstamos entre empresas)');
  const movs = [];
  for (const d of opciones(argv, '--antes')) movs.push(...leerErps(N, d, empresas, aviso));
  const delMes = leerErps(N, carpeta, empresas, aviso);
  movs.push(...delMes);
  const comer = leerComers(N, carpeta, aviso);
  const todo = N.Ligas.ligar(movs, { comer, empresas });
  // solo lo que toca el mes de --carpeta: los meses anteriores sirven de contraparte, no se reportan entre sí
  const ids = new Set(delMes.map((m) => m.id));
  const toca = (id) => ids.has(id) || /-COMER-/.test(id);
  const res = { ligas: todo.ligas.filter((l) => toca(l.de) || toca(l.a)), sinPareja: todo.sinPareja.filter((x) => toca(x.id)), porMov: todo.porMov };
  fs.writeFileSync(salida, libroNuevo(N, N.Ligas.hojasLigas(movs, res, delMes.length)));
  const t = {};
  for (const l of res.ligas) { const k = l.tipo; const o = t[k] = t[k] || { alta: 0, media: 0, baja: 0, monto: 0 }; o[l.confianza]++; o.monto += Math.abs(l.monto); }
  console.log('\nLigas:', res.ligas.length, '· sin pareja:', res.sinPareja.length, '·', ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  for (const [k, o] of Object.entries(t)) console.log('  ', k.padEnd(15), 'alta', String(o.alta).padStart(6), ' media', String(o.media).padStart(5), ' baja', String(o.baja).padStart(4), ('$' + (o.monto / 1e6).toFixed(2) + ' M').padStart(14));
  const sp = {};
  for (const s of res.sinPareja) { const o = sp[s.tipo] = sp[s.tipo] || { n: 0, monto: 0 }; o.n++; o.monto += Math.abs(s.monto); }
  for (const [k, o] of Object.entries(sp)) console.log('   sin pareja', k.padEnd(12), String(o.n).padStart(5), ('$' + (o.monto / 1e6).toFixed(2) + ' M').padStart(14));
  console.log('→', salida);
}

module.exports = { leerErps, leerComers };
