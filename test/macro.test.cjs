const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');

const N = nucleo();
const ENC = ['Cuenta', 'DescripcionCuenta', 'Proyecto', 'MesPoliza', 'Fecha', 'TipoPoliza', 'NumPoliza', 'FechaProbablePago',
  'DescripcionPoliza', 'DescripcionPolizaDet', 'PolizaRevisada', 'Cancelada', 'EdoPoliza', 'EnDisputa', 'Cargo', 'Abono'];
const BAJIO = ['1120-0001-0001-0002', 'Banco Del Bajío Cta. 1111222233'];
const BOFA = ['1160-0015-0001', 'Bank of America'];
const ORDEN = ['9120-0001-0001', 'Bancos Cuenta de Orden'];
function linea(cuenta, tipo, num, desc, det, cargo, abono, fecha) {
  return [cuenta[0], cuenta[1], 'P1', 11, fecha || '2026-11-10', tipo, num, '', desc, det, '', 'No', '', '', cargo, abono];
}
const contra = (c, tipo, num, cargo, abono) => linea([c, 'contrapartida'], tipo, num, '', '', cargo, abono);
function correr(lineas, comer) { return N.Macro.hoja1([ENC].concat(lineas), 'CIB', { comer }); }
const por = (r, num) => r.filas.find((f) => f.num_poliza === String(num));

test('IC: OK solo si el folio está en Comer; si no, la cascada de palabras', () => {
  const r = correr([
    linea(BAJIO, 'IC', 1, 'Depósito ref 123', 'Depósito 0812345 cliente', 1000, 0), contra('2150-0001-0001', 'IC', 1, 0, 1000),
    linea(BAJIO, 'IC', 2, 'Depósito ref 999', 'Depósito 0899999 cliente', 500, 0), contra('2150-0001-0001', 'IC', 2, 0, 500),
  ], { 812345: 1000 });
  assert.equal(por(r, 1).etiqueta, 'OK');
  assert.equal(por(r, 1).folio, '812345');
  assert.equal(por(r, 2).etiqueta, 'Encontrados');
  assert.equal(por(r, 1).cuenta, '1111222233');
});

test('IC sin Comer de la empresa: «SIN BUSCAR», nunca OK por una celda vacía', () => {
  const r = correr([linea(BAJIO, 'IC', 3, 'Depósito', 'Depósito 0812345', 1000, 0), contra('2150-0001', 'IC', 3, 0, 1000)], null);
  assert.equal(por(r, 3).etiqueta, 'SIN BUSCAR');
});

test('errores de la macro corregidos: descripción vacía, TRANSFERENCIA y gasadmo', () => {
  const r = correr([
    linea(BAJIO, 'IC', 4, '', '', 100, 0), contra('2150-0001', 'IC', 4, 0, 100),
    linea(BAJIO, 'IC', 5, 'TRANSFERENCIA SPEI', '', 100, 0), contra('2150-0001', 'IC', 5, 0, 100),
    linea(BAJIO, 'IC', 6, 'pago gasadmo lote 4', '', 100, 0), contra('2150-0001', 'IC', 6, 0, 100),
    linea(BAJIO, 'IC', 7, 'Poliza inversa de la 12', '', 0, 100), contra('2150-0001', 'IC', 7, 100, 0),
  ], {});
  assert.equal(por(r, 4).etiqueta, 'SIN CLASIFICAR');
  assert.equal(por(r, 5).etiqueta, 'SIN CLASIFICAR');
  assert.equal(por(r, 6).etiqueta, 'Gastos Admon');
  assert.equal(por(r, 7).etiqueta, 'Poliza Inversa');
  assert.equal(por(r, 7).cargo, -100, 'monto neto: el abono ya no desaparece');
});

test('pólizas I/D/DC por contrapartida; egresos fuera; cuentas de orden fuera', () => {
  const r = correr([
    linea(BAJIO, 'I', 10, 'CTA OOAM', '', 300, 0), contra('2150-0002', 'I', 10, 0, 300),
    linea(BAJIO, 'I', 11, 'Depósito ref 55', '', 200, 0), contra('2150-0001', 'I', 11, 0, 200),
    linea(BAJIO, 'DC', 12, 'cobro agua', '', 116, 0), contra('1153-0006-0001', 'DC', 12, 0, 100), contra('2140-0001', 'DC', 12, 0, 16),
    linea(BAJIO, 'I', 13, 'préstamo', '', 5000, 0), contra('2200-0011', 'I', 13, 0, 5000),
    linea(BAJIO, 'E', 14, 'pago proveedor', '', 0, 700), contra('2115-0002', 'E', 14, 700, 0),
    linea(ORDEN, 'IC', 15, 'Depósito', '', 50, 0), contra('2150-0001', 'IC', 15, 0, 50),
    linea(BAJIO, 'I', 16, 'seguro', '', 90, 0), contra('2150-0003', 'I', 16, 0, 90),
  ], {});
  assert.equal(por(r, 10).etiqueta, 'OOAM');
  assert.equal(por(r, 11).etiqueta, 'No Especificado', 'Encontrados es solo para IC');
  assert.equal(por(r, 12).etiqueta, 'OOAM');
  assert.equal(por(r, 13).etiqueta, 'Financiamiento / partes relacionadas', 'contrapartida 2200 = crédito (E7)');
  assert.equal(por(r, 14), undefined);
  assert.equal(por(r, 15), undefined);
  assert.equal(por(r, 16).etiqueta, 'Seguros');
  assert.equal(r.resumen.salidas, 1);
  assert.equal(r.resumen.orden, 1);
});

