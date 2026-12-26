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
 *
 * También busca los depósitos que faltan en la lista: IC que abonan a 2150 y que al cierre seguían ahí, pero que la Macro dio
 * por aplicados porque su folio ya estaba en el COMER (el COMER se baja días después del cierre y trae lo que Neodata aplicó
 * en esos días). Con la fecha de aplicación de Neodata (`dl neo payments`, config.json › bancos.neoPagos) se decide: aplicado
 * después del último día del mes, o nunca, = quedó pendiente al cierre. Van en pendientes-erp-AAAA-MM.csv: empresa, poliza,
 * monto, moneda, cuenta, fecha_banco, producto, neodata (aplicado | pendiente), fecha_aplicacion, fuente, corte.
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

/**
 * Estado al cierre de los pagos de la lista y, en la misma pasada (para que una póliza D no se use dos veces), de los depósitos
 * que no están en ella: IC que abonan a 2150 cuya póliza + monto (centavos) no está en `lista`. De esos solo regresan los que
 * `estados` deja en «sigue». Banco 1160 (cuentas de EUA) = dólares.
 * lista: [{ poliza, monto, fecha_banco }] → { lista: estados de la lista (mismo orden), fuera: [{ poliza, monto, cuenta, fecha,
 * folios: [N sin ceros], usd, proyecto, desc }] }
 */
function fueraDeLista(filas, lista) {
  const pol = new Map();
  for (const f of filas) {
    if (f.tipo !== 'IC' || !es2150(f) || f.abono <= 0) continue;
    const o = pol.get(f.num) || { poliza: f.num, monto: 0, cuenta: f.cuenta, fecha: f.fecha, folios: new Set(), usd: false, proyecto: String(f.proyecto || ''), desc: String(f.desc || '') };
    o.monto += f.abono;
    const fo = de(RE_FOLIO, f.det, f.desc);
    if (fo) o.folios.add(String(Number(fo)));
    pol.set(f.num, o);
  }
  for (const f of filas) if (f.tipo === 'IC' && pol.has(f.num) && /^1160/.test(f.cuenta) && f.cargo > 0) pol.get(f.num).usd = true;
  const enLista = new Set(lista.map((p) => String(p.poliza).trim() + '|' + p.monto));
  const cand = [...pol.values()].filter((o) => !enLista.has(o.poliza + '|' + o.monto)), n = lista.length;
  const est = estados(filas, lista.concat(cand.map((o) => ({ poliza: o.poliza, monto: o.monto, fecha_banco: o.fecha }))));
  return { lista: est.slice(0, n), fuera: cand.filter((o, j) => est[n + j].estado === 'sigue').map((o) => Object.assign(o, { folios: [...o.folios] })) };
}

/**
 * Primera aplicación en Neodata de cada folio que se busca, con los pagos de `dl neo payments` (filas.jsonl de cada carpeta de
 * dirPagos; sin cancelados). quiero: Set de 'EMP|folio'. → { porFolio: { 'EMP|folio': { fecha, monto (centavos del depósito),
 * producto } }, corte: día de la descarga más nueva }. El producto, con las mismas reglas que los pagos del COMER.
 */
