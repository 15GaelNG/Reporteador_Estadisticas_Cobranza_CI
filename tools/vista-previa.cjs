/**
 * Vista previa local, sin Apps Script: arma Index.html resolviendo los include() como el
 * servidor y le pone un "servidor" (window.VistaPrevia) que responde con los meses reales de
 * test/fixtures, calculados con el MISMO núcleo. Sirve para revisar diseño y cifras antes de subir.
 *
 *   npm run vista-previa   → tools/salida/index.html (lleva datos reales: no se comparte ni va al repo)
 *
 * Qué NO prueba: la ingesta en Drive, la cola ni los permisos (eso solo corre en Google).
 */
const fs = require('fs');
const path = require('path');
const { nucleo, tablasDelMes, mesesDisponibles, RAIZ } = require('../test/cargar.cjs');

const SALIDA = path.join(__dirname, 'salida');
const SRC = path.join(RAIZ, 'src');
const N = nucleo();

function resolver(nombre, pila = []) {
  if (pila.includes(nombre)) throw new Error('include circular: ' + pila.concat(nombre).join(' → '));
  const texto = fs.readFileSync(path.join(SRC, nombre + '.html'), 'utf8');
  return texto.replace(/<\?!= include_?\('([^']+)'\); \?>/g, (_, n) => resolver(n, pila.concat(nombre)));
}

/**
 * Datos de la vista previa. Si el job ya dejó artefactos locales (tools/job/config.json ›
 * artefactos_local) se usan TAL CUAL, los mismos que lee el tablero en Google (todos los meses).
 * Si no, se calculan de test/fixtures con el mismo cálculo del job.
 */
function armarModelo() {
  const conf = JSON.parse(fs.readFileSync(path.join(__dirname, 'job', 'config.json'), 'utf8'));
  const dir = process.env.SIN_ARTEFACTOS ? '' : conf.artefactos_local;
  if (dir && fs.existsSync(path.join(dir, 'INICIO.json'))) return deArtefactos(dir);
  const Calcular = require('./job/calcular.cjs');
  const meses = mesesDisponibles().map((mes) => {
    const fecha = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5)), 3, 10, 30).toISOString();
    return Calcular.mes(N, mes, tablasDelMes(mes), Calcular.configDe(N, {}, mes), { fecha, archivos: [] });
  });
  const inicio = Calcular.inicio(N, meses, {}, { generado: new Date().toISOString(), huellas: {}, errores: [] });
  const porCorte = {}, detalle = {};
  meses.forEach((r) => { porCorte[r.vivo.corte.id] = r.vivo; detalle[r.vivo.corte.id] = r.detalle.grupos; });
  return conFoto({ inicio, porCorte, detalle });
}

function deArtefactos(dir) {
  const zlib = require('zlib');
  const inicio = JSON.parse(fs.readFileSync(path.join(dir, 'INICIO.json'), 'utf8'));
  const porCorte = {}, detalle = {};
  for (const c of inicio.cortes) {
    porCorte[c.id] = JSON.parse(fs.readFileSync(path.join(dir, c.id + '.json'), 'utf8'));
    const d = path.join(dir, 'DETALLE_' + c.mes + '.json.gz');
    if (fs.existsSync(d)) detalle[c.id] = JSON.parse(zlib.gunzipSync(fs.readFileSync(d)).toString('utf8')).grupos;
  }
  return conFoto({ inicio, porCorte, detalle });
}

