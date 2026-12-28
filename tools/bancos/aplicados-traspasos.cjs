#!/usr/bin/env node
/**
 * Pagos que llegaron sin aplicar y que Administración traspasó a otra empresa: se buscan en el COMER de la empresa que los
 * recibió, no en el de la empresa donde entró el dinero (ahí nunca se van a aplicar).
 *
 * Caso típico: un cliente deposita su mantenimiento en una cuenta de lotes de PHC; el libro de bancos lo marca «SALIDAS TI OTRAS
 * EMPRESAS», lo anota con el lote de mantenimiento (letra M) y dice que lo traspasó a GPH en tal fecha. El COMER de GPH lo trae
 * como un depósito del mismo monto, unos días después, aplicado a ese lote.
 *
 * Entra: propuestas-unidas-AAAA-MM.csv (la evidencia dice «traspasó a EMP el dd/mm») y aplicados-AAAA-MM.csv (solo se revisan los
 * que ahí no están aplicados ni cancelados). Busca en los pagos de Neodata de la empresa destino (`dl neo payments`,
 * config.json › bancos.neoPagos): mismo lote (el que anotó Administración o el propuesto), mismo monto del depósito, con fecha de
 * depósito desde el día que entró al banco y hasta 60 días después; sin cancelados. La fecha de aplicación es la primera de ese
 * depósito.
 *
 * Escribe aplicados-traspasos-AAAA-MM.csv junto a las propuestas, con las mismas columnas que aplicados-AAAA-MM.csv más el destino:
 * empresa, poliza, monto, estado (aplicado | pendiente), fecha_aplicacion, fuente («COMER de GPH (28-dic)»), destino.
 * tools/bancos/pendientes.cjs lo lee encima de aplicados-AAAA-MM.csv. Sin lotes, nombres ni descripciones.
 *   node tools/bancos/aplicados-traspasos.cjs 2026-11
 */
const fs = require('fs');
const path = require('path');
const { csv } = require('./pendientes.cjs');
const { lineas } = require('./clientes.cjs');

