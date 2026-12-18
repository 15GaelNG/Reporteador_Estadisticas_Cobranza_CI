/**
 * Puente entre la macro nueva (src/core/Macro.js) y la carga: arma la Hoja1 de cada ERP desde su Sheet1.
 *
 *   const { hoja1, filas, resumen } = desdeSheet1(N, carpeta, nombresDeArchivo, tablas.comer)
 *     hoja1  filas como las de Extrae.hoja1 (sin las OK), listas para Clasifica
 *     filas  todas las filas de la macro (con OK, Contabilidad…), para el Excel de revisión
 */
const path = require('path');
const Fuentes = require('../job/fuentes.cjs');

/** Etiquetas nuevas de la macro que no cuentan en el ingreso (van por Contabilidad o no son dinero). */
const NUEVAS = [
  { fuente: 'hoja1', etiqueta: 'Contabilidad', renglon: 'IGNORAR', nota: 'macro nueva: entra al banco pero no es cobranza (CONTA +)' },
  { fuente: 'hoja1', etiqueta: 'Traspaso interno', renglon: 'IGNORAR', nota: 'macro nueva: entre cuentas propias' },
  { fuente: 'hoja1', etiqueta: 'Cancelada', renglon: 'IGNORAR', nota: 'macro nueva: póliza cancelada' },
  { fuente: 'hoja1', etiqueta: 'Financiamiento / partes relacionadas', renglon: 'IGNORAR', nota: 'macro nueva: créditos, préstamos, partes relacionadas (no es cobranza)' },
];

function etiquetas(actuales) {
  const ya = new Set(actuales.map((e) => e.fuente + '|' + String(e.etiqueta).trim().toUpperCase()));
  return actuales.concat(NUEVAS.filter((e) => !ya.has(e.fuente + '|' + e.etiqueta.toUpperCase())));
}

function desdeSheet1(N, carpeta, nombres, comer, config) {
  const todas = [], resumen = {};
  for (const n of nombres) {
    const r = Fuentes.reconocer(n);
    if (!r || r.fuente.tipo !== 'erp') continue;
    const L = Fuentes.lectorLocal(path.join(carpeta, n));
    let s1;
    try { s1 = N.Xlsx.hoja(L, /^Sheet1$/i, { filas: Infinity, cols: 41 }); } finally { L.cerrar(); }
    if (!s1) throw new Error(n + ': no trae la hoja Sheet1 (la macro nueva la necesita)');
    const tieneComer = comer.some((p) => p.rs === r.rs);
    const res = N.Macro.hoja1(s1.valores, r.rs, { config, comer: tieneComer ? N.Macro.foliosComer(comer, r.rs) : null });
    resumen[r.rs] = res.filas.length;
    todas.push(...res.filas);
  }
  return { filas: todas, hoja1: todas.filter((f) => f.etiqueta !== 'OK'), resumen };
}

/**
 * Las pólizas que no son IC (I, DC, D) que la macro manda a la Hoja1 ya vienen sumadas en CONTA (+) de la hoja Banco
 * (columnas PÓLIZA I (+), DC (+)…). Para no contarlas dos veces se restan de CONTA (+) de su empresa.
 * `cuenta(etiqueta)` dice si la etiqueta suma en el ingreso (no IGNORAR ni desconocida).
 */
function ajustarConta(bancoResumen, filas, cuenta) {
  const por = {};
  for (const f of filas) if (f.tipo !== 'IC' && cuenta(f.etiqueta)) por[f.rs] = (por[f.rs] || 0) + f.cargo;
  const ajuste = {};
  for (const b of bancoResumen) {
    const x = Math.round((por[b.rs] || 0) * 100) / 100;
    if (!x) continue;
    ajuste[b.rs] = { conta_mas: b.conta_mas, menos: x, queda: Math.round((b.conta_mas - x) * 100) / 100 };
    b.conta_mas = ajuste[b.rs].queda;
  }
  for (const rs of Object.keys(por)) if (!ajuste[rs] && Math.abs(por[rs]) > 0.005) ajuste[rs] = { conta_mas: null, menos: por[rs], queda: null, aviso: 'sin hoja Banco' };
  return ajuste;
}

module.exports = { desdeSheet1, etiquetas, ajustarConta, NUEVAS };
