/**
 * Agrega hojas a un .xlsx local (Node): copia las partes del libro tal cual y escribe las hojas nuevas
 * con src/core/XlsxSalida.js. Lo usan tools/macro/excel.cjs (ERP) y tools/macro/comer.cjs (COMER).
 *   agregarHojas(N, lector, [{ nombre, filas, opciones }]) → bytes del libro nuevo
 */
const zlib = require('zlib');

function agregarHojas(N, L, hojas) {
  const dir = N.Xlsx.directorio(L);
  const texto = (n) => { const e = dir[n]; if (!e) throw new Error('el libro no trae ' + n); return L.inflar(N.XlsxSalida.crudo(L, e), e); };
  const plan = N.XlsxSalida.plan({ workbook: texto('xl/workbook.xml'), rels: texto('xl/_rels/workbook.xml.rels'), tipos: texto('[Content_Types].xml'),
    estilos: dir['xl/styles.xml'] ? texto('xl/styles.xml') : null },
    hojas.map((x) => ({ nombre: x.nombre, xml: N.XlsxSalida.hojaXml(x.filas, x.opciones) })));
  const nueva = (n, xml) => { const b = Buffer.from(xml, 'utf8'); return { nombre: n, datos: zlib.deflateRawSync(b), metodo: 8, crc: N.XlsxSalida.crc32(b), tamano: b.length }; };
  const entradas = [];
  for (const [n, e] of Object.entries(dir)) {
    if (plan.reescribir[n] !== undefined) entradas.push(nueva(n, plan.reescribir[n]));
    else entradas.push({ nombre: n, datos: Buffer.from(N.XlsxSalida.crudo(L, e)), metodo: e.metodo, crc: e.crc, tamano: e.tamano });
  }
  for (const [n, xml] of Object.entries(plan.agregar)) entradas.push(nueva(n, xml));
  return N.XlsxSalida.zip(entradas);
}

/** Libro nuevo (sin hojas de origen) con las hojas dadas: arma un esqueleto mínimo y le agrega las hojas. */
function libroNuevo(N, hojas) {
  const fs = require('fs'), os = require('os'), path = require('path');
  const partes = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>',
  };
  const entradas = Object.entries(partes).map(([n, xml]) => { const b = Buffer.from(xml, 'utf8'); return { nombre: n, datos: zlib.deflateRawSync(b), metodo: 8, crc: N.XlsxSalida.crc32(b), tamano: b.length }; });
  const tmp = path.join(os.tmpdir(), 'libro-nuevo-' + process.pid + '.xlsx');
  fs.writeFileSync(tmp, N.XlsxSalida.zip(entradas));
  const L = require('../job/fuentes.cjs').lectorLocal(tmp);
  try { return agregarHojas(N, L, hojas); } finally { L.cerrar(); fs.unlinkSync(tmp); }
}

module.exports = { agregarHojas, libroNuevo };
