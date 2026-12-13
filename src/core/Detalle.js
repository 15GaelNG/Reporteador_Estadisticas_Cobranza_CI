/**
 * Los movimientos que forman una cifra del reporte (clic en una celda → de dónde sale).
 * Usa el mismo recorrido que Clasifica.mes, así que la suma del detalle es exactamente la celda.
 *
 * filtro = { rs?, producto?, renglon? } (vacío o 'TODOS' = sin filtro)
 * Cada fila: { fuente, rs, producto, renglon, referencia, descripcion, fecha, monto }
 */
var Detalle = (function () {
  function texto(v) { return v === undefined || v === null ? '' : String(v).trim(); }

  // Cómo se describe una fila según la tabla de donde viene
  var FORMATOS = {
    comer: function (f) {
      return { referencia: [texto(f.folio), texto(f.contrato)].filter(Boolean).join(' · '),
        descripcion: [texto(f.nombre_proyecto), texto(f.desc_documento), texto(f.desc_plan)].filter(Boolean).join(' — '),
        fecha: texto(f.fecha_aplicacion), cuenta: texto(f.banco) };
    },
    hoja1: function (f) {
      var d = f.decision;
      return { referencia: [texto(f.tipo), texto(f.num_poliza), texto(f.folio)].filter(Boolean).join(' '),
        descripcion: texto(f.desc_poliza) + (d ? ' · Producto por ' + d.regla + ' ' + d.nombre + ': ' + d.motivo + ' (confianza ' + d.confianza + ')' : ''),
        fecha: texto(f.fecha), cuenta: texto(f.cuenta) };
    },
    bancoCruce: function (f) { return { referencia: texto(f.cuenta), descripcion: 'Excedente de la cuenta ' + texto(f.nombre), fecha: '', cuenta: texto(f.nombre) }; },
    bancoResumen: function () { return { referencia: 'Hoja Banco', descripcion: 'Total de la empresa en la Conciliación de Contabilidad', fecha: '', cuenta: '' }; },
    ajuste: function (f) { return { referencia: 'Ajuste manual', descripcion: texto(f.nota), fecha: '', cuenta: '' }; },
  };

  function coincide(valor, filtro) {
    return filtro === undefined || filtro === null || filtro === '' || filtro === 'TODOS' || filtro === 'TODAS' || filtro === valor;
  }

  function movimientos(tablas, config, filtro) {
    var f = filtro || {};
    var out = [];
    Clasifica.recorrer(tablas, config, {
      sumar: function (rs, producto, renglon, c, n, fila, fuente) {
        if (!coincide(rs, f.rs) || !coincide(producto, f.producto) || !coincide(renglon, f.renglon)) return;
        var d = (FORMATOS[fuente] || FORMATOS.ajuste)(fila || {});
        out.push(Object.assign({ fuente: fuente, rs: rs, producto: producto, renglon: renglon, monto: Renglones.redondear(Clasifica.num(c.monto)) }, d));
      },
      sinEtiqueta: function () {},
    });
    out.sort(function (a, b) { return Math.abs(b.monto) - Math.abs(a.monto); });
    return out;
  }

  /** Tablas plata de las que sale un renglón (para leer solo eso al pedir el detalle). */
  var POR_FUENTE = { comer: ['comer'], hoja1: ['hoja1'], banco: ['bancoCruce', 'bancoResumen'], ajuste: [] };
  function tablasDe(renglon) {
    var r = Renglones.de(renglon);
    return r ? POR_FUENTE[r.fuente].slice() : null;
  }

  return { movimientos: movimientos, tablasDe: tablasDe };
})();
