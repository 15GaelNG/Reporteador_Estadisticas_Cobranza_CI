/**
 * Ligas entre movimientos de banco (plan de IDs y ligas, docs/ligas.md).
 *
 * Cada línea de banco del ERP recibe un ID fijo:  EMPRESA-MesPoliza-TIPO-NUM.n   (ej. CIB-202611-I-5.2)
 *   MesPoliza (no el mes del archivo: el Sheet1 de un mes a veces trae pólizas del siguiente); .n = línea dentro de la
 *   póliza, en el orden del Sheet1. Comprobado jul–nov 2026: TIPO + NUM no se repite dentro de una empresa y un mes.
 *
 * Una liga une dos movimientos (o un movimiento y un folio del COMER) y dice POR QUÉ:
 *   { tipo, de, a, monto, confianza: 'alta'|'media'|'baja', favor: [motivos], contra: [motivos] }
 * Reglas del grado (las mismas para todos los tipos):
 *   alta   una señal dura (misma póliza, folio, número de solicitud S#, la póliza original citada) y nada en contra
 *   media  monto y fecha exactos con un solo candidato, o una señal dura con un motivo en contra
 *   baja   varios candidatos, monto redondo o algo que contradice: se reporta, no se usa para cuadrar
 * Una pareja se usa una sola vez por tipo de liga; si alguien más la quería, queda en «sinPareja» con el motivo.
 *
 * Tipos:
 *   usd          base en dólares ↔ su complementaria, en la misma póliza
 *   comer        depósito IC ↔ folio del COMER de la misma empresa
 *   inversa      póliza inversa ↔ la póliza que revierte
 *   solicitud    entrada ↔ salida con el mismo S# (traspaso que pide otra empresa: «ENTREGA DE RECURSOS SOLICITUD»)
 *   propia       traspaso entre cuentas de banco de la misma empresa, en la misma póliza
 *   prestamo     préstamo entre empresas del grupo: banco de A ↔ banco de B (necesita el catálogo de empresas)
 *   sale-y-regresa  préstamo a otra empresa que vuelve a entrar en la misma empresa, sin registro en la otra
 *   cruzada      cobranza cruzada: salida de A ↔ folio TRASPASO INTERNO del COMER de B (mismo lote)
 *   reubicacion  como cruzada pero con otro lote: el cliente pasó de un lote de A a uno de B
 *   duplicado    posible duplicado: mismo monto con centavos, día y cuenta (solo aviso, confianza baja)
 *
 * Lógica pura (sin servicios de Google). Usa Macro (bancos, número de cuenta, folio).
 */
