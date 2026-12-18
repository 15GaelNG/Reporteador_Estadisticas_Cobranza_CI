/**
 * Escribe un .xlsx: al libro original se le AGREGAN hojas nuevas, sin tocar las que ya tenía.
 *
 * Las entradas del zip original se copian tal cual (ya comprimidas). Solo se reescriben tres archivos
 * (workbook.xml, su .rels y [Content_Types].xml) y se agregan los XML de las hojas nuevas.
 * Las hojas nuevas usan textos en línea (inlineStr), así que sharedStrings no cambia.
 *
 * Lógica pura. Comprimir es asíncrono en el navegador, así que va en dos pasos:
 *   1. plan = XlsxSalida.plan(textos, nuevas) → { reescribir: { nombre: xml }, agregar: { nombre: xml } }
 *      textos = { workbook, rels, tipos } (los tres XML originales como texto)
 *   2. quien llama comprime cada XML (o no) y arma las entradas; XlsxSalida.zip(entradas) → bytes del archivo
 *      entrada = { nombre, datos (bytes ya comprimidos o no), metodo (0 o 8), crc, tamano }
 *
 * Nota para Apps Script: este archivo también va al navegador dentro de un .html; por eso las URL y
 * la declaración XML se arman por partes (dos barras seguidas o el inicio de un scriptlet dentro de un texto rompen el .html).
 */
