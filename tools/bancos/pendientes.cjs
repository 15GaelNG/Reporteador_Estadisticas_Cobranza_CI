/**
 * Pagos pendientes de aplicar del mes: lo que el ERP trae como «Encontrados» o «No especificado» (el dinero entró al banco y
 * todavía no se le aplicó a un cliente), con la propuesta de a qué producto es. Sale de propuestas-unidas-AAAA-MM.csv
 * (tools/encontrados/unir-propuestas.py), el mismo archivo de «Sin identificar».
 * Si ya se aplicaron, lo dice aplicados-AAAA-MM.csv (estado al día: aplicado, pendiente, cancelado o sin dato, con su fecha de
 * aplicación y de qué fuente y corte sale), cruzado por empresa + póliza + monto. Si no hay ese archivo, se usa la marca `ya_en_neodata`.
 * Encima va aplicados-traspasos-AAAA-MM.csv (tools/bancos/aplicados-traspasos.cjs): los que Administración traspasó a otra empresa
 * se buscan en el COMER de la empresa que los recibió, porque en el de la empresa donde entraron nunca se van a aplicar.
 * Corte del mes (lo que quedó al cierre), regla de docs/reglas-de-negocio.md: un pago está aplicado solo cuando el COMER (los pagos
 * de Neodata) lo trae aplicado; que esté en el ERP no basta. Memorial y el agua no pasan por el COMER: Memorial se ve en su sistema y
 * el agua queda sin dato. Con la fecha de aplicación: hasta el último día del mes = aplicado en el mes; después = quedó al cierre y
 * se aplicó después; pendiente = quedó al cierre y sigue; cancelado; sin dato (o aplicado sin fecha).
 * Faltantes de la lista (pendientes-erp-AAAA-MM.csv, del mismo aplicados-erp.cjs): depósitos que la Macro dio por aplicados
 * porque su folio ya estaba en el COMER, pero que al cierre seguían en 2150 y Neodata aplicó después del mes (o nunca). Se suman
 * como llegaron sin aplicar y quedaron al cierre. Los de cuentas en dólares no se suman (como en la Macro): van aparte en `extra.usd`.
 * Aparte va el dinero que Contabilidad registró «por identificar» con pólizas I (por-identificar-erp-AAAA-MM.csv): por empresa y
 * subcuenta de 2150, lo que seguía al cierre y qué dicen hoy de él los libros de Administración. No se suma a los pendientes.
 * Solo sumas y conteos por empresa × producto propuesto: nada de pólizas, lotes ni clientes.
 */
const fs = require('fs');
const path = require('path');

/** CSV con comillas (RFC 4180): renglones como objetos por encabezado. */
function csv(t) {
  const filas = [];
  let f = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { f.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; f.push(c); filas.push(f); f = []; c = ''; }
    else c += ch;
  }
  if (c !== '' || f.length) { f.push(c); filas.push(f); }
  const enc = (filas.shift() || []).map((x) => x.replace(/^\uFEFF/, '').trim());
  return filas.filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(enc.map((k, i) => [k, r[i] == null ? '' : r[i]])));
}

const cent = (v) => Math.round(Number(String(v || '0').replace(/[$,\s]/g, '')) * 100) || 0;
/** ya_en_neodata: «sí» = ya se aplicó después; «no» = sigue sin aplicar; «no aplica…» = Neodata no lo aplica (Memorial, agua). */
const estado = (v) => { const x = String(v || '').trim().toLowerCase(); return /^s[ií]/.test(x) ? 'ya' : x === 'no' ? 'siguen' : 'sinDato'; };
/** estado de aplicados-AAAA-MM.csv → el grupo donde cuenta */
const DE_APLICADOS = { aplicado: 'ya', pendiente: 'siguen', cancelado: 'cancelado', 'sin dato': 'sinDato' };
const CONFIANZA = ['alta', 'media', 'baja'];
/** grupos del corte del mes: los cuatro primeros suman lo que llegó; despues + siguen = quedaron */
const CIERRE = ['aplicado', 'cancelado', 'sinDato', 'quedaron', 'despues', 'siguen'];
const llave = (r) => [String(r.empresa || '').trim(), String(r.poliza || '').trim(), cent(r.monto)].join('|');

/**
 * { porRs: { rs: { producto: { n, monto, ya, siguen, cancelado, sinDato, confianza:{alta,media,baja}, reubicacion } } },
 *   estadoDe: 'aplicados' | 'ya_en_neodata', cortes: { fuente: pagos }, sinCruce } — cada grupo es [n, monto].
 * Montos en centavos. null si el mes no tiene archivo de propuestas.
 */
