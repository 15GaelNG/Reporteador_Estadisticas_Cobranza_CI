#!/usr/bin/env node
/**
 * Cuadre de la póliza IC con Contabilidad, por empresa, cuenta y razón (src/core/CuadreIc.js · docs/cuadre-ic.md).
 *
 *   node tools/cuadre-ic/calcular.cjs AAAA-MM --carpeta "<carpeta del mes>" [--comer "<carpeta>"] [--erp "<carpeta>"] [--subir]
 *
 * --carpeta  la del mes en «01. Estadisticas» (solo se lee): trae la subcarpeta «Conceptos pólizas …» de Contabilidad y,
 *            si no se dan --comer o --erp, también los COMER («01. CIB COMER_.xlsx») y los ERP («01.- CIB ERP.xlsx»).
 * --comer    carpeta con los COMER. Si un COMER ya trae la hoja Resultado (Macro COMER), se usa; si no, se le corre la macro.
 * --erp      carpeta con los ERP crudos (hoja Sheet1). Se les corre la macro del ERP con el COMER de su empresa.
 * --subir    publica CUADRE_IC_<mes>.json en «30 Oro/cortes» del ambiente de PRUEBAS; nunca en otro lado.
 *
 * Deja CUADRE_IC_<mes>.json en la copia local de artefactos. No lleva nombres de clientes ni folios: cuentas, sumas y conteos.
 * Ligas a mano (cuando lo automático no alcanza): reporteador-datos/config/cuadre-ic.json › ligas › EMP › «nombre|hoja» › { erp, comer }.
 */
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const { lectorLocal } = require('../job/fuentes.cjs');
const { cuentasEua } = require('../macro/config-local.cjs');