var Ligas = (function () {
  var MESES = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, OCT: 10, NOV: 11, DIC: 12 };
  var EMPRESAS = ['CIB', 'FRO', 'GPH', 'IID', 'IPQ', 'MPS', 'PHC', 'VME'];
  var RE_S = /\bS#\s*(\d{4,})/i;
  var RE_LOTE = /\b([A-Z0-9]{6}-[A-Z0-9]{3,5}-\d{2,4})/i;
  var RE_INV = /POL(IZA|\.)\s*INV/i;
  var RE_INV_IC = /N[uú]mero de p[oó]liza:\s*(\d+)\s*Tipo de p[oó]liza:\s*([A-Z]+)\s*Mes:\s*(\d{6})/i;
  var RE_REF = /\b(IC|DC|I|D)-(\d{1,6})\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/g;
  var RE_MENSUAL = /MULTIPLES|ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE/i;

  function texto(v) { return String(v === undefined || v === null ? '' : v).trim(); }
  function numero(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(texto(v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function r2(x) { return Math.round(x * 100) / 100; }
  function igual(a, b) { return Math.abs(a - b) < 0.005; }
  function pesos(x) { return '$' + r2(x).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function redondo(x) { return Math.abs(x) >= 1000 && Math.abs(x) % 1000 === 0; }

  /** Fecha → número de serie de Excel (días). Acepta número, «2026-11-17», «17/11/2026» y «17/nov/2026». */
  function serie(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.floor(v);
    var s = texto(v), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 + 25569;
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) return Date.UTC(+m[3], +m[2] - 1, +m[1]) / 86400000 + 25569;
    if ((m = /^(\d{1,2})\/([a-z]{3})\/(\d{4})/i.exec(s)) && MESES[m[2].toUpperCase()]) return Date.UTC(+m[3], MESES[m[2].toUpperCase()] - 1, +m[1]) / 86400000 + 25569;
    return null;
  }
  function fechaTexto(n) { return n == null ? '' : new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10); }
  function mesDe(n) { var f = fechaTexto(n); return f ? f.slice(0, 4) + f.slice(5, 7) : ''; }

  // ---------------------------------------------------------------- lectura del Sheet1

  var COLS = ['Cuenta', 'DescripcionCuenta', 'Fecha', 'TipoPoliza', 'NumPoliza', 'DescripcionPoliza', 'DescripcionPolizaDet', 'Cargo', 'Abono', 'MesPoliza', 'Cancelada'];

  function bancos() {
    return Macro.SEMILLA.bancos.map(function (b) {
      return { cuenta: new RegExp(b.cuenta), descripcion: b.descripcion ? new RegExp(b.descripcion, 'i') : null, moneda: b.moneda || 'MXN' };
    });
  }

  /**
   * Sheet1 → pólizas con sus líneas. Solo se guardan las pólizas que tocan banco.
   * Cada línea: { n, fila, cuenta, descCuenta, banco: bool, moneda, cta, cargo, abono, det }
   */
  function polizas(valores, rs) {
    if (!valores || !valores.length) return [];
    var enc = valores[0].map(texto), ix = {};
    COLS.forEach(function (c) { ix[c] = enc.indexOf(c); });
    var v = function (f, c) { return ix[c] < 0 ? '' : f[ix[c]]; };
    var bs = bancos(), orden = [], por = {};
    for (var i = 1; i < valores.length; i++) {
      var f = valores[i];
      var tipo = texto(v(f, 'TipoPoliza')).toUpperCase();
      if (!f || !tipo) continue;
      var fecha = serie(v(f, 'Fecha'));
      var mes = texto(v(f, 'MesPoliza')).replace(/\D/g, '') || mesDe(fecha);
      var k = mes + '-' + tipo + '-' + texto(v(f, 'NumPoliza'));
      if (!por[k]) { por[k] = { rs: rs, id: rs + '-' + k, mes: mes, tipo: tipo, num: texto(v(f, 'NumPoliza')), fecha: fecha,
        desc: texto(v(f, 'DescripcionPoliza')), cancelada: /^S/i.test(texto(v(f, 'Cancelada'))), lineas: [] }; orden.push(k); }
      var cu = texto(v(f, 'Cuenta')), dc = texto(v(f, 'DescripcionCuenta'));
      var b = null;
      for (var j = 0; j < bs.length; j++) if (bs[j].cuenta.test(cu) && (!bs[j].descripcion || bs[j].descripcion.test(dc))) { b = bs[j]; break; }
      por[k].lineas.push({ n: por[k].lineas.length + 1, fila: i + 1, cuenta: cu, descCuenta: dc, banco: !!b, moneda: b ? b.moneda : '',
        cta: b ? Macro.ctaBanco(dc, cu) : '', cargo: numero(v(f, 'Cargo')), abono: numero(v(f, 'Abono')), det: texto(v(f, 'DescripcionPolizaDet')) });
    }
    return orden.map(function (k) { return por[k]; }).filter(function (p) { return p.lineas.some(function (l) { return l.banco; }); });
  }

  /** Pólizas → movimientos de banco (una por línea de banco), con lo que sirve para ligar. */
  function movimientos(pols, opciones) {
    var o = opciones || {}, emp = catalogo(o.empresas);
    var out = [];
    pols.forEach(function (p) {
      var contra = p.lineas.filter(function (l) { return !l.banco; });
      // lote por S#: la línea hermana trae «S#… L#lote» y la de banco solo «S#…»
      var loteDeS = {};
      p.lineas.forEach(function (l) { var s = RE_S.exec(l.det), lt = RE_LOTE.exec(l.det); if (s && lt) loteDeS[s[1]] = lt[1].toUpperCase(); });
      var nBanco = p.lineas.filter(function (l) { return l.banco; }).length;
      var grupo = {};
      contra.forEach(function (l) { var e = empresaDe(emp, l.cuenta, l.descCuenta); if (e && e !== p.rs) grupo[e] = true; });
      p.lineas.forEach(function (l) {
        if (!l.banco) return;
        var s = (RE_S.exec(l.det) || (nBanco === 1 ? RE_S.exec(p.desc) : null) || [])[1] || '';
        var lote = (s && loteDeS[s]) || ((RE_LOTE.exec(l.det) || [])[1] || '').toUpperCase() || ((RE_LOTE.exec(p.desc) || [])[1] || '').toUpperCase();
        out.push({ id: p.id + '.' + l.n, poliza: p.id, rs: p.rs, mes: p.mes, tipo: p.tipo, num: p.num, fecha: p.fecha, fila: l.fila,
          monto: r2(l.cargo - l.abono), cta: l.cta, cuenta: l.cuenta, moneda: l.moneda, desc: p.desc, det: l.det, cancelada: p.cancelada,
          folio: Macro.folioDe(l.det) || Macro.folioDe(p.desc), s: s, lote: lote, contra: contra.map(function (c) { return c.cuenta; }),
          grupo: Object.keys(grupo), nBanco: nBanco, p: p });
      });
    });
    return out;
  }

  /** Catálogo de empresas del grupo: [{ rs, patron }] → [{ rs, re }]. Vive fuera del repositorio (reporteador-datos/config). */
  function catalogo(lista) {
    return (lista || []).map(function (e) { return { rs: texto(e.rs).toUpperCase(), re: new RegExp(e.patron, 'i') }; });
  }
  /** La subcuenta nombra a una empresa del grupo (solo partes relacionadas: 1160, 2115, 2190). */
  function empresaDe(emp, cuenta, desc) {
    if (!/^(1160|2115|2190)-/.test(cuenta)) return '';
    for (var i = 0; i < emp.length; i++) if (emp[i].re.test(desc)) return emp[i].rs;
    return '';
  }

  // ---------------------------------------------------------------- COMER

  /**
   * Folios de un COMER (hoja Resultado de Macro COMER) sumados por folio, con lo que hace falta para la cobranza cruzada.
   *   tipoObs  { folio: TipoObservacion } de la «Hoja 1» cruda (opcional: C1, los TI que solo marca Neodata)
   */
  function foliosComer(valores, rs, tipoObs) {
    if (!valores || !valores.length) return [];
    var e = valores[0].map(texto), c = function (k) { return e.indexOf(k); };
    var iF = c('Folio'), iL = c('Contrato'), iM = c('MontoTotalAplicadoDocumento'), iO = c('ObservacionesDeposito'), iD = c('FechaDeposito'), i1 = c('Obs CI 1'), i2 = c('Obs CI 2');
    var por = {}, orden = [];
    for (var i = 1; i < valores.length; i++) {
      var x = valores[i], f = texto(x[iF]).replace(/\D/g, '');
      if (!f) continue;
      f = String(parseInt(f, 10));
      if (!por[f]) { por[f] = { rs: rs, folio: f, lote: texto(x[iL]).toUpperCase(), monto: 0, obs: texto(x[iO]), fdep: serie(x[iD]), obs1: {}, tipoObs: texto((tipoObs || {})[f]) }; orden.push(f); }
      por[f].monto += numero(x[iM]);
      por[f].obs1[texto(x[i1])] = true;
      if (i2 >= 0 && texto(x[i2])) por[f].obs2 = texto(x[i2]);
    }
    return orden.map(function (f) {
      var o = por[f]; o.monto = r2(o.monto); o.obs1 = Object.keys(o.obs1);
      o.ti = o.obs1.indexOf('TRASPASO INTERNO') >= 0 || /^TRASPASO INTERNO/i.test(o.tipoObs);
      var m = /\bTI\.?\s*-?\s*([A-Z]{3})\b/i.exec(o.obs) || (o.ti ? new RegExp('\\b(' + EMPRESAS.join('|') + ')\\b', 'i').exec(o.obs) : null);
      o.origen = m && EMPRESAS.indexOf(m[1].toUpperCase()) >= 0 ? m[1].toUpperCase() : '';
      return o;
    });
  }

  // ---------------------------------------------------------------- ligas

  /**
   * movs      movimientos de una o varias empresas y meses (de `movimientos`)
   * opciones  { comer: { rs: [folios de foliosComer] }, empresas: [{ rs, patron }], ventana: 5 }
   * Devuelve { ligas, sinPareja, porMov: { id: [liga…] } }
   */
  function ligar(movs, opciones) {
    var o = opciones || {};
    var L = [], sinPareja = [], porMov = {};
    var usado = {};   // tipo → { id: true }
    var porId = {}, porPoliza = {};
    movs.forEach(function (m) { porId[m.id] = m; (porPoliza[m.poliza] = porPoliza[m.poliza] || []).push(m); });
    var conErp = {}; movs.forEach(function (m) { conErp[m.rs] = true; });

    function libre(tipo, id) { return !(usado[tipo] && usado[tipo][id]); }
    function liga(tipo, de, a, monto, confianza, favor, contra, extra) {
      var l = { tipo: tipo, de: de, a: a, monto: r2(monto), confianza: confianza, favor: favor || [], contra: contra || [] };
      if (extra) for (var k in extra) l[k] = extra[k];
      L.push(l);
      usado[tipo] = usado[tipo] || {}; usado[tipo][de] = true; usado[tipo][a] = true;
      (porMov[de] = porMov[de] || []).push(l);
      if (porId[a]) (porMov[a] = porMov[a] || []).push(l);
      return l;
    }
    function falta(tipo, id, motivo, monto) { sinPareja.push({ tipo: tipo, id: id, monto: r2(monto || 0), motivo: motivo }); }

    // índices
    var idx = function (clave) { var m = {}; movs.forEach(function (x) { var k = clave(x); if (k) (m[k] = m[k] || []).push(x); }); return m; };
    var porRsMonto = idx(function (x) { return x.rs + '|' + Math.round(Math.abs(x.monto) * 100); });

    // 1. usd: base (con detalle) ↔ complementaria (sin detalle o «complementaria»), misma póliza y familia de cuenta
    var familia = function (c) { return c.split('-').slice(0, -1).join('-'); };
    Object.keys(porPoliza).forEach(function (k) {
      var ms = porPoliza[k].filter(function (m) { return m.moneda === 'USD'; });
      if (ms.length < 2) return;
      ms.forEach(function (comp) {
        if (comp.det && !/COMPLEMENT/i.test(comp.p.lineas[comp.id.split('.').pop() - 1].descCuenta)) return;
        var base = ms.filter(function (b) { return b !== comp && familia(b.cuenta) === familia(comp.cuenta) && libre('usd', b.id) && !/COMPLEMENT/i.test(b.p.lineas[b.id.split('.').pop() - 1].descCuenta); })[0];
        if (base && libre('usd', comp.id)) liga('usd', base.id, comp.id, comp.monto, 'alta', ['misma póliza', 'complementaria de la misma cuenta en dólares']);
      });
    });

    // 2. comer: IC ↔ folio del COMER de su empresa
    var foliosPorRs = {};
    Object.keys(o.comer || {}).forEach(function (rs) { var m = {}; (o.comer[rs] || []).forEach(function (f) { m[f.folio] = f; }); foliosPorRs[rs] = m; });
    var usdPar = {}, esComp = {};
    L.forEach(function (l) { if (l.tipo === 'usd') { usdPar[l.de] = (usdPar[l.de] || 0) + l.monto; esComp[l.a] = true; } });
    movs.forEach(function (m) {
      // la complementaria USD no busca folio: ya va con su base («base + complementaria = monto del COMER»)
      if (m.tipo !== 'IC' || m.monto <= 0 || !m.folio || !foliosPorRs[m.rs] || esComp[m.id]) return;
      var f = foliosPorRs[m.rs][m.folio];
      if (!f) return;
      var a = m.rs + '-COMER-' + m.folio, favor = ['folio ' + m.folio + ' en la descripción'], contra = [];
      var total = m.monto + (usdPar[m.id] || 0);
      if (igual(m.monto, f.monto)) favor.push('mismo monto al centavo');
      else if (usdPar[m.id] && igual(total, f.monto)) favor.push('base + complementaria = monto del COMER');
      else contra.push('monto distinto: COMER ' + pesos(f.monto) + ', banco ' + pesos(m.monto));
      if (!libre('comer', a)) contra.push('otra póliza ya usó este folio');
      liga('comer', m.id, a, m.monto, contra.length ? (contra.length > 1 ? 'baja' : 'media') : 'alta', favor, contra, { lote: f.lote });
    });

    // 3. inversa: la póliza inversa cita a la original (IC: «Número de póliza / Tipo / Mes»; D: «I-76 31/07/2026»)
    var movsDePoliza = function (id) { return porPoliza[id] || []; };
    movs.forEach(function (m) {
      if (m.monto >= 0 || !RE_INV.test(m.desc)) return;
      var refs = [], r;
      var ic = RE_INV_IC.exec(m.desc);
      if (ic) refs.push(m.rs + '-' + ic[3] + '-' + ic[2].toUpperCase() + '-' + ic[1]);
      RE_REF.lastIndex = 0;
      while ((r = RE_REF.exec(m.desc))) refs.push(m.rs + '-' + r[5] + ('0' + r[4]).slice(-2) + '-' + r[1].toUpperCase() + '-' + r[2]);
      var cands = [];
      refs.forEach(function (pid) { movsDePoliza(pid).forEach(function (x) { if (igual(x.monto, -m.monto) && libre('inversa', x.id)) cands.push(x); }); });
      var mismaCta = cands.filter(function (x) { return x.cta === m.cta; });
      if (mismaCta.length) cands = mismaCta;
      if (cands.length >= 1) {
        var favor = ['la inversa cita la póliza ' + cands[0].poliza, 'mismo monto al centavo'];
        if (cands[0].cta === m.cta) favor.push('misma cuenta');
        liga('inversa', m.id, cands[0].id, m.monto, cands.length === 1 ? 'alta' : 'media', favor, cands.length > 1 ? [cands.length + ' líneas de la póliza citada con ese monto'] : []);
        return;
      }
      if (refs.length) {
        var cargadas = refs.filter(function (pid) { return porPoliza[pid]; });
        if (!cargadas.length) { liga('inversa', m.id, refs[0], m.monto, 'media', ['la inversa cita la póliza ' + refs[0]], ['esa póliza no está en los datos cargados: no se pudo comprobar el monto']); return; }
        falta('inversa', m.id, 'cita ' + refs.join(', ') + ' pero ninguna línea tiene el monto ' + pesos(-m.monto), m.monto);
        return;
      }
      // sin cita: entrada anterior en la misma cuenta, mismo monto
      var c2 = (porRsMonto[m.rs + '|' + Math.round(Math.abs(m.monto) * 100)] || []).filter(function (x) {
        return x !== m && x.monto > 0 && x.cta === m.cta && x.fecha <= m.fecha && libre('inversa', x.id) && !RE_INV.test(x.desc);
      });
      if (c2.length === 1) liga('inversa', m.id, c2[0].id, m.monto, 'media', ['mismo monto al centavo', 'misma cuenta', 'entrada anterior'], ['la inversa no cita la póliza']);
      else falta('inversa', m.id, c2.length ? c2.length + ' entradas posibles con el mismo monto en la cuenta' : 'no cita la póliza y no hay entrada con ese monto en la cuenta', m.monto);
    });

    // 4. solicitud (S#): entrada ↔ salida de la misma empresa con el mismo número de solicitud
    var porS = idx(function (x) { return x.s ? x.rs + '|' + x.s : ''; });
    Object.keys(porS).forEach(function (k) {
      var g = porS[k], ent = g.filter(function (x) { return x.monto > 0; }), sal = g.filter(function (x) { return x.monto < 0; });
      // una salida que paga de una vez varias entradas con el mismo S#: si suman al centavo, todas se ligan a ella
      if (ent.length > 1 && sal.length === 1) {
        var suma = ent.reduce(function (a, x) { return a + x.monto; }, 0);
        if (igual(suma, -sal[0].monto)) {
          ent.forEach(function (e) { liga('solicitud', e.id, sal[0].id, e.monto, 'alta', ['mismo número de solicitud S#' + e.s, 'las ' + ent.length + ' entradas con ese S# suman la salida al centavo']); });
          return;
        }
      }
      ent.forEach(function (e) {
        var c = sal.filter(function (s) { return libre('solicitud', s.id); });
        var ex = c.filter(function (s) { return igual(s.monto, -e.monto); });
        if (ex.length >= 1) liga('solicitud', e.id, ex[0].id, e.monto, ex.length === 1 ? 'alta' : 'media', ['mismo número de solicitud S#' + e.s, 'mismo monto al centavo'], ex.length > 1 ? [ex.length + ' salidas con ese S# y monto'] : []);
        else if (c.length === 1) liga('solicitud', e.id, c[0].id, e.monto, 'media', ['mismo número de solicitud S#' + e.s], ['monto distinto: entrada ' + pesos(e.monto) + ', salida ' + pesos(-c[0].monto)]);
      });
    });

    // 5. propia: traspaso entre cuentas de banco de la misma empresa dentro de una póliza sin otras cuentas
    Object.keys(porPoliza).forEach(function (k) {
      var ms = porPoliza[k];
      if (ms.length < 2 || ms[0].contra.length) return;
      var ctas = {}; ms.forEach(function (m) { ctas[m.cta] = true; });
      if (Object.keys(ctas).length < 2) return;
      ms.filter(function (m) { return m.monto < 0; }).forEach(function (s) {
        var e = ms.filter(function (x) { return x.monto > 0 && x.cta !== s.cta && igual(x.monto, -s.monto) && libre('propia', x.id); })[0];
        if (e && libre('propia', s.id)) liga('propia', s.id, e.id, -s.monto, 'alta', ['misma póliza', 'solo cuentas de banco', 'mismo monto al centavo', 'de ' + s.cta + ' a ' + e.cta]);
      });
    });

    // 6–7 necesitan el ERP de las otras empresas: con un solo archivo (pantalla Macro ERP, excel.cjs) no se intentan
    if (o.soloArchivo) return cerrar();

    // 6. préstamos entre empresas del grupo (la contrapartida nombra a la otra empresa)
    var ventana = o.ventana || 5;
    var grupoIdx = idx(function (x) { return x.grupo.length ? x.rs + '|' + Math.round(Math.abs(x.monto) * 100) : ''; });
    movs.forEach(function (m) {
      if (!m.grupo.length || !libre('prestamo', m.id) || !libre('sale-y-regresa', m.id)) return;
      if (m.monto > 0) return;   // se busca desde la salida
      var b = m.grupo[0], cent = Math.round(Math.abs(m.monto) * 100);
      var dias = RE_MENSUAL.test(m.desc) ? 31 : ventana;
      if (!conErp[b]) { falta('prestamo', m.id, b + ' no tiene ERP cargado', m.monto); return; }
      var enB = (porRsMonto[b + '|' + cent] || []).filter(function (x) { return x.monto > 0 && libre('prestamo', x.id); });
      var cerca = enB.filter(function (x) { return Math.abs(x.fecha - m.fecha) <= (RE_MENSUAL.test(x.desc) ? 31 : dias); });
      var nombra = cerca.filter(function (x) { return x.grupo.indexOf(m.rs) >= 0; });
      var dd = function (x) { var d = Math.round(x.fecha - m.fecha); return d === 0 ? 'mismo día' : (d > 0 ? '+' : '') + d + ' días'; };
      if (nombra.length === 1) { liga('prestamo', m.id, nombra[0].id, -m.monto, redondo(m.monto) && cerca.length > 1 ? 'media' : 'alta', ['las dos subcuentas de partes relacionadas se nombran entre sí', 'mismo monto al centavo', dd(nombra[0])], redondo(m.monto) && cerca.length > 1 ? ['monto redondo: ' + cerca.length + ' candidatos'] : []); return; }
      if (cerca.length === 1) { liga('prestamo', m.id, cerca[0].id, -m.monto, 'media', ['mismo monto al centavo', dd(cerca[0]), 'la salida nombra a ' + b], ['en ' + b + ' la contrapartida no nombra a ' + m.rs]); return; }
      if (nombra.length > 1 || cerca.length > 1) { falta('prestamo', m.id, (nombra.length || cerca.length) + ' entradas posibles en ' + b, m.monto); return; }
      // sale y regresa: vuelve a entrar en la misma empresa «desde» b en el mismo mes, y b no tiene nada
      var vuelve = (grupoIdx[m.rs + '|' + cent] || []).filter(function (x) { return x.monto > 0 && x.grupo.indexOf(b) >= 0 && x.mes === m.mes && libre('sale-y-regresa', x.id); });
      if (vuelve.length) { liga('sale-y-regresa', m.id, vuelve[0].id, -m.monto, 'media', ['sale a ' + b + ' y vuelve a entrar desde ' + b + ' el mismo mes', 'mismo monto al centavo'], [b + ' no tiene ningún movimiento de ese monto: no lo registró']); return; }
      falta('prestamo', m.id, 'no hay entrada de ' + pesos(-m.monto) + ' en ' + b + ' (±' + dias + ' días)', m.monto);
    });

    // 7. cobranza cruzada: folio TRASPASO INTERNO en el COMER de B ↔ salida de A (A = la empresa que nombra la observación)
    var salPorRsLote = idx(function (x) { return x.monto < 0 && x.lote ? x.rs + '|' + x.lote + '|' + Math.round(-x.monto * 100) : ''; });
    var salPorRsMonto = idx(function (x) { return x.monto < 0 ? x.rs + '|' + Math.round(-x.monto * 100) : ''; });
    Object.keys(o.comer || {}).forEach(function (rsB) {
      (o.comer[rsB] || []).forEach(function (f) {
        if (!f.ti || !f.origen || f.origen === rsB) return;
        var a = rsB + '-COMER-' + f.folio, A = f.origen, cent = Math.round(f.monto * 100);
        if (!conErp[A]) { falta('cruzada', a, A + ' no tiene ERP cargado', f.monto); return; }
        var cerca = function (x) { return f.fdep != null && Math.abs(x.fecha - f.fdep) <= 5; };
        var dd = function (x) { var d = Math.round(x.fecha - f.fdep); return d === 0 ? 'mismo día que FechaDeposito' : 'FechaDeposito ' + (d > 0 ? '+' : '') + d + ' días'; };
        var base = ['la observación nombra a ' + A];
        var c1 = f.obs1.indexOf('TRASPASO INTERNO') < 0 ? ['solo TipoObservacion lo marca TRASPASO INTERNO'] : [];
        var porLote = (salPorRsLote[A + '|' + f.lote + '|' + cent] || []).filter(function (x) { return libre('cruzada', x.id) && libre('reubicacion', x.id); });
        var lf = porLote.filter(cerca);
        if (lf.length === 1) { liga('cruzada', lf[0].id, a, f.monto, c1.length ? 'media' : 'alta', base.concat(['mismo lote ' + f.lote, 'mismo monto al centavo', dd(lf[0])]).concat(lf[0].s ? ['solicitud S#' + lf[0].s] : []), c1, { lote: f.lote, rsB: rsB }); return; }
        if (lf.length > 1) { falta('cruzada', a, lf.length + ' salidas de ' + A + ' con ese lote y monto', f.monto); return; }
        if (porLote.length === 1) { var lejos = f.fdep == null || Math.abs(porLote[0].fecha - f.fdep) > 31;
          liga('cruzada', porLote[0].id, a, f.monto, lejos ? 'baja' : 'media', base.concat(['mismo lote ' + f.lote, 'mismo monto al centavo']), ['otra fecha: salida ' + fechaTexto(porLote[0].fecha) + ', FechaDeposito ' + fechaTexto(f.fdep) + (lejos ? ' (más de un mes)' : '')].concat(c1), { lote: f.lote, rsB: rsB }); return; }
        var mf = (salPorRsMonto[A + '|' + cent] || []).filter(function (x) { return libre('cruzada', x.id) && libre('reubicacion', x.id) && f.fdep != null && Math.abs(x.fecha - f.fdep) <= 1; });
        if (mf.length === 1) {
          var reub = /REUB/i.test(f.tipoObs);
          var contra = [mf[0].lote ? 'lote distinto: ' + A + ' ' + mf[0].lote + ', ' + rsB + ' ' + f.lote : 'la salida no trae lote'];
          if (redondo(f.monto)) contra.push('monto redondo');
          liga('reubicacion', mf[0].id, a, f.monto, reub && contra.length === 1 ? 'alta' : (contra.length > 1 ? 'baja' : 'media'),
            base.concat(['mismo monto al centavo', dd(mf[0]), 'un solo candidato']).concat(reub ? ['TipoObservacion dice REUB'] : []).concat(mf[0].s ? ['solicitud S#' + mf[0].s] : []), contra, { lote: f.lote, loteA: mf[0].lote, rsB: rsB });
          return;
        }
        falta('cruzada', a, mf.length ? mf.length + ' salidas de ' + A + ' con ese monto ese día' : 'no hay salida de ' + A + ' por ' + pesos(f.monto) + ' cerca de la FechaDeposito', f.monto);
      });
    });

    return cerrar();

    function cerrar() {
    // 8. posible duplicado: mismo monto con centavos, mismo día y misma cuenta, entradas que no son IC ni tienen otra liga
    // (las pólizas masivas de fin de mes —cientos de depósitos chicos— se excluyen: ahí repetir monto es casualidad)
    var dup = idx(function (x) { return x.monto > 0 && x.tipo !== 'IC' && x.nBanco <= 3 && !redondo(x.monto) && x.monto % 1 !== 0 && !porMov[x.id] ? x.rs + '|' + x.cta + '|' + x.fecha + '|' + Math.round(x.monto * 100) : ''; });
    Object.keys(dup).forEach(function (k) {
      var g = dup[k];
      if (g.length !== 2 || g[0].poliza === g[1].poliza) return;
      liga('duplicado', g[0].id, g[1].id, g[0].monto, 'baja', ['mismo monto con centavos', 'mismo día', 'misma cuenta ' + g[0].cta], ['puede ser otro depósito igual: revisar a mano']);
    });
    return { ligas: L, sinPareja: sinPareja, porMov: porMov };
    }
  }

  // ---------------------------------------------------------------- salida

  var ORDEN_CONF = { alta: 0, media: 1, baja: 2 };

  /** Columnas para cada fila de la hoja Resultado (la Hoja1 de Macro): por su fila del Sheet1. */
  function columnasDe(filas, movs, res) {
    var porFila = {};
    movs.forEach(function (m) { porFila[m.rs + '|' + m.fila] = m; });
    return filas.map(function (f) {
      var m = porFila[f.rs + '|' + f.fila_sheet1];
      if (!m) return { id: '', ligado: '', tipo: '', confianza: '', motivos: '' };
      var ls = (res.porMov[m.id] || []).slice().sort(function (a, b) { return ORDEN_CONF[a.confianza] - ORDEN_CONF[b.confianza]; });
      return {
        id: m.id,
        ligado: ls.map(function (l) { return l.de === m.id ? l.a : l.de; }).join(' · '),
        tipo: ls.map(function (l) { return l.tipo; }).join(' · '),
        confianza: ls.map(function (l) { return l.confianza; }).join(' · '),
        motivos: ls.map(function (l) { return l.favor.join(', ') + (l.contra.length ? ' / en contra: ' + l.contra.join(', ') : ''); }).join(' | '),
      };
    });
  }

  var COLS_LIGAS = [['Tipo', 12], ['Confianza', 10], ['De (ID)', 26], ['A (ID o folio)', 26], ['Monto', 14], ['Fecha de', 11], ['Fecha a', 11],
    ['Cuenta de', 16], ['Cuenta a', 16], ['Lote', 18], ['A favor', 60], ['En contra', 50]];

  /** Hoja «Ligas» (una fila por liga) y «Sin pareja», con su resumen por tipo y confianza. */
  function hojasLigas(movs, res, nMovs) {
    var porId = {}; movs.forEach(function (m) { porId[m.id] = m; });
    var t = [COLS_LIGAS.map(function (c) { return c[0]; })];
    res.ligas.slice().sort(function (a, b) { return a.tipo < b.tipo ? -1 : a.tipo > b.tipo ? 1 : ORDEN_CONF[a.confianza] - ORDEN_CONF[b.confianza]; }).forEach(function (l) {
      var d = porId[l.de] || {}, a = porId[l.a] || {};
      t.push([l.tipo, l.confianza, l.de, l.a, l.monto, fechaTexto(d.fecha), fechaTexto(a.fecha), d.cta || '', a.cta || '', l.lote || d.lote || '', l.favor.join(', '), l.contra.join(', ')]);
    });
    var res2 = {};
    res.ligas.forEach(function (l) { var k = l.tipo + '|' + l.confianza; var o = res2[k] || (res2[k] = { n: 0, monto: 0 }); o.n++; o.monto += Math.abs(l.monto); });
    var sp = {};
    res.sinPareja.forEach(function (s) { var o = sp[s.tipo] || (sp[s.tipo] = { n: 0, monto: 0 }); o.n++; o.monto += Math.abs(s.monto); });
    var resumen = [['Ligas entre movimientos', ''], ['Movimientos de banco', nMovs || movs.length], ['Ligas', res.ligas.length], ['Sin pareja (se esperaba una)', res.sinPareja.length], ['', ''],
      ['Tipo', 'Confianza', 'Ligas', 'Monto']];
    Object.keys(res2).sort().forEach(function (k) { var p = k.split('|'); resumen.push([p[0], p[1], res2[k].n, r2(res2[k].monto)]); });
    resumen.push(['', ''], ['Sin pareja', '', 'Casos', 'Monto']);
    Object.keys(sp).sort().forEach(function (k) { resumen.push([k, '', sp[k].n, r2(sp[k].monto)]); });
    resumen.push(['', ''], ['Cómo leerlo', '']);
    [
      'ID = EMPRESA-MesPoliza-TIPO-NUM.línea. Las ligas al COMER van como EMPRESA-COMER-folio.',
      'Alta: una señal dura (misma póliza, folio, S#, la póliza citada) y nada en contra. Media: monto y fecha exactos con un solo candidato, o señal dura con algo en contra. Baja: revisar a mano.',
      'Las ligas no cambian las cifras del reporte: explican de dónde viene y a dónde va cada peso.',
    ].forEach(function (x) { resumen.push([x]); });
    var s = [['Tipo', 'ID o folio', 'Monto', 'Por qué no tiene pareja']];
    res.sinPareja.forEach(function (x) { s.push([x.tipo, x.id, x.monto, x.motivo]); });
    var todas = function (n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; };
    return [
      { nombre: 'Ligas', filas: t, opciones: { filtro: true, fijar: true, anchos: COLS_LIGAS.map(function (c) { return c[1]; }), destacar: todas(COLS_LIGAS.length) } },
      { nombre: 'Ligas resumen', filas: resumen, opciones: { anchos: [40, 12, 10, 16] } },
      { nombre: 'Sin pareja', filas: s, opciones: { filtro: true, fijar: true, anchos: [14, 26, 14, 70], destacar: [0, 1, 2, 3] } },
    ];
  }

  /**
   * Agrega las ligas a las hojas de Macro.hojasSalida: cinco columnas al final de «Resultado» (ID, Ligado con,
   * Tipo de liga, Confianza, Motivos) y las hojas Ligas, Ligas resumen y Sin pareja.
   */
  function agregarAHojas(hojas, filasMacro, movs, res) {
    var cols = columnasDe(filasMacro, movs, res);
    var out = hojas.map(function (h) {
      if (h.nombre !== 'Resultado') return h;
      var n0 = h.filas[0].length;
      var filas = h.filas.map(function (f, i) {
        if (i === 0) return f.concat(['ID', 'Ligado con', 'Tipo de liga', 'Confianza', 'Motivos']);
        var c = cols[i - 1];
        return f.concat([c.id, c.ligado, c.tipo, c.confianza, c.motivos]);
      });
      var op = {}; for (var k in h.opciones) op[k] = h.opciones[k];
      op.anchos = (op.anchos || []).concat([26, 28, 14, 12, 60]);
      op.destacar = (op.destacar || []).concat([n0, n0 + 1, n0 + 2, n0 + 3, n0 + 4]);
      return { nombre: h.nombre, filas: filas, opciones: op };
    });
    return out.concat(hojasLigas(movs, res));
  }

  /** Atajo para un solo ERP (pantalla Macro ERP y excel.cjs): ligas dentro del archivo y con su COMER. */
  function deArchivo(valores, rs, opciones) {
    var o = opciones || {};
    var movs = movimientos(polizas(valores, rs), o);
    var comer = {}; if (o.folios) comer[rs] = o.folios;
    return { movs: movs, res: ligar(movs, { comer: comer, empresas: o.empresas, soloArchivo: true }) };
  }

  return { polizas: polizas, movimientos: movimientos, foliosComer: foliosComer, ligar: ligar, agregarAHojas: agregarAHojas, hojasLigas: hojasLigas,
    columnasDe: columnasDe, deArchivo: deArchivo, serie: serie, fechaTexto: fechaTexto };
})();
