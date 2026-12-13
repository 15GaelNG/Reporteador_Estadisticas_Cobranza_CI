/**
 * Los 24 renglones de siempre del Reporte de Estadísticas (hoja "TOTAL <MES>" del
 * "Reporte por observaciones"), en su orden, con el bloque al que pertenecen, de dónde
 * sale cada uno y cómo entra al total:
 *
 *   neto = Σ renglones 1..20  −  Σ renglones 22..24        (21 es informativo, no suma)
 *
 * Lógica pura: no usa servicios de Google, así que corre igual en Apps Script y en Node
 * (las pruebas lo cargan en un contexto compartido, como Apps Script).
 */
var Renglones = (function () {
  // fuente: comer = Neodata Comer (Obs CI 1) · banco = hoja Banco del COMER (cruce y totales)
  //         hoja1 = cruce ERP vs Comer (columna Descripción) · ajuste = captura manual
  // signo: +1 suma, -1 resta, 0 informativo
  var LISTA = [
    { n: 1, clave: 'ENGANCHE', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 2, clave: 'ABONO A CAPITAL', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 3, clave: 'MES CORRIENTE', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 4, clave: 'MES ADELANTADO', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 5, clave: 'MES VENCIDO', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 6, clave: 'PAGO DE CONTADO', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 7, clave: 'CESIÓN DE DERECHOS', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 8, clave: 'DINERO EXCEDENTE', bloque: 'COBRANZA', fuente: 'banco', signo: 1 },
    { n: 9, clave: 'OOAM', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 10, clave: 'MODIFICACIÓN DE PAGOS', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 11, clave: 'TRASPASO INTERNO', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 12, clave: 'IDENTIFICADO DEL MES', bloque: 'COBRANZA', fuente: 'comer', signo: 1 },
    { n: 13, clave: 'NO APLICADOS', bloque: 'ERP', fuente: 'hoja1', signo: 1 },
    { n: 14, clave: 'PREDIALES', bloque: 'ERP', fuente: 'hoja1', signo: 1 },
    { n: 15, clave: 'GASTOS ADMON', bloque: 'ERP', fuente: 'hoja1', signo: 1 },
    { n: 16, clave: 'DESLINDES', bloque: 'ERP', fuente: 'hoja1', signo: 1 },
    { n: 17, clave: 'NO ESPECIFICADOS', bloque: 'ERP', fuente: 'hoja1', signo: 1 },
    { n: 18, clave: 'CONTABILIDAD (+)', bloque: 'CONTA', fuente: 'banco', signo: 1 },
    { n: 19, clave: 'OOAM2', bloque: 'CONTA', fuente: 'ajuste', signo: 1, nombre: 'OOAM (Contabilidad)' },
    { n: 20, clave: 'INVEX', bloque: 'CONTA', fuente: 'ajuste', signo: 1 },
    { n: 21, clave: 'CUENTA DE ORDEN', bloque: 'INFORMATIVO', fuente: 'comer', signo: 0 },
    { n: 22, clave: 'TRASPASOS INTERNOS', bloque: 'RESTAS', fuente: 'banco', signo: -1 },
    { n: 23, clave: 'CONTABILIDAD (-)', bloque: 'RESTAS', fuente: 'banco', signo: -1 },
    { n: 24, clave: 'INVERSAS', bloque: 'RESTAS', fuente: 'banco', signo: -1 },
  ];
  LISTA.forEach(function (r) { r.nombre = r.nombre || r.clave; });

  var BLOQUES = {
    COBRANZA: { nombre: 'Cobranza de clientes', fuente: 'Neodata Comer' },
    ERP: { nombre: 'Ingresos en ERP sin aplicar en Comer', fuente: 'Cruce ERP vs Comer' },
    CONTA: { nombre: 'Registros de Contabilidad', fuente: 'Conciliación (hoja Banco)' },
    INFORMATIVO: { nombre: 'Informativo (no suma)', fuente: 'Neodata Comer' },
    RESTAS: { nombre: 'Conceptos que se restan', fuente: 'Conciliación (hoja Banco)' },
  };

  // Componentes de cada monto, en el orden de las columnas del reporte
  var COMPONENTES = ['moratorio', 'capital', 'iva', 'interes', 'monto'];

  var porClave = {};
  LISTA.forEach(function (r) { porClave[r.clave] = r; });

  /** Etiquetas tal como llegan de Neodata → clave del renglón (acentos y variantes). */
  function normalizar(texto) {
    var s = String(texto == null ? '' : texto).trim().toUpperCase().replace(/\s+/g, ' ');
    var alias = {
      'MODIFICACION DE PAGOS': 'MODIFICACIÓN DE PAGOS',
      'CESION DE DERECHOS': 'CESIÓN DE DERECHOS',
      'IDENTIFICADOS DEL MES': 'IDENTIFICADO DEL MES',
    };
    return alias[s] || s;
  }

  function de(clave) { return porClave[clave] || null; }

  /** Totales de una fila de montos por renglón: { bruto, informativo, restas, neto }. */
  function totales(montoDe) {
    var bruto = 0, restas = 0, informativo = 0;
    LISTA.forEach(function (r) {
      var v = Number(montoDe(r.clave)) || 0;
      if (r.signo > 0) bruto += v;
      else if (r.signo < 0) restas += v;
      else informativo += v;
    });
    return { bruto: redondear(bruto), informativo: redondear(informativo), restas: redondear(restas), neto: redondear(bruto - restas) };
  }

  function redondear(v) { return Math.round((Number(v) || 0) * 100) / 100; }

  return { LISTA: LISTA, BLOQUES: BLOQUES, COMPONENTES: COMPONENTES, de: de, normalizar: normalizar, totales: totales, redondear: redondear };
})();
