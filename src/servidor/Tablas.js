/**
 * Leer tablas (encabezado en la fila 1) de Google Sheets con la API de Sheets.
 * Solo se usa para las pestañas de CONFIG (usuarios y permisos): los datos del tablero ya vienen calculados en JSON.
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

  var rango = function (hoja, r) { return "'" + hoja + "'" + (r ? '!' + r : ''); };
  function valores(libroId, hoja) { return Sheets.Spreadsheets.Values.get(libroId, rango(hoja), { valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' }).values || []; }

  /** Crea la pestaña con su encabezado si no existe. */
  function asegurar(libroId, hoja, encabezado) {
    var hay = (Sheets.Spreadsheets.get(libroId, { fields: 'sheets.properties.title' }).sheets || []).some(function (x) { return x.properties.title === hoja; });
    if (hay) return false;
    Sheets.Spreadsheets.batchUpdate({ requests: [{ addSheet: { properties: { title: hoja } } }] }, libroId);
    Sheets.Spreadsheets.Values.update({ values: [encabezado] }, libroId, rango(hoja, 'A1'), { valueInputOption: 'RAW' });
    return true;
  }

  /** Agrega filas al final (arreglos en el orden del encabezado). */
  function agregar(libroId, hoja, filas) {
    if (filas.length) Sheets.Spreadsheets.Values.append({ values: filas }, libroId, rango(hoja, 'A1'), { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' });
  }

  /**
   * Escribe una fila como objeto donde `col` vale `valor` (o la agrega al final). Solo toca las columnas del objeto;
   * una columna que no existe se agrega al encabezado.
   */
  function guardarFila(libroId, hoja, col, valor, obj) {
    var v = valores(libroId, hoja), enc = (v[0] || []).map(function (h) { return String(h).trim(); });
    var j = enc.indexOf(col), b = String(valor).trim().toLowerCase();
    if (j < 0) throw new Error('La pestaña ' + hoja + ' no tiene la columna ' + col + '.');
    var r = 0;
    for (var i = 1; i < v.length; i++) if (String(v[i][j] || '').trim().toLowerCase() === b) { r = i + 1; break; }
    var nuevas = Object.keys(obj).filter(function (k) { return enc.indexOf(k) < 0; });
    if (nuevas.length) { Sheets.Spreadsheets.Values.update({ values: [nuevas] }, libroId, rango(hoja, columna(enc.length) + '1'), { valueInputOption: 'RAW' }); enc = enc.concat(nuevas); }
    if (!r) {
      // fila nueva: completa, con la llave
      var fila = enc.map(function () { return ''; });
      fila[j] = String(valor).trim();
      Object.keys(obj).forEach(function (k) { fila[enc.indexOf(k)] = obj[k] == null ? '' : obj[k]; });
      Sheets.Spreadsheets.Values.update({ values: [fila] }, libroId, rango(hoja, 'A' + (Math.max(v.length, 1) + 1)), { valueInputOption: 'RAW' });
      return;
    }
    // fila que ya existe: solo las celdas del objeto (no se pisa lo que otro escribió en las demás columnas)
    Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'RAW', data: Object.keys(obj).map(function (k) {
      return { range: rango(hoja, columna(enc.indexOf(k)) + r), values: [[obj[k] == null ? '' : obj[k]]] };
    }) }, libroId);
  }

  /** Reemplaza toda la tabla (encabezado + filas) en una sola escritura: lo que sobra se llena con vacíos (nunca queda a medias). */
  function reemplazar(libroId, hoja, encabezado, filas) {
    var antes = valores(libroId, hoja), ancho = Math.max(encabezado.length, (antes[0] || []).length);
    antes.forEach(function (f) { ancho = Math.max(ancho, f.length); });
    var nuevo = [encabezado].concat(filas).map(function (f) { f = f.slice(); while (f.length < ancho) f.push(''); return f; });
    while (nuevo.length < antes.length) nuevo.push(nuevo[0].map(function () { return ''; }));
    Sheets.Spreadsheets.Values.update({ values: nuevo }, libroId, rango(hoja, 'A1'), { valueInputOption: 'RAW' });
  }
  /** Las últimas n filas de datos (sin leer la hoja completa) y el encabezado. */
  function ultimas(libroId, hoja, n) {
    var hs = Sheets.Spreadsheets.get(libroId, { fields: 'sheets.properties(title,gridProperties.rowCount)' }).sheets || [];
    var h = hs.filter(function (x) { return x.properties.title === hoja; })[0];
    if (!h) return { enc: [], filas: [] };
    var total = h.properties.gridProperties.rowCount, desde = Math.max(2, total - n - 50);
    var r = Sheets.Spreadsheets.Values.batchGet(libroId, { ranges: [rango(hoja, '1:1'), rango(hoja, 'A' + desde + ':Z' + total)], valueRenderOption: 'UNFORMATTED_VALUE' }).valueRanges || [];
    var filas = ((r[1] && r[1].values) || []).filter(function (f) { return f.some(function (x) { return x !== '' && x != null; }); });
    return { enc: ((r[0] && r[0].values) || [[]])[0] || [], filas: filas.slice(-n) };
  }

  return { leer: leer, fila: fila, escribir: escribir, asegurar: asegurar, agregar: agregar, guardarFila: guardarFila, reemplazar: reemplazar, valores: valores, ultimas: ultimas };
})();