const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'job', 'config.json'), 'utf8'));
const DATOS = process.env.REPORTEADOR_DATOS || path.join(__dirname, '..', '..', '..', 'reporteador-datos');
const EMPRESAS = ['CIB', 'FRO', 'GPH', 'IID', 'IPQ', 'MPS', 'PHC', 'VME'];
const exacto = (n) => new RegExp('^' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');

function manuales() {
  try { return JSON.parse(fs.readFileSync(path.join(DATOS, 'config', 'cuadre-ic.json'), 'utf8')).ligas || {}; } catch (e) { return {}; }
}

/**
 * Archivos de una carpeta que Extrae reconoce como `tipo` de la empresa `rs`. Si no hay, también «CIB_ERP_NOV_ACT.xlsx»:
 * la empresa al principio y el tipo enseguida.
 */
function buscar(N, dir, tipo, rs) {
  if (!dir || !fs.existsSync(dir)) return [];
  const xlsx = fs.readdirSync(dir).filter((f) => !f.startsWith('~$') && /\.xlsx$/i.test(f));
  const por = xlsx.filter((f) => { const t = N.Extrae.tipoDeArchivo(f); return t && t.tipo === tipo && t.rs === rs; });
  const otro = new RegExp('^' + rs + '[ _.-]+' + tipo + '(?:[ _.-]|\\.xlsx$)', 'i');
  return (por.length ? por : xlsx.filter((f) => otro.test(f))).map((f) => path.join(dir, f));
}

function conceptosDe(N, carpeta, rs) {
  const sub = fs.readdirSync(carpeta).find((f) => /^Conceptos p.lizas/i.test(f) && fs.statSync(path.join(carpeta, f)).isDirectory());
  const dir = sub ? path.join(carpeta, sub) : carpeta;
  const f = fs.readdirSync(dir).filter((x) => !x.startsWith('~$') && new RegExp('^' + rs + '\\s+Conceptos p.lizas.*\\.xlsx$', 'i').test(x));
  if (f.length > 1) throw new Error(rs + ': hay ' + f.length + ' archivos de Conceptos pólizas en ' + dir);
  if (!f.length) return null;
  const archivo = path.join(dir, f[0]), L = lectorLocal(archivo);
  try {
    const R = N.Xlsx.hoja(L, /^RESUMEN$/i, { filas: 300, cols: 8, formulas: true });
    if (!R) throw new Error(f[0] + ': no trae la hoja RESUMEN');
    const nombres = new Set(R.hojas), cache = {};
    const hoja = (n) => {
      if (!nombres.has(n)) return null;
      if (!(n in cache)) { const h = N.Xlsx.hoja(L, exacto(n), { filas: 1500, cols: 20, formulas: true }); cache[n] = { valores: h.valores, formulas: h.formulas }; }
      return cache[n];
    };
    return { archivo: f[0], cuentas: N.CuadreIc.conceptos(R, hoja, rs) };
  } finally { L.cerrar(); }
}

/** Hoja Resultado del COMER de la empresa: la que dejó Macro COMER o, si el archivo es crudo, la que da la macro aquí. */
function comerDe(N, dir, rs, mes) {
  const lista = buscar(N, dir, 'comer', rs);
  for (const archivo of lista) {
    const L = lectorLocal(archivo);
    try { const h = N.Xlsx.hoja(L, /^Resultado$/i, { filas: Infinity, cols: 30 }); if (h) return { archivo: path.basename(archivo), valores: h.valores, macro: 'ya traía Resultado' }; } finally { L.cerrar(); }
  }
  for (const archivo of lista) {
    const L = lectorLocal(archivo);
    try {
      const h = N.Xlsx.hoja(L, /^Hoja ?1$/i, { filas: Infinity, cols: 80 });
      if (!h) continue;
      const res = N.MacroComer.editado(h.valores, { mes, rs, cuentasEua: cuentasEua() });
      return { archivo: path.basename(archivo), valores: [res.encabezado].concat(res.filas), macro: 'se le corrió Macro COMER' };
    } finally { L.cerrar(); }
  }
  return null;
}

function erpDe(N, dir, rs, comer) {
  const lista = buscar(N, dir, 'erp', rs);
  if (lista.length > 1) throw new Error(rs + ': hay ' + lista.length + ' ERP en ' + dir);
  if (!lista.length) return null;
  const L = lectorLocal(lista[0]);
  try {
    const h = N.Xlsx.hoja(L, /^Sheet1$/i, { filas: Infinity, cols: 60 }) || N.Xlsx.hoja(L, /./, { filas: Infinity, cols: 60 });
    if (!h || !h.valores.length || h.valores[0].map(String).indexOf('NumPoliza') < 0) throw new Error(path.basename(lista[0]) + ': no encontré la hoja con las pólizas (Sheet1)');
    const folios = comer ? N.Macro.foliosComer(N.Extrae.comer(comer.valores, rs), rs) : null;
    const res = N.Macro.hoja1(h.valores, rs, { comer: folios });
    const iP = h.valores[0].map(String).indexOf('Proyecto'), proyectos = {};
    for (let i = 1; i < h.valores.length; i++) { const p = String((h.valores[i] || [])[iP] == null ? '' : h.valores[i][iP]).trim(); if (p) proyectos[p] = 1; }
    return { archivo: path.basename(lista[0]), filas: res.filas, proyectos, lineas: h.valores.length - 1 };
  } finally { L.cerrar(); }
}

function calcular(mes, o) {
  const N = nucleo(), man = manuales(), empresas = [], fuentes = {};
  for (const rs of EMPRESAS) {
    const c = conceptosDe(N, o.carpeta, rs);
    if (!c) { empresas.push({ rs, falta: 'Conceptos pólizas de Contabilidad' }); continue; }
    const comer = comerDe(N, o.comer || o.carpeta, rs, mes);
    if (!comer) { empresas.push({ rs, falta: 'COMER' }); continue; }
    const erp = N.CuadreIc.SIN_ERP[rs] ? null : erpDe(N, o.erp || o.carpeta, rs, comer);
    if (!N.CuadreIc.SIN_ERP[rs] && !erp) { empresas.push({ rs, falta: 'ERP' }); continue; }
    const r = N.CuadreIc.empresa(rs, c.cuentas, erp && erp.filas, comer.valores, { proyectosErp: erp && erp.proyectos, manuales: man[rs] });
    empresas.push(N.CuadreIc.redondear(r));
    fuentes[rs] = { conceptos: c.archivo, comer: comer.archivo + ' (' + comer.macro + ')', erp: erp ? erp.archivo : null };
  }
  return { mes, generado: new Date().toISOString(), razones: N.CuadreIc.RAZONES.map((x) => ({ id: x.id, nombre: x.nombre })), fuentes, empresas };
}

async function subir(archivo) {
  const { cliente } = require('../job/google.cjs');
  const L = cliente('lectura'), oro = await L.info(CONF.sistema.oro, 'id,name,parents'), raiz = await L.info(oro.parents[0], 'id,name');
  if (raiz.name !== CONF.sistema.nombre_raiz || !/PRUEBAS/.test(raiz.name)) throw new Error('El destino no cuelga de «Reporteador Estadísticas PRUEBAS»; no subo nada.');
  const cortes = (await L.hijos(oro.id)).find((f) => f.name === CONF.sistema.carpeta_cortes);
  const ya = Object.fromEntries((await L.hijos(cortes.id)).map((f) => [f.name, f])), E = cliente('escritura'), nombre = path.basename(archivo);
  await E.subir({ id: ya[nombre] && ya[nombre].id, nombre, padre: cortes.id, mime: 'application/json', datos: fs.readFileSync(archivo) });
  console.log('subido a PRUEBAS:', nombre);
}

if (require.main === module) {
  const a = process.argv.slice(2), op = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const mes = a.find((x) => /^\d{4}-\d{2}$/.test(x)), carpeta = op('--carpeta');
  if (!mes || !carpeta || !fs.existsSync(carpeta)) { console.error('uso: node tools/cuadre-ic/calcular.cjs AAAA-MM --carpeta "<carpeta del mes>" [--comer "<carpeta>"] [--erp "<carpeta>"] [--subir]'); process.exit(2); }
  const t0 = Date.now(), A = calcular(mes, { carpeta, comer: op('--comer'), erp: op('--erp') });
  const m = (x) => (x || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const e of A.empresas) {
    if (e.falta) { console.log(e.rs.padEnd(4), 'falta', e.falta); continue; }
    if (e.noAplica) { console.log(e.rs.padEnd(4), 'no aplica ·', e.noAplica); continue; }
    const cuadran = e.grupos.filter((g) => Math.abs(g.dif) < 0.005).length;
    console.log(e.rs.padEnd(4), 'IC', m(e.total.ic).padStart(16), '· diferencia', m(e.total.dif).padStart(14), '·', cuadran + '/' + e.grupos.length, 'grupos cuadran', '· sin cuenta de Contabilidad', m(e.sinCuenta.dif));
    e.avisos.forEach((x) => console.log('     aviso', x));
    // --detalle: los grupos que no cuadran, con sus causas
    if (a.includes('--detalle')) e.grupos.concat([Object.assign({ cuentas: [{ nombre: '(sin cuenta de Contabilidad)' }] }, e.sinCuenta)]).filter((g) => Math.abs(g.dif) >= 0.005).forEach((g) => {
      const c = g.causas || {};
      console.log('     ', g.cuentas.map((x) => x.nombre).join(' + ').slice(0, 60).padEnd(60), m(g.dif).padStart(14), c.faltantes === undefined ? '' : '| faltantes ' + m(c.faltantes) + ' · presentes ' + m(c.presentes) + ' · otras ' + m(c.otras) + ' · distinto ' + c.distinto.n + '/' + m(c.distinto.monto) + ' · COMER sin IC ' + c.comerSinIc.n + '/' + m(c.comerSinIc.monto) + ' · sin ERP ' + m(c.sinErp.aplicado));
    });
  }
  const salida = path.join(CONF.artefactos_local, 'CUADRE_IC_' + mes + '.json');
  fs.writeFileSync(salida, JSON.stringify(A));
  console.log('→', salida, '·', ((Date.now() - t0) / 1000).toFixed(1), 's');
  if (a.includes('--subir')) subir(salida).catch((e) => { console.error('FALLÓ la subida:', e.message || e); process.exit(1); });
}
module.exports = { calcular };