function leer(dir, mes) {
  const f = dir && path.join(dir, 'propuestas-unidas-' + mes + '.csv');
  if (!f || !fs.existsSync(f)) return null;
  const a = path.join(dir, 'aplicados-' + mes + '.csv'), tr = path.join(dir, 'aplicados-traspasos-' + mes + '.csv'), x = path.join(dir, 'pendientes-erp-' + mes + '.csv'), pi = path.join(dir, 'por-identificar-erp-' + mes + '.csv');
  const leerSi = (x) => (fs.existsSync(x) ? csv(fs.readFileSync(x, 'utf8')) : null);
  const ap = leerSi(a), at = ap && leerSi(tr);
  // los traspasados van después: en el mapa por llave pisan lo que decía el COMER de la empresa donde entró el dinero
  return resumir(csv(fs.readFileSync(f, 'utf8')), at ? ap.concat(at) : ap, leerSi(x), leerSi(pi), mes);
}
/** mes 'AAAA-MM': sin él (o sin aplicados) no hay corte del mes. */
function resumir(renglones, aplicados, faltantes, porIdent, mes) {
  const porRs = {}, par = () => [0, 0], mas = (x, m) => { x[0]++; x[1] += m; };
  const al = aplicados && new Map(aplicados.map((r) => [llave(r), r])), cortes = {};
  const hayCierre = !!(al && /^\d{4}-\d{2}$/.test(mes || ''));
  let sinFecha = 0;
  // corte del mes: aplicado solo si el COMER (o Memorial, en su sistema) lo aplicó a más tardar el último día del mes
  const cierre = (r) => {
    const x = al.get(llave(r)), e = x ? String(x.estado || '').trim().toLowerCase() : '', f = x ? String(x.fecha_aplicacion || '').trim().slice(0, 10) : '';
    if (e === 'cancelado') return ['cancelado'];
    if (e === 'pendiente') return ['quedaron', 'siguen'];
    if (e === 'aplicado' && f) return f.slice(0, 7) <= mes ? ['aplicado'] : ['quedaron', 'despues'];
    if (e === 'aplicado') sinFecha++;
    return ['sinDato'];
  };
  let sinCruce = 0;
  const grupo = (r) => {
    const x = al && al.get(llave(r)), g = x && DE_APLICADOS[String(x.estado || '').trim().toLowerCase()];
    if (x) { const k = String(x.fuente || '').trim() || '?'; cortes[k] = (cortes[k] || 0) + 1; }
    if (g) return g;
    if (al) sinCruce++;
    return estado(r.ya_en_neodata);
  };
  const celda = (rs, p) => ((porRs[rs] = porRs[rs] || {})[p] = porRs[rs][p] || Object.assign({ n: 0, monto: 0, ya: par(), siguen: par(), cancelado: par(), sinDato: par(), confianza: Object.fromEntries(CONFIANZA.map((k) => [k, par()])), reubicacion: par() },
    hayCierre ? { cierre: Object.fromEntries(CIERRE.map((k) => [k, par()])) } : {}));
  for (const r of renglones) {
    const rs = String(r.empresa || '').trim() || '?', p = String(r.producto || '').trim().toUpperCase() || 'POR CLASIFICAR', m = cent(r.monto);
    const g = celda(rs, p);
    g.n++; g.monto += m;
    const neo = grupo(r);
    mas(g[neo], m);
    if (hayCierre) cierre(r).forEach((k) => mas(g.cierre[k], m));
    const k = String(r.confianza || '').trim().toLowerCase(); if (g.confianza[k]) mas(g.confianza[k], m);
    if (/^reubicaci/i.test(String(r.traspaso || '').trim())) mas(g.reubicacion, m);
  }
  // faltantes de la lista: al cierre seguían en 2150 y el COMER los aplicó después del mes (o nunca). Los de dólares, aparte.
  const extra = faltantes ? { n: 0, monto: 0, usd: par() } : null;
  for (const r of faltantes || []) {
    const m = cent(r.monto);
    if (String(r.moneda || '').trim().toUpperCase() === 'USD') { mas(extra.usd, m); continue; }
    const rs = String(r.empresa || '').trim() || '?', p = String(r.producto || '').trim().toUpperCase() || 'POR CLASIFICAR', g = celda(rs, p);
    const ya = String(r.neodata || '').trim().toLowerCase() === 'aplicado';
    g.n++; g.monto += m; extra.n++; extra.monto += m;
    mas(g[ya ? 'ya' : 'siguen'], m);
    if (hayCierre) { mas(g.cierre.quedaron, m); mas(g.cierre[ya ? 'despues' : 'siguen'], m); }
    mas(g.confianza[ya ? 'alta' : 'media'], m);
    const k = String(r.fuente || '').trim();
    if (k && al) cortes[k] = (cortes[k] || 0) + 1;
  }
  return { porRs, estadoDe: al ? 'aplicados' : 'ya_en_neodata', cortes, sinCruce, cierre: hayCierre ? { regla: 'comer', mes, sinFecha } : null, extra, porIdentificar: porIdentificar(porIdent) };
}
/** Dinero «por identificar» de las pólizas I: { porRs: { EMP: { subcuenta: { n, monto, sigue, libro: { lote, ic, sinDato, noCaso } } } }, usd, libros, corte }. */
const LIBRO = { lote: 'lote', ic: 'ic', 'sin dato': 'sinDato', 'no casó': 'noCaso' };
function porIdentificar(filas) {
  if (!filas) return null;
  const porRs = {}, usd = [0, 0], par = () => [0, 0], mas = (x, m) => { x[0]++; x[1] += m; };
  let libros = '', corte = '';
  for (const r of filas) {
    const m = cent(r.monto);
    if (String(r.moneda || '').trim().toUpperCase() === 'USD') { mas(usd, m); continue; }
    const rs = String(r.empresa || '').trim() || '?', sub = String(r.subcuenta || '').trim();
    const g = ((porRs[rs] = porRs[rs] || {})[sub] = porRs[rs][sub] || { n: 0, monto: 0, sigue: par(), libro: Object.fromEntries(Object.values(LIBRO).map((k) => [k, par()])) });
    g.n++; g.monto += m;
    if (String(r.cierre || '').trim() !== 'sigue') continue;
    mas(g.sigue, m);
    const k = LIBRO[String(r.libro || '').trim()]; if (k) mas(g.libro[k], m);
    if (r.libros > libros) libros = String(r.libros); if (r.corte > corte) corte = String(r.corte);
  }
  return { porRs, usd, libros: libros || null, corte: corte || null };
}

module.exports = { leer, resumir, csv, estado, CIERRE };
