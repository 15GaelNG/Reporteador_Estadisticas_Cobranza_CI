#!/usr/bin/env node
/**
 * Ingresos del mes con el motor de bancos: monto del estado de cuenta, producto de los libros de Administración.
 *
 *   node tools/bancos/calcular.cjs 2026-11 [--libros AAAA-MM-DD] [--subir]
 *
 * Lee las plantillas y los libros (solo lectura) y deja BANCOS_<mes>.json y BANCOS_DETALLE_<mes>.json.gz en la copia local
 * de artefactos. Con --subir los publica en «30 Oro/cortes» del ambiente de PRUEBAS; nunca en otro lado.
 * Al artefacto no van nombres de clientes ni descripciones del banco: solo fecha, lote, concepto, producto, tipo y monto.
 * También lleva cuántos clientes pagaron (conteos; tools/bancos/clientes.cjs) y los pagos pendientes de aplicar (sumas;
 * tools/bancos/pendientes.cjs). Sus fuentes están en config.json › bancos.clientes y bancos.propuestas; si falta una, avisa.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { nucleo } = require('../../test/cargar.cjs');
const { cliente } = require('../job/google.cjs');
const F = require('./fuentes.cjs');
const T = require('./tipos.cjs');
const E = require('./esquemas.cjs');
const Clientes = require('./clientes.cjs');
const Pendientes = require('./pendientes.cjs');

const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'job', 'config.json'), 'utf8'));
const COLS_PARTE = ['producto', 'tipo', 'concepto', 'via', 'motivo', 'monto', 'n', 'capital', 'interes', 'moratorio', 'respaldo', 'esquema'];
const DINERO = ['monto', 'capital', 'interes', 'moratorio'];
const COLS_FILA = ['fila', 'fecha', 'lote', 'concepto', 'producto', 'tipo', 'via', 'monto', 'respaldo', 'esquema'];
const pesos = (c) => Math.round(c) / 100;
/** Un resumen de pendientes con sus centavos pasados a pesos ([n, centavos] → [n, pesos]). */
const enPesos = (g) => ({ n: g.n, monto: pesos(g.monto), ya: [g.ya[0], pesos(g.ya[1])], siguen: [g.siguen[0], pesos(g.siguen[1])], cancelado: [g.cancelado[0], pesos(g.cancelado[1])], sinDato: [g.sinDato[0], pesos(g.sinDato[1])],
  confianza: Object.fromEntries(Object.entries(g.confianza).map(([k, x]) => [k, [x[0], pesos(x[1])]])), reubicacion: [g.reubicacion[0], pesos(g.reubicacion[1])],
  cierre: g.cierre ? Object.fromEntries(Object.entries(g.cierre).map(([k, x]) => [k, [x[0], pesos(x[1])]])) : undefined });

