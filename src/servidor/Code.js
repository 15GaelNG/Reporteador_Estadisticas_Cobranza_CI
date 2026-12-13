/**
 * Punto de entrada de la web app y utilidades de plantilla.
 * La página es Index.html con sus partes incluidas (estilos, vistas y JS).
 *
 * Arranque sin esperas: la página llega con los datos ya puestos (window.__ARRANQUE__): el inicio
 * y los cortes que se van a pintar primero. La pantalla no hace ninguna llamada antes de dibujar.
 */
function doGet() {
  var t = HtmlService.createTemplateFromFile('html/Index');
  t.arranque = arranque_();
  return t.evaluate()
    .setTitle('Estadísticas · Ciudad Maderas')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** JSON seguro para incrustar en <script> (sin "</script>" ni separadores de línea raros). */
function arranque_() {
  var datos;
  try {
    var inicio = apiInicio();
    var vivos = inicio.cortes.filter(function (c) { return c.tipo === 'vivo'; }).sort(function (a, b) { return b.mes.localeCompare(a.mes); });
    var cortes = {};
    vivos.slice(0, 2).forEach(function (c) { cortes[c.id] = Artefactos.corte(c.id); });
    datos = { apiInicio: inicio, cortes: cortes };
  } catch (e) {
    datos = { error: String(e && e.message || e) };
  }
  return JSON.stringify(datos).replace(/</g, '\\u003c')
    .split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
}

/** Incluye otro archivo .html dentro de la plantilla (scriptlet de impresión forzada). */
function include(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}
