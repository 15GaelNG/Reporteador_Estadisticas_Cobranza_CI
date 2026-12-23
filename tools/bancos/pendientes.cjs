/**
 * Pagos pendientes de aplicar del mes: lo que el ERP trae como «Encontrados» o «No especificado» (el dinero entró al banco y
 * todavía no se le aplicó a un cliente), con la propuesta de a qué producto es. Sale de propuestas-unidas-AAAA-MM.csv
 * (tools/encontrados/unir-propuestas.py), el mismo archivo de «Sin identificar».
 * Si ya se aplicaron después, lo dice aplicados-AAAA-MM.csv (estado al día: aplicado, pendiente, cancelado o sin dato, y de
 * qué fuente y corte sale), cruzado por empresa + póliza + monto. Si no hay ese archivo, se usa la marca `ya_en_neodata`.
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
const llave = (r) => [String(r.empresa || '').trim(), String(r.poliza || '').trim(), cent(r.monto)].join('|');

/**
 * { porRs: { rs: { producto: { n, monto, ya, siguen, cancelado, sinDato, confianza:{alta,media,baja}, reubicacion } } },
 *   estadoDe: 'aplicados' | 'ya_en_neodata', cortes: { fuente: pagos }, sinCruce } — cada grupo es [n, monto].
 * Montos en centavos. null si el mes no tiene archivo de propuestas.
 */
function leer(dir, mes) {
  const f = dir && path.join(dir, 'propuestas-unidas-' + mes + '.csv');
  if (!f || !fs.existsSync(f)) return null;
  const a = path.join(dir, 'aplicados-' + mes + '.csv');
  return resumir(csv(fs.readFileSync(f, 'utf8')), fs.existsSync(a) ? csv(fs.readFileSync(a, 'utf8')) : null);
}
function resumir(renglones, aplicados) {
  const porRs = {}, par = () => [0, 0], mas = (x, m) => { x[0]++; x[1] += m; };
  const al = aplicados && new Map(aplicados.map((r) => [llave(r), r])), cortes = {};
  let sinCruce = 0;
  const grupo = (r) => {
    const x = al && al.get(llave(r)), g = x && DE_APLICADOS[String(x.estado || '').trim().toLowerCase()];
    if (x) { const k = String(x.fuente || '').trim() || '?'; cortes[k] = (cortes[k] || 0) + 1; }
    if (g) return g;
    if (al) sinCruce++;
    return estado(r.ya_en_neodata);
  };
  for (const r of renglones) {
    const rs = String(r.empresa || '').trim() || '?', p = String(r.producto || '').trim().toUpperCase() || 'POR CLASIFICAR', m = cent(r.monto);
    const g = ((porRs[rs] = porRs[rs] || {})[p] = porRs[rs][p] || { n: 0, monto: 0, ya: par(), siguen: par(), cancelado: par(), sinDato: par(), confianza: Object.fromEntries(CONFIANZA.map((k) => [k, par()])), reubicacion: par() });
    g.n++; g.monto += m;
    mas(g[grupo(r)], m);
    const k = String(r.confianza || '').trim().toLowerCase(); if (g.confianza[k]) mas(g.confianza[k], m);
    if (/^reubicaci/i.test(String(r.traspaso || '').trim())) mas(g.reubicacion, m);
  }
  return { porRs, estadoDe: al ? 'aplicados' : 'ya_en_neodata', cortes, sinCruce };
}

module.exports = { leer, resumir, csv, estado };