function calcular(mes, opciones) {
  const N = nucleo(), B = N.Bancos, o = opciones || {};
  const cat = JSON.parse(fs.readFileSync(CONF.bancos.catalogo, 'utf8'));
  const dir = CONF.bancos.estados[mes];
  // Solo con el libro no se sostiene el total (octubre: 20 de 74 cuentas no cuadran): sin estados de cuenta no hay corte.
  if (!dir || !fs.existsSync(dir)) throw new Error('No hay estados de cuenta de ' + mes + ': apunta su carpeta en tools/job/config.json › bancos.estados');
  const est = F.estados(N, dir, cat);
  const copia = F.copiaLibros(CONF.bancos.libros, o.libros);
  const actual = F.erpComer(N, F.dirErpComer(CONF.bancos.erp_comer, mes)), previo = F.erpComer(N, F.dirErpComer(CONF.bancos.erp_comer, F.mesAnterior(mes)));
  const avisos = [];
  est.faltan.forEach((k) => avisos.push('Falta el estado de cuenta «' + k + '»: sus cuentas usan solo el libro'));
  if (copia.fallas.length) avisos.push(copia.fallas.length + ' libros no se pudieron bajar');

  // libros del mes, con las correcciones del catálogo
  const libros = {}, porRs = {};
  const buscar = (l) => copia.libros.find((x) => x.razon === l.razon && x.nombre === l.nombre.trim()) || (l.razon === 'DOLARES' ? copia.libros.find((x) => x.razon === l.razon && x.nombre.includes(l.nombre)) : null);
  const leer = (c) => {
    const x = buscar(c.libro);
    if (!x) { avisos.push(c.nombre + ': no encuentro su libro'); return null; }
    const l = F.libro(N, x.archivo, mes);
    if (!l) { avisos.push(c.nombre + ': su libro no trae la pestaña del mes'); return null; }
    cat.renglonesLibro.filter((e) => e.mes === mes && e.cuenta === c.id).forEach((e) => { const r = l.renglones.find((y) => y.fila === e.fila); if (r) r.incluir = e.incluir; });
    const filas = l.renglones.filter((r) => r.incluir || B.esReal(r));
    B.completarPesos(filas).forEach((x) => { avisos.push(c.nombre + ': la fila ' + x.fila + ' del libro en dólares se corrigió (' + x.porque + '), de ' + pesos(x.antes) + ' a ' + pesos(x.ahora)); });
    return filas;
  };
  for (const c of cat.cuentas) if (c.libro) { const r = leer(c); if (r) { libros[c.id] = r; (porRs[c.rs] = porRs[c.rs] || []).push(...r); } }
  // cuentas compartidas por varias empresas (Bank of America): cada renglón va a la empresa de su concepto o su lote.
  // Lo que Administración identificó después de cerrar se queda en la empresa donde estaba al cierre (catálogo) y se avisa.
  const despues = [];
  for (const [k, l] of Object.entries(cat.compartidas)) {
    const todos = leer({ id: k, nombre: 'Cuenta compartida ' + k, libro: l });
    if (!todos) continue;
    const suyas = cat.cuentas.filter((c) => c.compartido === k);
    for (const r of todos) {
      const hoy = empresaDe(r, cat.prefijos || {});
      const d = (cat.despuesDelCierre || []).find((e) => e.mes === mes && e.compartida === k && e.fila === r.fila && B.cent(e.monto) === r.a);
      if (d) { r.rsHoy = hoy; despues.push({ de: d.alCierre, a: hoy, monto: pesos(r.a), fila: r.fila }); }
      const rs = d ? d.alCierre : hoy, c = suyas.find((x) => x.rs === rs);
      if (!c) { avisos.push('Cuenta compartida: un renglón es de ' + rs + ', que no tiene renglón en el objetivo'); continue; }
      (libros[c.id] = libros[c.id] || []).push(r); (porRs[hoy] = porRs[hoy] || []).push(r);
    }
    const marcados = (cat.despuesDelCierre || []).filter((e) => e.mes === mes && e.compartida === k).length;
    if (marcados !== despues.length) avisos.push('Cuenta compartida ' + k + ': ' + (marcados - despues.length) + ' renglones marcados como «después del cierre» ya no están igual en el libro');
  }
  const liga = F.ligaComer(porRs, actual, previo);
  const reglas = Object.fromEntries(Object.entries(cat.claves).map(([k, v]) => [k, B.compilar(v)]));
  const grupo = { nombres: cat.grupo.nombres, cuentas: [...new Set(copia.libros.map((l) => (/^(?:[A-Z]{3} )?0*(\d+)/.exec(l.nombre) || [])[1]).filter(Boolean))] };
  const metas = cat.meta[mes] || null;

  const inicioMes = Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5)) - 1, 1) / 864e5 + 25569;
  // esquema de compra de los lotes: normal, Flex o Upgrade (CRM). Sin el reporte del CRM no se separa nada
  const crm = E.reporte(CONF.bancos.reestructura);
  if (!crm) avisos.push('No encuentro el reporte de reestructura del CRM: Lotes sale sin esquema de compra');
  else if (crm.raros) avisos.push('El reporte de reestructura trae ' + crm.raros + ' renglones con un proceso que no conozco');
  const esquema = crm && E.clasificador({ upgrade: crm.lotes, etapasFlex: (actual || {}).flex, finMes: Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0) / 864e5 + 25569 });
  // casa o lote de un depósito sin liga: lo que dicen todos los pagos del COMER de su lote en el mes (si coinciden)
  const casaLote = new Map();
  for (const L of Object.values((actual || {}).pagos || {})) for (const p of L) if (p.k && (p.producto === 'CASAS' || p.producto === 'LOTES')) { const k = p.rs + '|' + p.k; (casaLote.get(k) || casaLote.set(k, new Set()).get(k)).add(p.producto); }
  const casaDe = (rs, lote) => { const s = lote && casaLote.get(rs + '|' + lote); return s && s.size === 1 ? [...s][0] : ''; };
  const resolver = (c, ligas, tipos, meta) => {
    const movs = c.estado && est.porCuenta[c.estado.archivo + '|' + (c.estado.cta || c.estado.hoja)];
    const datos = { grupo, inicioMes, esquema, casaDe: (r, lote) => casaDe(r.rsHoy || c.rs, lote), comer: (r) => ligas.de(r.rsHoy || c.rs)(r), renglones: libros[c.id], reglas: reglas[c.claves], tipos: tipos && tipos.filas[c.id], bloques: tipos && tipos.bloques[c.id] };
    if (movs) { datos.movs = movs; datos.excepciones = cat.excepciones.filter((e) => e.mes === mes && e.cuenta === c.id); }
    if (c.soloCifra && meta) datos.cifra = meta;
    return B.cuenta({ rs: c.rs, libro: c.libro ? c.libro.nombre : '', regla: c.regla || (movs ? '' : 'general') }, datos);
  };
  // Primera vuelta: lo que liga la póliza. Con lo que queda sin tipo se buscan más ligas, y la segunda vuelta ya las usa.
  const tipos = buscarTipos();

  const cuentas = [], detalle = {}, filasCli = [];
  for (const c of cat.cuentas) {
    const meta = metas ? B.cent(metas[c.id]) : null;
    const r = resolver(c, liga, tipos, meta);
    if (!r) { if (meta) { avisos.push(c.nombre + ': sin estado de cuenta ni libro este mes'); cuentas.push({ id: c.id, orden: c.orden, nombre: c.nombre, rs: c.rs, nivel: 'falta', ingreso: 0, meta: pesos(meta), partes: [], quitado: {}, avisos: [] }); } continue; }
    cuentas.push({ id: c.id, orden: c.orden, nombre: c.nombre, rs: c.rs, nivel: r.nivel, abonos: pesos(r.abonos), ingreso: pesos(r.ingreso), resto: pesos(r.resto),
      meta: meta === null ? null : pesos(meta), quitado: Object.fromEntries(Object.entries(r.quitado).map(([k, v]) => [k, pesos(v)])),
      partes: r.partes.map((p) => COLS_PARTE.map((k) => (DINERO.includes(k) ? pesos(p[k]) : p[k]))), avisos: r.avisos });
    detalle[c.id] = r.filas.sort((a, b) => b.monto - a.monto).map((f) => COLS_FILA.map((k) => (k === 'monto' ? pesos(f[k]) : f[k])));
    r.filas.forEach((f) => filasCli.push({ rs: c.rs, producto: f.producto, lote: f.lote, concepto: f.concepto, monto: f.monto }));
  }
  // Lo que CI decidió contar aunque el motor lo quite como traspaso propio (catálogo): va a «NO ES VENTA» de su cuenta
  // y también a la cifra de Administración, así que no abre diferencia. Su renglón del libro tiene que seguir ahí.
  const agregadas = [];
  for (const e of (cat.agregadosPorCI || []).filter((x) => x.mes === mes)) {
    const c = cuentas.find((x) => x.id === e.cuenta), m = B.cent(e.monto), r = (libros[e.cuenta] || []).find((x) => x.fila === e.filaLibro);
    // el renglón puede traer unos pesos menos (la comisión del banco que lo regresó): hasta $10
    if (!c || !r || m <= 0 || r.a + 1000 < m) { avisos.push('Catálogo: lo agregado por CI en ' + e.cuenta + ' ya no encuentra su renglón del libro'); continue; }
    const parte = { producto: B.NOVENTA, concepto: e.concepto, via: 'concepto', motivo: '', monto: pesos(m), n: 1, respaldo: 'libro' };
    c.partes.push(COLS_PARTE.map((k) => (k in parte ? parte[k] : DINERO.includes(k) ? 0 : '')));
    const fila = { fila: r.fila, fecha: r.fecha, concepto: e.concepto, producto: B.NOVENTA, via: 'concepto', monto: pesos(m), respaldo: 'libro' };
    (detalle[c.id] = detalle[c.id] || []).push(COLS_FILA.map((k) => (k in fila ? fila[k] : '')));
    c.ingreso = pesos(Math.round(c.ingreso * 100) + m);
    if (c.meta !== null) c.meta = pesos(Math.round(c.meta * 100) + m);
    agregadas.push({ cuenta: c.id, nombre: c.rs + ' · ' + c.nombre, concepto: e.concepto, monto: pesos(m) });
  }
  // Cuentas que Administración suma en su hoja de egresos pero que no tienen libro ni estado de cuenta (catálogo):
  // entran con lo que ella marcó, como «NO ES VENTA», y su cifra es la misma
  for (const e of (cat.cuentasSoloAdmon || []).filter((x) => x.mes === mes)) {
    const m = B.cent(e.monto), parte = { producto: B.NOVENTA, concepto: e.concepto, via: 'cuenta', motivo: '', monto: pesos(m), n: e.n || 1, respaldo: 'libro' };
    cuentas.push({ id: e.id, orden: 9999, nombre: e.nombre, rs: e.rs, nivel: 'cifra', abonos: pesos(m), ingreso: pesos(m), resto: 0, meta: metas ? pesos(m) : null, quitado: {},
      partes: [COLS_PARTE.map((k) => (k in parte ? parte[k] : DINERO.includes(k) ? 0 : ''))], avisos: [] });
  }
  // Pagos que Administración no sumó en su cifra (catálogo): explican la diferencia de su cuenta solo si caben en ella
  // Si Administración ya confirmó el error, se suma a su cifra (deja de ser diferencia); si no, solo se explica.
  const explicadas = [], corregidas = [];
  for (const e of (cat.noSumadoPorAdmon || []).filter((x) => x.mes === mes)) {
    const c = cuentas.find((x) => x.id === e.cuenta), dif = c && c.meta !== null ? Math.round(c.ingreso * 100) - Math.round(c.meta * 100) : null, m = B.cent(e.monto);
    if (dif !== null && m > 0 && m <= dif + 5 && e.confirmado) { corregidas.push({ cuenta: c.id, nombre: c.rs + ' · ' + c.nombre, monto: pesos(m), antes: c.meta }); c.meta = pesos(Math.round(c.meta * 100) + m); }
    else if (dif !== null && m > 0 && m <= dif + 5) explicadas.push({ cuenta: c.id, nombre: c.rs + ' · ' + c.nombre, monto: pesos(m) });
    else avisos.push('Catálogo: el pago no sumado por Administración en ' + e.cuenta + ' ya no explica su diferencia');
  }
  const t = (f) => pesos(cuentas.reduce((s, c) => s + Math.round(f(c) * 100), 0));
  // Cifra total que dio Administración (catálogo): lo que no se reparte en sus cuentas queda «sin cuenta», a la vista
  const metaCtas = metas ? t((c) => c.meta || 0) : null, metaTotal = (cat.metaTotal || {})[mes];
  const metaSinCuenta = metaTotal !== undefined && metaCtas !== null ? pesos(B.cent(metaTotal) - Math.round(metaCtas * 100)) : 0;
  // cuántos clientes pagaron (personas y lotes por empresa × producto) y los pagos pendientes de aplicar del ERP
  const cl = Clientes.contar(filasCli, tipos.gph, Clientes.fuentes(CONF.bancos.clientes, avisos));
  const sinLote = Object.fromEntries(Object.entries(cl.sinLote).map(([rs, ps]) => [rs, Object.fromEntries(Object.entries(ps).map(([p, v]) => [p, pesos(v)]))]));
  const factibilidad = Object.fromEntries(Object.entries(cl.factibilidad).map(([rs, v]) => [rs, pesos(v)]));
  const sinNombre = Object.entries(cl.diag).sort((a, b) => b[1] - a[1]);
  const sinNombreAgua = sinNombre.filter(([k]) => k.startsWith('OOAM ')), sinNombreOtros = sinNombre.filter(([k]) => !/^(OOAM|ADH) /.test(k)), fueraLista = sinNombre.filter(([k]) => k.startsWith('ADH '));
  if (sinNombreOtros.length) avisos.push('Clientes: lotes sin dueño encontrado (cuentan por lote): ' + sinNombreOtros.slice(0, 12).map(([k, n]) => k + ' ' + n).join(', ') + (sinNombreOtros.length > 12 ? '…' : ''));
  if (fueraLista.length) avisos.push('Clientes: agua de desarrollos que no están en ningún padrón ni en la lista de adherentes (cuentan como adherentes): ' + fueraLista.map(([k, n]) => k.slice(4) + ' ' + n).join(', '));
  if (sinNombreAgua.length) avisos.push('Clientes: agua de desarrollos de Maderas sin dueño encontrado: ' + sinNombreAgua.map(([k, n]) => k.slice(5) + ' ' + n).join(', '));
  const pend = Pendientes.leer(CONF.bancos.propuestas, mes);
  if (!pend) avisos.push('No hay propuestas-unidas-' + mes + '.csv: el mes sale sin pagos pendientes de aplicar');
  if (pend && !pend.cierre) avisos.push('No hay aplicados-' + mes + '.csv (fechas de aplicación del COMER y de Memorial): los pendientes salen sin el corte del mes');
  if (pend && pend.cierre && pend.cierre.sinFecha) avisos.push('Pendientes: ' + pend.cierre.sinFecha + ' pagos aplicados sin fecha de aplicación en aplicados-' + mes + '.csv; cuentan como sin dato al cierre');
  if (pend && pend.sinCruce) avisos.push('Pendientes: ' + pend.sinCruce + ' pagos no están en aplicados-' + mes + '.csv; para ellos uso la marca ya_en_neodata');
  const conComas = (c) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
  if (pend && pend.extra && pend.extra.n) avisos.push('Pendientes: ' + pend.extra.n + ' depósitos ($' + conComas(pend.extra.monto) + ') que la Macro dio por aplicados (su folio ya estaba en el COMER) seguían en 2150 al cierre y Neodata los aplicó después: se suman a los que quedaron al cierre');
  if (pend && pend.extra && pend.extra.usd[0]) avisos.push('Pendientes: ' + pend.extra.usd[0] + ' depósitos en cuentas de dólares ($' + conComas(pend.extra.usd[1]) + ') seguían en 2150 al cierre; no se suman, como en la Macro');
  const PI = pend && pend.porIdentificar;
  if (pend && !PI) avisos.push('No hay por-identificar-erp-' + mes + '.csv (tools/bancos/aplicados-erp.cjs): los pendientes salen sin el dinero que Contabilidad registró por identificar');
  if (PI && !PI.libros) avisos.push('Por identificar: sin los libros de Administración, no se sabe qué pasó después con ese dinero');
  const piPesos = PI && { libros: PI.libros, corte: PI.corte, usd: [PI.usd[0], pesos(PI.usd[1])], porRs: Object.fromEntries(Object.entries(PI.porRs).map(([rs, ss]) => [rs, Object.fromEntries(Object.entries(ss).map(([k, g]) => [k,
    { n: g.n, monto: pesos(g.monto), sigue: [g.sigue[0], pesos(g.sigue[1])], libro: Object.fromEntries(Object.entries(g.libro).map(([q, x]) => [q, [x[0], pesos(x[1])]])) }]))])) };
  const pendientes = pend && { porRs: Object.fromEntries(Object.entries(pend.porRs).map(([rs, ps]) => [rs, Object.fromEntries(Object.entries(ps).map(([p, g]) => [p, enPesos(g)]))])),
    estadoDe: pend.estadoDe, cortes: Object.entries(pend.cortes).sort((a, b) => b[1] - a[1]).map(([k]) => k), cierre: pend.cierre ? { regla: pend.cierre.regla } : null,
    extra: pend.extra ? { n: pend.extra.n, monto: pesos(pend.extra.monto), usd: [pend.extra.usd[0], pesos(pend.extra.usd[1])] } : null, porIdentificar: piPesos || null };
  return {
    artefacto: { esquema: 1, mes, generado: new Date().toISOString(), copiaLibros: copia.dia, estados: Object.keys(est.rutas).sort(), comer: !!actual, comerAnterior: !!previo, reestructura: crm ? crm.dia : null,
      total: t((c) => c.ingreso), meta: metaTotal !== undefined && metaCtas !== null ? pesos(B.cent(metaTotal)) : metaCtas, metaSinCuenta, liga: liga.cuenta, reglas: tipos.resumen, colsParte: COLS_PARTE, cuentas, despues, explicadas, corregidas, agregadas, avisos,
      clientes: cl.clientes, sinLote, factibilidad, pendientes },
    detalle: { esquema: 1, mes, cols: COLS_FILA, grupos: detalle },
  };

  function buscarTipos() {
    const out = { filas: {}, bloques: {}, resumen: {} }, previa = F.ligaComer(porRs, actual, previo), usados = new Set(), faltan = [], mant = [], pagosGph = [], polizas = {};
    const sumar = (regla, respaldo, m) => { const x = (out.resumen[regla] = out.resumen[regla] || { respaldo, n: 0, monto: 0 }); x.n++; x.monto = pesos(x.monto * 100 + m); };
    const poner = (id, t) => { const i = id.lastIndexOf('|'), k = id.slice(0, i); (out.filas[k] = out.filas[k] || {})[id.slice(i + 1)] = t; sumar(t.regla, t.respaldo, t.partes.reduce((s, p) => s + p.monto, 0)); };
    for (const c of cat.cuentas) {
      const r = resolver(c, previa, null, metas ? B.cent(metas[c.id]) : null); if (!r) continue;
      const porFila = Object.fromEntries((libros[c.id] || []).map((x) => [x.fila, x]));
      for (const f of r.filas) {
        const x = porFila[f.fila], rs = x.rsHoy || c.rs, id = c.id + '|' + f.fila;
        if (f.tipo) { const k = f.respaldo === 'comer' && previa.de(rs)(x); if (k) k.filas.forEach((p) => usados.add(p.i)); } else if (f.producto === 'LOTES' || f.producto === 'CASAS') faltan.push({ id, rs, lote: x.lote, fecha: x.fecha, monto: x.a, poliza: x.ic ? previa.llave(rs, x) : '' });
        else if (f.producto === 'MANTENIMIENTO') mant.push({ id, lote: x.lote, monto: x.a });
      }
      if (c.rs === 'GPH' && !r.filas.length) {
        const movs = c.estado && est.porCuenta[c.estado.archivo + '|' + (c.estado.cta || c.estado.hoja)]; if (!movs) continue;
        const q = new Set(B.ingresoEstado(movs, reglas[c.claves] || [], cat.excepciones.filter((e) => e.mes === mes && e.cuenta === c.id)).quitados.map((x) => x.mov.fila));
        movs.filter((m) => m.a && !q.has(m.fila)).forEach((m) => pagosGph.push({ id: c.id + '|' + m.fila, cuenta: c.id, fecha: m.fecha, monto: m.a, d: m.d, d2: m.d2 }));
      }
    }
    if (actual) {
      const libres = [];
      for (const [M, cual] of [[actual, 'act'], [previo, 'ant']]) if (M) for (const p of Object.values(M.pagos)) for (const f of p) if (cual === 'ant' || !usados.has(f.i)) libres.push(Object.assign(f, { mes: cual }));
      for (const [rs, filas] of Object.entries(porRs)) for (const r of filas) if (r.a && r.ic) {
        const k = previa.llave(rs, r), M = k.startsWith('ant|') ? previo : actual, p = M && M.polizas[rs + '|' + Number(r.ic)]; if (!p) continue;
        const x = (polizas[k] = polizas[k] || { monto: p.monto, pagos: [].concat(...p.folios.map((f) => M.pagos[rs + '|' + f] || [])), renglones: [] });
        x.renglones.push({ r, monto: r.a });
      }
      // cada renglón de póliza necesita el mismo id que su depósito
      const idDe = new Map(); for (const c of cat.cuentas) for (const r of libros[c.id] || []) idDe.set(r, c.id + '|' + r.fila);
      Object.values(polizas).forEach((p) => p.renglones.forEach((x) => { x.id = idDe.get(x.r); }));
      Object.entries(T.lotes(faltan, libres, polizas)).forEach(([id, t]) => poner(id, t));
      const g = F.comerGph(N, F.dirErpComer(CONF.bancos.erp_comer, mes), mes, cat.cuentasComerGph || {});
      if (g) {
        out.gph = g.folios;
        const r = T.gph(pagosGph, g.folios, mant), porCta = {};
        for (const [m, v] of Object.entries(g.sinCuenta)) if (v > 100000) avisos.push('COMER de GPH: una cuenta bancaria (termina en ' + m.slice(-4) + ') no está en el catálogo');
        const enLibro = new Set(mant.map((x) => x.id)), deId = new Map(pagosGph.map((x) => [x.id, x.cuenta]));
        Object.entries(r.filas).forEach(([id, t]) => { if (enLibro.has(id)) return poner(id, t); const c = deId.get(id); (porCta[c] = porCta[c] || []).push(t); });
        Object.entries(r.bloques).forEach(([c, L]) => (porCta[c] = porCta[c] || []).push(...L));
        for (const [c, L] of Object.entries(porCta)) out.bloques[c] = L.flatMap((t) => { sumar(t.regla, t.respaldo, t.partes.reduce((s, p) => s + p.monto, 0)); return t.partes.map((p) => ({ ...p, respaldo: t.respaldo })); });
      }
    }
    // Respaldo que no está en el COMER: estado de cuenta de Memorial, Neodata ya aplicado y observaciones del libro
    const extra = CONF.bancos.tipos && path.join(CONF.bancos.tipos, mes + '.json');
    if (extra && fs.existsSync(extra)) for (const [id, t] of Object.entries(JSON.parse(fs.readFileSync(extra, 'utf8')))) {
      const i = id.lastIndexOf('|'); if (!(out.filas[id.slice(0, i)] || {})[id.slice(i + 1)]) poner(id, t);
    }
    return out;
  }
}