test('cuentas de EUA: se toman, van marcadas y lo que no es OK lleva (USD)', () => {
  const r = correr([
    linea(BOFA, 'IC', 20, 'Depósito ref 1', 'Depósito 0700001', 100, 0), contra('2150-0001', 'IC', 20, 0, 100),
    linea(BOFA, 'IC', 21, 'Depósito ref 2', 'Depósito 0700002', 100, 0), contra('2150-0001', 'IC', 21, 0, 100),
    linea(['1160-0001', 'DEUDORES DIVERSOS'], 'I', 22, 'x', '', 100, 0), contra('2150-0001', 'I', 22, 0, 100),
  ], { 700001: 100 });
  assert.equal(por(r, 20).etiqueta, 'OK');
  assert.equal(por(r, 20).moneda, 'USD');
  assert.equal(por(r, 21).etiqueta, 'Encontrados (USD)');
  assert.equal(por(r, 22), undefined, '1160 que no es banco no se toma');
});

test('IC de depósitos por identificar con dueño: Memorial, OOAM, Seguros por la subcuenta', () => {
  const r = correr([linea(BAJIO, 'IC', 30, 'Depósito ref 3', 'Depósito 0700003', 100, 0), contra('2150-0005', 'IC', 30, 0, 100)], {});
  assert.equal(por(r, 30).etiqueta, 'Memorial');
});

test('regla del día 1: se marca (no cambia la etiqueta)', () => {
  const r = correr([linea(BAJIO, 'IC', 40, 'Depósito ref', 'Depósito 0700004', 100, 0, '2026-11-01'), contra('2150-0001', 'IC', 40, 0, 100)], {});
  assert.equal(por(r, 40).dia1, true);
  assert.equal(por(r, 40).etiqueta, 'Encontrados');
});

test('like de Excel', () => {
  assert.ok(N.Macro.like('CTA*').test('cta 123'));
  assert.ok(!N.Macro.like('CTA*').test('LA CTA'));
  assert.ok(N.Macro.like('*ref*').test('Depósito REF 1'));
});

test('XlsxSalida: agrega hojas a un libro y se pueden volver a leer', () => {
  const zlib = require('zlib');
  const S = N.XlsxSalida;
  const NS = 'http:' + '/' + '/schemas.openxmlformats.org/';
  const archivos = {
    '[Content_Types].xml': '<Types xmlns="' + NS + 'package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    'xl/workbook.xml': '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': S.hojaXml([['A'], [1]]),
  };
  const ent = Object.entries(archivos).map(([n, x]) => { const b = Buffer.from(x); return { nombre: n, datos: zlib.deflateRawSync(b), metodo: 8, crc: S.crc32(b), tamano: b.length }; });
  const lectorDe = (bytes) => ({ tamano: bytes.length, leer: (a, b) => bytes.subarray(a, b), inflar: (d, e) => (e.metodo ? zlib.inflateRawSync(Buffer.from(d)) : Buffer.from(d)).toString('utf8') });
  const L = lectorDe(Buffer.from(S.zip(ent)));
  const plan = S.plan({ workbook: archivos['xl/workbook.xml'], rels: archivos['xl/_rels/workbook.xml.rels'], tipos: archivos['[Content_Types].xml'] },
    [{ nombre: 'Sheet1', xml: S.hojaXml([['Etiqueta', 'Monto'], ['Café & «OK»', 12.5]], { filtro: true, fijar: true }) }]);
  const dir = N.Xlsx.directorio(L);
  const ent2 = Object.entries(dir).map(([n, e]) => plan.reescribir[n] !== undefined
    ? { nombre: n, datos: Buffer.from(plan.reescribir[n]), metodo: 0, crc: S.crc32(Buffer.from(plan.reescribir[n])), tamano: Buffer.byteLength(plan.reescribir[n]) }
    : { nombre: n, datos: S.crudo(L, e), metodo: e.metodo, crc: e.crc, tamano: e.tamano });
  for (const [n, x] of Object.entries(plan.agregar)) ent2.push({ nombre: n, datos: Buffer.from(x), metodo: 0, crc: S.crc32(Buffer.from(x)), tamano: Buffer.byteLength(x) });
  const L2 = lectorDe(Buffer.from(S.zip(ent2)));
  const h = N.Xlsx.hoja(L2, /^Sheet1 \(2\)$/, { filas: 10, cols: 5 });
  assert.deepEqual(h.hojas, ['Sheet1', 'Sheet1 (2)']);
  assert.deepEqual(h.valores[1], ['Café & «OK»', 12.5]);
  assert.deepEqual(N.Xlsx.hoja(L2, /^Sheet1$/, { filas: 10, cols: 5 }).valores, [['A'], [1]]);
});

test('hojasSalida: Resultado (la Hoja1), TablaDinamica con totales y Resumen', () => {
  const r = correr([
    linea(BAJIO, 'IC', 50, 'Depósito ref', 'Depósito 0700050', 100, 0), contra('2150-0001', 'IC', 50, 0, 100),
    linea(BAJIO, 'I', 51, 'CTA', '', 40, 0), contra('2150-0002', 'I', 51, 0, 40),
  ], {});
  const [h1, td, rs] = N.Macro.hojasSalida(r, { rs: 'CIB' });
  assert.equal(h1.nombre, 'Resultado');
  assert.equal(h1.filas.length, 3);
  assert.ok(h1.filas[0].indexOf('Descripción') > 0);
  assert.equal(h1.filas[0][h1.filas[0].indexOf('Moneda') + 1], 'Origen');
  assert.deepEqual(td.filas[td.filas.length - 1], ['Total', 100, 40, 140]);
  assert.equal(rs.nombre, 'Resumen');
});