var XlsxSalida = (function () {
  var BARRAS = '/' + '/';
  var NS = 'http:' + BARRAS + 'schemas.openxmlformats.org/';
  var DECL = '<' + '?xml version="1.0" encoding="UTF-8" standalone="yes"?' + '>';
  var TIPO_HOJA = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
  var REL_HOJA = NS + 'officeDocument/2006/relationships/worksheet';

  var TABLA_CRC = (function () {
    var t = [];
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** Texto → bytes UTF-8 (sin depender de TextEncoder ni Buffer). */
  function utf8(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00); }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  }
  function letra(j) { var s = ''; j++; while (j > 0) { var r = (j - 1) % 26; s = String.fromCharCode(65 + r) + s; j = Math.floor((j - 1) / 26); } return s; }

  /**
   * XML de una hoja. filas = arreglo de arreglos (la primera es el encabezado).
   * opciones: { anchos: [n…], filtro: true (autofiltro en el encabezado), fijar: true (congela la fila 1),
   *             destacar: [j…] (columnas agregadas por nosotros: encabezado azul oscuro con negritas blancas) }
   * La pestaña de toda hoja generada va en azul oscuro, para que se vea cuál se agregó.
   */
  var AZUL = 'FF1F3864';
  var MARCA = 's="@DESTACAR@"';
  function hojaXml(filas, opciones) {
    var o = opciones || {}, partes = [], ancho = 0, dest = {};
    (o.destacar || []).forEach(function (j) { dest[j] = true; });
    filas.forEach(function (f) { if (f.length > ancho) ancho = f.length; });
    partes.push(DECL, '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main">');
    partes.push('<sheetPr><tabColor rgb="' + AZUL + '"/></sheetPr>');
    if (o.fijar) partes.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
    if (o.anchos && o.anchos.length) {
      partes.push('<cols>');
      o.anchos.forEach(function (w, j) { if (w) partes.push('<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + w + '" customWidth="1"/>'); });
      partes.push('</cols>');
    }
    partes.push('<sheetData>');
    filas.forEach(function (f, i) {
      var celdas = ['<row r="' + (i + 1) + '">'];
      for (var j = 0; j < f.length; j++) {
        var v = f[j], ref = letra(j) + (i + 1), est = i === 0 && dest[j] ? ' ' + MARCA : '';
        if ((v === null || v === undefined || v === '') && !est) continue;
        if (typeof v === 'number' && isFinite(v)) celdas.push('<c r="' + ref + '"' + est + '><v>' + v + '</v></c>');
        else if (typeof v === 'boolean') celdas.push('<c r="' + ref + '"' + est + ' t="b"><v>' + (v ? 1 : 0) + '</v></c>');
        else celdas.push('<c r="' + ref + '"' + est + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v == null ? '' : v) + '</t></is></c>');
      }
      celdas.push('</row>');
      partes.push(celdas.join(''));
    });
    partes.push('</sheetData>');
    if (o.filtro && filas.length && ancho) partes.push('<autoFilter ref="A1:' + letra(ancho - 1) + filas.length + '"/>');
    partes.push('</worksheet>');
    return partes.join('');
  }

  function atributo(etiqueta, nombre) {
    var m = new RegExp('\\s' + nombre + '="([^"]*)"').exec(etiqueta);
    return m ? m[1] : null;
  }

  /**
   * Plan para agregar hojas a un libro.
   *   textos  { workbook, rels, tipos, estilos? }  XML originales (estilos = xl/styles.xml, para el encabezado azul)
   *   nuevas  [{ nombre, xml }]  (si el nombre ya existe se le agrega « (2)», « (3)»…)
   */
  function plan(textos, nuevas) {
    var wb = textos.workbook, rels = textos.rels, tipos = textos.tipos;
    var hojas = wb.match(/<sheet\b[^>]*>/g) || [];
    var nombres = {}, maxId = 0;
    hojas.forEach(function (s) { nombres[String(atributo(s, 'name')).toLowerCase()] = true; maxId = Math.max(maxId, parseInt(atributo(s, 'sheetId'), 10) || 0); });
    var rid = 0;
    (rels.match(/Id="rId(\d+)"/g) || []).forEach(function (x) { rid = Math.max(rid, parseInt(x.replace(/\D/g, ''), 10)); });
    var agregar = {}, nuevasSheet = [], nuevasRel = [], nuevosTipos = [];
    var est = estiloAzul(textos.estilos), marca = est ? 's="' + est.indice + '"' : '';
    nuevas.forEach(function (h, i) {
      var nombre = h.nombre, k = 2;
      while (nombres[nombre.toLowerCase()]) nombre = h.nombre + ' (' + k++ + ')';
      nombres[nombre.toLowerCase()] = true;
      var archivo = 'worksheets/macro' + (i + 1) + '.xml';
      rid++;
      agregar['xl/' + archivo] = h.xml.split(MARCA).join(marca);
      nuevasSheet.push('<sheet name="' + esc(nombre) + '" sheetId="' + (maxId + i + 1) + '" r:id="rId' + rid + '"/>');
      nuevasRel.push('<Relationship Id="rId' + rid + '" Type="' + REL_HOJA + '" Target="' + archivo + '"/>');
      nuevosTipos.push('<Override PartName="/xl/' + archivo + '" ContentType="' + TIPO_HOJA + '"/>');
    });
    if (!/<\/sheets>/.test(wb)) throw new Error('workbook.xml sin <sheets>');
    var ns = /xmlns:r=/.test(wb) ? '' : ' xmlns:r="' + NS + 'officeDocument/2006/relationships"';
    var wbNuevo = wb.replace('</sheets>', nuevasSheet.join('') + '</sheets>');
    if (ns) wbNuevo = wbNuevo.replace(/<workbook\b/, '<workbook' + ns);
    var reescribir = {
        'xl/workbook.xml': wbNuevo,
        'xl/_rels/workbook.xml.rels': rels.replace('</Relationships>', nuevasRel.join('') + '</Relationships>'),
        '[Content_Types].xml': tipos.replace('</Types>', nuevosTipos.join('') + '</Types>'),
    };
    if (est) reescribir['xl/styles.xml'] = est.xml;
    return { reescribir: reescribir, agregar: agregar };
  }

  /** Agrega a styles.xml una fuente (negrita blanca), un relleno (azul oscuro) y el formato que los junta. null si no se puede. */
  function estiloAzul(xml) {
    if (!xml || !/<\/fonts>/.test(xml) || !/<\/fills>/.test(xml) || !/<\/cellXfs>/.test(xml)) return null;
    var cuenta = function (tag) { var m = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '>').exec(xml); return m ? (m[1].match(new RegExp('<' + (tag === 'cellXfs' ? 'xf' : tag.slice(0, -1)) + '\\b', 'g')) || []).length : 0; };
    var nf = cuenta('fonts'), nr = cuenta('fills'), nx = cuenta('cellXfs');
    var fija = function (s, tag, n) { return s.replace(new RegExp('(<' + tag + '\\b[^>]*?)\\scount="\\d+"'), '$1 count="' + n + '"'); };
    var s = xml.replace('</fonts>', '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>');
    s = s.replace('</fills>', '<fill><patternFill patternType="solid"><fgColor rgb="' + AZUL + '"/><bgColor indexed="64"/></patternFill></fill></fills>');
    s = s.replace('</cellXfs>', '<xf numFmtId="0" fontId="' + nf + '" fillId="' + nr + '" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>');
    s = fija(fija(fija(s, 'fonts', nf + 1), 'fills', nr + 1), 'cellXfs', nx + 1);
    return { xml: s, indice: nx };
  }

  /** Arma el zip. entradas: [{ nombre, datos, metodo, crc, tamano }] (datos = bytes tal como van en el zip). */
  function zip(entradas) {
    var total = 22;
    var nombres = entradas.map(function (e) { return utf8(e.nombre); });
    entradas.forEach(function (e, i) { total += 30 + nombres[i].length + e.datos.length + 46 + nombres[i].length; });
    var out = new Uint8Array(total), p = 0;
    function u16(v) { out[p++] = v & 255; out[p++] = (v >>> 8) & 255; }
    function u32(v) { u16(v & 0xffff); u16((v >>> 16) & 0xffff); }
    function bytes(b) { out.set(b, p); p += b.length; }
    var offsets = [];
    entradas.forEach(function (e, i) {
      offsets.push(p);
      u32(0x04034b50); u16(20); u16(0x0800); u16(e.metodo); u16(0); u16(0x21);
      u32(e.crc); u32(e.datos.length); u32(e.tamano); u16(nombres[i].length); u16(0);
      bytes(nombres[i]); bytes(e.datos);
    });
    var cd = p;
    entradas.forEach(function (e, i) {
      u32(0x02014b50); u16(20); u16(20); u16(0x0800); u16(e.metodo); u16(0); u16(0x21);
      u32(e.crc); u32(e.datos.length); u32(e.tamano); u16(nombres[i].length); u16(0); u16(0); u16(0); u16(0); u32(0); u32(offsets[i]);
      bytes(nombres[i]);
    });
    var tamCd = p - cd;
    u32(0x06054b50); u16(0); u16(0); u16(entradas.length); u16(entradas.length); u32(tamCd); u32(cd); u16(0);
    return out;
  }

  /** Bytes comprimidos de una entrada del zip original (para copiarla tal cual). */
  function crudo(lector, e) {
    var h = lector.leer(e.offset, e.offset + 30);
    var inicio = e.offset + 30 + ((h[26] & 255) | ((h[27] & 255) << 8)) + ((h[28] & 255) | ((h[29] & 255) << 8));
    return lector.leer(inicio, inicio + e.comprimido);
  }

  return { plan: plan, zip: zip, hojaXml: hojaXml, crc32: crc32, utf8: utf8, crudo: crudo, letra: letra };
})();