/** Una foto de ejemplo del mes más reciente (así se ve la línea de tiempo y la comparación). */
function conFoto(m) {
  const vivos = m.inicio.cortes.slice().sort((a, b) => b.mes.localeCompare(a.mes));
  const ultimo = vivos[0];
  if (ultimo) {
    const foto = Object.assign({}, ultimo, { id: 'FOTO_' + ultimo.mes + '_vista-previa', tipo: 'foto', por: 'vista previa', nota: 'Foto de ejemplo (vista previa local)', fecha: new Date(new Date(ultimo.fecha).getTime() + 864e5).toISOString() });
    m.porCorte[foto.id] = Object.assign({}, m.porCorte[ultimo.id], { corte: foto });
    m.detalle[foto.id] = m.detalle[ultimo.id];
    m.inicio.cortes = m.inicio.cortes.concat([foto]);
  }
  m.inicio.cortes.sort((a, b) => (b.mes + b.fecha).localeCompare(a.mes + a.fecha));
  m.inicio.job = { generado: m.inicio.generado, latido: new Date().toISOString(), errores: m.inicio.errores || [] };
  return m;
}

/** Ingresos desde el banco: el último BANCOS_* local, con los depósitos más grandes de cada cuenta. */
function deBancos() {
  const dir = JSON.parse(fs.readFileSync(path.join(__dirname, 'job', 'config.json'), 'utf8')).artefactos_local;
  const ns = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^BANCOS_\d{4}-\d{2}\.json$/.test(n)).sort() : [];
  if (!ns.length) return {};
  const datos = JSON.parse(fs.readFileSync(path.join(dir, ns[ns.length - 1]), 'utf8'));
  const d = JSON.parse(require('zlib').gunzipSync(fs.readFileSync(path.join(dir, 'BANCOS_DETALLE_' + datos.mes + '.json.gz'))).toString('utf8'));
  return { bancos: { meses: [datos.mes], datos }, bancosDetalle: Object.fromEntries(Object.entries(d.grupos).map(([k, f]) => [k, { cols: d.cols, filas: f.slice(0, 60), total: f.length }])) };
}

/** Cuadre de la IC con Contabilidad: todos los CUADRE_IC_* locales (tools/cuadre-ic/calcular.cjs). */
function deCuadreIc() {
  const dir = JSON.parse(fs.readFileSync(path.join(__dirname, 'job', 'config.json'), 'utf8')).artefactos_local;
  const ns = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^CUADRE_IC_\d{4}-\d{2}\.json$/.test(n)).sort() : [];
  const porMes = Object.fromEntries(ns.map((n) => [n.slice(10, 17), JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))]));
  return { cuadreIc: porMes };
}

