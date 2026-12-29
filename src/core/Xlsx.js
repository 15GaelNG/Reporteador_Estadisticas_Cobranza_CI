/**
 * Lee una hoja de un .xlsx con los VALORES QUE EXCEL DEJÓ GUARDADOS (no recalcula fórmulas).
 *
 * Por qué existe: al convertir un xlsx a Google Sheets, Google recalcula las fórmulas; las que
 * apuntan a otros libros (vínculos externos, como el saldo de banco de la hoja Banco o la hoja
 * TOTAL del reporte oficial) quedan en 0 o #REF!. Aquí se lee el valor <v> que Excel guardó.
 *
 * Un xlsx es un zip. Solo se piden los pedazos necesarios (directorio del zip, workbook, la hoja
 * y sus textos compartidos) a través de un `lector`, sin bajar el archivo completo:
 *
 *   lector = {
 *     tamano: bytes del archivo,
 *     leer(desde, hasta) → bytes [desde, hasta)   (arreglo de números; con o sin signo)
 *     inflar(bytes, entrada) → texto UTF-8 de una entrada (entrada.metodo 0 = sin comprimir, 8 = deflate)
 *   }
 *
 * En Apps Script el lector usa peticiones Range a Drive y Utilities.ungzip (ver Ingesta);
 * en las pruebas, fs + zlib. Esta parte es pura: no usa servicios de Google.
 */
