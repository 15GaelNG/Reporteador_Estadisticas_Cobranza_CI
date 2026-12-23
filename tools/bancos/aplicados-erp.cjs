/**
 * Estado contable al cierre del mes de cada pago que llegó sin aplicar (propuestas-unidas-AAAA-MM.csv), según el ERP crudo
 * (todas las pólizas del mes de cada empresa). El dinero sin identificar vive en las cuentas 2150 «Depósitos por identificar»:
 *   - la IC abona 2150 («Ref: R Depósito N a la cuenta…») y la DC lo saca («… Depósito N aplicado al cliente…»): la liga es
 *     el folio N; si el folio cambia (Memorial), la misma Ref y el mismo monto;
 *   - sin DC, una póliza D que cargue 2150 por el mismo monto, después del depósito, es una aplicación posible (a mano).
 * Estados: aplicado · posible · sigue (en «por identificar» al cierre) · sin 2150 (la póliza no pasa por esas cuentas) · no está.
 * El ERP del mes solo trae pólizas con fecha del mes: lo que se aplicó después no se ve aquí (eso lo dice Neodata).
 *
 * Escribe aplicados-erp-AAAA-MM.csv junto a las propuestas: empresa, poliza, monto, estado, cuenta, poliza_aplica, fecha_aplica,
 * corte (día en que se bajó el ERP). Sin nombres ni descripciones.
 *   node tools/bancos/aplicados-erp.cjs 2026-11 [--erp <carpeta>]     (sin --erp: config.json › bancos.erpCrudo[mes])
 */
const fs = require('fs');
const path = require('path');
const { csv } = require('./pendientes.cjs');

const RE_FOLIO = /Dep[oó]sito\s+(\d+)/i, RE_REF = /Ref:\s*(\d+)/i;
const de = (re, ...ss) => { for (const s of ss) { const m = re.exec(String(s || '')); if (m) return m[1]; } return ''; };
const es2150 = (f) => /^2150/.test(f.cuenta);

/**
 * filas: [{ tipo, num, cuenta, cargo, abono (centavos), fecha 'AAAA-MM-DD', det, desc }] — todas las líneas del ERP de UNA empresa.
 * pend:  [{ poliza, monto (centavos), fecha_banco }] — sus pagos sin aplicar. Devuelve, en el mismo orden, { estado, cuenta, aplica, fecha }.
 */
function estados(filas, pend) {
  const porPol = new Map();
  filas.forEach((f) => { const k = f.tipo + ' ' + f.num; if (!porPol.has(k)) porPol.set(k, []); porPol.get(k).push(f); });
  const salidas = filas.filter((f) => es2150(f) && f.cargo > 0), porFolio = new Map(), porRef = new Map(), dPorMonto = new Map();
  const poner = (m, k, f) => { if (!m.has(k)) m.set(k, []); m.get(k).push(f); };
  salidas.forEach((f) => {
    const fo = de(RE_FOLIO, f.det, f.desc), rf = de(RE_REF, f.det, f.desc);
    if (fo) poner(porFolio, fo, f);
    if (rf && f.tipo === 'DC') poner(porRef, rf + '|' + f.cargo, f);
    if (f.tipo === 'D') poner(dPorMonto, f.cargo, f);
  });
  const usadas = new Set(), pol = (f) => f.tipo + ' ' + f.num;
  return pend.map((p) => {
    const num = String(p.poliza).trim(), lineas = porPol.get('IC ' + num) || porPol.get('I ' + num) || [];
    if (!lineas.length) return { estado: 'no está', cuenta: '', aplica: '', fecha: '' };
    const ent = lineas.filter((f) => es2150(f) && f.abono > 0);
    if (!ent.length) return { estado: 'sin 2150', cuenta: '', aplica: '', fecha: '' };
    const cuenta = ent[0].cuenta;
    const folios = [...new Set(ent.map((f) => de(RE_FOLIO, f.det, f.desc)).filter(Boolean))];
    const sal = folios.flatMap((fo) => porFolio.get(fo) || []).filter((f) => !(f.tipo === 'IC' && f.num === num));
    if (sal.length && sal.reduce((a, f) => a + f.cargo, 0) >= p.monto - 1) { sal.forEach((f) => usadas.add(f)); return { estado: 'aplicado', cuenta, aplica: [...new Set(sal.map(pol))].join(' '), fecha: sal[0].fecha }; }
    const rf = de(RE_REF, ent[0].det, ent[0].desc), q = rf && (porRef.get(rf + '|' + p.monto) || []).find((f) => !usadas.has(f));
    if (q) { usadas.add(q); return { estado: 'aplicado', cuenta, aplica: pol(q), fecha: q.fecha }; }
    const d = (dPorMonto.get(p.monto) || []).find((f) => !usadas.has(f) && f.fecha >= String(p.fecha_banco || ''));
    if (d) { usadas.add(d); return { estado: 'posible', cuenta, aplica: pol(d), fecha: d.fecha }; }
    return { estado: 'sigue', cuenta, aplica: '', fecha: '' };
  });
}

