/**
 * Punto de entrada de la web app y utilidades de plantilla.
 * La página es Index.html con sus partes incluidas (estilos, vistas y JS).
 *
 * La página llega sin datos: primero la pantalla de entrada (Sesion.js) y después las llamadas con su sesión.
 */
function doGet() {
  var t = HtmlService.createTemplateFromFile('html/Index');
  // sin datos en la página: primero se entra (Sesion.js) y después la pantalla los pide con su sesión
  t.arranque = '{}';
  return t.evaluate()
    .setTitle('Estadísticas · Ciudad Maderas')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** Incluye otro archivo .html dentro de la plantilla (scriptlet de impresión forzada). */
function include_(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}
