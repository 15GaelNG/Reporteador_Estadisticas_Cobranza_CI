/**
 * Ingresos por banco: los artefactos que deja tools/bancos/calcular.cjs en "30 Oro/cortes".
 *   BANCOS_AAAA-MM.json             cuentas del mes con su ingreso, sus partes por producto y la cifra de Administración
 *   BANCOS_DETALLE_AAAA-MM.json.gz  depósitos por cuenta (fecha, lote, concepto, producto, tipo y monto; sin nombres)
 * Aquí no se calcula nada. Se llama IngresosBanco para no chocar con el núcleo (src/core/Bancos.js).
 */
var IngresosBanco = (function () {
  var TOPE = 300;

  function meses() {
    var out = [], it = Config.carpetaCortes().searchFiles("title contains 'BANCOS_' and trashed = false");
    while (it.hasNext()) { var m = /^BANCOS_(\d{4}-\d{2})\.json$/.exec(it.next().getName()); if (m) out.push(m[1]); }
    return out.sort();
  }

  /** Los depósitos más grandes de una cuenta (todos o de un producto). */
  function detalle(mes, cuenta, producto) {
    var nombre = 'BANCOS_DETALLE_' + mes + '.json.gz', f = Artefactos.archivo(nombre);
    if (!f) return { cols: [], filas: [], total: 0 };
    return Cache.recordar('b:' + f.getLastUpdated().getTime() + ':' + cuenta + ':' + producto, function () {
      var d = JSON.parse(Utilities.ungzip(f.getBlob().setContentType('application/x-gzip')).getDataAsString('UTF-8'));
      return recortar(d, cuenta, producto);
    });
  }
  function recortar(d, cuenta, producto) {
    var k = d.cols.indexOf('producto'), filas = (d.grupos[cuenta] || []).filter(function (x) { return !producto || x[k] === producto; });
    return { cols: d.cols, filas: filas.slice(0, TOPE), total: filas.length };
  }
  return { meses: meses, detalle: detalle, recortar: recortar };
})();

/** El mes pedido (o el último) y la lista de meses; null si todavía no hay ninguno. */
function apiBancos(mes) {
  exigirAcceso_();
  var lista = IngresosBanco.meses();
  if (!lista.length) return null;
  var m = lista.indexOf(String(mes || '')) >= 0 ? String(mes) : lista[lista.length - 1];
  var datos = Artefactos.json('BANCOS_' + m + '.json');
  // sin banco.admon: fuera la cifra de Administración y todo lo que se explica contra ella
  if (datos && !tiene_('banco.admon')) {
    datos = JSON.parse(JSON.stringify(datos));   // copia: el objeto puede venir de la caché
    datos.meta = null; datos.metaSinCuenta = 0; datos.explicadas = []; datos.corregidas = []; datos.agregadas = []; datos.avisos = [];
    (datos.cuentas || []).forEach(function (c) { c.meta = null; c.avisos = []; });
  }
  var E = Recorte.de(acceso_());
  if (E) datos = Recorte.bancos(E, datos);
  return { meses: lista, datos: datos };
}

function apiBancosDetalle(mes, cuenta, producto) {
  exigirAcceso_();
  if (!/^\d{4}-\d{2}$/.test(String(mes))) throw new Error('Mes inválido');
  cuenta = String(cuenta).slice(0, 60); producto = String(producto || '').slice(0, 40);
  var E = Recorte.de(acceso_());
  if (E) {
    var d = Artefactos.json('BANCOS_' + mes + '.json'), c = d && (d.cuentas || []).filter(function (x) { return String(x.id) === cuenta; })[0];
    if (!c || !Recorte.es(E, c.rs)) throw new Error('No tienes permiso para ver esa cuenta.');
  }
  return IngresosBanco.detalle(String(mes), String(cuenta), String(producto || ''));
}