var Xlsx = (function () {
  function u16(b, i) { return (b[i] & 255) | ((b[i + 1] & 255) << 8); }
  function u32(b, i) { return ((b[i] & 255) | ((b[i + 1] & 255) << 8) | ((b[i + 2] & 255) << 16)) + (b[i + 3] & 255) * 16777216; }
  function ascii(b, desde, n) { var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(b[desde + i] & 255); return s; }

  /** Directorio del zip: { 'xl/workbook.xml': { metodo, crc, comprimido, tamano, offset }, … } */
  function directorio(lector) {
    var cola = Math.min(lector.tamano, 65557);
    var base = lector.tamano - cola;
    var b = lector.leer(base, lector.tamano);
    var i = b.length - 22;
    while (i >= 0 && u32(b, i) !== 0x06054b50) i--;
    if (i < 0) throw new Error('No es un archivo xlsx válido (no encontré el directorio del zip)');
    var n = u16(b, i + 10), tam = u32(b, i + 12), off = u32(b, i + 16);
    var cd = off >= base ? Array.prototype.slice.call(b, off - base, off - base + tam) : lector.leer(off, off + tam);
    var dir = {}, p = 0;
    for (var k = 0; k < n; k++) {
      if (u32(cd, p) !== 0x02014b50) throw new Error('Directorio del zip dañado');
      var nlen = u16(cd, p + 28), xlen = u16(cd, p + 30), clen = u16(cd, p + 32);
      dir[ascii(cd, p + 46, nlen)] = { metodo: u16(cd, p + 10), crc: u32(cd, p + 16), comprimido: u32(cd, p + 20), tamano: u32(cd, p + 24), offset: u32(cd, p + 42) };
      p += 46 + nlen + xlen + clen;
    }
    return dir;
  }

  function entrada(lector, dir, nombre) {
    var e = dir[nombre];
    if (!e) return null;
    var h = lector.leer(e.offset, e.offset + 30);
    var inicio = e.offset + 30 + u16(h, 26) + u16(h, 28);
    return lector.inflar(lector.leer(inicio, inicio + e.comprimido), e);
  }

  /**
   * Envuelve datos deflate "crudos" de un zip como un archivo gzip (cabecera + datos + CRC + tamaño),
   * para descomprimirlos con un gunzip normal (Utilities.ungzip no acepta deflate crudo).
   * Devuelve bytes con signo (-128..127), como los pide Utilities.newBlob.
   */
  function envolverGzip(datos, crc, tamano) {
    var out = [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255];
    for (var i = 0; i < datos.length; i++) out.push(datos[i]);
    [crc, tamano].forEach(function (v) { for (var k = 0; k < 4; k++) out.push(Math.floor(v / Math.pow(256, k)) & 255); });
    return out.map(function (x) { x = x & 255; return x > 127 ? x - 256 : x; });
  }

  var ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function xmlTexto(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, function (_, e) {
      if (e[0] === '#') return String.fromCharCode(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENTIDADES[e.toLowerCase()];
    });
  }
  function atributo(etiqueta, nombre) {
    var m = new RegExp('\\s' + nombre + '="([^"]*)"').exec(etiqueta);
    return m ? xmlTexto(m[1]) : null;
  }

  /** Nombres de las hojas y la ruta de su XML dentro del zip. */
  function hojas(lector, dir) {
    var wb = entrada(lector, dir, 'xl/workbook.xml');
    var rels = entrada(lector, dir, 'xl/_rels/workbook.xml.rels') || '';
    var destino = {};
    (rels.match(/<Relationship\b[^>]*>/g) || []).forEach(function (r) {
      var t = atributo(r, 'Target');
      destino[atributo(r, 'Id')] = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t;
    });
    return (wb.match(/<sheet\b[^>]*>/g) || []).map(function (s) {
      return { nombre: atributo(s, 'name'), ruta: destino[atributo(s, 'r:id')] };
    });
  }

  function columna(ref) {
    var n = 0;
    for (var i = 0; i < ref.length; i++) {
      var c = ref.charCodeAt(i);
      if (c < 65 || c > 90) break;
      n = n * 26 + (c - 64);
    }
    return n - 1;
  }

  /** Textos compartidos hasta el índice `hasta` (no hace falta leer más allá). */
  function textos(xml, hasta) {
    var lista = [], re = /<si>([\s\S]*?)<\/si>|<si\/>/g, m;
    while ((m = re.exec(xml)) && lista.length <= hasta) {
      var cuerpo = (m[1] || '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      var partes = cuerpo.match(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g) || [];
      lista.push(xmlTexto(partes.map(function (t) { return t.replace(/^<t\b[^>]*>|<\/t>$|^<t\b[^>]*\/>$/g, ''); }).join('')));
    }
    return lista;
  }

  /**
   * Celdas de una hoja como arreglo de filas (como values.get de la API de Sheets con
   * UNFORMATTED_VALUE: número, texto o booleano; vacío = ''). Solo las primeras `filas` × `cols`.
   */
  function valores(xmlHoja, compartidos, filas, cols) {
    var out = [], re = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, m, siguiente = 1;
    while ((m = re.exec(xmlHoja))) {
      var r = Number(atributo(m[1], 'r')) || siguiente;
      siguiente = r + 1;
      if (r > filas) break;
      var fila = [], rc = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, c, col = 0;
      while ((c = rc.exec(m[2] || ''))) {
        var ref = atributo(c[1], 'r');
        col = ref ? columna(ref) : col;
        if (col < cols) {
          var t = atributo(c[1], 't') || 'n', cuerpo = c[2] || '';
          var v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo);
          var valor = '';
          if (t === 's') valor = v ? (compartidos[Number(v[1])] || '') : '';
          else if (t === 'inlineStr') valor = textos('<si>' + cuerpo.replace(/<\/?is>/g, '') + '</si>', 0)[0] || '';
          else if (t === 'str' || t === 'e') valor = v ? xmlTexto(v[1]) : '';
          else if (t === 'b') valor = v ? v[1] === '1' : '';
          else valor = v ? Number(v[1]) : '';
          while (fila.length < col) fila.push('');
          fila[col] = valor;
        }
        col++;
      }
      while (fila.length && fila[fila.length - 1] === '') fila.pop();
      while (out.length < r - 1) out.push([]);
      out[r - 1] = fila;
    }
    return out;
  }

  /**
   * Las fórmulas de una hoja, con el mismo acomodo que valores() ('' si la celda no trae fórmula). Sin el «=» inicial de Excel
   * se le agrega uno. Las fórmulas compartidas solo traen el texto en su primera celda: las demás salen ''.
   */
  function formulas(xmlHoja, filas, cols) {
    var out = [], re = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, m, siguiente = 1;
    while ((m = re.exec(xmlHoja))) {
      var r = Number(atributo(m[1], 'r')) || siguiente;
      siguiente = r + 1;
      if (r > filas) break;
      var fila = [], rc = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, c, col = 0;
      while ((c = rc.exec(m[2] || ''))) {
        var ref = atributo(c[1], 'r');
        col = ref ? columna(ref) : col;
        var f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(c[2] || '');
        if (col < cols && f && f[1]) {
          while (fila.length < col) fila.push('');
          fila[col] = '=' + xmlTexto(f[1]);
        }
        col++;
      }
      while (out.length < r - 1) out.push([]);
      out[r - 1] = fila;
    }
    return out;
  }

  /** Índices de textos compartidos que usa una hoja (para no leer los demás). */
  function maxCompartido(xmlHoja) {
    var max = -1, re = /<c\b[^>]*\bt="s"[^>]*>\s*(?:<f\b[\s\S]*?(?:\/>|<\/f>))?\s*<v>(\d+)<\/v>/g, m;
    while ((m = re.exec(xmlHoja))) max = Math.max(max, Number(m[1]));
    return max;
  }

  /**
   * La primera hoja cuyo nombre cumpla `prueba` (RegExp). Devuelve { nombre, valores } o null.
   * opciones: { filas: 400, cols: 26 }
   */
  function hoja(lector, prueba, opciones) {
    var o = opciones || {};
    var dir = directorio(lector);
    var lista = hojas(lector, dir);
    var h = null;
    for (var i = 0; i < lista.length && !h; i++) if (prueba.test(lista[i].nombre)) h = lista[i];
    if (!h) return null;
    // opciones.maxBytes: si la hoja descomprimida pesa más, no se lee (quien llama decide otro camino)
    if (o.maxBytes && dir[h.ruta] && dir[h.ruta].tamano > o.maxBytes) return { nombre: h.nombre, demasiado: dir[h.ruta].tamano, valores: null };
    var xml = entrada(lector, dir, h.ruta);
    var max = maxCompartido(xml);
    var compartidos = max >= 0 ? textos(entrada(lector, dir, 'xl/sharedStrings.xml') || '', max) : [];
    var res = { nombre: h.nombre, valores: valores(xml, compartidos, o.filas || 400, o.cols || 26), hojas: lista.map(function (x) { return x.nombre; }) };
    // opciones.formulas: también las fórmulas, con el mismo acomodo que los valores
    if (o.formulas) res.formulas = formulas(xml, o.filas || 400, o.cols || 26);
    return res;
  }

  return { hoja: hoja, directorio: directorio, hojas: hojas, valores: valores, formulas: formulas, textos: textos, envolverGzip: envolverGzip, columna: columna };
})();
