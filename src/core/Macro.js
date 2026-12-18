/**
 * Macro del ERP (antes Menú_Estadisticas.bas, opciones 5 «CrearTabla» y 6 «Descripcion»), sin VBA.
 *
 * Recibe la hoja Sheet1 de un ERP (todas las líneas de póliza del mes) y devuelve la Hoja1:
 * una fila por cada línea que mueve una cuenta de banco, con UNA sola etiqueta.
 *
 * Diferencias con la macro (docs/macro-erp.md):
 *  - Todas las cuentas de banco (1120 y las de EUA dentro de 1160), no solo «1120*»; las de EUA van marcadas USD.
 *  - Todos los tipos de póliza (IC, I, DC, D…). Las IC siguen la cascada de palabras de la macro; las demás se
 *    etiquetan por su contrapartida (las salidas netas que no son de cobranza no entran) (2150-0002 OOAM, 2150-0003 Seguros, 1153 OOAM, 1130 inversiones, 2200 préstamos…).
 *  - Monto neto (cargo − abono): una devolución por IC ya no desaparece.
 *  - OK solo si el folio del depósito está en Comer (el BUSCARV lo hace el código); sin Comer, «SIN BUSCAR».
 *  - Palabras sin los errores de la macro: «gasadmo» se busca, una descripción vacía no es Gastos Admon,
 *    «ref» ya no atrapa «TRANSFERENCIA».
 *  - Nada queda en blanco: «SIN CLASIFICAR». Cada fila dice qué regla la etiquetó.
 *  - Columnas por nombre.
 *
 * Lógica pura (sin servicios de Google). Las reglas vienen en `config` (SEMILLA si no se pasa).
 */
