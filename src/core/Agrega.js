/**
 * Consultas sobre HECHOS (la salida de Clasifica): la tabla de 24 renglones con el formato de
 * siempre, filtrada por producto y/o razón social, matrices para gráficas y comparación entre
 * dos cortes (una "foto" contra otra, o contra el vivo).
 */
var Agrega = (function () {
  var C = function () { return Renglones.COMPONENTES; };

  /** Junta varias listas de hechos (p. ej. una por razón social) sumando las llaves repetidas. */
  function juntar(listas) {
    var mapa = {};
    listas.forEach(function (lista) {
      (lista || []).forEach(function (h) {
        var k = h.rs + '|' + h.producto + '|' + h.renglon;
        var t = mapa[k] || (mapa[k] = { rs: h.rs, producto: h.producto, renglon: h.renglon, moratorio: 0, capital: 0, iva: 0, interes: 0, monto: 0, n: 0 });
        C().forEach(function (c) { t[c] += Number(h[c]) || 0; });
        t.n += Number(h.n) || 0;
      });
    });
    return Object.keys(mapa).map(function (k) {
      var t = mapa[k];
      C().forEach(function (c) { t[c] = Renglones.redondear(t[c]); });
      return t;
    });
  }

  function filtrar(hechos, filtro) {
    var f = filtro || {};
    var productos = lista(f.producto), rss = lista(f.rs);
    return hechos.filter(function (h) {
      return (!productos || productos.indexOf(h.producto) >= 0) && (!rss || rss.indexOf(h.rs) >= 0);
    });
  }

  function lista(v) {
    if (v == null || v === '' || v === 'TODOS' || v === 'TODAS') return null;
    return Array.isArray(v) ? v : [v];
  }

  /**
   * Los 24 renglones con sus componentes y totales:
   * { filas: [{ n, clave, nombre, bloque, signo, moratorio…monto }], totales: {bruto, informativo, restas, neto},
   *   componentesTotal: {…} }  — componentesTotal suma con signo (las restas restan), como el renglón TOTAL del reporte.
   */
  function tabla(hechos, filtro) {
    var hs = filtrar(hechos, filtro);
    var por = {};
    hs.forEach(function (h) {
      var t = por[h.renglon] || (por[h.renglon] = { moratorio: 0, capital: 0, iva: 0, interes: 0, monto: 0 });
      C().forEach(function (c) { t[c] += Number(h[c]) || 0; });
    });
    var componentesTotal = { moratorio: 0, capital: 0, iva: 0, interes: 0, monto: 0 };
    var filas = Renglones.LISTA.map(function (r) {
      var t = por[r.clave] || {};
      var fila = { n: r.n, clave: r.clave, nombre: r.nombre, bloque: r.bloque, signo: r.signo };
      C().forEach(function (c) {
        fila[c] = Renglones.redondear(t[c]);
        componentesTotal[c] += r.signo * fila[c];
      });
      return fila;
    });
    C().forEach(function (c) { componentesTotal[c] = Renglones.redondear(componentesTotal[c]); });
    var montoDe = {};
    filas.forEach(function (f) { montoDe[f.clave] = f.monto; });
    return { filas: filas, totales: Renglones.totales(function (k) { return montoDe[k]; }), componentesTotal: componentesTotal };
  }

  /** Neto (o bruto/restas) por una dimensión: 'producto' o 'rs'. */
  function porDimension(hechos, dim, filtro) {
    var valores = {};
    filtrar(hechos, filtro).forEach(function (h) { valores[h[dim]] = true; });
    return Object.keys(valores).map(function (v) {
      var f = Object.assign({}, filtro || {}); f[dim] = v;
      return Object.assign({ clave: v }, tabla(hechos, f).totales);
    }).sort(function (a, b) { return b.neto - a.neto; });
  }

  /** Matriz renglón × dimensión (para barras apiladas): { columnas: [...], filas: [{clave, valores:{col:monto}}] } */
  function matriz(hechos, dim, filtro) {
    var hs = filtrar(hechos, filtro);
    var cols = {};
    var por = {};
    hs.forEach(function (h) {
      cols[h[dim]] = true;
      var r = por[h.renglon] || (por[h.renglon] = {});
      r[h[dim]] = (r[h[dim]] || 0) + (Number(h.monto) || 0);
    });
    return {
      columnas: Object.keys(cols),
      filas: Renglones.LISTA.map(function (r) {
        var v = por[r.clave] || {};
        Object.keys(v).forEach(function (k) { v[k] = Renglones.redondear(v[k]); });
        return { clave: r.clave, n: r.n, valores: v };
      }),
    };
  }

  /** Diferencia renglón por renglón entre dos cortes (b − a), con el mismo filtro. */
  function comparar(hechosA, hechosB, filtro) {
    var a = tabla(hechosA, filtro), b = tabla(hechosB, filtro);
    return {
      filas: b.filas.map(function (fb, i) {
        var fa = a.filas[i];
        return { n: fb.n, clave: fb.clave, nombre: fb.nombre, antes: fa.monto, ahora: fb.monto, cambio: Renglones.redondear(fb.monto - fa.monto) };
      }),
      totales: { antes: a.totales, ahora: b.totales, cambioNeto: Renglones.redondear(b.totales.neto - a.totales.neto) },
    };
  }

  return { juntar: juntar, filtrar: filtrar, tabla: tabla, porDimension: porDimension, matriz: matriz, comparar: comparar };
})();