const EMPRESAS = ['CIB', 'FRO', 'GPH', 'IID', 'IPQ', 'MPS', 'MUL', 'PHC', 'VME'];
const RE_TRASPASO = new RegExp('traspas\\S*\\s+a\\s+(' + EMPRESAS.join('|') + ')\\b(?:\\s+el\\s+(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2,4}))?)?', 'i');
const RE_LOTE = /\b[A-Z0-9]{4,7}-[A-Z0-9Ñ]{2,7}-\d{1,4}[A-Z]?\b/g;
const cent = (v) => Math.round(Number(String(v || '0').replace(/[$,\s]/g, '')) * 100) || 0;
/** clave del lote sin espacios ni ceros a la izquierda: «AAAQRO-BBBM-015» → «AAAQRO-BBBM-15» */
const clave = (l) => String(l || '').toUpperCase().replace(/\s/g, '').replace(/-0*(\d+)/g, '-$1');
const lotesDe = (t) => (String(t || '').toUpperCase().match(RE_LOTE) || []).map(clave);
const masDias = (f, n) => new Date(Date.parse(f + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const diaCorto = (d) => (d ? Number(d.slice(8, 10)) + '-' + ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(d.slice(5, 7)) - 1] : '?');

/** Los pagos traspasados del mes: { empresa, poliza, monto (centavos), destino, desde, hasta, traspaso, lotes: Set }. */
function traspasados(propuestas, aplicados) {
  const al = new Map((aplicados || []).map((r) => [[r.empresa, r.poliza, cent(r.monto)].join('|'), String(r.estado || '').trim().toLowerCase()]));
  const out = [];
  for (const r of propuestas) {
    const m = RE_TRASPASO.exec(String(r.evidencia || '')), emp = String(r.empresa || '').trim();
    if (!m || m[1].toUpperCase() === emp) continue;
    const e = al.get([emp, r.poliza, cent(r.monto)].join('|'));
    if (e === 'aplicado' || e === 'cancelado') continue;
    const desde = String(r.fecha_banco || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) continue;
    let traspaso = '';
    if (m[2]) {
      const mes = Number(m[3]), anio = m[4] ? Number(m[4].length === 2 ? '20' + m[4] : m[4]) : Number(desde.slice(0, 4)) + (mes < Number(desde.slice(5, 7)) ? 1 : 0);
      traspaso = anio + '-' + String(mes).padStart(2, '0') + '-' + String(Number(m[2])).padStart(2, '0');
    }
    out.push({ empresa: emp, poliza: String(r.poliza || '').trim(), monto: cent(r.monto), destino: m[1].toUpperCase(), desde, hasta: masDias(desde, 60), traspaso,
      lotes: new Set(lotesDe(r.evidencia).concat(lotesDe(r.lote_propuesto))) });
  }
  return out;
}

/** Empresas de una carpeta de `dl neo payments` y día de la descarga (del nombre o de su manifiesto). */
function carpeta(d) {
  let emps = [], dia = (/^(\d{4}-\d{2}-\d{2})/.exec(path.basename(d)) || [])[1] || '';
  try {
    const m = JSON.parse(fs.readFileSync(path.join(d, 'manifiesto.json'), 'utf8')), u = m.ultima || {};
    emps = ((u.parametros || {}).company || []).map((x) => String(x).toUpperCase().replace(/^EMPRESA-/, ''));
    if (!dia) dia = String(u.fecha || '').slice(0, 10);
  } catch (e) { /* sin manifiesto: se lee entera */ }
  return { emps, dia };
}

/** Busca cada traspasado en los pagos de Neodata de su empresa destino → [{ ...t, estado, fecha_aplicacion, fuente }]. */
function buscar(lista, dirPagos) {
  const destinos = new Set(lista.map((t) => t.destino)), montos = new Set(lista.map((t) => t.monto));
  const hallados = new Map(), corte = {};
  for (const n of fs.readdirSync(dirPagos)) {
    const d = path.join(dirPagos, n), f = path.join(d, 'filas.jsonl');
    if (!fs.existsSync(f)) continue;
    const c = carpeta(d);
    if (c.emps.length && !c.emps.some((e) => destinos.has(e))) continue;
    for (const e of c.emps.length ? c.emps : [...destinos]) if (destinos.has(e) && c.dia > (corte[e] || '')) corte[e] = c.dia;
    for (const l of lineas(f)) {
      const me = /"empresa"\s*:\s*"(?:EMPRESA-)?([A-Z]{3})/.exec(l), mm = /"MontoTotalDeposito"\s*:\s*"?([\d.]+)/.exec(l);
      if (!me || !destinos.has(me[1]) || !mm || !montos.has(cent(mm[1]))) continue;
      const r = JSON.parse(l);
      if (/^s[ií]|^1$|^true$/i.test(String(r.Cancelado || '').trim())) continue;
      const dep = String(r.FechaDeposito || '').slice(0, 10), apl = String(r.FechaAplicacion || '').slice(0, 10);
      const lotes = new Set(lotesDe(r.Vivienda).concat(lotesDe(r.Contrato)));
      for (const t of lista) {
        if (t.destino !== me[1] || t.monto !== cent(r.MontoTotalDeposito) || dep < t.desde || dep > t.hasta || ![...t.lotes].some((x) => lotes.has(x))) continue;
        const k = t.empresa + '|' + t.poliza + '|' + t.monto, ya = hallados.get(k);
        // el depósito más cercano al día del traspaso (o al día que entró al banco); de ese, la primera aplicación
        const dist = Math.abs(Date.parse(dep) - Date.parse(t.traspaso || t.desde));
        if (!ya || dist < ya.dist || (dist === ya.dist && apl && (!ya.apl || apl < ya.apl))) hallados.set(k, { dist, apl });
      }
    }
  }
  return lista.map((t) => {
    const h = hallados.get(t.empresa + '|' + t.poliza + '|' + t.monto);
    return { empresa: t.empresa, poliza: t.poliza, monto: (t.monto / 100).toFixed(2), estado: h && h.apl ? 'aplicado' : 'pendiente', fecha_aplicacion: h ? h.apl : '',
      fuente: 'COMER de ' + t.destino + ' (' + diaCorto(corte[t.destino]) + ')', destino: t.destino };
  });
}

const COLS = ['empresa', 'poliza', 'monto', 'estado', 'fecha_aplicacion', 'fuente', 'destino'];
const celda = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));

if (require.main === module) {
  const mes = process.argv[2];
  if (!/^\d{4}-\d{2}$/.test(mes || '')) { console.error('Uso: node tools/bancos/aplicados-traspasos.cjs AAAA-MM'); process.exit(2); }
  const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'job', 'config.json'), 'utf8')).bancos || {};
  const dir = CONF.propuestas, fp = path.join(dir, 'propuestas-unidas-' + mes + '.csv'), fa = path.join(dir, 'aplicados-' + mes + '.csv');
  if (!fs.existsSync(fp)) { console.error('No hay ' + fp); process.exit(1); }
  if (!CONF.neoPagos || !fs.existsSync(CONF.neoPagos)) { console.error('Sin config.json › bancos.neoPagos (carpeta de dl neo payments)'); process.exit(1); }
  const lista = traspasados(csv(fs.readFileSync(fp, 'utf8')), fs.existsSync(fa) ? csv(fs.readFileSync(fa, 'utf8')) : null);
  const filas = lista.length ? buscar(lista, CONF.neoPagos) : [];
  const salida = path.join(dir, 'aplicados-traspasos-' + mes + '.csv');
  fs.writeFileSync(salida, [COLS.join(',')].concat(filas.map((r) => COLS.map((k) => celda(r[k])).join(','))).join('\n') + '\n');
  const cuenta = (e) => filas.filter((r) => r.estado === e).length;
  console.log('Traspasados a otra empresa: ' + filas.length + ' · aplicados en la empresa destino: ' + cuenta('aplicado') + ' · sin aplicar: ' + cuenta('pendiente'));
  filas.forEach((r) => console.log('  ' + r.empresa + ' → ' + r.destino + ' · $' + r.monto + ' · ' + r.estado + (r.fecha_aplicacion ? ' el ' + r.fecha_aplicacion : '') + ' · ' + r.fuente));
  console.log('→ ' + salida);
}

module.exports = { traspasados, buscar };
