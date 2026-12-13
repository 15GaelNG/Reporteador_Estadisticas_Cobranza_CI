// Reglas de producto de las pólizas del ERP (src/core/ProductoErp.js), con casos reales de nov-2026
// (lotes, referencias y conceptos tal como venían; sin nombres de clientes).
const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');
const N = nucleo();
const reglas = N.Producto.compilar(N.Producto.SEMILLA);
const poliza = (x) => Object.assign({ rs: 'FRO', num_poliza: '1', cargo: 5000, proyecto: 'FRO-LEO-LOT-CDM-E01-COM', desc_poliza: 'Ref: 1 Depósito 2 a la cuenta 3 por $5,000.00' }, x);
const libro = (x) => ({ libro: Object.assign({ concepto: 'INGRESOS LOTES (MENS, ABONO CAPITAL)', lote: '', obs: '', desc: '', via: 'poliza' }, x) });
const decide = (f, ev) => N.ProductoErp.decidir(poliza(f), ev, reglas);

test('R1: la revisión a mano gana sobre todo', () => {
  const d = decide({}, Object.assign(libro({ concepto: 'INGRESOS CASAS', lote: 'AAAJAL-UNOH-001' }), { revision: { producto: 'LOTES', confianza: 'alta', comentario: 'x' } }));
  assert.strictEqual(d.producto, 'LOTES'); assert.strictEqual(d.regla, 'R1');
});

test('R2: Memorial por proyecto -MEM aunque no haya libro', () => {
  const d = decide({ rs: 'PHC', proyecto: 'PHC-QRO-LOT-MMC-M02-MEM' }, {});
  assert.strictEqual(d.producto, 'MEMORIAL'); assert.strictEqual(d.regla, 'R2');
});

test('R3: el concepto de Admon que nombra OOAM o Seguros decide', () => {
  assert.strictEqual(decide({}, libro({ concepto: 'INGRESOS TOMA DE AGUA', lote: 'AAAJAL-UNOH-001' })).producto, 'OOAM');
  assert.strictEqual(decide({}, libro({ concepto: 'PROTECCION MADERAS', lote: 'AAAJAL-UNOH-001' })).producto, 'SEGUROS');
});

test('R4: lote M (mantenimiento) que Admon pasa a GPH', () => {
  const d = decide({ rs: 'PHC' }, libro({ concepto: 'SALIDAS TI OTRAS EMPRESAS', lote: 'JJJROO-DOCM-012' }));
  assert.strictEqual(d.producto, 'MANTENIMIENTO'); assert.strictEqual(d.tipo, 'Pago que Admon pasa a otra empresa');
});

test('R5: INGRESOS CASAS de Admon → Casas aunque el lote lleve H', () => {
  const d = decide({}, libro({ concepto: 'INGRESOS CASAS', lote: 'BBBQRO-DOSH-002' }));
  assert.strictEqual(d.producto, 'CASAS');
});

test('R5: Neodata "ABONO CAPITAL CASA" + casa en el CRM le ganan al concepto de lotes', () => {
  const ev = Object.assign(libro({ lote: 'CCCQRO-TREH-003' }), { neodata: { contratos: ['CCCQRO-TREH-003'], conceptos: ['ABONO CAPITAL CASA'] }, casas: { 'CCCQRO-TREH-003': 'finalizados' } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: empate (Admon dice lote, el catálogo dice "Apartado Casa") → manda Admon: Lotes', () => {
  const ev = Object.assign(libro({ lote: 'BBBQRO-CUAH-004' }), { referencia: { ref: '1', contratos: [{ contrato: 'BBBQRO-CUAH-004', estatus: 'Apartado Casa', cancelado: false }] } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: "Casas" como apellido en la observación NO hace casa', () => {
  const ev = Object.assign(libro({ lote: 'DDDGTO-CINH-005', obs: 'JUAN PEREZ CASAS' }), { casas: { 'DDDGTO-CINH-005': 'cancelados' } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: observación "ENGANCHE CASA" con casa en curso en el CRM → Casas', () => {
  const ev = Object.assign(libro({ lote: 'EEEGTO-SEIH-006', obs: 'ENGANCHE CASA' }), { casas: { 'EEEGTO-SEIH-006': 'en_proceso' } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: "ENGANCHE CASA" sin casa viva en el CRM y concepto de lotes → Lotes', () => {
  const ev = libro({ lote: 'FFFYUC-SIEH-007', obs: 'ENGANCHE CASA', concepto: 'STP MES ANTERIOR' });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: el texto del banco (lo escribe el cliente) no vota', () => {
  assert.strictEqual(decide({}, libro({ lote: 'GGGAGS-OCHH-008', desc: 'SPEI Transf. a CASA' })).producto, 'LOTES');
});

test('R6: lote y agua comparten referencia → el pago es del lote (H), no de OOAM', () => {
  const ev = { referencia: { ref: '1', contratos: [{ contrato: 'HHHSLP-NUEO-009', estatus: 'Venta', cancelado: false }, { contrato: 'HHHSLP-NUEH-009', estatus: 'Venta', cancelado: false }] } };
  const d = decide({}, ev);
  assert.strictEqual(d.producto, 'LOTES'); assert.strictEqual(d.regla, 'R6');
});

test('R6: condominio comercial (C) se cobra como lote', () => {
  assert.strictEqual(decide({}, { neodata: { contratos: ['IIIAGS-DIEC-010'], conceptos: ['PLAN DE CREDITO'] } }).producto, 'LOTES');
});

test('Tipo: Entrega de Recursos desde la concentradora = reubicación (no es dinero nuevo)', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS TI OTRAS EMPRESAS', lote: 'FFFYUC-ONCH-011' }), { traspaso: { tipo: 'reubicacion' } });
  const d = decide({ rs: 'CIB' }, ev);
  assert.strictEqual(d.producto, 'LOTES'); assert.strictEqual(d.tipo, 'Reubicación (no es dinero nuevo)');
});

test('R9: sin fuentes → producto por omisión de siempre; con fuentes y sin pistas → por clasificar', () => {
  assert.strictEqual(decide({ desc_poliza: 'Depósito 1' }, null).producto, 'LOTES');
  assert.strictEqual(decide({ desc_poliza: 'Depósito 1' }, {}).producto, 'POR CLASIFICAR');
});

test('Confianza: libro por póliza + otra fuente = alta; una sola fuente débil = baja', () => {
  const alta = Object.assign(libro({ lote: 'AAAJAL-UNOH-001' }), { neodata: { contratos: ['AAAJAL-UNOH-001'], conceptos: ['PLAN DE CREDITO'] } });
  assert.strictEqual(decide({}, alta).confianza, 'alta');
  assert.strictEqual(decide({}, { referencia: { ref: '1', contratos: [{ contrato: 'AAAJAL-UNOH-001', estatus: 'Venta', cancelado: false }] } }).confianza, 'baja');
});
