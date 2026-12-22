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

  /** La fila (base 1, con encabezado) donde la columna `col` vale `valor` (sin mayúsculas ni espacios), o 0. */
  function fila(libroId, hoja, col, valor) {
    var v = (Sheets.Spreadsheets.Values.get(libroId, "'" + hoja + "'").values || []);
    var j = (v[0] || []).map(function (h) { return String(h).trim(); }).indexOf(col), b = String(valor).trim().toLowerCase();
    if (j < 0) return 0;
    for (var i = 1; i < v.length; i++) if (String(v[i][j] || '').trim().toLowerCase() === b) return i + 1;
    return 0;
  }

  /** Escribe una celda en la fila donde `col` vale `valor`; si la columna `destino` no existe, la agrega al final. */
  function escribir(libroId, hoja, col, valor, destino, dato) {
    var r = fila(libroId, hoja, col, valor);
    if (!r) throw new Error('No encuentro esa fila en ' + hoja + '.');
    var enc = ((Sheets.Spreadsheets.Values.get(libroId, "'" + hoja + "'!1:1").values || [[]])[0] || []).map(function (h) { return String(h).trim(); });
    var j = enc.indexOf(destino);
    if (j < 0) { j = enc.length; Sheets.Spreadsheets.Values.update({ values: [[destino]] }, libroId, "'" + hoja + "'!" + columna(j) + '1', { valueInputOption: 'RAW' }); }
    Sheets.Spreadsheets.Values.update({ values: [[dato]] }, libroId, "'" + hoja + "'!" + columna(j) + r, { valueInputOption: 'RAW' });
  }
  function columna(j) { var s = ''; j++; while (j > 0) { var m = (j - 1) % 26; s = String.fromCharCode(65 + m) + s; j = Math.floor((j - 1) / 26); } return s; }

  return { leer: leer, fila: fila, escribir: escribir };
})();
