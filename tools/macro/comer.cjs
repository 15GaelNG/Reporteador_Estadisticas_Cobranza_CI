#!/usr/bin/env node
/**
 * Paso 1 de la macro (COMER) en un solo paso: recibe el COMER crudo (hoja «Hoja 1» de NEODATA) y devuelve el mismo libro
 * con la hoja «Resultado» (el Editado de la macro: DESARROLLO, Obs CI 1, Obs CI 2 y Regla CI) y «Resumen COMER» (src/core/MacroComer.js).
 * Lo mismo que la pantalla «Macro COMER» de la app de pruebas.
 *
 *   node tools/macro/comer.cjs "<COMER.xlsx>" --mes 2026-11 [--rs CIB] [--replica] [--salida "<salida.xlsx>"]
 *
 * Las correcciones a la macro (MacroComer.CORRECCIONES) van siempre; --replica da la macro vieja tal cual, solo para comparar.
 *
 * --mes  mes de trabajo (obligatorio): decide MES VENCIDO / CORRIENTE / ADELANTADO.
 * El original no se modifica; por omisión la salida queda junto a él con « - macro» al final.
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');
const { agregarHojas } = require('./libro.cjs');
const { cuentasEua } = require('./config-local.cjs');

function procesar(N, archivo, { mes, rs, replica } = {}) {
  const nombre = path.basename(archivo);
  const empresa = (rs || (N.Extrae.tipoDeArchivo(nombre) || {}).rs || '').toUpperCase();
  const L = Fuentes.lectorLocal(archivo);
  try {
    const h = N.Xlsx.hoja(L, /^Hoja ?1$/i, { filas: Infinity, cols: 80 });
    if (!h) throw new Error(nombre + ': no trae la hoja «Hoja 1» (el crudo de NEODATA)');
    const res = N.MacroComer.editado(h.valores, { mes, rs: empresa, replica, cuentasEua: cuentasEua() });
    const hojas = N.MacroComer.hojasSalida(res, { rs: empresa, archivo: nombre });
    return { bytes: agregarHojas(N, L, hojas), res, empresa };
  } finally { L.cerrar(); }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const op = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const archivo = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
  const mes = op('--mes');
  if (!archivo || !fs.existsSync(archivo) || !/^\d{4}-\d{2}$/.test(mes || '')) {
    console.error('uso: node tools/macro/comer.cjs "<COMER.xlsx>" --mes AAAA-MM [--rs CIB] [--replica] [--salida "<salida.xlsx>"]'); process.exit(2);
  }
  const salida = op('--salida') || archivo.replace(/\.xlsx$/i, '') + ' - macro.xlsx';
  const N = nucleo(), t0 = Date.now();
  const r = procesar(N, archivo, { mes, rs: op('--rs'), replica: argv.includes('--replica') });
  fs.writeFileSync(salida, r.bytes);
  console.log(r.empresa || '(sin empresa)', '·', r.res.filas.length, 'renglones ·', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  Object.entries(r.res.resumen.porEtiqueta).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log('  ', String(n).padStart(7), k));
  console.log('→', salida);
}

module.exports = { procesar };
