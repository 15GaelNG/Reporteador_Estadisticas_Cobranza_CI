/**
 * Recorte por empresa (docs/permisos.md › 4): lo que se manda a quien no tiene todas las empresas.
 * Nada se recalcula: se quitan filas de otras empresas y se re-suman los totales con lo que queda.
 * Lo que es de «todas» a la vez (la cifra oficial, la cifra total de Admon, los avisos generales) no se manda.
 */
var Recorte = (function () {
  /** null = todas; si no, { CIB: true, … } (vacío = ninguna). */
  function de(acceso) {
    if (acceso.admin || acceso.empresas === '*') return null;
    var m = {};
    (acceso.empresas || []).forEach(function (e) { e = String(e).toUpperCase(); if (e !== 'TODAS' && e !== '*') m[e] = true; });
    return m;
  }
  var es = function (E, rs) { var k = String(rs == null ? '' : rs).toUpperCase(); return k !== 'TODAS' && k !== '*' && !!E[k]; };
  var TOPE_DETALLE = 200;   // el mismo TOP_DETALLE del job
  var redondear = function (x) { return Math.round(x * 100) / 100; };
  function copia(o) { return JSON.parse(JSON.stringify(o)); }

  /** INICIO: la serie solo de sus empresas; los totales de cada corte son de todas, así que no van. */
  function inicio(E, cortes, serie) {
    return {
      cortes: cortes.map(function (c) { var o = copia(c); o.neto = null; o.bancos = null; return o; }),
      serie: serie.map(function (s) { return { mes: s.mes, filas: s.filas.filter(function (f) { return es(E, f[0]); }) }; }),
    };
  }

  /** Un corte (VIVO_/FOTO_): hechos, calidad, banco y etiquetas del ERP, solo de sus empresas. */
  function corte(E, c) {
    var k = c.columnas.indexOf('rs'), o = { esquema: c.esquema, columnas: c.columnas };
    o.corte = copia(c.corte); o.corte.neto = null; o.corte.bancos = null; delete o.corte.archivos;
    o.hechos = c.hechos.filter(function (h) { return es(E, h[k]); });
    o.calidad = (c.calidad || []).filter(function (x) { return es(E, x.rs); });
    o.banco = (c.banco || []).filter(function (x) { return es(E, x.rs); });
    o.oficial = [];
    o.erpEtiquetas = (c.erpEtiquetas || []).filter(function (x) { return es(E, x[0]); });
    if (c.extras) {
      o.extras = {};
      Object.keys(c.extras).forEach(function (ind) {
        o.extras[ind] = {};
        Object.keys(c.extras[ind]).forEach(function (rs) { if (es(E, rs)) o.extras[ind][rs] = c.extras[ind][rs]; });
      });
    }
    return o;
  }

  /** Las empresas que se piden en el detalle: la suya, o «Todas» = todas las suyas. Truena si pide otra. */
  function empresasDetalle(E, rs) {
    rs = String(rs || 'TODAS').toUpperCase();
    if (rs === 'TODAS') return Object.keys(E);
    if (!es(E, rs)) throw new Error('No tienes permiso para ver esa empresa.');
    return [rs];
  }
  /** Junta los grupos de detalle de varias empresas (cada uno ya viene con sus filas más grandes). */
  function juntarDetalle(grupos) {
    var g = grupos.filter(Boolean);
    if (!g.length) return null;
    if (g.length === 1) return g[0];
    var filas = [], total = 0, suma = 0, k = -1, base = g[0];
    g.forEach(function (x) { filas = filas.concat(x.filas || []); total += x.total || 0; suma += x.suma || 0; });
    if (base.cols) k = base.cols.indexOf('monto');
    filas.sort(function (a, b) { var x = k >= 0 ? a[k] : a.monto, y = k >= 0 ? b[k] : b.monto; return Math.abs(y || 0) - Math.abs(x || 0); });
    var o = {};
    Object.keys(base).forEach(function (p) { o[p] = base[p]; });
    o.filas = filas.slice(0, TOPE_DETALLE);
    o.total = total; o.suma = redondear(suma);
    return o;
  }

  /** BANCOS_mes: solo sus cuentas; total y cifra de Admon re-sumados con ellas. */
  function bancos(E, d) {
    if (!d) return d;
    var o = copia(d), ids = {};
    o.cuentas = (o.cuentas || []).filter(function (c) { if (!es(E, c.rs)) return false; ids[c.id] = true; return true; });
    o.total = redondear(o.cuentas.reduce(function (s, c) { return s + (c.ingreso || 0); }, 0));
    var conMeta = o.cuentas.filter(function (c) { return c.meta !== null && c.meta !== undefined; });
    o.meta = d.meta === null || !conMeta.length ? null : redondear(conMeta.reduce(function (s, c) { return s + c.meta; }, 0));
    o.metaSinCuenta = 0;
    var suya = function (x) { return ids[x.cuenta]; };
    o.agregadas = (o.agregadas || []).filter(suya);
    o.explicadas = (o.explicadas || []).filter(suya);
    o.corregidas = (o.corregidas || []).filter(suya);
    o.despues = (o.despues || []).filter(function (x) { return es(E, x.de) || es(E, x.a); });
    o.avisos = [];
    // agregados de todas las empresas: no van
    o.reglas = null; o.liga = null;
    // clientes y pendientes: solo sus empresas. Las personas «sin repetir» de TODAS no se pueden rehacer con una parte:
    // con una sola empresa, TODAS es la suya; con varias, no va.
    var suyas = function (x) { var r = {}; Object.keys(x || {}).forEach(function (k) { if (es(E, k)) r[k] = x[k]; }); return r; };
    if (d.clientes) { o.clientes = suyas(d.clientes); var ks = Object.keys(o.clientes); if (ks.length === 1) o.clientes.TODAS = o.clientes[ks[0]]; }
    if (d.sinLote) o.sinLote = suyas(d.sinLote);
    if (d.factibilidad) o.factibilidad = suyas(d.factibilidad);
    if (d.pendientes) o.pendientes = { porRs: suyas(d.pendientes.porRs), estadoDe: d.pendientes.estadoDe, cortes: d.pendientes.cortes, cierre: d.pendientes.cierre || null };
    return o;
  }

  return { de: de, es: es, inicio: inicio, corte: corte, empresasDetalle: empresasDetalle, juntarDetalle: juntarDetalle, bancos: bancos };
})();