function aplicacionesNeo(N, dirPagos, quiero) {
  const { lineas } = require('./clientes.cjs');
  const reglas = N.Producto.compilar(null), porFolio = {};
  let corte = '';
  for (const d of fs.readdirSync(dirPagos)) {
    const f = path.join(dirPagos, d, 'filas.jsonl');
    if (!fs.existsSync(f)) continue;
    const dia = (/^(\d{4}-\d{2}-\d{2})/.exec(d) || [])[1] || '';
    if (dia > corte) corte = dia;
    for (const l of lineas(f)) {
      const mf = /"Folio"\s*:\s*"?(\d+)/.exec(l), me = /"empresa"\s*:\s*"(?:EMPRESA-)?([A-Z]{3})/.exec(l);
      if (!mf || !me || !quiero.has(me[1] + '|' + Number(mf[1]))) continue;
      const r = JSON.parse(l), k = me[1] + '|' + Number(mf[1]);
      if (/^s[ií]|^1$|^true$/i.test(String(r.Cancelado || '').trim())) continue;
      const fecha = String(r.FechaAplicacion || '').slice(0, 10);
      if (!fecha || (porFolio[k] && porFolio[k].fecha <= fecha)) continue;
      porFolio[k] = { fecha, monto: Math.round((Number(r.MontoTotalDeposito) || 0) * 100),
        producto: N.Producto.de(reglas, 'comer', { rs: me[1], contrato: r.Contrato, nombre_proyecto: r.NombreProyecto, desc_documento: r.DescripcionDocumento, desc_plan: r.DescripcionPlanPago }) };
    }
  }
  return { porFolio, corte };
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
/** «2026-12-23» → «23-dic», como las fuentes de aplicados-AAAA-MM.csv. */
const diaCorto = (d) => (d ? Number(d.slice(8, 10)) + '-' + ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(d.slice(5, 7)) - 1] : '?');
const COLS_EXTRA = ['empresa', 'poliza', 'monto', 'moneda', 'cuenta', 'fecha_banco', 'producto', 'neodata', 'fecha_aplicacion', 'fuente', 'corte'];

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
  const pend = csv(fs.readFileSync(fp, 'utf8')), rutas = archivos(dir), salida = [], cuenta = {}, fuera = [];
  const centMonto = (v) => cent(String(v).replace(/[$,\s]/g, ''));
  for (const emp of [...new Set(pend.map((r) => String(r.empresa).trim()).concat(Object.keys(rutas)))].sort()) {
    const mios = pend.filter((r) => String(r.empresa).trim() === emp);
    let est;
    if (!rutas[emp]) est = mios.map(() => ({ estado: 'no está', cuenta: '', aplica: '', fecha: '' }));
    else {
      const L = lectorLocal(rutas[emp]); let filas;
      try {
        const h = N.Xlsx.hoja(L, /./, { filas: Infinity, cols: 45 }), ix = Object.fromEntries(h.valores[0].map((k, j) => [String(k || '').trim(), j]));
        const g = (r, k) => r[ix[k]];
        filas = h.valores.slice(1).filter(Boolean).map((r) => ({ tipo: String(g(r, 'TipoPoliza') || '').trim(), num: String(g(r, 'NumPoliza') || '').trim(), cuenta: String(g(r, 'Cuenta') || '').trim(),
          cargo: cent(g(r, 'Cargo')), abono: cent(g(r, 'Abono')), fecha: fecha(g(r, 'Fecha')), det: g(r, 'DescripcionPolizaDet'), desc: g(r, 'DescripcionPoliza'), proyecto: g(r, 'Proyecto') }));
      } finally { L.cerrar(); }
      const r = fueraDeLista(filas, mios.map((x) => ({ poliza: x.poliza, monto: centMonto(x.monto), fecha_banco: String(x.fecha_banco || '').slice(0, 10) })));
      est = r.lista;
      r.fuera.forEach((o) => fuera.push(Object.assign(o, { emp, corte: fs.statSync(rutas[emp]).mtime.toISOString().slice(0, 10) })));
    }
    const corte = rutas[emp] ? fs.statSync(rutas[emp]).mtime.toISOString().slice(0, 10) : '';
    mios.forEach((r, j) => { const e = est[j]; salida.push([emp, r.poliza, r.monto, e.estado, e.cuenta, e.aplica, e.fecha, corte]); const k = emp + ' ' + e.estado; cuenta[k] = cuenta[k] || [0, 0]; cuenta[k][0]++; cuenta[k][1] += centMonto(r.monto); });
  }
  const q = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  const f = path.join(destino, 'aplicados-erp-' + mes + '.csv');
  fs.writeFileSync(f, '\uFEFF' + [COLS].concat(salida).map((r) => r.map(q).join(',')).join('\n') + '\n');
  for (const [k, [n, c]] of Object.entries(cuenta).sort()) console.log('  ', k.padEnd(22), String(n).padStart(6), (c / 100).toFixed(2).padStart(16));
  console.log('Listo:', f, '·', salida.length, 'pagos');

  // los que faltan en la lista: con la fecha de aplicación de Neodata se decide si al cierre seguían pendientes
  if (!CONF.neoPagos || !fs.existsSync(CONF.neoPagos)) { console.log('Sin config.json › bancos.neoPagos (carpeta de dl neo payments): no busco los depósitos que faltan en la lista'); process.exit(0); }
  const [y, m] = mes.split('-').map(Number), ultimo = mes + '-' + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
  const neo = aplicacionesNeo(N, CONF.neoPagos, new Set(fuera.flatMap((o) => o.folios.map((fo) => o.emp + '|' + fo))));
  const reglas = N.Producto.compilar(null), extra = [], resumen = {};
  const contar = (k, c) => { const x = (resumen[k] = resumen[k] || [0, 0]); x[0]++; x[1] += c; };
  for (const o of fuera) {
    const a = o.folios.map((fo) => neo.porFolio[o.emp + '|' + fo]).find((x) => x && Math.abs(x.monto - o.monto) <= 100);
    if (a && a.fecha <= ultimo) { contar('Neodata lo aplicó en el mes (faltaba el DC)', o.monto); continue; }
    const general = /^2150-000[14]/.test(o.cuenta);
    if (!a && !general) { contar('otra subcuenta, sin Neodata (' + o.cuenta.slice(0, 9) + ')', o.monto); continue; }
    const producto = a ? a.producto : /^2150-0004/.test(o.cuenta) ? 'CASAS' : N.Producto.de(reglas, 'erp', { rs: o.emp, proyecto: o.proyecto, desc_poliza: o.desc });
    const moneda = o.usd ? 'USD' : 'MXN';
    contar((a ? 'Neodata lo aplicó después del cierre' : 'no está en Neodata') + ' · ' + moneda, o.monto);
    extra.push([o.emp, o.poliza, (o.monto / 100).toFixed(2), moneda, o.cuenta, o.fecha, producto, a ? 'aplicado' : 'pendiente', a ? a.fecha : '', 'Neodata (' + diaCorto(neo.corte) + ')', o.corte]);
  }
  const fe = path.join(destino, 'pendientes-erp-' + mes + '.csv');
  fs.writeFileSync(fe, '\uFEFF' + [COLS_EXTRA].concat(extra).map((r) => r.map(q).join(',')).join('\n') + '\n');
  console.log('Depósitos que no están en la lista y seguían en 2150 al cierre (' + fuera.length + '):');
  for (const [k, [n, c]] of Object.entries(resumen).sort()) console.log('  ', k.padEnd(48), String(n).padStart(6), (c / 100).toFixed(2).padStart(16));
  console.log('Listo:', fe, '·', extra.length, 'pagos');
}

module.exports = { estados, archivos, fueraDeLista, aplicacionesNeo, COLS_EXTRA };
