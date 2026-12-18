/**
 * Paso 1 de la macro (Menú_Estadisticas.bas, opción 1 «Clasificar la tabla NEODATA» y lo que corre después:
 * DESARROLLO, GPH COMER y CD MESES), sin VBA.
 *
 * Recibe la hoja «Hoja 1» de un COMER (el crudo de NEODATA) y devuelve la hoja «Editado»: las mismas columnas que deja
 * la macro, con DESARROLLO, Obs CI 1, Obs CI 2 y una columna «Regla CI» que dice qué regla puso cada etiqueta.
 *
 * Por omisión se aplican todas las CORRECCIONES: son arreglos a errores de la macro y van siempre.
 * `replica: true` da la macro vieja tal cual (solo para compararla con lo que dejó CI);
 * `correcciones: { k: true }` prende solo esas (para medir cada una por separado).
 *
 * Cómo se lee la macro: cada paso filtra la tabla y escribe en las filas visibles. El filtro «Obs CI 1 vacío»
 * (Field 23) se pone al principio y no se quita hasta el final, así que cada paso solo etiqueta lo que sigue vacío.
 *
 * Lógica pura (sin servicios de Google). Fechas como número de serie de Excel (así las entrega Xlsx).
 */
var MacroComer = (function () {
  /** Columnas que deja la macro en Editado (BorrarCol borra las demás por posición; aquí van por nombre). */
  var COLUMNAS = ['Folio', 'Contrato', 'NombreCliente', 'CuentaBanco', 'Banco', 'Proyecto', 'NombreProyecto', 'Vivienda',
    'FechaDocumento', 'MontoDocumento', 'MontoPagoMoratorio', 'MontoPagoIvaMoratorio', 'MontoPagoCapital', 'MontoExcedente',
    'MontoPagoIvaDocumento', 'MontoPagoInteres', 'MontoTotalAplicadoDocumento', 'DescripcionDocumento', 'FechaAplicacion',
    'DescripcionPlanPago', 'FechaDeposito', 'ObservacionesDeposito'];

  var SEMILLA = {
    cuentasOrden: ['123456', '12345'],
    bancosEua: ['*BANK*', '*chase*'],
    /**
     * Cuentas de bancos de EUA (corrección «cuentaseua»). NO van en el código (el repositorio es público): se pasan en
     * opciones.cuentasEua; las herramientas locales las leen de reporteador-datos/config/cuentas-eua.json.
     */
    cuentasEua: [],
    bancoOoam: '*OOAM*',
  };

  /** Arreglos opcionales (todos apagados = réplica exacta). */
  var CORRECCIONES = {
    che: 'Enganche con errores de dedo: «ENCGANCHE», «ENAGNCHE», «ENGANHCE»… cuentan como enganche (patrón E…CHE). La macro buscaba *che*: en jul–nov nunca atrapó un «cheque», solo esos errores, y no atrapaba «ENGANHCE».',
    acentos: 'Acentos: «CESIÓN» con acento también cuenta como cesión. La macro buscaba *cesion* tal cual.',
    ti: 'Traspaso interno: solo si la observación empieza con «TI » o «TI-». La macro buscaba TI*, que también atrapaba «TIENDA», «TIPO»…',
    eua: 'Bancos de EUA con NO IDEN, POLIZA INV o TI: el mismo concepto que una cuenta de México. La macro ponía «.», que no suma en ningún concepto, y CI lo decidía a mano cada mes.',
    cuentaseua: 'Bancos de EUA reconocidos también por número de cuenta (Bank of America, Chase, PNC), no solo porque el nombre del banco diga «BANK» o «chase».',
    ordengph: 'Cuenta de orden también cuando el banco se llama «CUENTA DE ORDEN» o el tipo de observación de Neodata es CUENTA DE ORDEN, BONIFICACION o BONO POR TIERRA (bonificaciones de GPH: no es dinero que entre al banco). La macro solo veía las cuentas 123456 y 12345.',
    tipoobs: 'Se lee la columna TipoObservacion (catálogo de Neodata): DEPOSITO NO IDENTIFICADO → IDENTIFICADO DEL MES y POLIZA INVERSA → MODIFICACIÓN DE PAGOS, aunque el texto de la observación no lo diga. La macro solo leía el texto libre.',
    variantes: 'Variantes de escritura: «TRASPASO INTERNO» escrito completo cuenta como TI; «NO  IDEN» (doble espacio), «NO INDE», «NO INDEN» cuentan como NO IDEN; «BONO A CAPITAL» (sin la A) cuenta como abono a capital.',
  };

  function todas() { var t = {}; Object.keys(CORRECCIONES).forEach(function (k) { t[k] = true; }); return t; }

  var MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

  function texto(v) { return String(v === undefined || v === null ? '' : v).trim(); }
  function sinAcentos(s) {
    return String(s).toUpperCase().replace(/[ÁÀÄ]/g, 'A').replace(/[ÉÈË]/g, 'E').replace(/[ÍÌÏ]/g, 'I').replace(/[ÓÒÖ]/g, 'O')
      .replace(/[ÚÙÜ]/g, 'U').replace(/Ñ/g, 'N').replace(/[\u00a0\t\r\n]/g, ' ');
  }
  /** Normalizar de la macro (GPH_/CES_Normalizar): mayúsculas, sin acentos, espacios colapsados. */
  function normalizar(s) { return sinAcentos(texto(s)).replace(/ {2,}/g, ' ').trim(); }
  /** «Like» de Excel (AutoFilter): * y ?, sin distinguir mayúsculas. */
  function like(patron) {
    var s = texto(patron).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp('^' + s + '$', 'i');
  }
  function serial(anio, mes) { return Math.round(Date.UTC(anio, mes - 1, 1) / 86400000) + 25569; }

  /** «2026-11» o «Noviembre 2026» → { anio, mes }. */
  function mesDe(v) {
    var s = normalizar(v), m = /^(\d{4})-(\d{1,2})$/.exec(s);
    if (m) return { anio: +m[1], mes: +m[2] };
    m = /^([A-Z]+)\s+(\d{4})$/.exec(s);
    if (m) {
      var t = m[1] === 'SETIEMBRE' ? 'SEPTIEMBRE' : m[1];
      for (var k = 0; k < 12; k++) if (t.length >= 3 && MESES[k].indexOf(t) === 0) return { anio: +m[2], mes: k + 1 };
    }
    return null;
  }

  /** Año y mes de una fecha (como CES_AnioMes): número de serie o texto AAAA-MM-DD / DD-MM-AAAA. */
  function anioMes(v) {
    if (typeof v === 'number' && isFinite(v)) {
      if (v < 1 || v >= 2958466) return null;
      var d = new Date(Math.round((v - 25569) * 86400000));
      return { anio: d.getUTCFullYear(), mes: d.getUTCMonth() + 1 };
    }
    var s = texto(v), m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
    if (m && +m[2] >= 1 && +m[2] <= 12) return { anio: +m[1], mes: +m[2] };
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
    if (m && +m[2] >= 1 && +m[2] <= 12) return { anio: +m[3], mes: +m[2] };
    return null;
  }

  // ---- GPH COMER: conceptos homologados (el orden es la prioridad) ----
  var GPH = [
    ['GARANTIA DE CONSTRUCCION', /GARANTIA\s+(DE\s+)?CONSTRUCCION|\bGARA\.?\s+CONSTRUCCION/i],
    ['MULTA', /\bMULTA/i], ['SANCION', /\bSANCION/i], ['LIMPIEZA DE LOTE', /LIMPIEZA\s+(DE\s+)?LOTE/i],
    ['FONDO DE RESERVA', /FONDO\s+(DE\s+)?RESERVA/i], ['FAMILY CLUB', /FAMILY\s+CLUB/i], ['CASA CLUB', /CASA\s+CLUB/i],
    ['CREDENCIAL', /CREDENCIAL/i], ['TAG', /\bTAG\b|CALCOMANIAS?|\bACCESOS\b/i],
    ['MANTENIMIENTO', /MANTENIMIENTO|\bMANTTO|\bMTTO/i], ['MEMBRESIAS', /MEMBRESIAS?/i],
  ];
  var GPH_FC = /MANTENIMIENTO\s*-\s*FC\b/i;
  function conceptoGph(txt, otro, aplicaFC) {
    if (!txt) return '';
    for (var k = 0; k < GPH.length; k++) {
      if (!GPH[k][1].test(txt)) continue;
      if (aplicaFC && GPH[k][0] === 'MANTENIMIENTO' && GPH_FC.test(txt) && !GPH[9][1].test(otro)) continue;
      return GPH[k][0];
    }
    return '';
  }

  /**
   * «Hoja 1» → «Editado».
   *   valores   arreglo de arreglos de «Hoja 1» (encabezado en la fila 0)
   *   opciones  { mes: '2026-11', rs: 'CIB', gph: bool (por omisión rs === 'GPH'), replica: bool, correcciones: { … }, cuentasEua: [números de cuenta] }
   * Devuelve { encabezado, filas, reglas, resumen }: filas ya en el orden de columnas de Editado.
   */
  function editado(valores, opciones) {
    var o = opciones || {}, cor = o.replica ? {} : o.correcciones || todas();
    var mt = mesDe(o.mes);
    if (!mt) throw new Error('Falta el mes de trabajo (AAAA-MM)');
    if (!valores || !valores.length) throw new Error('La hoja «Hoja 1» está vacía');
    var enc = valores[0].map(texto), ix = {};
    enc.forEach(function (h, j) { if (ix[h] === undefined) ix[h] = j; });
    var faltan = COLUMNAS.filter(function (c) { return ix[c] === undefined; });
    if (faltan.length) throw new Error('«Hoja 1» no trae las columnas: ' + faltan.join(', '));
    var gph = o.gph === undefined ? texto(o.rs).toUpperCase() === 'GPH' : !!o.gph;
    var cDescObs = ix.DescripcionObservacion;
    if (gph && cDescObs === undefined) throw new Error('GPH: «Hoja 1» no trae DescripcionObservacion');

    var cuentasOrden = {}; SEMILLA.cuentasOrden.forEach(function (c) { cuentasOrden[c] = true; });
    var reOoam = like(SEMILLA.bancoOoam), reEua = SEMILLA.bancosEua.map(like);
    var prep = cor.acentos ? sinAcentos : function (s) { return s; };
    var L = function (p) { return like(cor.acentos ? sinAcentos(p) : p); };
    var reNoIden = L('*NO IDEN*'), rePolInv = L('*POLIZA INV*');
    var reTi = cor.ti ? /^TI[\s\-.]/i : L('TI*');
    var reCesion = L('*cesion*'), reAbono = L('*abono*'), reChe = cor.che ? /\bE[NGAC]{2,6}(CHE|HCE)\b/i : L('*che*');
    var reNoIdenVar = /\bNO\s*(IDEN|INDE)/i, reTiTexto = /^TRASPASO\s+INTERNO/i, reAbonoVar = /\bA?BONO\s+(A\s+)?CAPITA/i;
    var cuentasEua = {}; (o.cuentasEua || SEMILLA.cuentasEua).forEach(function (c) { cuentasEua[String(c).replace(/\D/g, '').replace(/^0+/, '')] = true; });
    var cTipoObs = ix.TipoObservacion;
    var reAnticipo = L('*anticipo*'), reApartado = L('*apartado*'), reContado = L('*contado*');
    var ini = serial(mt.anio, mt.mes), sig = serial(mt.anio + Math.floor(mt.mes / 12), (mt.mes % 12) + 1);

    var filas = [], reglas = [], conteo = {};
    for (var i = 1; i < valores.length; i++) {
      var f = valores[i];
      if (!f || !f.some(function (x) { return texto(x) !== ''; })) continue;
      var v = function (c) { var x = f[ix[c]]; return x === undefined || x === null ? '' : x; };
      var cuenta = texto(v('CuentaBanco')), banco = prep(texto(v('Banco')));
      var obsDep = prep(texto(v('ObservacionesDeposito'))), doc = prep(texto(v('DescripcionDocumento')));
      var obs1 = '', obs2 = '', regla = '';
      var pon = function (et, r) { if (!obs1) { obs1 = et; regla = r; } };
      var tobs = cTipoObs === undefined ? '' : sinAcentos(texto(f[cTipoObs]));
      var obsV = cor.variantes ? obsDep.replace(/\s+/g, ' ') : obsDep;

      if (cuentasOrden[cuenta]) pon('CUENTA DE ORDEN', 'cuenta ' + cuenta);
      if (cor.ordengph && /CUENTA DE ORDEN/i.test(banco)) pon('CUENTA DE ORDEN', 'banco «CUENTA DE ORDEN»');
      if (cor.ordengph && /^(CUENTA DE ORDEN|BONIFICACION|BONO POR TIERRA)$/.test(tobs)) pon('CUENTA DE ORDEN', 'tipo observación ' + tobs);
      if (reOoam.test(banco)) pon('OOAM', 'banco OOAM');
      var eua = reEua.some(function (re) { return re.test(banco); }) ||
        (!!cor.cuentaseua && !!cuentasEua[cuenta.replace(/\D/g, '').replace(/^0+/, '')]);
      if (eua) {
        if (cor.eua) { /* sin «.»: siguen la cascada como cualquier cuenta de México */ }
        else if (reNoIden.test(obsDep)) pon('.', 'banco EUA + NO IDEN');
        else if (rePolInv.test(obsDep)) pon('.', 'banco EUA + POLIZA INV');
        else if (reTi.test(obsDep)) pon('.', 'banco EUA + TI');
        // AsignarCuentaBanco: los de EUA que siguen sin etiqueta (Excel concatena el valor tal cual, con su espacio final si lo trae)
        if (!obs1) cuenta = String(v('CuentaBanco')) + ' - 1';
      }
      if (reCesion.test(doc)) pon('CESIÓN DE DERECHOS', 'documento cesion');
      if (reNoIden.test(obsDep)) pon('IDENTIFICADO DEL MES', 'observación NO IDEN');
      if (cor.variantes && reNoIdenVar.test(obsV)) pon('IDENTIFICADO DEL MES', 'observación NO IDEN (variante de escritura)');
      if (cor.tipoobs && /^DEPOSITO NO IDENTIFICADO/.test(tobs)) pon('IDENTIFICADO DEL MES', 'tipo observación DEPOSITO NO IDENTIFICADO');
      if (rePolInv.test(obsDep)) pon('MODIFICACIÓN DE PAGOS', 'observación POLIZA INV');
      if (cor.tipoobs && /^POLIZA INVERSA/.test(tobs)) pon('MODIFICACIÓN DE PAGOS', 'tipo observación POLIZA INVERSA');
      if (reTi.test(obsDep)) pon('TRASPASO INTERNO', 'observación TI');
      if (cor.variantes && reTiTexto.test(obsV)) pon('TRASPASO INTERNO', 'observación «TRASPASO INTERNO» escrito completo');
      if (reAbono.test(doc)) pon('ABONO A CAPITAL', 'documento abono');
      if (cor.variantes && reAbonoVar.test(doc)) pon('ABONO A CAPITAL', 'documento abono (variante de escritura)');
      if (reChe.test(doc)) pon('ENGANCHE', cor.che ? (/ENGANCHE/i.test(doc) ? 'documento enganche' : 'documento enganche (error de dedo)') : 'documento *che*');
      if (reAnticipo.test(doc)) pon('ENGANCHE', 'documento anticipo');
      if (reApartado.test(doc)) pon('ENGANCHE', 'documento apartado');
      if (reContado.test(doc)) pon('PAGO DE CONTADO', 'documento contado');
      var fd = v('FechaDocumento');
      if (typeof fd === 'number' && isFinite(fd)) {
        if (fd < ini) pon('MES VENCIDO', 'fecha documento antes del mes');
        else if (fd < sig) pon('MES CORRIENTE', 'fecha documento en el mes');
        else pon('MES ADELANTADO', 'fecha documento después del mes');
      }
      if (!obs1) regla = 'ninguna regla';
      if (eua && cor.eua && /^observación /.test(regla)) regla += ' (banco EUA)';

      // después de la opción 1: GPH COMER o CD MESES
      if (gph) {
        var ob = normalizar(f[cDescObs]), cl = '';
        if (/TRASPASOS?\s+INTERNOS?/.test(ob)) cl = 'TRASPASO INTERNO';
        else if (/POLIZAS?\s+INVERSAS?/.test(ob)) cl = 'MODIFICACIÓN DE PAGOS';
        else if (/CUENTAS?\s+(DE\s+)?ORDEN/.test(ob)) cl = 'CUENTA DE ORDEN';
        if (cl) { obs1 = cl; obs2 = cl; regla = 'GPH: observación ' + cl; }
        else {
          var td = normalizar(v('DescripcionDocumento')), tp = normalizar(v('DescripcionPlanPago'));
          obs2 = conceptoGph(td, tp, true) || conceptoGph(tp, td, false);
        }
      } else if (normalizar(obs1).indexOf('CESION DE DERECHOS') >= 0) {
        var am = anioMes(fd);
        if (am) {
          var k1 = am.anio * 12 + am.mes, k0 = mt.anio * 12 + mt.mes;
          obs2 = k1 === k0 ? 'MES CORRIENTE' : k1 < k0 ? 'MES VENCIDO' : 'MES ADELANTADO';
        }
      }

      var contrato = texto(v('Contrato')), p = contrato.indexOf('-');
      var fila = COLUMNAS.map(function (c) { return c === 'CuentaBanco' ? (cuenta === texto(v('CuentaBanco')) ? v(c) : cuenta) : v(c); });
      fila.splice(2, 0, p > 0 ? contrato.slice(0, p).trim() : '');
      fila.splice(COLUMNAS.indexOf('Banco') + 2, 0, eua ? 'EUA' : 'México');   // Origen, junto a Banco
      fila.push(obs1, obs2, regla);
      filas.push(fila);
      reglas.push(regla);
      conteo[obs1 || '(vacía)'] = (conteo[obs1 || '(vacía)'] || 0) + 1;
    }
    var encabezado = COLUMNAS.slice();
    encabezado.splice(2, 0, 'DESARROLLO');
    encabezado.splice(COLUMNAS.indexOf('Banco') + 2, 0, 'Origen');   // banco de México o de EUA (Banco como *BANK* o *chase*)
    encabezado.push('Obs CI 1', 'Obs CI 2', 'Regla CI');
    return { encabezado: encabezado, filas: filas, reglas: reglas,
      resumen: { filas: filas.length, gph: gph, mes: mt, porEtiqueta: conteo, correcciones: Object.keys(cor).filter(function (k) { return cor[k]; }) } };
  }

  /** Hojas del Excel de salida: Editado y Resumen. */
  function hojasSalida(res, meta) {
    var m = meta || {};
    var ed = [res.encabezado].concat(res.filas);
    var iTot = res.encabezado.indexOf('MontoTotalAplicadoDocumento'), iO1 = res.encabezado.indexOf('Obs CI 1'), iR = res.encabezado.indexOf('Regla CI');
    var por = {};
    res.filas.forEach(function (f) {
      var k = (f[iO1] || '(vacía)') + '|' + f[iR];
      var o = por[k] || (por[k] = { et: f[iO1] || '(vacía)', regla: f[iR], n: 0, monto: 0 });
      o.n++; o.monto += typeof f[iTot] === 'number' ? f[iTot] : parseFloat(f[iTot]) || 0;
    });
    var cor = res.resumen.correcciones || [];
    var rs = [
      ['Paso 1 de la macro (COMER) sin VBA', ''],
      ['Empresa', m.rs || ''], ['Archivo', m.archivo || ''],
      ['Mes de trabajo', res.resumen.mes.anio + '-' + ('0' + res.resumen.mes.mes).slice(-2)],
      ['Obs CI 2', res.resumen.gph ? 'GPH: concepto (mantenimiento, multa, tag…)' : 'mes de las cesiones de derechos'],
      ['Correcciones', cor.length ? cor.map(function (k) { return k + ': ' + CORRECCIONES[k]; }).join(' · ') : 'ninguna (réplica exacta de la macro)'],
      ['Renglones', res.resumen.filas], ['', ''],
      ['Obs CI 1', 'Regla', 'Renglones', 'Monto aplicado'],
    ];
    Object.keys(por).sort().forEach(function (k) { var o = por[k]; rs.push([o.et, o.regla, o.n, Math.round(o.monto * 100) / 100]); });
    var anchos = res.encabezado.map(function (h) { return /Nombre|Descripcion|Observaciones|Regla/.test(h) ? 30 : 14; });
    return [
      { nombre: 'Resultado', filas: ed, opciones: { filtro: true, fijar: true, anchos: anchos,
        destacar: res.encabezado.map(function (h, j) { return COLUMNAS.indexOf(h) < 0 ? j : -1; }).filter(function (j) { return j >= 0; }) } },
      { nombre: 'Resumen COMER', filas: rs, opciones: { anchos: [34, 40, 12, 16] } },
    ];
  }

  return { COLUMNAS: COLUMNAS, SEMILLA: SEMILLA, CORRECCIONES: CORRECCIONES, editado: editado, hojasSalida: hojasSalida, mesDe: mesDe, like: like, normalizar: normalizar };
})();