/** Archivo del ERP de cada empresa en la carpeta: «CIB_ERP_NOV.xlsx», «01.- CIB ERP.xlsx»… → { CIB: ruta }. */
function archivos(dir) {
  const r = {};
  for (const n of fs.readdirSync(dir)) {
    const m = /(?:^|[^A-Z])([A-Z]{3})[ _]ERP/i.exec(n);
    if (m && /\.xlsx$/i.test(n) && !/^~\$/.test(n)) r[m[1].toUpperCase()] = path.join(dir, n);
  }
  return r;
}

const COLS = ['empresa', 'poliza', 'monto', 'estado', 'cuenta', 'poliza_aplica', 'fecha_aplica', 'corte'];

if (require.main === module) {
  const a = process.argv.slice(2), mes = a[0];
  if (!/^\d{4}-\d{2}$/.test(mes || '')) { console.error('Uso: node tools/bancos/aplicados-erp.cjs AAAA-MM [--erp <carpeta>]'); process.exit(2); }
  const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'job', 'config.json'), 'utf8')).bancos || {};
  const i = a.indexOf('--erp'), dir = i >= 0 ? a[i + 1] : (CONF.erpCrudo || {})[mes], destino = CONF.propuestas;
  if (!dir || !fs.existsSync(dir)) { console.error('No encuentro la carpeta del ERP crudo de ' + mes + ' (--erp o config.json › bancos.erpCrudo)'); process.exit(1); }
  const fp = path.join(destino, 'propuestas-unidas-' + mes + '.csv');
  if (!fs.existsSync(fp)) { console.error('No hay ' + fp); process.exit(1); }
  const { nucleo } = require('../../test/cargar.cjs');
  const { lectorLocal } = require('../job/fuentes.cjs');
  const N = nucleo(), cent = (x) => Math.round((Number(x) || 0) * 100);
  const fecha = (v) => (Number.isFinite(v) ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : String(v || '').slice(0, 10));
  const pend = csv(fs.readFileSync(fp, 'utf8')), rutas = archivos(dir), salida = [], cuenta = {};
  for (const emp of [...new Set(pend.map((r) => String(r.empresa).trim()))].sort()) {
    const mios = pend.filter((r) => String(r.empresa).trim() === emp);
    let est;
    if (!rutas[emp]) est = mios.map(() => ({ estado: 'no está', cuenta: '', aplica: '', fecha: '' }));
    else {
      const L = lectorLocal(rutas[emp]); let filas;
      try {
        const h = N.Xlsx.hoja(L, /./, { filas: Infinity, cols: 45 }), ix = Object.fromEntries(h.valores[0].map((k, j) => [String(k || '').trim(), j]));
        const g = (r, k) => r[ix[k]];
        filas = h.valores.slice(1).filter(Boolean).map((r) => ({ tipo: String(g(r, 'TipoPoliza') || '').trim(), num: String(g(r, 'NumPoliza') || '').trim(), cuenta: String(g(r, 'Cuenta') || '').trim(),
          cargo: cent(g(r, 'Cargo')), abono: cent(g(r, 'Abono')), fecha: fecha(g(r, 'Fecha')), det: g(r, 'DescripcionPolizaDet'), desc: g(r, 'DescripcionPoliza') }));
      } finally { L.cerrar(); }
      est = estados(filas, mios.map((r) => ({ poliza: r.poliza, monto: cent(String(r.monto).replace(/[$,\s]/g, '')), fecha_banco: String(r.fecha_banco || '').slice(0, 10) })));
    }
    const corte = rutas[emp] ? fs.statSync(rutas[emp]).mtime.toISOString().slice(0, 10) : '';
    mios.forEach((r, j) => { const e = est[j]; salida.push([emp, r.poliza, r.monto, e.estado, e.cuenta, e.aplica, e.fecha, corte]); const k = emp + ' ' + e.estado; cuenta[k] = cuenta[k] || [0, 0]; cuenta[k][0]++; cuenta[k][1] += cent(String(r.monto).replace(/[$,\s]/g, '')); });
  }
  const q = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  const f = path.join(destino, 'aplicados-erp-' + mes + '.csv');
  fs.writeFileSync(f, '\uFEFF' + [COLS].concat(salida).map((r) => r.map(q).join(',')).join('\n') + '\n');
  for (const [k, [n, c]] of Object.entries(cuenta).sort()) console.log('  ', k.padEnd(22), String(n).padStart(6), (c / 100).toFixed(2).padStart(16));
  console.log('Listo:', f, '·', salida.length, 'pagos');
}

module.exports = { estados, archivos };
