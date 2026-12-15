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

test('Póliza etiquetada «Seguros» por Contabilidad → Seguros aunque no traiga lote ni texto', () => {
  const d = decide({ etiqueta: 'Seguros', desc_poliza: 'PERSONA DE PRUEBA 1234 NOVIEMBRE 2026' }, {});
  assert.strictEqual(d.producto, 'SEGUROS'); assert.strictEqual(d.regla, 'R3');
  assert.strictEqual(decide({ etiqueta: 'Memorial' }, {}).producto, 'MEMORIAL');
  assert.strictEqual(decide({ etiqueta: 'OOAM' }, libro({ concepto: 'INGRESOS LOTES (MENS)', lote: 'AAAJAL-UNOH-001' })).producto, 'OOAM');
});

test('R4: lote M (mantenimiento) que Admon pasa a GPH', () => {
  const d = decide({ rs: 'PHC' }, libro({ concepto: 'SALIDAS TI OTRAS EMPRESAS', lote: 'JJJROO-DOCM-012' }));
  assert.strictEqual(d.producto, 'MANTENIMIENTO'); assert.strictEqual(d.tipo, 'Pago que Admon pasa a otra empresa');
});

const ref = (...cs) => ({ referencia: { ref: '1', contratos: cs.map(([contrato, estatus, proyecto]) => ({ contrato, estatus, proyecto: proyecto || 'XXX-QRO-LOT-AAA-E01-COM', cancelado: false })) } });

test('R5: la referencia pagada es de un contrato de casa → Casas aunque Admon diga lotes', () => {
  const ev = Object.assign(libro({ lote: 'BBBQRO-DOSH-002' }), ref(['BBBQRO-DOSH-002', 'Casa 1', 'CIB-CDM-CAS-CDM-C01-CAL']));
  const d = decide({}, ev);
  assert.strictEqual(d.producto, 'CASAS'); assert.match(d.motivo, /referencia pagada/);
});

test('R5: "Apartado Casa" NO es contrato de casa (el cliente sigue pagando su lote) → Lotes', () => {
  const ev = Object.assign(libro({ lote: 'BBBQRO-CUAH-004' }), ref(['BBBQRO-CUAH-004', 'Apartado Casa']));
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: "INGRESOS CASAS" de Admon pero se pagó con la referencia del lote → Lotes', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS CASAS', lote: 'BBBQRO-DOSH-002' }), ref(['BBBQRO-DOSH-002', 'Venta']), { casas: { 'BBBQRO-DOSH-002': 'cancelados' } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: sin referencia, "INGRESOS CASAS" de Admon y el lote tiene contrato de casa vigente → Casas', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS CASAS', lote: 'BBBQRO-DOSH-002' }), { lote: { contratos: [{ contrato: 'BBBQRO-DOSH-002', estatus: 'Casa', proyecto: '', cancelado: false }] } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: sin referencia, "INGRESOS CASAS" de Admon solo (sin casa en catálogo ni CRM) → Lotes', () => {
  assert.strictEqual(decide({}, libro({ concepto: 'INGRESOS CASAS', lote: 'BBBQRO-DOSH-002' })).producto, 'LOTES');
});

test('R5: casa EN PROCESO en el CRM no hace casa (mientras se construye, se paga el lote)', () => {
  const ev = Object.assign(libro({ lote: 'EEEGTO-SEIH-006', obs: 'ENGANCHE CASA' }), { casas: { 'EEEGTO-SEIH-006': 'en_proceso' } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: enganche de casa sin contrato todavía: INGRESOS CASAS + "ENGANCHE CASA" + casa en proceso → Casas', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS CASAS', lote: 'EEEGTO-SEIH-006', obs: 'ENGANCHE CASA' }), ref(['EEEGTO-SEIH-006', 'Venta']), { casas: { 'EEEGTO-SEIH-006': 'en_proceso' } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: lote ya liquidado + Admon dice casa → Casas', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS CASAS', lote: 'EEEGTO-SEIH-006' }), ref(['EEEGTO-SEIH-006', 'Apartado Casa']), { casas: { 'EEEGTO-SEIH-006': 'en_proceso' }, liquidado: { pagado: 100, ultimaAplicacionLote: '2026-09-07', fechaPago: '2026-11-06' } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: lote liquidado pero Admon dice lotes → Lotes', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS LOTES (MENS, ABONO CAPITAL)', lote: 'EEEGTO-SEIH-006' }), ref(['EEEGTO-SEIH-006', 'Venta']), { liquidado: { pagado: 100, ultimaAplicacionLote: '2026-09-07', fechaPago: '2026-11-06' } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: INGRESOS CASAS sin observación y casa en proceso → Lotes (no alcanza)', () => {
  const ev = Object.assign(libro({ concepto: 'INGRESOS CASAS', lote: 'EEEGTO-SEIH-006' }), ref(['EEEGTO-SEIH-006', 'Venta']), { casas: { 'EEEGTO-SEIH-006': 'en_proceso' } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('R5: lote y casa comparten la referencia y la casa está terminada en el CRM → Casas', () => {
  const ev = Object.assign(libro({ lote: 'CCCQRO-TREH-003' }), ref(['CCCQRO-TREH-003', 'Venta'], ['CCCQRO-TREH-003', 'Casa']), { casas: { 'CCCQRO-TREH-003': 'finalizados' } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: Neodata lo aplicó a "ABONO CAPITAL CASA" → Casas', () => {
  const ev = Object.assign(libro({ lote: 'CCCQRO-TREH-003' }), { neodata: { contratos: ['CCCQRO-TREH-003'], conceptos: ['ABONO CAPITAL CASA'] } });
  assert.strictEqual(decide({}, ev).producto, 'CASAS');
});

test('R5: "Casas" como apellido en la observación NO hace casa', () => {
  const ev = Object.assign(libro({ lote: 'DDDGTO-CINH-005', obs: 'JUAN PEREZ CASAS' }), { lote: { contratos: [{ contrato: 'DDDGTO-CINH-005', estatus: 'Casa', proyecto: '', cancelado: false }] } });
  assert.strictEqual(decide({}, ev).producto, 'LOTES');
});

test('MPS siempre es Casas', () => {
  assert.strictEqual(decide({ rs: 'MPS' }, {}).producto, 'CASAS');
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
