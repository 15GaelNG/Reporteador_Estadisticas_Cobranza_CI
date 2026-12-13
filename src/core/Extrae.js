/**
 * Bronce → Plata: de los valores crudos de una hoja (arreglo de arreglos, como los entrega la
 * API de Sheets: filas disparejas, vacío = '') a filas limpias con los nombres de docs/esquema.md.
 *
 * Lógica pura (sin servicios de Google) para probarla con los Excel reales en Node.
 * Cada función recibe `valores` de UNA hoja y la razón social del archivo.
 */
var Extrae = (function () {
  /** Columna de Comer (hoja Editado) → campo plata. */
  var COMER = {
    Folio: 'folio', Contrato: 'contrato', Banco: 'banco', CuentaBanco: 'cuenta_banco',
    NombreProyecto: 'nombre_proyecto', DescripcionDocumento: 'desc_documento', DescripcionPlanPago: 'desc_plan',
    'Obs CI 1': 'obs_ci1', FechaAplicacion: 'fecha_aplicacion',
    MontoPagoMoratorio: 'moratorio', MontoPagoCapital: 'capital', MontoPagoIvaDocumento: 'iva',
    MontoPagoInteres: 'interes', MontoTotalAplicadoDocumento: 'total',
  };
  var NUMERICOS = { moratorio: 1, capital: 1, iva: 1, interes: 1, total: 1, cargo: 1, excedente: 1, banco: 1, ic: 1, diferencia: 1 };

  /** Columna de ERP (hoja Hoja1) → campo plata. La de la etiqueta llega a veces como "Descripci?n". */
  var HOJA1 = {
    'Cta. Banco': 'cuenta', TipoPoliza: 'tipo', NumPoliza: 'num_poliza', Fecha: 'fecha', Proyecto: 'proyecto',
    DescripcionPoliza: 'desc_poliza', Cargo: 'cargo', Folio: 'folio',
  };

  var ETIQUETAS_BANCO = { 'IC': 'ic', 'CONTA (+)': 'conta_mas', 'CONTA (-)': 'conta_menos', 'INVERSAS (-)': 'inversas', 'T INTERNOS (-)': 't_internos' };

  function celda(f, j) { var v = f && f[j]; return v === undefined || v === null ? '' : v; }
  function texto(v) { return String(v === undefined || v === null ? '' : v).trim(); }
  function numero(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(texto(v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }
  /** Fechas: del xlsx llegan como número de serie de Excel; se dejan como AAAA-MM-DD (igual que la plata validada). */
  var FECHAS = { fecha_aplicacion: 1, fecha: 1 };
  function fechaIso(v) {
    if (typeof v !== 'number' || !isFinite(v)) return typeof v === 'string' ? v.trim() : v;
    var d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  function esNumero(v) { return typeof v === 'number' && isFinite(v); }

  /** Índice de cada encabezado; `mapa` traduce nombres de columna a campos plata. */
  function indices(encabezado, mapa) {
    var idx = {};
    encabezado.forEach(function (h, j) {
      var k = texto(h);
      if (mapa[k]) idx[mapa[k]] = j;
    });
    return idx;
  }

  function filasCon(valores, idx, rs, faltantes) {
    var campos = Object.keys(idx);
    var out = [];
    for (var i = 1; i < valores.length; i++) {
      var f = valores[i];
      if (!f || !f.length) continue;
      var o = { rs: rs }, vacia = true;
      campos.forEach(function (c) {
        var v = celda(f, idx[c]);
        if (v !== '') vacia = false;
        o[c] = NUMERICOS[c] ? numero(v) : FECHAS[c] ? fechaIso(v) : (typeof v === 'string' ? v.trim() : v);
      });
      if (!vacia) out.push(o);
    }
    if (faltantes.length) throw new Error('Faltan columnas: ' + faltantes.join(', '));
    return out;
  }

  function faltan(idx, requeridos) { return requeridos.filter(function (c) { return !(c in idx); }); }

  /** Hoja "Editado" de un COMER → pagos. */
  function comer(valores, rs) {
    if (!valores.length) return [];
    var idx = indices(valores[0], COMER);
    return filasCon(valores, idx, rs, faltan(idx, ['obs_ci1', 'total']));
  }

  /** Hoja "Hoja1" de un ERP → pólizas IC del cruce, sin las "OK" (ya están en Comer). */
  function hoja1(valores, rs) {
    if (!valores.length) return [];
    var idx = indices(valores[0], HOJA1);
    valores[0].forEach(function (h, j) { if (/^descripci.n$/i.test(texto(h))) idx.etiqueta = j; });
    return filasCon(valores, idx, rs, faltan(idx, ['etiqueta', 'cargo']))
      .filter(function (f) { return texto(f.etiqueta).toUpperCase() !== 'OK'; });
  }

  /**
   * Hoja "Banco" de un COMER (valores de A1:S250). Tres cosas:
   *  - cuentas: una fila por cuenta (columna B) con $ del banco, pólizas IC, TOTAL y DIFERENCIA
   *  - resumen: los totales de la fila "TOTAL …"; debajo vienen las etiquetas (IC, CONTA (+), …)
   *             en la MISMA columna que su valor (no siempre la misma columna en cada empresa)
   *  - cruce:   la tabla BANCO | PÓLIZA IC | NEODATA | … | EXCEDENTE, con el número de cuenta completo
   */
  function banco(valores, rs) {
    var hi = -1;
    for (var i = 0; i < valores.length; i++) {
      if (texto(celda(valores[i], 1)) === 'BANCO' && /IC/.test(texto(celda(valores[i], 3)))) { hi = i; break; }
    }
    if (hi < 0) throw new Error('Hoja Banco de ' + rs + ': no encontré el encabezado BANCO / PÓLIZA IC');
    var enc = (valores[hi] || []).map(texto);
    var col = function (nombre) { return enc.indexOf(nombre); };
    var cBanco = col('$'), cIc = col('PÓLIZA IC'), cTotal = col('TOTAL'), cDif = col('DIFERENCIA');

    var cuentas = [], j = hi + 1;
    while (j < valores.length && texto(celda(valores[j], 1)) && !/^TOTAL/i.test(texto(celda(valores[j], 1)))) {
      var f = valores[j];
      cuentas.push({ rs: rs, cuenta: texto(celda(f, 1)), banco: numero(celda(f, cBanco)), ic: numero(celda(f, cIc)),
        total: numero(celda(f, cTotal)), diferencia: numero(celda(f, cDif)) });
      j++;
    }
    var filaTotal = valores[j] || [], filaEtiq = valores[j + 1] || [];
    var resumen = { rs: rs, banco: numero(celda(filaTotal, cBanco)), ic: 0, conta_mas: 0, conta_menos: 0, inversas: 0, t_internos: 0 };
    filaEtiq.forEach(function (e, k) {
      var campo = ETIQUETAS_BANCO[texto(e)];
      if (campo) resumen[campo] = numero(celda(filaTotal, k));
    });

    var nombres = {};
    cuentas.forEach(function (c) { nombres[c.cuenta] = true; });
    var cruce = [];
    valores.forEach(function (f) {
      var nombre = texto(celda(f, 4));
      if (nombres[nombre] && texto(celda(f, 3)) && esNumero(celda(f, 5))) {
        cruce.push({ rs: rs, cuenta: texto(celda(f, 3)), nombre: nombre, excedente: esNumero(celda(f, 15)) ? celda(f, 15) : 0 });
      }
    });
    return { cuentas: cuentas, resumen: resumen, cruce: cruce };
  }

  /** Hoja "TOTAL <MES>" del Reporte por observaciones oficial (A1:G60) → monto por renglón. */
  function oficial(valores) {
    var por = {}, seccion = 'COBRANZA';
    valores.forEach(function (f) {
      var a = texto(celda(f, 0)), b = texto(celda(f, 1)), g = celda(f, 6);
      if (a === 'ERP' || a === 'GPH' || a === '($ - )') seccion = a;
      if (!b || b === 'TOTAL' || !esNumero(g)) return;
      var r = Renglones.normalizar(b.replace(/^GPH\s+/i, ''));
      if (seccion === 'ERP' && r === 'OOAM') r = 'OOAM2';
      if (!Renglones.de(r)) return;
      por[r] = (por[r] || 0) + g;
    });
    return Object.keys(por).map(function (k) { return { renglon: k, monto: Renglones.redondear(por[k]) }; });
  }

  /** Qué es un archivo según su nombre: { tipo: comer|erp|oficial, rs } o null. */
  function tipoDeArchivo(nombre) {
    var n = texto(nombre);
    var m = /^\d+\.\s*([A-Z]{3})\s+COMER/i.exec(n);
    if (m) return { tipo: 'comer', rs: m[1].toUpperCase() };
    m = /^\d+\.-\s*([A-Z]{3})\s+ERP/i.exec(n);
    if (m) return { tipo: 'erp', rs: m[1].toUpperCase() };
    if (/reporte por observaciones/i.test(n)) return { tipo: 'oficial', rs: '' };
    return null;
  }

  return { COMER: COMER, comer: comer, hoja1: hoja1, banco: banco, oficial: oficial, tipoDeArchivo: tipoDeArchivo };
})();