/** Empresa de un renglón de una cuenta compartida: por el concepto y, si no, por el prefijo del lote. */
function empresaDe(r, prefijos) {
  const c = r.concepto.toUpperCase(), l = r.lote.toUpperCase().trim();
  for (const p of prefijos.lotesQue || []) if (new RegExp(p.si).test(l)) return p.rs;
  for (const p of prefijos.conceptos || []) if (new RegExp(p.si).test(c)) return p.rs;
  return (prefijos.lotes || {})[l.slice(0, 6)] || prefijos.omision || '?';
}

async function subir(mes, archivos) {
  const L = cliente('lectura'), oro = await L.info(CONF.sistema.oro, 'id,name,parents'), raiz = await L.info(oro.parents[0], 'id,name');
  if (raiz.name !== CONF.sistema.nombre_raiz || !/PRUEBAS/.test(raiz.name)) throw new Error('El destino no cuelga de «Reporteador Estadísticas PRUEBAS»; no subo nada.');
  const cortes = (await L.hijos(oro.id)).find((f) => f.name === CONF.sistema.carpeta_cortes);
  const ya = Object.fromEntries((await L.hijos(cortes.id)).map((f) => [f.name, f])), E = cliente('escritura');
  for (const a of archivos) {
    const nombre = path.basename(a);
    await E.subir({ id: ya[nombre] && ya[nombre].id, nombre, padre: cortes.id, mime: /gz$/.test(nombre) ? 'application/gzip' : 'application/json', datos: fs.readFileSync(a) });
    console.log('subido a PRUEBAS:', nombre);
  }
}