var Macro = (function () {
  var SEMILLA = {
    /** Cuentas de banco: prefijo de la cuenta contable y, si hace falta, texto de su descripción. */
    bancos: [
      { cuenta: '^1120-', moneda: 'MXN' },
      { cuenta: '^1160-', descripcion: '\\b(bank|chase|pnc)\\b', moneda: 'USD' },
    ],
    /** Banco en cuentas de orden: la macro no las tomaba y no son dinero. */
    orden: '^9120-',
    /**
     * Pólizas que no son IC: etiqueta por la contrapartida (las otras cuentas de la póliza). Gana la primera regla
     * que encuentre alguna contrapartida que coincida. `palabras: true` = se decide con la cascada de palabras.
     */
    contrapartidas: [
      { cuenta: '^2150-0002', etiqueta: 'OOAM' },
      { cuenta: '^2150-0003', etiqueta: 'Seguros' },
      { cuenta: '^2150-0005', etiqueta: 'Memorial' },
      { cuenta: '^2150-0004', etiqueta: 'No Especificado', nota: 'depósitos por identificar de Casas' },
      { cuenta: '^2150-0006', etiqueta: 'No Especificado', nota: 'depósitos por identificar de Living' },
      { cuenta: '^1153-', etiqueta: 'OOAM', nota: 'cobro de OOAM con IVA (2140)' },
      { cuenta: '^4600-', etiqueta: 'Intereses de inversion *' },
      { cuenta: '^113[01]-', etiqueta: 'Intereses de inversion *', nota: 'inversiones: van por Contabilidad' },
      { cuenta: '^2150-0001', palabras: true },
      { cuenta: '^1120-', etiqueta: 'Traspaso interno' },
      // E8 (R13): una 1160 que no es banco (no pasó por `bancos`) es un préstamo a parte relacionada, no un traspaso
      { cuenta: '^1160-', etiqueta: 'Financiamiento / partes relacionadas', nota: '1160 que no es banco: préstamo a parte relacionada' },
      // E1 (R1): sin palabra no es dinero de clientes (venta de terreno, maquinaria, factoraje, intereses): Contabilidad
      { cuenta: '^1150-0003|^1150-0099|^4500-0002', palabras: true, sinPalabra: 'Contabilidad', nota: 'gastos admon, predial, deslinde' },
    ],
    /** Lo que no tomó ninguna regla de contrapartida en una póliza que no es IC. */
    otraPoliza: 'Contabilidad',
    /**
     * Cascada de la macro sobre DescripcionPoliza (la primera que coincide gana). Patrón como el «Like» de Excel:
     * * = cualquier texto, sin distinguir mayúsculas. La macro la aplicaba solo a lo que no era OK.
     */
    palabras: [
      { patron: 'poliza*', etiqueta: 'Poliza Inversa' },
      // E6 (R8): «PAGO DESLINDE» gana a Predial y Gastos Admon
      { patron: '*PAGO DESLINDE*', etiqueta: 'Deslinde' },
      { patron: '*gasadmo*', etiqueta: 'Gastos Admon' },
      { patron: '*GASTO ADMINIS*', etiqueta: 'Gastos Admon' },
      { patron: '*predial*', etiqueta: 'Predial' },
      { patron: '*deslinde*', etiqueta: 'Deslinde' },
      { patron: 'CTA*', etiqueta: 'No Especificado' },
      { patron: '*ref*', etiqueta: 'Encontrados', excepto: '*transferencia*' },
      { patron: '*depósito*', etiqueta: 'Encontrados' },
      { patron: '*deposito*', etiqueta: 'Encontrados' },
    ],
    sinClasificar: 'SIN CLASIFICAR',
    /** IC que no están en Comer: antes de las palabras, las subcuentas de depósitos por identificar con dueño. */
    icContrapartidas: [
      { cuenta: '^2150-0002', etiqueta: 'OOAM' },
      { cuenta: '^2150-0003', etiqueta: 'Seguros' },
      { cuenta: '^2150-0005', etiqueta: 'Memorial' },
    ],
    /** Pólizas que no son IC con salida neta del banco y sin contrapartida de cobranza: egresos, no entran a la Hoja1. */
    cobranza: '^(2150|1153)-',
    /** E7 (R12): pólizas sin regla de contrapartida que son créditos, préstamos o partes relacionadas (no suman). */
    financiamiento: { etiqueta: 'Financiamiento / partes relacionadas', cuenta: '^(2200|2190)-',
      texto: 'DISPOSICI?ON? (DE )?CREDITO|DISPOCICION|PRESTAMO|PARTES RELACIONADAS|TRASPASO DE RECURSOS|ENTREGA DE RECURSOS' },
    /** E3 (R3): IC de OOAM que la macro no reconocía («CTA BANC: … CTE: <lote> CON-FAC: …», «PAGO CFDI: …-OOAM-…»). */
    icOoam: 'CON-FAC:|-OOAM-',
    /** Lo que no es OK en cuentas de EUA lleva « (USD)» al final: así no se suma hasta decidir qué hacer con él. */
    marcarUsd: true,
  };

  var COLS = ['Cuenta', 'DescripcionCuenta', 'Proyecto', 'Fecha', 'TipoPoliza', 'NumPoliza', 'DescripcionPoliza',
    'DescripcionPolizaDet', 'Cancelada', 'Cargo', 'Abono'];

  function texto(v) { return String(v === undefined || v === null ? '' : v).trim(); }
  function numero(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(texto(v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function r2(x) { return Math.round(x * 100) / 100; }
  /** Mayúsculas sin acentos, para buscar texto. */
  function sa(s) {
    return texto(s).toUpperCase().replace(/[ÁÀÄ]/g, 'A').replace(/[ÉÈË]/g, 'E').replace(/[ÍÌÏ]/g, 'I').replace(/[ÓÒÖ]/g, 'O').replace(/[ÚÙÜ]/g, 'U');
  }
  var LOTE = /[A-Z0-9]{3,7}-[A-Z]{3,5}[A-Z0-9]?-\d{3}/;
  function fechaIso(v) {
    if (typeof v === 'number' && isFinite(v)) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    var s = texto(v), m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s) || /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    if (!m) return s;
    return m[1].length === 4 ? m[1] + '-' + m[2] + '-' + m[3] : m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  }

  /** «Like» de Excel → RegExp (solo * y ?). */
  function like(patron) {
    var s = texto(patron).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp('^' + s + '$', 'i');
  }

  function preparar(config) {
    var c = config || SEMILLA;
    return {
      bancos: (c.bancos || SEMILLA.bancos).map(function (b) {
        return { cuenta: new RegExp(b.cuenta), descripcion: b.descripcion ? new RegExp(b.descripcion, 'i') : null, moneda: b.moneda || 'MXN' };
      }),
      orden: new RegExp(c.orden || SEMILLA.orden),
      contrapartidas: (c.contrapartidas || SEMILLA.contrapartidas).map(function (r) {
        return { cuenta: new RegExp(r.cuenta), etiqueta: r.etiqueta || '', palabras: !!r.palabras, sinPalabra: r.sinPalabra || '', nota: r.nota || '' };
      }),
      otraPoliza: c.otraPoliza || SEMILLA.otraPoliza,
      palabras: (c.palabras || SEMILLA.palabras).map(function (p) {
        return { re: like(p.patron), patron: p.patron, etiqueta: p.etiqueta, excepto: p.excepto ? like(p.excepto) : null };
      }),
      sinClasificar: c.sinClasificar || SEMILLA.sinClasificar,
      icContrapartidas: (c.icContrapartidas || SEMILLA.icContrapartidas).map(function (r) { return { cuenta: new RegExp(r.cuenta), etiqueta: r.etiqueta }; }),
      cobranza: new RegExp(c.cobranza || SEMILLA.cobranza),
      marcarUsd: c.marcarUsd === undefined ? SEMILLA.marcarUsd : !!c.marcarUsd,
      financiamiento: (function (x) { return { etiqueta: x.etiqueta, cuenta: new RegExp(x.cuenta), texto: new RegExp(x.texto) }; })(c.financiamiento || SEMILLA.financiamiento),
      icOoam: new RegExp(c.icOoam || SEMILLA.icOoam, 'i'),
    };
  }

  /**
   * Número de la cuenta bancaria desde su descripción. La macro tomaba el primer bloque de dígitos, y así
   * «BBVA FID 5678 Cta. 0999888777» e «INVEX 5678» salían las dos «5678» (E9). Ahora: el bloque más largo de 7 o más
   * dígitos; si no hay, el primero (como antes); si no hay ninguno, la cuenta contable.
   */
  function ctaBanco(descripcion, cuenta) {
    var bloques = (texto(descripcion).match(/\d[\d ]*/g) || []).map(function (b) { return b.replace(/\s/g, ''); }).filter(Boolean);
    var largos = bloques.filter(function (b) { return b.length >= 7; }).sort(function (a, b) { return b.length - a.length; });
    return largos[0] || bloques[0] || texto(cuenta);
  }

  /** Folio del depósito: lo que sigue a «…sito » (como ExtraerFolioDos: 4 a 7 dígitos). */
  function folioDe(descripcionDet) {
    var s = texto(descripcionDet), i = s.toLowerCase().indexOf('sito');
    if (i < 0) return '';
    var f = s.substr(i + 5, 7).split(' ')[0];
    return /^\d{4,7}$/.test(f) ? String(parseInt(f, 10)) : '';
  }

  function palabra(cfg, desc) {
    for (var i = 0; i < cfg.palabras.length; i++) {
      var p = cfg.palabras[i];
      if (p.re.test(desc) && !(p.excepto && p.excepto.test(desc))) return { etiqueta: p.etiqueta, regla: 'palabra ' + p.patron };
    }
    return null;
  }

  function banco(cfg, cuenta, descripcion) {
    for (var i = 0; i < cfg.bancos.length; i++) {
      var b = cfg.bancos[i];
      if (b.cuenta.test(cuenta) && (!b.descripcion || b.descripcion.test(descripcion))) return b;
    }
    return null;
  }

  /**
   * Sheet1 → Hoja1.
   *   valores   arreglo de arreglos de la hoja Sheet1 (encabezado en la fila 0)
   *   rs        empresa del archivo
   *   opciones  { config, comer: { folio: monto } | null }  (null = no se pudo buscar → «SIN BUSCAR»)
   * Devuelve { filas, resumen } ; resumen = { lineas, polizas, banco, orden }.
   */
  function hoja1(valores, rs, opciones) {
    var o = opciones || {};
    var cfg = preparar(o.config);
    var comer = o.comer === undefined ? null : o.comer;
    if (!valores || !valores.length) return { filas: [], resumen: { lineas: 0, polizas: 0 } };
    var enc = valores[0].map(texto), ix = {};
    COLS.forEach(function (c) { ix[c] = enc.indexOf(c); });
    var faltan = COLS.filter(function (c) { return ix[c] < 0 && c !== 'Cancelada' && c !== 'Proyecto'; });
    if (faltan.length) throw new Error('Sheet1 de ' + rs + ': faltan columnas ' + faltan.join(', '));
    var v = function (f, c) { return ix[c] < 0 ? '' : f[ix[c]]; };

    // pólizas: todas sus líneas juntas
    var polizas = {}, orden = [], lineas = 0;
    for (var i = 1; i < valores.length; i++) {
      var f = valores[i];
      if (!f || !texto(v(f, 'TipoPoliza'))) continue;
      lineas++;
      var k = texto(v(f, 'TipoPoliza')) + '|' + texto(v(f, 'NumPoliza'));
      if (!polizas[k]) { polizas[k] = []; orden.push(k); }
      polizas[k].push({ f: f, fila: i + 1 });
    }

    var filas = [], enOrden = 0, salidas = 0;
    orden.forEach(function (k) {
      var ls = polizas[k];
      var esBanco = ls.map(function (l) { return banco(cfg, texto(v(l.f, 'Cuenta')), texto(v(l.f, 'DescripcionCuenta'))); });
      if (!esBanco.some(Boolean)) {
        if (ls.some(function (l) { return cfg.orden.test(texto(v(l.f, 'Cuenta'))); })) enOrden++;
        return;
      }
      var contra = [];
      ls.forEach(function (l, j) { if (!esBanco[j]) contra.push(texto(v(l.f, 'Cuenta'))); });
      // otras cuentas de banco de la misma póliza = traspaso entre cuentas propias
      var bancosPol = {};
      ls.forEach(function (l, j) { if (esBanco[j]) bancosPol[texto(v(l.f, 'Cuenta'))] = true; });
      var dePoliza = [];
      ls.forEach(function (l, j) {
        var b = esBanco[j];
        if (!b) return;
        var f = l.f;
        var tipo = texto(v(f, 'TipoPoliza')).toUpperCase();
        var cargo = numero(v(f, 'Cargo')), abono = numero(v(f, 'Abono'));
        var desc = texto(v(f, 'DescripcionPoliza')), det = texto(v(f, 'DescripcionPolizaDet'));
        var folio = folioDe(det) || folioDe(desc);   // E17: si el detalle no trae folio, se busca en la descripción
        var deCobranza = contra.some(function (x) { return cfg.cobranza.test(x); });
        if (tipo !== 'IC' && cargo - abono <= 0 && !deCobranza) { salidas++; return; }
        var r = { rs: rs, cuenta: ctaBanco(v(f, 'DescripcionCuenta'), v(f, 'Cuenta')), cuenta_contable: texto(v(f, 'Cuenta')),
          moneda: b.moneda, tipo: tipo, num_poliza: texto(v(f, 'NumPoliza')), fecha: fechaIso(v(f, 'Fecha')),
          proyecto: texto(v(f, 'Proyecto')), desc_poliza: desc, desc_det: det, folio: folio,
          cargo: r2(cargo - abono), cargo_bruto: r2(cargo), abono: r2(abono),
          contrapartida: contra.slice(0, 6).join(' '), etiqueta: '', regla: '', monto_comer: '', fila_sheet1: l.fila, lote: '' };
        r.dia1 = /-01$/.test(r.fecha) && (tipo === 'IC' || tipo === 'DC');
        if (/^S/i.test(texto(v(f, 'Cancelada')))) { r.etiqueta = 'Cancelada'; r.regla = 'póliza cancelada'; }
        else if (Object.keys(bancosPol).length > 1 && !contra.length) { r.etiqueta = 'Traspaso interno'; r.regla = 'solo cuentas de banco'; }
        else if (tipo === 'IC') etiquetaIc(cfg, r, comer, contra);
        else etiquetaOtra(cfg, r, contra);
        dePoliza.push(r);
      });
      complementariasUsd(dePoliza);
      dePoliza.forEach(function (r) {
        if (cfg.marcarUsd && r.moneda === 'USD' && r.etiqueta !== 'OK') r.etiqueta += ' (USD)';
        filas.push(r);
      });
    });
    return { filas: filas, resumen: { lineas: lineas, polizas: orden.length, banco: filas.length, orden: enOrden, salidas: salidas } };
  }

  /**
   * E4 (R2): en las cuentas USD reales, cada depósito tiene la línea base (dólares) y la complementaria
   * (USD × (TC − 1)). A veces la complementaria viene sin DescripcionPolizaDet: no tiene folio y salía «Encontrados»
   * aunque su base fuera OK. Hereda etiqueta, folio y monto de Comer de la línea USD de la misma póliza que sí trae
   * detalle y es de la misma familia de cuenta (la cuenta contable sin su último segmento).
   */
  function complementariasUsd(dePoliza) {
    var familia = function (c) { return c.split('-').slice(0, -1).join('-'); };
    dePoliza.forEach(function (r) {
      if (r.moneda !== 'USD' || r.desc_det || r.etiqueta === 'Cancelada') return;
      var base = dePoliza.filter(function (b) { return b !== r && b.desc_det && b.moneda === 'USD' && familia(b.cuenta_contable) === familia(r.cuenta_contable); })[0];
      if (!base || base.etiqueta === r.etiqueta) return;
      r.etiqueta = base.etiqueta; r.folio = r.folio || base.folio; r.monto_comer = base.monto_comer; r.lote = r.lote || base.lote;
      r.regla = 'complementaria USD: hereda de su base ' + base.cuenta_contable + ' (' + base.regla + ')';
    });
  }

  /** IC: OK si el folio está en Comer; si no, la cascada de palabras de la macro. */
  function etiquetaIc(cfg, r, comer, contra) {
    if (r.folio && comer && Object.prototype.hasOwnProperty.call(comer, r.folio)) {
      r.etiqueta = 'OK'; r.regla = 'folio en Comer'; r.monto_comer = comer[r.folio];
      return;
    }
    var inv = palabra(cfg, r.desc_poliza);
    if (inv && inv.etiqueta === 'Poliza Inversa') { r.etiqueta = inv.etiqueta; r.regla = inv.regla; return; }
    if (cfg.icOoam.test(r.desc_poliza)) {
      var lt = /CTE:\s*([A-Z0-9][A-Z0-9-]*)/i.exec(r.desc_poliza);
      r.etiqueta = 'OOAM'; r.lote = lt ? lt[1].toUpperCase() : '';
      r.regla = 'IC de OOAM por texto (' + (/CON-FAC:/i.test(r.desc_poliza) ? 'CON-FAC:' : '-OOAM-') + ')';
      return;
    }
    for (var i = 0; i < cfg.icContrapartidas.length; i++) {
      var c = cfg.icContrapartidas[i], hit = contra.filter(function (x) { return c.cuenta.test(x); })[0];
      if (hit) { r.etiqueta = c.etiqueta; r.regla = 'contrapartida ' + hit.slice(0, 9); return; }
    }
    var p = palabra(cfg, r.desc_poliza);
    if (p) { r.etiqueta = p.etiqueta; r.regla = p.regla; }
    else { r.etiqueta = cfg.sinClasificar; r.regla = 'ninguna palabra'; }
    if (!comer && r.etiqueta === 'Encontrados') { r.etiqueta = 'SIN BUSCAR'; r.regla = 'sin Comer de ' + r.rs; }
  }

  /** I, DC, D…: por la contrapartida; si la regla lo pide, con la cascada de palabras. */
  function etiquetaOtra(cfg, r, contra) {
    for (var i = 0; i < cfg.contrapartidas.length; i++) {
      var c = cfg.contrapartidas[i];
      var hit = contra.filter(function (x) { return c.cuenta.test(x); })[0];
      if (!hit) continue;
      if (c.palabras) {
        // «Encontrados» es solo para IC (un depósito que no se ha aplicado); en I/D es dinero sin identificar
        var p = palabra(cfg, r.desc_poliza);
        if (p && p.etiqueta === 'Encontrados') p = null;
        var pre = 'contrapartida ' + hit.slice(0, 9);
        if (p) { r.etiqueta = p.etiqueta; r.regla = pre + ' + ' + p.regla; return; }
        var t = sa(r.desc_poliza), td = sa(r.desc_poliza + ' ' + r.desc_det);
        if (c.sinPalabra) { r.etiqueta = c.sinPalabra; r.regla = pre + ' sin palabra: no es dinero de clientes'; return; }
        // E2 (R4): póliza inversa con el texto en medio («I-204 … POLIZA INVERSA DEPOSITOS POR IDENTIFICAR…») y salida
        if (r.cargo < 0 && /POLIZA INVERSA|POL\. INVERSA/.test(t)) { r.etiqueta = 'Poliza Inversa'; r.regla = pre + ' + «POLIZA INVERSA» en el texto, con salida'; return; }
        // E5 (R6): gastos administrativos / cesión de derechos escritos de otra forma (también en el detalle)
        if (r.cargo > 0 && /GASTOS? ADMINISTRATIV|CESION DE DERECHO|GAS ADMON/.test(td)) { r.etiqueta = 'Gastos Admon'; r.regla = pre + ' + texto gastos administrativos / cesión de derechos'; return; }
        r.etiqueta = 'No Especificado';
        r.regla = pre;
      } else {
        r.etiqueta = c.etiqueta;
        r.regla = 'contrapartida ' + hit.slice(0, 9) + (c.nota ? ' (' + c.nota + ')' : '');
      }
      return;
    }
    // E7 (R12): créditos, préstamos y partes relacionadas. No toma la cobranza de otra empresa (lote + TINTERNO,
    // o «DEPOSITOS ERRONEOS» con lote, contra 2115): esa se queda para las ligas entre empresas.
    var f = cfg.financiamiento, t = sa(r.desc_poliza), tt = sa(r.desc_poliza + ' ' + r.desc_det);
    var es2115 = contra.some(function (x) { return /^2115-/.test(x); });
    var cobranzaOtra = es2115 && LOTE.test(tt) && (/TINTERNO|T\. ?INTERNO|TRASPASO INTERNO|\bTI\b/.test(t) || /ERRONEO/.test(t));
    var hitF = contra.filter(function (x) { return f.cuenta.test(x); })[0];
    if (!cobranzaOtra && (hitF || f.texto.test(t))) {
      r.etiqueta = f.etiqueta; r.regla = hitF ? 'contrapartida ' + hitF.slice(0, 9) + ' (crédito / préstamo)' : 'texto de crédito / préstamo / partes relacionadas';
      return;
    }
    r.etiqueta = cfg.otraPoliza;
    r.regla = 'contrapartida sin regla' + (cobranzaOtra ? ' (parece cobranza de otra empresa: va a ligas)' : '');
  }

  /** Tabla dinámica de la macro: Cta. Banco × etiqueta, ahora con el monto neto. */
  function dinamica(filas) {
    var t = {};
    filas.forEach(function (f) {
      var k = f.rs + '|' + f.cuenta + '|' + f.etiqueta;
      var o = t[k] || (t[k] = { rs: f.rs, cuenta: f.cuenta, moneda: f.moneda, etiqueta: f.etiqueta, n: 0, monto: 0 });
      o.n++; o.monto += f.cargo;
    });
    return Object.keys(t).sort().map(function (k) { t[k].monto = r2(t[k].monto); return t[k]; });
  }

  /** Folios de Comer de una empresa → { folio: monto }. */
  function foliosComer(comer, rs) {
    var m = {};
    (comer || []).forEach(function (p) {
      if (p.rs !== rs) return;
      var f = texto(p.folio).replace(/\D/g, '');
      if (!f) return;
      f = String(parseInt(f, 10));
      m[f] = r2((m[f] || 0) + numero(p.total));
    });
    return m;
  }

  /**
   * Las hojas del Excel de salida (arreglos de arreglos, encabezado primero):
   *   Hoja1          una fila por movimiento de banco, con su etiqueta (columna «Descripción», como la macro)
   *   TablaDinamica  Cta. Banco × etiqueta, monto neto, con totales
   *   Resumen        qué se hizo, cuántas filas por etiqueta y regla, y avisos
   * meta = { rs, archivo, comer: nombre del COMER usado o '' }
   */
  var COLS_HOJA1 = [
    ['Cuenta', 'cuenta_contable', 20], ['Cta. Banco', 'cuenta', 16], ['Moneda', 'moneda', 7], ['Origen', 'origen', 8], ['Proyecto', 'proyecto', 9],
    ['Fecha', 'fecha', 11], ['Día 1', 'dia1', 6], ['TipoPoliza', 'tipo', 7], ['NumPoliza', 'num_poliza', 10],
    ['DescripcionPoliza', 'desc_poliza', 45], ['DescripcionPolizaDet', 'desc_det', 40], ['Folio', 'folio', 10],
    ['Buscador', 'monto_comer', 12], ['Descripción', 'etiqueta', 22], ['Cargo', 'cargo', 14], ['Cargo bruto', 'cargo_bruto', 14],
    ['Abono', 'abono', 14], ['Regla', 'regla', 34], ['Contrapartida', 'contrapartida', 34], ['Lote', 'lote', 16], ['Fila Sheet1', 'fila_sheet1', 9],
  ];

  // columnas que no vienen en Sheet1 (las agrega la macro): encabezado en azul
  var NUEVAS_HOJA1 = { 'Cta. Banco': 1, 'Moneda': 1, 'Origen': 1, 'Día 1': 1, 'Folio': 1, 'Buscador': 1, 'Descripción': 1, 'Cargo bruto': 1, 'Regla': 1, 'Contrapartida': 1, 'Lote': 1, 'Fila Sheet1': 1 };

  function hojasSalida(res, meta) {
    var m = meta || {};
    var h1 = [COLS_HOJA1.map(function (c) { return c[0]; })];
    res.filas.forEach(function (f) {
      h1.push(COLS_HOJA1.map(function (c) {
        var v = f[c[1]];
        if (c[1] === 'dia1') return v ? 'Sí' : '';
        if (c[1] === 'origen') return f.moneda === 'USD' ? 'EUA' : 'México';   // bancos 1160 de EUA (Bank of America, Chase, PNC)
        return v;
      }));
    });

    // tabla dinámica: cuentas en renglones, etiquetas en columnas (de mayor a menor monto absoluto)
    var porEt = {}, porCta = {}, celda = {};
    res.filas.forEach(function (f) {
      var c = f.cuenta + (f.moneda === 'USD' ? ' (USD)' : '');
      porEt[f.etiqueta] = (porEt[f.etiqueta] || 0) + f.cargo;
      porCta[c] = (porCta[c] || 0) + f.cargo;
      celda[c + '|' + f.etiqueta] = (celda[c + '|' + f.etiqueta] || 0) + f.cargo;
    });
    var ets = Object.keys(porEt).sort(function (a, b) { return Math.abs(porEt[b]) - Math.abs(porEt[a]); });
    var ctas = Object.keys(porCta).sort();
    var td = [['Cta. Banco'].concat(ets, ['Total'])];
    ctas.forEach(function (c) {
      td.push([c].concat(ets.map(function (e) { var v = celda[c + '|' + e]; return v === undefined ? '' : r2(v); }), [r2(porCta[c])]));
    });
    var total = 0; ets.forEach(function (e) { total += porEt[e]; });
    td.push(['Total'].concat(ets.map(function (e) { return r2(porEt[e]); }), [r2(total)]));

    // resumen
    var porRegla = {};
    res.filas.forEach(function (f) {
      var k = f.etiqueta + '|' + f.tipo + '|' + f.regla;
      var o = porRegla[k] || (porRegla[k] = { etiqueta: f.etiqueta, tipo: f.tipo, regla: f.regla, n: 0, monto: 0 });
      o.n++; o.monto += f.cargo;
    });
    var dia1 = res.filas.filter(function (f) { return f.dia1 && f.etiqueta !== 'OK'; });
    var rs = [
      ['Macro del ERP (sin VBA)', ''],
      ['Empresa', m.rs || ''],
      ['Archivo ERP', m.archivo || ''],
      ['Comer para el OK', m.comer || 'no se dio: las IC que no son OOAM/Seguros/Memorial ni de palabra salen «SIN BUSCAR»'],
      ['Líneas del Sheet1', res.resumen.lineas],
      ['Pólizas', res.resumen.polizas],
      ['Movimientos de banco en la Hoja1', res.resumen.banco],
      ['Salidas de banco que no son cobranza (no entran)', res.resumen.salidas || 0],
      ['Pólizas en cuentas de orden 9120 (no entran)', res.resumen.orden || 0],
      ['IC/DC del día 1 que no son OK (solo se marcan)', dia1.length],
      ['', ''],
      ['Etiqueta', 'Tipo', 'Regla', 'Movimientos', 'Monto neto'],
    ];
    Object.keys(porRegla).sort().forEach(function (k) { var o = porRegla[k]; rs.push([o.etiqueta, o.tipo, o.regla, o.n, r2(o.monto)]); });
    rs.push(['', ''], ['Cómo leerlo', '']);
    [
      'Descripción = la etiqueta (como la columna de la macro). Cargo = cargo − abono del banco.',
      'OK = el folio del depósito está en el Comer. Buscador = monto con el que está en el Comer.',
      'Las I, DC y D se etiquetan por su contrapartida; esas ya vienen en CONTA (+) de la hoja Banco: no sumarlas dos veces.',
      'Lo que no es OK en cuentas de EUA lleva «(USD)». SIN CLASIFICAR = ninguna regla aplicó: revisar a mano.',
    ].forEach(function (t) { rs.push([t]); });

    return [
      { nombre: 'Resultado', filas: h1, opciones: { filtro: true, fijar: true, anchos: COLS_HOJA1.map(function (c) { return c[2]; }),
        destacar: COLS_HOJA1.map(function (c, j) { return NUEVAS_HOJA1[c[0]] ? j : -1; }).filter(function (j) { return j >= 0; }) } },
      { nombre: 'TablaDinamica', filas: td, opciones: { fijar: true, anchos: [20].concat(ets.map(function () { return 16; }), [16]) } },
      { nombre: 'Resumen', filas: rs, opciones: { anchos: [48, 30, 40, 12, 16] } },
    ];
  }

  /** Cambios contra la macro vieja (para el cuadro de la pantalla y docs/reglas-macro.md). */
  var CAMBIOS = [
    'Todas las cuentas de banco (también las de EUA dentro de 1160) y todos los tipos de póliza (IC, I, DC, D), no solo las IC de 1120.',
    'OK solo si el folio del depósito está en el COMER (antes el BUSCARV se pegaba a mano). Si el detalle no trae folio, se busca en la descripción.',
    'Monto neto (cargo − abono): las devoluciones ya no desaparecen.',
    '«gasadmo» se busca; una descripción vacía ya no es Gastos Admon; «ref» ya no atrapa «TRANSFERENCIA»; nada queda en blanco (SIN CLASIFICAR).',
    'E1: contrapartidas 1150-0003, 1150-0099 y 4500-0002 sin palabra (venta de terreno, maquinaria, factoraje, intereses) → Contabilidad, no NO ESPECIFICADOS.',
    'E2: póliza inversa con «POLIZA INVERSA» en medio del texto y salida → Poliza Inversa (antes se restaba dos veces).',
    'E3: IC de OOAM por texto («CON-FAC:», «-OOAM-») → OOAM, con el lote de «CTE:».',
    'E4: la complementaria de una cuenta en dólares sin descripción hereda la etiqueta de su base en la misma póliza.',
    'E5: «GASTOS ADMINISTRATIVOS», «GAS ADMON» y «CESIÓN DE DERECHOS» en pólizas I/D de depósitos por identificar → Gastos Admon.',
    'E6: «PAGO DESLINDE» gana a Predial y Gastos Admon.',
    'E7: créditos, préstamos y partes relacionadas (contrapartida 2200/2190 o el texto) → Financiamiento / partes relacionadas (no suma).',
    'E8: una 1160 que no es banco es un préstamo a parte relacionada, no un traspaso interno → Financiamiento.',
    'E9: la cuenta bancaria se toma del bloque más largo de 7 o más dígitos (antes dos cuentas distintas podían salir con el mismo número).',
    'Columnas nuevas: Origen (México/EUA), Lote, Regla, Contrapartida, Fila Sheet1.',
  ];

  return { SEMILLA: SEMILLA, CAMBIOS: CAMBIOS, hojasSalida: hojasSalida, hoja1: hoja1, dinamica: dinamica, foliosComer: foliosComer, folioDe: folioDe, ctaBanco: ctaBanco, like: like };
})();
