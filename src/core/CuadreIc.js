/**
 * Cuadre de la póliza IC con Contabilidad, cuenta por cuenta y razón por razón (docs/cuadre-ic.md).
 *
 *   IC de Contabilidad (renglón INGRESOS COMERCIALIZACION de la hoja de cada cuenta en sus «Conceptos pólizas»)
 *     = lo aplicado en el COMER
 *     + lo que el ERP deja sin aplicar, por razón (Encontrados, OOAM, Seguros, Memorial, Predial, Gastos Admon, Deslinde, No especificado)
 *     + el excedente del COMER
 *     + DIFERENCIA (lo que no se explica; tiene que dar 0).
 *   GPH y MPS no tienen ERP: su IC se compara solo con el COMER.
 *
 * Solo cuentas en pesos. Del COMER no entran las cuentas de EUA (« - 1») ni las cuentas de orden; del ERP, lo que está en dólares.
 * Las cuentas de Contabilidad que comparten cuenta del ERP o del COMER van juntas en un grupo, para no contar nada dos veces.
 * Lo que no liga con ninguna cuenta de Contabilidad va en un renglón aparte: así el total de la empresa siempre es exacto.
 *
 * Además de las razones, cada grupo trae de dónde sale su diferencia (`causas`):
 *   faltantes  IC de Contabilidad − IC del ERP (sin inversas) − COMER de proyectos que no vienen en el ERP: lo que el ERP no trae.
 *   presentes  IC del ERP marcada OK − COMER de los proyectos que sí vienen: depósito y pago no coinciden.
 *   otras      IC del ERP con otra etiqueta (SIN CLASIFICAR, Cancelada…), que no es razón del cuadre.
 *   y, a nivel folio, los depósitos con IC distinta de lo aplicado y los pagos del COMER sin IC.
 *
 * Pura: recibe valores ya leídos (Xlsx) y la salida de Macro.hoja1. Sin nombres de clientes ni folios en la salida.
 */