if (require.main === module) {
  const a = process.argv.slice(2), mes = a.find((x) => /^\d{4}-\d{2}$/.test(x)), i = a.indexOf('--libros');
  if (!mes) { console.error('uso: node tools/bancos/calcular.cjs AAAA-MM [--libros AAAA-MM-DD] [--subir]'); process.exit(2); }
  const m = (x) => x.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const r = calcular(mes, { libros: i >= 0 ? a[i + 1] : null }), A = r.artefacto;
  const f1 = path.join(CONF.artefactos_local, 'BANCOS_' + mes + '.json'), f2 = path.join(CONF.artefactos_local, 'BANCOS_DETALLE_' + mes + '.json.gz');
  fs.writeFileSync(f1, JSON.stringify(A)); fs.writeFileSync(f2, zlib.gzipSync(JSON.stringify(r.detalle)));
  console.log('total', m(A.total), A.meta === null ? '· sin cifra de Administración' : '· Administración ' + m(A.meta) + ' · diferencia ' + m(A.total - A.meta));
  const niv = {}; A.cuentas.forEach((c) => { const x = (niv[c.nivel] = niv[c.nivel] || [0, 0, 0]); x[0]++; x[1] += c.ingreso; x[2] += c.meta || 0; });
  for (const [k, x] of Object.entries(niv)) console.log('  ', k.padEnd(12), String(x[0]).padStart(4), m(x[1]).padStart(18), m(x[2]).padStart(18));
  const p = {}; A.cuentas.forEach((c) => c.partes.forEach((q) => { const k = q[0] + (q[4] ? ' · ' + q[4] : ''); p[k] = (p[k] || 0) + q[5]; }));
  for (const [k, x] of Object.entries(p).sort((u, v) => v[1] - u[1])) console.log('  ', k.padEnd(52), m(x).padStart(18));
  A.cuentas.filter((c) => c.meta !== null && Math.abs(c.ingreso - c.meta) >= 0.005).forEach((c) => console.log('  no cuadra', c.id, c.nombre, c.nivel, m(c.ingreso), 'Admon', m(c.meta), 'dif', m(c.ingreso - c.meta)));
  A.cuentas.filter((c) => c.resto).forEach((c) => console.log('  banco≠libro', c.id, c.nombre, m(c.resto)));
  A.cuentas.forEach((c) => c.avisos.forEach((x) => console.log('  aviso', c.id, x))); A.avisos.forEach((x) => console.log('  aviso', x));
  console.log('  liga COMER', JSON.stringify(A.liga));
  const es = {}; A.cuentas.forEach((c) => c.partes.forEach((p) => { const o = Object.fromEntries(COLS_PARTE.map((k, i) => [k, p[i]])); if (o.producto === 'LOTES') es[o.esquema || 'normal'] = (es[o.esquema || 'normal'] || 0) + Math.round(o.monto * 100); }));
  console.log('  esquema de compra en Lotes · reporte del CRM', A.reestructura); Object.entries(es).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('   ', k.padEnd(16), m(pesos(v)).padStart(16)));
  for (const [k, x] of Object.entries(A.reglas).sort()) console.log('  regla', k.padEnd(52), x.respaldo.padEnd(8), String(x.n).padStart(6), m(x.monto).padStart(16));
  for (const [p, x] of Object.entries((A.clientes || {}).TODAS || {})) console.log('  clientes', p.padEnd(14), String(x.clientes).padStart(7), 'personas', String(x.lotes).padStart(7), 'lotes', x.aprox ? '(aprox)' : '', x.sinNombre ? '· sin nombre ' + x.sinNombre + ' lotes ' + m(x.montoSinNombre) : '', x.grupos ? JSON.stringify(x.grupos) : '');
  if (Object.keys(A.factibilidad || {}).length) console.log('  factibilidad de adherentes', JSON.stringify(A.factibilidad));
  if (A.pendientes) { const t = {}; Object.values(A.pendientes.porRs).forEach((ps) => Object.entries(ps).forEach(([p, g]) => { const x = (t[p] = t[p] || [0, 0, 0]); x[0] += g.n; x[1] += g.monto; x[2] += g.ya[1]; x[3] = (x[3] || 0) + (g.cierre ? g.cierre.quedaron[1] : 0); }));
    for (const [p, x] of Object.entries(t)) console.log('  pendiente', p.padEnd(14), String(x[0]).padStart(6), 'pagos', m(x[1]).padStart(16), '· ya aplicados', m(x[2]).padStart(16), '· quedaron al cierre', m(x[3]).padStart(16)); }
  if (a.includes('--subir')) subir(mes, [f1, f2]).catch((e) => { console.error('FALLÓ la subida:', e.message || e); process.exit(1); });
}
module.exports = { calcular, empresaDe };
