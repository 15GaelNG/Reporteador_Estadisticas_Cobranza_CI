/**
 * Leer tablas (encabezado en la fila 1) de Google Sheets con la API de Sheets.
 * Solo se usa para USUARIOS de CONFIG: los datos del tablero ya vienen calculados en JSON.
 */
var Tablas = (function () {
  /** Filas de una hoja como objetos { encabezado: valor }. Hoja inexistente → []. */
  function leer(libroId, hoja) {
    var r;
    try {
      r = Sheets.Spreadsheets.Values.get(libroId, "'" + hoja + "'", { valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' });
    } catch (e) {
      if (/Unable to parse range|not found/i.test(String(e))) return [];
      throw e;
    }
    var v = r.values || [];
    if (!v.length) return [];
    var enc = v[0].map(function (h) { return String(h).trim(); });
    return v.slice(1).map(function (f) {
      var o = {};
      enc.forEach(function (h, j) { o[h] = f[j] === undefined ? '' : f[j]; });
      return o;
    });
  }

  return { leer: leer };
})();
