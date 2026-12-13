/**
 * Revisiones de un corte: las "diferencias para ir reportándolas en tiempo real" (junta 11-dic).
 * Cada hallazgo: { regla, nivel: 'error'|'aviso'|'info', rs, detalle, esperado, obtenido, diferencia }
 *
 *   VS_OFICIAL     cada renglón contra el Reporte por observaciones oficial (si ya existe ese mes)
 *   BANCO_VS_CI    por empresa, el total del reporte contra lo que dice el banco (hoja Banco, columna $)
 *   CUENTA_BANCO   cuentas de la hoja Banco cuya suma de pólizas no da lo del banco (DIFERENCIA ≠ 0)
 *   SIN_ETIQUETA   etiquetas de Comer/Hoja1 que no están en CONFIG › ETIQUETAS (dinero que no entra)
 *   POR_CLASIFICAR monto que todavía no tiene producto
 */
var Calidad = (function () {
  var TOLERANCIA = 0.05; // pesos: menos que esto es redondeo

  function revisar(entrada) {
    var e = entrada || {};
    var hechos = e.hechos || [];
    var hallazgos = [];
    var r = Renglones.redondear;

    if (e.oficial && e.oficial.length) {
      var t = Agrega.tabla(hechos).filas;
      var of = {};
      e.oficial.forEach(function (o) { of[Renglones.normalizar(o.renglon)] = (of[Renglones.normalizar(o.renglon)] || 0) + Number(o.monto || 0); });
      t.forEach(function (f) {
        if (!(f.clave in of)) return;
        var d = r(f.monto - of[f.clave]);
        if (Math.abs(d) > TOLERANCIA) {
          hallazgos.push({ regla: 'VS_OFICIAL', nivel: 'error', rs: 'TODAS', detalle: f.n + '. ' + f.nombre, esperado: r(of[f.clave]), obtenido: f.monto, diferencia: d });
        }
      });
    }

    (e.bancoResumen || []).forEach(function (b) {
      if (b.banco == null || b.banco === '') return;
      var neto = Agrega.tabla(hechos, { rs: b.rs }).totales.neto;
      var d = r(neto - Number(b.banco));
      if (Math.abs(d) > TOLERANCIA) {
        hallazgos.push({ regla: 'BANCO_VS_CI', nivel: Math.abs(d) > Math.abs(Number(b.banco)) * 0.01 ? 'aviso' : 'info', rs: b.rs,
          detalle: 'Total del reporte contra el banco', esperado: r(b.banco), obtenido: neto, diferencia: d });
      }
    });

    (e.bancoCuentas || []).forEach(function (c) {
      var d = Number(c.diferencia) || 0;
      if (Math.abs(d) > TOLERANCIA) {
        hallazgos.push({ regla: 'CUENTA_BANCO', nivel: 'aviso', rs: c.rs, detalle: c.cuenta,
          esperado: r(c.banco), obtenido: r(c.total), diferencia: r(d) });
      }
    });

    (e.sinEtiqueta || []).forEach(function (s) {
      hallazgos.push({ regla: 'SIN_ETIQUETA', nivel: Math.abs(s.monto) > TOLERANCIA ? 'error' : 'info', rs: s.rs,
        detalle: s.fuente + ': «' + s.etiqueta + '» (' + s.n + ' movimientos) no está en CONFIG › ETIQUETAS', esperado: 0, obtenido: s.monto, diferencia: s.monto });
    });

    var pend = Agrega.tabla(hechos, { producto: 'POR CLASIFICAR' });
    if (Math.abs(pend.totales.bruto) + Math.abs(pend.totales.restas) > TOLERANCIA) {
      hallazgos.push({ regla: 'POR_CLASIFICAR', nivel: 'info', rs: 'TODAS', detalle: 'Monto sin producto (llega con el cuadre de pólizas)',
        esperado: 0, obtenido: r(pend.totales.bruto), diferencia: r(pend.totales.neto) });
    }

    var orden = { error: 0, aviso: 1, info: 2 };
    hallazgos.sort(function (a, b) { return (orden[a.nivel] - orden[b.nivel]) || (Math.abs(b.diferencia) - Math.abs(a.diferencia)); });
    return hallazgos;
  }

  return { TOLERANCIA: TOLERANCIA, revisar: revisar };
})();
