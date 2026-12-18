#!/usr/bin/env node
/**
 * Macro del ERP en un solo paso: recibe el Excel crudo del ERP y devuelve el mismo libro con las hojas
 * Resultado (la Hoja1 de la macro), TablaDinamica y Resumen ya hechas (src/core/Macro.js). Lo mismo que hace la pantalla «Macro ERP»
 * de la app de pruebas, pero desde la terminal.
 *
 *   node tools/macro/excel.cjs "<ERP crudo.xlsx>" [--comer "<COMER.xlsx>"] [--rs CIB] [--salida "<salida.xlsx>"]
 *
 * --comer  el COMER de la misma empresa (hoja Resultado de Macro COMER, o Editado): con él se marca OK lo que ya está aplicado.
 *          Sin él, las IC que no se pueden etiquetar por subcuenta o palabra salen «SIN BUSCAR».
 * --rs     empresa (por omisión, la del nombre del archivo: «01.- CIB ERP.xlsx»).
 * --salida por omisión, junto al original con « - macro» al final.
 * El original no se modifica.
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');

function opcion(argv, nombre) { const i = argv.indexOf(nombre); return i >= 0 ? argv[i + 1] : undefined; }

/** Lee el ERP (y el COMER), corre la macro y devuelve los bytes del libro nuevo. */
function procesar(N, archivoErp, { comer, rs } = {}) {
  const nombre = path.basename(archivoErp);
  const empresa = (rs || (N.Extrae.tipoDeArchivo(nombre) || {}).rs || 'ERP').toUpperCase();
  const L = Fuentes.lectorLocal(archivoErp);
  try {
    let h = N.Xlsx.hoja(L, /^Sheet1$/i, { filas: Infinity, cols: 60 }) || N.Xlsx.hoja(L, /./, { filas: Infinity, cols: 60 });
    if (!h || !h.valores.length || h.valores[0].map(String).indexOf('NumPoliza') < 0) throw new Error(nombre + ': no encontré la hoja con las pólizas (Sheet1, con la columna NumPoliza)');
    let folios = null, nombreComer = '', foliosLigas = null;
    if (comer) {
      const Lc = Fuentes.lectorLocal(comer);
      try {
        const ed = N.Xlsx.hoja(Lc, /^Resultado$/i, { filas: Infinity, cols: 30 }) || N.Xlsx.hoja(Lc, /^Editado$/i, { filas: Infinity, cols: 30 });
        if (!ed) throw new Error(path.basename(comer) + ': no trae la hoja Resultado (de Macro COMER) ni Editado');
        folios = N.Macro.foliosComer(N.Extrae.comer(ed.valores, empresa), empresa);
        foliosLigas = N.Ligas.foliosComer(ed.valores, empresa);
        nombreComer = path.basename(comer);
      } finally { Lc.cerrar(); }
    }
    const res = N.Macro.hoja1(h.valores, empresa, { comer: folios });
    // ligas dentro del archivo (y con su COMER): ID, Ligado con, Tipo de liga, Confianza, Motivos + hojas Ligas
    const lg = N.Ligas.deArchivo(h.valores, empresa, { folios: foliosLigas, empresas: require('./config-local.cjs').empresasGrupo() });
    const hojas = N.Ligas.agregarAHojas(N.Macro.hojasSalida(res, { rs: empresa, archivo: nombre, comer: nombreComer }), res.filas, lg.movs, lg.res);
    return { bytes: require('./libro.cjs').agregarHojas(N, L, hojas), res, hojas, empresa, ligas: lg };
  } finally { L.cerrar(); }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const erp = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
  if (!erp || !fs.existsSync(erp)) { console.error('uso: node tools/macro/excel.cjs "<ERP crudo.xlsx>" [--comer "<COMER.xlsx>"] [--rs CIB] [--salida "<salida.xlsx>"]'); process.exit(2); }
  const salida = opcion(argv, '--salida') || erp.replace(/\.xlsx$/i, '') + ' - macro.xlsx';
  const N = nucleo();
  const t0 = Date.now();
  const r = procesar(N, erp, { comer: opcion(argv, '--comer'), rs: opcion(argv, '--rs') });
  fs.writeFileSync(salida, r.bytes);
  const por = {};
  for (const f of r.res.filas) { const o = por[f.etiqueta] = por[f.etiqueta] || { n: 0, monto: 0 }; o.n++; o.monto += f.cargo; }
  console.log(r.empresa, '·', r.res.resumen.lineas, 'líneas ·', r.res.filas.length, 'movimientos de banco ·', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  for (const [k, o] of Object.entries(por).sort((a, b) => Math.abs(b[1].monto) - Math.abs(a[1].monto))) console.log('  ', String(o.n).padStart(6), o.monto.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).padStart(18), k);
  const pl = {};
  for (const l of r.ligas.res.ligas) { const k = l.tipo + ' ' + l.confianza; pl[k] = (pl[k] || 0) + 1; }
  console.log('   ligas:', r.ligas.res.ligas.length, JSON.stringify(pl), '· sin pareja:', r.ligas.res.sinPareja.length);
  console.log('→', salida);
}

module.exports = { procesar };