var CuadreIc = (function () {
  var RAZONES = [
    { id: 'aplicado', nombre: 'Aplicado en el COMER' },
    { id: 'encontrados', nombre: 'Encontrados', etiquetas: ['Encontrados'] },
    { id: 'ooam', nombre: 'OOAM', etiquetas: ['OOAM'] },
    { id: 'seguros', nombre: 'Seguros', etiquetas: ['Seguros'] },
    { id: 'memorial', nombre: 'Memorial', etiquetas: ['Memorial'] },
    { id: 'predial', nombre: 'Predial', etiquetas: ['Predial'] },
    { id: 'gastos', nombre: 'Gastos Admon', etiquetas: ['Gastos Admon'] },
    { id: 'deslinde', nombre: 'Deslinde', etiquetas: ['Deslinde'] },
    { id: 'noesp', nombre: 'No especificado', etiquetas: ['No Especificado', 'No Encontrado'] },
    { id: 'excedente', nombre: 'Excedente (COMER)' },
  ];
  var DE_ETIQUETA = {};
  RAZONES.forEach(function (r) { (r.etiquetas || []).forEach(function (e) { DE_ETIQUETA[e] = r.id; }); });
  var SIN_ERP = { GPH: true, MPS: true };
  var CUENTAS_ORDEN = { '123456': true, '12345': true };
  var CENTAVO = 0.005;

  function texto(v) { return String(v === undefined || v === null ? '' : v).trim(); }
  function numero(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = Number(texto(v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function r2(v) { return Math.round(v * 100) / 100; }
  function mayus(s) { return texto(s).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' '); }
  function mascara(k) { var d = texto(k).replace(/\D/g, ''); return d.length > 6 ? '…' + d.slice(-6) : d; }
  function ceros() { var o = {}; RAZONES.forEach(function (r) { o[r.id] = 0; }); return o; }

  // ---------------------------------------------------------------- Contabilidad
  /**
   * Las cuentas del RESUMEN de los «Conceptos pólizas» de una empresa, con su IC.
   *   resumen: { valores, formulas } de la hoja RESUMEN (formulas: mismo acomodo, '' si la celda no tiene)
   *   hoja(nombre): valores de esa hoja, o null si no existe
   * → [{ fila, nombre, bancos, hoja, ic, usd, notas }]
   *   bancos = la cifra del RESUMEN (columna D); ic = columna D del renglón INGRESOS COMERCIALIZACION de su hoja (arriba de COMPROBACION).
   */
  function conceptos(resumen, hoja, rs) {
    var V = resumen.valores || [], F = resumen.formulas || [], out = [], tomada = {};
    var celda = function (M, r, c) { return (M[r] || [])[c]; };
    for (var r = 2; r < V.length; r++) {
      var nombre = texto(celda(V, r, 1));
      if (!nombre) continue;
      if (/^TOTAL/i.test(nombre)) break;
      if (/^(EMPRESA|MPS)$/i.test(nombre) || nombre.toUpperCase() === rs) continue;
      var f = texto(celda(F, r, 3)), v = celda(V, r, 3);
      var x = { fila: r + 1, nombre: nombre, bancos: typeof v === 'number' ? v : null, hoja: '', ic: 0, usd: false, notas: [] };
      x.usd = rs === 'MPS' || /\bPNC\b|BANK OF AMERICA|CHASE|\bUSD\b/i.test(nombre) || /Wood City/i.test(f);
      if (x.bancos === null) x.notas.push('Contabilidad no trae importe en el RESUMEN');
      var m = /'?([^'!=+]+)'?!\$?D\$?(\d+)/.exec(f);
      if (m) {
        x.hoja = texto(m[1]);
        // hoja(nombre) da los valores, o { valores, formulas } para ver también si la IC se ajustó a mano
        var Hx = hoja(x.hoja), H = Hx && Hx.valores ? Hx.valores : Hx, FH = (Hx && Hx.formulas) || [], tope = Number(m[2]) - 1;
        var etiqueta = H ? mayus(celda(H, tope, 2)) : '';
        if (!H) x.notas.push('el RESUMEN apunta a la hoja «' + x.hoja + '», que no existe');
        // una hoja es una cuenta: su IC cuenta una vez, en el renglón del RESUMEN que apunta a su COMPROBACION
        else if (etiqueta.indexOf('COMPROBA') < 0) x.notas.push('el RESUMEN apunta a la celda ' + (etiqueta || 'sin nombre') + ' de la hoja «' + x.hoja + '», no a COMPROBACION: su IC no se cuenta aquí');
        else if (tomada[x.hoja]) x.notas.push('la hoja «' + x.hoja + '» ya se contó en «' + tomada[x.hoja] + '»');
        else {
          tomada[x.hoja] = x.nombre;
          var hallada = false;
          for (var i = 0; i < Math.min(tope, H.length); i++) {
            if (mayus(celda(H, i, 2)) === 'INGRESOS COMERCIALIZACION') {
              x.ic += numero(celda(H, i, 3)); hallada = true;
              var aj = ajusteManual(texto(celda(FH, i, 3)), numero(celda(H, i, 3)), H);
              if (aj) x.ajuste = aj;
            }
          }
          if (!hallada) x.notas.push('su hoja no trae el renglón INGRESOS COMERCIALIZACION');
        }
      } else if (f) x.notas.push('el RESUMEN no apunta a una hoja (' + f.slice(0, 40) + ')');
      out.push(x);
    }
    return out;
  }

  /**
   * ¿La IC de la hoja es una cifra escrita a mano más o menos celdas? (p. ej. «=365704.25-N51»)
   * → { base, monto: IC − base, formula, noConciliadas: { n, monto } | null }. noConciliadas: las pólizas IC del detalle
   * (columna H = IC, cargo en N) que la hoja marca «No conciliadas», que es lo que Contabilidad suele quitar.
   */
  function ajusteManual(f, valor, H) {
    var m = /^=\s*\+?\s*(-?\d[\d,]*(?:\.\d+)?)\s*([-+]\s*\$?[A-Z]+\$?\d+(?:\s*[-+]\s*\$?[A-Z]+\$?\d+)*)\s*$/i.exec(f || '');
    if (!m) return null;
    var base = numero(m[1]), monto = valor - base;
    if (Math.abs(monto) < CENTAVO) return null;
    var nc = { n: 0, monto: 0 };
    (H || []).forEach(function (r) {
      if (!r || texto(r[7]).toUpperCase() !== 'IC' || typeof r[13] !== 'number') return;
      for (var j = 0; j < r.length; j++) if (/no\s+concilia/i.test(texto(r[j]))) { nc.n++; nc.monto += r[13]; return; }
    });
    return { base: base, monto: monto, formula: f, noConciliadas: nc.n ? nc : null };
  }

  // ---------------------------------------------------------------- ERP y COMER
  /** Cuentas de banco del ERP (solo IC en pesos), de las filas de Macro.hoja1. */
  function erpCuentas(filas) {
    var C = {};
    (filas || []).forEach(function (f) {
      if (f.tipo !== 'IC' || f.moneda === 'USD') return;
      var k = texto(f.cuenta_contable), x = C[k] || (C[k] = { cuenta: k, banco: texto(f.cuenta), ic: 0, icBruto: 0, lab: {}, folios: {} });
      x.ic += f.cargo; x.icBruto += f.cargo_bruto;
      x.lab[f.etiqueta] = (x.lab[f.etiqueta] || 0) + f.cargo;
      if (f.etiqueta === 'OK' && f.folio) x.folios[String(parseInt(f.folio, 10))] = (x.folios[String(parseInt(f.folio, 10))] || 0) + f.cargo;
    });
    return C;
  }

  /** Pagos del COMER (hoja Resultado de Macro COMER) que entran al cuadre: en pesos y sin cuentas de orden. */
  function comerPagos(valores) {
    if (!valores || !valores.length) return [];
    var h = valores[0].map(texto), ix = {};
    h.forEach(function (c, j) { if (ix[c] === undefined) ix[c] = j; });
    ['CuentaBanco', 'Folio', 'Proyecto', 'MontoTotalAplicadoDocumento', 'Obs CI 1'].forEach(function (c) {
      if (ix[c] === undefined) throw new Error('El COMER no trae la columna ' + c);
    });
    var out = [];
    for (var i = 1; i < valores.length; i++) {
      var r = valores[i];
      if (!r || r[ix.CuentaBanco] === undefined || r[ix.CuentaBanco] === '') continue;
      var k = texto(r[ix.CuentaBanco]), obs = mayus(r[ix['Obs CI 1']]);
      if (k.indexOf(' - 1') >= 0 || CUENTAS_ORDEN[k] || obs === 'CUENTA DE ORDEN') continue;
      var fo = texto(r[ix.Folio]).replace(/\D/g, '');
      out.push({ cuenta: k, folio: fo ? String(parseInt(fo, 10)) : '', proyecto: texto(r[ix.Proyecto]),
        monto: numero(r[ix.MontoTotalAplicadoDocumento]), excedente: ix.MontoExcedente === undefined ? 0 : numero(r[ix.MontoExcedente]) });
    }
    return out;
  }

  // ---------------------------------------------------------------- ligas
  /**
   * Números con los que se busca la cuenta, del más largo al más corto: la hoja con sus dígitos juntos («3-020-1» → «30201»)
   * y cada tramo de 4 dígitos o más del nombre y de la hoja. Con sus ceros: «0011» no es «11».
   */
  function numerosDe(x) {
    var vistos = {}, l = [], junta = texto(x.hoja).replace(/\D/g, '');
    [junta].concat((x.nombre + ' ' + x.hoja).match(/\d{4,}/g) || []).forEach(function (g) { if (g.length >= 4 && !vistos[g]) { vistos[g] = 1; l.push(g); } });
    return l.sort(function (a, b) { return b.length - a.length; });
  }
  /**
   * Las claves cuyo número es el buscado, o empieza o termina con él (un fideicomiso «-2» es otra cuenta del ERP con el mismo número);
   * si no hay, la única que lo contiene («1234» en «…12340201»).
   */
  function porDigitos(nums, claves, de) {
    for (var i = 0; i < nums.length; i++) {
      var g = nums[i], d = function (k) { return texto(de(k)).replace(/\D/g, ''); };
      // «empieza con» sin los ceros de la izquierda (el ERP escribe «0123456780202»); «termina con», con ellos («0011» no es «11»)
      var g0 = g.replace(/^0+/, '');
      var ligan = claves.filter(function (k) {
        var s = d(k), s0 = s.replace(/^0+/, '');
        return s0 === g0 || (g0.length >= 4 && s0.length > g0.length && s0.slice(0, g0.length) === g0) || (s.length > g.length && s.slice(-g.length) === g);
      });
      if (ligan.length) return ligan;
      var dentro = claves.filter(function (k) { return d(k).indexOf(g) >= 0; });
      if (dentro.length === 1) return dentro;
    }
    return [];
  }

  /**
   * Liga cada cuenta de Contabilidad con sus cuentas del ERP y sus llaves (CuentaBanco) del COMER.
   *   ERP:   por importe (la IC de Contabilidad es igual a la IC de una sola cuenta del ERP) o por los dígitos del nombre o de la hoja.
   *   COMER: la llave donde el COMER tiene los folios OK de sus cuentas del ERP (80 % o más); si no, por dígitos.
   *   manuales: { 'nombre|hoja': { erp: [...], comer: [...] } } gana sobre lo automático.
   */
  function ligar(cuentas, erp, llaves, manuales) {
    var claves = Object.keys(erp), M = manuales || {};
    // llave del COMER de cada cuenta del ERP, por voto de folios OK
    var deFolio = {};
    llaves.forEach(function (p) { if (p.folio) (deFolio[p.folio] = deFolio[p.folio] || {})[p.cuenta] = 1; });
    var voto = {};
    claves.forEach(function (cu) {
      var cuenta = {}, total = 0;
      Object.keys(erp[cu].folios).forEach(function (fo) { Object.keys(deFolio[fo] || {}).forEach(function (k) { cuenta[k] = (cuenta[k] || 0) + 1; total++; }); });
      var top = Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a]; })[0];
      voto[cu] = top && cuenta[top] >= 0.8 * total ? top : null;
    });
    var llavesComer = Object.keys(llaves.reduce(function (o, p) { o[p.cuenta] = 1; return o; }, {}));
    cuentas.forEach(function (x) {
      x.erp = []; x.comer = []; x.como = { erp: '', comer: '' };
      if (x.usd) return;
      var man = M[x.nombre + '|' + x.hoja];
      var nums = numerosDe(x);
      if (man && man.erp) { x.erp = man.erp.slice(); x.como.erp = 'manual'; }
      else if (claves.length) {
        var cand = Math.abs(x.ic) >= CENTAVO ? claves.filter(function (cu) { return Math.abs(erp[cu].ic - x.ic) < CENTAVO || Math.abs(erp[cu].icBruto - x.ic) < CENTAVO; }) : [];
        if (cand.length === 1) { x.erp = cand; x.como.erp = 'importe'; }
        else {
          var d = porDigitos(nums, claves, function (cu) { return erp[cu].banco; });
          if (cand.length && d.length) d = d.filter(function (c) { return cand.indexOf(c) >= 0; }).length ? d.filter(function (c) { return cand.indexOf(c) >= 0; }) : cand;
          x.erp = d; x.como.erp = d.length ? 'dígitos' : '';
        }
      }
      if (man && man.comer) { x.comer = man.comer.slice(); x.como.comer = 'manual'; return; }
      var porVoto = {};
      x.erp.forEach(function (cu) { if (voto[cu]) porVoto[voto[cu]] = 1; });
      x.comer = Object.keys(porVoto).sort();
      if (x.comer.length) { x.como.comer = 'folios'; return; }
      x.comer = porDigitos(nums, llavesComer, function (k) { return k; });
      x.como.comer = x.comer.length ? 'dígitos' : '';
    });
    // Lo que sigue sin llave del COMER: la única llave libre cuyo total es igual a la IC de la cuenta
    var totalLlave = {}, usada = {};
    llaves.forEach(function (p) { totalLlave[p.cuenta] = (totalLlave[p.cuenta] || 0) + p.monto + p.excedente; });
    cuentas.forEach(function (x) { (x.comer || []).forEach(function (k) { usada[k] = 1; }); });
    cuentas.forEach(function (x) {
      if (x.usd || x.comer.length || Math.abs(x.ic) < CENTAVO) return;
      var c = llavesComer.filter(function (k) { return !usada[k] && Math.abs(totalLlave[k] - x.ic) < CENTAVO; });
      if (c.length !== 1) return;
      x.comer = c; x.como.comer = 'importe'; usada[c[0]] = 1;
      if (!x.erp.length) {
        x.erp = claves.filter(function (cu) { return voto[cu] === c[0]; });
        if (x.erp.length) x.como.erp = 'folios';
      }
    });
  }

  // ---------------------------------------------------------------- cuadre
  /**
   * El cuadre de una empresa.
   *   rs, cuentas: conceptos(…), erpFilas: Macro.hoja1(…).filas (null si no hay ERP), comerValores: hoja Resultado del COMER,
   *   proyectosErp: { proyecto: 1 } de TODO el ERP (cualquier tipo de póliza), manuales: ver ligar.
   * → { rs, conErp, grupos: [...], sinCuenta, fuera: [...], total, avisos }
   */
  function empresa(rs, cuentas, erpFilas, comerValores, opciones) {
    var o = opciones || {}, conErp = !SIN_ERP[rs] && !!erpFilas, avisos = [];
    var erp = conErp ? erpCuentas(erpFilas) : {};
    var pagos = comerPagos(comerValores);
    if (rs === 'MPS') {
      var comer = 0; pagos.forEach(function (p) { comer += p.monto + p.excedente; });
      return { rs: rs, noAplica: 'Contabilidad no le separa la IC a MPS: todas sus cuentas van con su cifra completa. No hay cuadre de IC que hacer.', comer: comer,
        fuera: cuentas.map(function (x) { return { nombre: x.nombre, bancos: x.bancos }; }), avisos: [] };
    }
    var faltaProy = function (p) { return conErp && o.proyectosErp && !o.proyectosErp[p]; };
    var pesos = cuentas.filter(function (x) { return !x.usd; });
    ligar(pesos, erp, pagos, o.manuales);

    // grupos: cuentas que comparten cuenta del ERP o llave del COMER
    var padre = pesos.map(function (_, i) { return i; });
    var raiz = function (i) { while (padre[i] !== i) { padre[i] = padre[padre[i]]; i = padre[i]; } return i; };
    var dueno = {};
    pesos.forEach(function (x, i) {
      x.erp.map(function (c) { return 'E' + c; }).concat(x.comer.map(function (k) { return 'C' + k; })).forEach(function (t) {
        if (dueno[t] === undefined) dueno[t] = i; else padre[raiz(i)] = raiz(dueno[t]);
      });
    });
    var porRaiz = {}, orden = [];
    pesos.forEach(function (x, i) { var r = raiz(i); if (!porRaiz[r]) { porRaiz[r] = []; orden.push(r); } porRaiz[r].push(x); });

    // COMER por llave: aplicado y excedente, de proyectos con y sin ERP; folios
    var porLlave = {};
    pagos.forEach(function (p) {
      var L = porLlave[p.cuenta] || (porLlave[p.cuenta] = { aplicado: 0, excedente: 0, aplicadoSinErp: 0, excedenteSinErp: 0, pagosSinErp: 0, proySinErp: {}, folios: {} });
      L.aplicado += p.monto; L.excedente += p.excedente;
      if (faltaProy(p.proyecto)) { L.aplicadoSinErp += p.monto; L.excedenteSinErp += p.excedente; L.pagosSinErp++; L.proySinErp[p.proyecto] = 1; }
      else if (p.folio) L.folios[p.folio] = (L.folios[p.folio] || 0) + p.monto + p.excedente;
    });
    var usadasE = {}, usadasC = {};

    function calcular(ctas, es, ks) {
      var g = { razones: ceros(), ic: 0, causas: null };
      ctas.forEach(function (x) { g.ic += x.ic; });
      var icErp = 0, ok = 0, inversas = 0, otras = {}, foliosErp = {}, foliosOk = {};
      es.forEach(function (cu) {
        var y = erp[cu]; if (!y) return; usadasE[cu] = 1;
        icErp += y.ic;
        Object.keys(y.lab).forEach(function (l) {
          var v = y.lab[l];
          if (l === 'OK') ok += v;
          else if (DE_ETIQUETA[l]) g.razones[DE_ETIQUETA[l]] += v;
          else if (l === 'Poliza Inversa') inversas += v;
          else otras[l] = (otras[l] || 0) + v;
        });
        Object.keys(y.folios).forEach(function (f) { foliosOk[f] = (foliosOk[f] || 0) + y.folios[f]; });
      });
      var sinErp = { aplicado: 0, excedente: 0, pagos: 0, proyectos: {} }, folios = {};
      ks.forEach(function (k) {
        var L = porLlave[k]; if (!L) return; usadasC[k] = 1;
        g.razones.aplicado += L.aplicado; g.razones.excedente += L.excedente;
        sinErp.aplicado += L.aplicadoSinErp; sinErp.excedente += L.excedenteSinErp; sinErp.pagos += L.pagosSinErp;
        Object.keys(L.proySinErp).forEach(function (p) { sinErp.proyectos[p] = 1; });
        Object.keys(L.folios).forEach(function (f) { folios[f] = (folios[f] || 0) + L.folios[f]; });
      });
      var explicado = 0; Object.keys(g.razones).forEach(function (k) { explicado += g.razones[k]; });
      g.dif = g.ic - explicado;
      if (conErp) {
        var distinto = { n: 0, monto: 0 }, sinIc = { n: 0, monto: 0 };
        Object.keys(folios).forEach(function (f) {
          if (foliosOk[f] === undefined) { if (Math.abs(folios[f]) >= CENTAVO) { sinIc.n++; sinIc.monto += folios[f]; } }
          else if (Math.abs(foliosOk[f] - folios[f]) >= CENTAVO) { distinto.n++; distinto.monto += foliosOk[f] - folios[f]; }
        });
        var otrasT = 0; Object.keys(otras).forEach(function (k) { otrasT += otras[k]; });
        g.causas = {
          faltantes: g.ic - (icErp - inversas) - sinErp.aplicado - sinErp.excedente,
          presentes: ok - (g.razones.aplicado - sinErp.aplicado) - (g.razones.excedente - sinErp.excedente),
          otras: otrasT, otrasEtiquetas: otras, distinto: distinto, comerSinIc: sinIc,
          sinErp: { aplicado: sinErp.aplicado + sinErp.excedente, pagos: sinErp.pagos, proyectos: Object.keys(sinErp.proyectos).sort() },
        };
      } else g.causas = { sinErp: null };
      g.icErp = icErp; g.inversas = inversas;
      return g;
    }

    var grupos = orden.map(function (r) {
      var ctas = porRaiz[r], es = {}, ks = {};
      ctas.forEach(function (x) { x.erp.forEach(function (c) { es[c] = 1; }); x.comer.forEach(function (k) { ks[k] = 1; }); });
      var g = calcular(ctas, Object.keys(es), Object.keys(ks));
      g.cuentas = ctas.map(function (x) { return { nombre: x.nombre, hoja: x.hoja, fila: x.fila, bancos: x.bancos, ic: x.ic, notas: x.notas, como: x.como, ajuste: x.ajuste || null }; });
      // lo que Contabilidad le sumó o quitó a mano a la IC de sus hojas
      var aj = ctas.filter(function (x) { return x.ajuste; });
      g.ajuste = aj.length ? { monto: 0, noConciliadas: null } : null;
      aj.forEach(function (x) {
        g.ajuste.monto += x.ajuste.monto;
        if (x.ajuste.noConciliadas) { var n = g.ajuste.noConciliadas || (g.ajuste.noConciliadas = { n: 0, monto: 0 }); n.n += x.ajuste.noConciliadas.n; n.monto += x.ajuste.noConciliadas.monto; }
      });
      g.erp = Object.keys(es).sort(); g.comer = Object.keys(ks).sort().map(mascara);
      return g;
    });
    var restoE = Object.keys(erp).filter(function (c) { return !usadasE[c]; }), restoC = Object.keys(porLlave).filter(function (k) { return !usadasC[k]; });
    var sinCuenta = calcular([], restoE, restoC);
    sinCuenta.erp = restoE.sort(); sinCuenta.comer = restoC.sort().map(mascara);

    var total = { ic: 0, razones: ceros(), dif: 0 };
    grupos.concat([sinCuenta]).forEach(function (g) {
      total.ic += g.ic; total.dif += g.dif;
      Object.keys(g.razones).forEach(function (k) { total.razones[k] += g.razones[k]; });
    });
    var fuera = cuentas.filter(function (x) { return x.usd; }).map(function (x) { return { nombre: x.nombre, bancos: x.bancos, motivo: 'en dólares' }; });
    pesos.forEach(function (x) { x.notas.forEach(function (n) { avisos.push(x.nombre + ': ' + n); }); });
    grupos.concat([sinCuenta]).forEach(function (g) {
      if (g.causas && g.causas.otras && Math.abs(g.causas.otras) >= CENTAVO) avisos.push((g.cuentas && g.cuentas.length ? g.cuentas[0].nombre : 'Sin cuenta de Contabilidad') + ': el ERP trae IC con etiquetas que no son razón del cuadre (' + Object.keys(g.causas.otrasEtiquetas).join(', ') + ')');
    });
    return { rs: rs, conErp: conErp, grupos: grupos, sinCuenta: sinCuenta, fuera: fuera, total: total, avisos: avisos };
  }

  /** Redondea a centavos todo lo que sea número (para el artefacto). */
  function redondear(x) {
    if (typeof x === 'number') return r2(x);
    if (Array.isArray(x)) return x.map(redondear);
    if (x && typeof x === 'object') { var o = {}; Object.keys(x).forEach(function (k) { o[k] = redondear(x[k]); }); return o; }
    return x;
  }

  return { RAZONES: RAZONES, SIN_ERP: SIN_ERP, conceptos: conceptos, erpCuentas: erpCuentas, comerPagos: comerPagos, ligar: ligar, empresa: empresa, redondear: redondear, mascara: mascara };
})();