/** El mismo contrato que src/servidor/Api.js, respondido desde memoria. */
function servidorFalso(modelo) {
  // la vista previa entra como admin: todos los permisos del catálogo (src/servidor/Permisos.js), como los manda apiInicio
  const catalogo = require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'servidor', 'Permisos.js'), 'utf8') + ';Permisos.CATALOGO');
  const admin = { usuario: { correo: 'vista.previa@local', rol: 'admin' }, permisos: Object.keys(catalogo), vistas: null, empresas: '*', admin: true };
  const datos = { inicio: Object.assign({}, modelo.inicio, admin), porCorte: modelo.porCorte, detalle: modelo.detalle };
  Object.assign(datos, deBancos(), deCuadreIc());
  return '<script>\n' +
    'window.__DATOS_VISTA_PREVIA__ = ' + JSON.stringify(datos).replace(/</g, '\\u003c') + ';\n' +
    'window.VistaPrevia = (function () {\n' +
    '  const D = window.__DATOS_VISTA_PREVIA__;\n' +
    '  const copia = (x) => JSON.parse(JSON.stringify(x));\n' +
    '  window.__COB__ = {};\n' +
    '  const cob = (nombre) => window.__COB__[nombre] != null ? Promise.resolve(window.__COB__[nombre]) : new Promise((ok, mal) => {\n' +
    '    const s = document.createElement("script"); s.src = "cob/" + nombre + ".js";\n' +
    '    s.onload = () => ok(window.__COB__[nombre]); s.onerror = () => mal(new Error("Sin datos de Cobranza en la vista previa: corre tools/cobranza/cargar.py"));\n' +
    '    document.head.appendChild(s);\n' +
    '  });\n' +
    '  return {\n' +
    '    apiInicio: () => copia(D.inicio),\n' +
    '    apiCorte: (id) => { if (!D.porCorte[id]) throw new Error("No existe el corte " + id); return copia(D.porCorte[id]); },\n' +
    '    apiDetalle: (f) => { const g = (D.detalle[f.corte || ("VIVO_" + f.mes)] || {})[(f.rs || "TODAS") + "|" + (f.producto || "TODOS") + "|" + f.renglon] || { total: 0, filas: [] }; return copia(g); },\n' +
    '    apiTomarFoto: () => { throw new Error("En la vista previa no se toman fotos (solo en Google)."); },\n' +
    // Cobranza: los .b64 de tools/cobranza/config.json › salida, cada uno como <script> junto a la página
    // (file:// no deja usar fetch); se cargan solo cuando se piden, como en Google
    '    apiCobranza: () => cob("COB_INDICE"),\n' +
    '    apiCobranzaPedazo: (n) => cob("COB_LOTE-" + String(n).padStart(2, "0")),\n' +
    '    apiCobranzaDif: () => cob("COB_DIF"),\n' +
    '    apiCobranzaSinId: () => cob("COB_SINID"),\n' +
    '    apiCobranzaMes: () => cob("COB_MES"),\n' +
    '    apiConceptos: () => cob("COB_CONCEPTOS").catch(() => ""),\n' +
    '    apiBancos: () => { const b = D.bancos; return b ? copia(b) : null; },\n' +
    '    apiBancosDetalle: (mes, cuenta) => copia((D.bancosDetalle || {})[cuenta] || { cols: [], filas: [], total: 0 }),\n' +
    '    apiCuadreIc: (mes) => { const m = Object.keys(D.cuadreIc || {}).sort(); if (!m.length) return null; const k = m.includes(mes) ? mes : m[m.length - 1]; return copia({ meses: m, datos: D.cuadreIc[k] }); },\n' +
    '  };\n' +
    '})();\n</script>\n';
}

/** Copia los COB_*.b64 como scripts (tools/salida/cob/*.js) para la vista previa. */
function copiarCobranza() {
  const conf = path.join(__dirname, 'cobranza', 'config.json');
  const dir = path.join(SALIDA, 'cob');
  fs.rmSync(dir, { recursive: true, force: true });
  if (!fs.existsSync(conf)) return;
  const salida = JSON.parse(fs.readFileSync(conf, 'utf8')).salida;
  if (!salida || !fs.existsSync(salida)) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const n of fs.readdirSync(salida).filter((x) => /^COB_.*\.b64$/.test(x))) {
    const nombre = n.replace(/\.b64$/, '');
    fs.writeFileSync(path.join(dir, nombre + '.js'), 'window.__COB__[' + JSON.stringify(nombre) + ']=' + JSON.stringify(fs.readFileSync(path.join(salida, n), 'ascii').trim()) + ';');
  }
}

function construir() {
  let html = resolver('html/Index').replace('<?!= arranque ?>', 'null');
  const modelo = armarModelo();
  html = html.replace('<script>\n// GENERADO por tools/construir-nucleo.cjs', servidorFalso(modelo) + '<script>\n// GENERADO por tools/construir-nucleo.cjs');
  if (!html.includes('window.VistaPrevia')) throw new Error('No encontré nucleo.html en la página (¿corriste npm run construir?)');
  fs.mkdirSync(SALIDA, { recursive: true });
  const destino = path.join(SALIDA, 'index.html');
  fs.writeFileSync(destino, html, 'utf8');
  copiarCobranza();
  return { destino, cortes: modelo.inicio.cortes.length, kb: Math.round(Buffer.byteLength(html) / 1024) };
}

if (require.main === module) {
  const r = construir();
  console.log('Vista previa: ' + r.destino + ' (' + r.cortes + ' cortes, ' + r.kb + ' KB)');
}
module.exports = { construir, resolver };
