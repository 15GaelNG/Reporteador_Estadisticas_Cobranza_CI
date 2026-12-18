// Reglas nuevas de la macro del ERP (17-dic-2026, docs/reglas-macro.md: E1–E9, E17).
const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');

const N = nucleo();
const ENC = ['Cuenta', 'DescripcionCuenta', 'Proyecto', 'MesPoliza', 'Fecha', 'TipoPoliza', 'NumPoliza', 'FechaProbablePago',
  'DescripcionPoliza', 'DescripcionPolizaDet', 'PolizaRevisada', 'Cancelada', 'EdoPoliza', 'EnDisputa', 'Cargo', 'Abono'];
const BAJIO = ['1120-0001-0001-0002', 'Banco Del Bajío Cta. 1111222233'];
function linea(cuenta, tipo, num, desc, det, cargo, abono) {
  return [cuenta[0], cuenta[1], 'P1', 11, '2026-11-10', tipo, num, '', desc, det, '', 'No', '', '', cargo, abono];
}
const contra = (c, tipo, num, cargo, abono, det) => linea([c, 'contrapartida'], tipo, num, '', det || '', cargo, abono);
function correr(lineas, comer) { return N.Macro.hoja1([ENC].concat(lineas), 'CIB', { comer: comer || {} }); }
const por = (r, num) => r.filas.filter((f) => f.num_poliza === String(num));
const et = (r, num) => por(r, num)[0].etiqueta;

test('E1: 1150-0003/0099 y 4500-0002 sin palabra → Contabilidad; con palabra se queda', () => {
  const r = correr([
    linea(BAJIO, 'I', 1, 'VENTA DE TERRENO', '', 1000, 0), contra('4500-0002-0001', 'I', 1, 0, 1000),
    linea(BAJIO, 'I', 2, 'PAGO PREDIAL LOTE 4', '', 50, 0), contra('1150-0003', 'I', 2, 0, 50),
  ]);
  assert.equal(et(r, 1), 'Contabilidad');
  assert.equal(et(r, 2), 'Predial');
});

test('E2: póliza inversa con el texto en medio y salida → Poliza Inversa; con entrada sigue No Especificado', () => {
  const r = correr([
    linea(BAJIO, 'D', 3, 'I-204 30/6/2026 POLIZA INVERSA DEPOSITOS POR IDENTIFICAR', '', 0, 500), contra('2150-0001', 'D', 3, 500, 0),
    linea(BAJIO, 'I', 4, 'X POLIZA INVERSA Y', '', 500, 0), contra('2150-0001', 'I', 4, 0, 500),
  ]);
  assert.equal(et(r, 3), 'Poliza Inversa');
  assert.equal(et(r, 4), 'No Especificado');
});

test('E3: IC de OOAM por texto (CON-FAC: / -OOAM-), con lote de «CTE:»', () => {
  const r = correr([
    linea(BAJIO, 'IC', 5, 'CTA BANC: 0234 CTE: AAAXXX-BBB1-001 CON-FAC: A-123', '', 900, 0), contra('1150-0006', 'IC', 5, 0, 900),
    linea(BAJIO, 'IC', 6, 'PAGO CFDI: C-OOAM-55', '', 100, 0), contra('1153-0001', 'IC', 6, 0, 100),
  ]);
  assert.equal(et(r, 5), 'OOAM');
  assert.equal(por(r, 5)[0].lote, 'AAAXXX-BBB1-001');
  assert.equal(et(r, 6), 'OOAM');
});

test('E4: complementaria USD sin detalle hereda la etiqueta de su base (misma póliza y familia)', () => {
  const base = ['1160-0023-0008-0003', 'Bank of America 1234'], comp = ['1160-0023-0008-0004', 'Bank of America 1234 (COMPLEMENTARIA)'];
  const r = correr([
    linea(base, 'IC', 7, 'Ingreso USD', 'Depósito 0812345 por $12,345.00', 5000, 0),
    linea(comp, 'IC', 7, 'Ingreso USD', '', 88300, 0),
    contra('2150-0001', 'IC', 7, 0, 93300),
  ], { 812345: 93300 });
  assert.deepEqual(por(r, 7).map((f) => f.etiqueta), ['OK', 'OK']);
  assert.match(por(r, 7)[1].regla, /hereda de su base/);
});

test('E5 y E6: gastos administrativos escritos de otra forma; «PAGO DESLINDE» gana', () => {
  const r = correr([
    linea(BAJIO, 'I', 8, 'GASTOS ADMINISTRATIVOS LOTE 3', '', 34800, 0), contra('2150-0001', 'I', 8, 0, 34800),
    linea(BAJIO, 'I', 9, 'DEPOSITO', 'CESIÓN DE DERECHOS', 34800, 0), contra('2150-0001', 'I', 9, 0, 34800),
    linea(BAJIO, 'IC', 10, 'PAGO DESLINDE Y PREDIAL', '', 1800, 0), contra('2150-0001', 'IC', 10, 0, 1800),
  ]);
  assert.equal(et(r, 8), 'Gastos Admon');
  assert.equal(et(r, 9), 'Gastos Admon');
  assert.equal(et(r, 10), 'Deslinde');
});

test('E7 y E8: créditos y 1160 que no son banco → Financiamiento; la cobranza de otra empresa no', () => {
  const r = correr([
    linea(BAJIO, 'I', 11, 'DISPOSICION DE CREDITO', '', 1e6, 0), contra('2115-0048', 'I', 11, 0, 1e6),
    linea(BAJIO, 'I', 12, 'ENTRADA', '', 5e5, 0), contra('1160-0040-0001', 'I', 12, 0, 5e5),
    linea(BAJIO, 'I', 13, 'S#12 L#CCCYYY-DDDH-014 TINTERNO A PHC PRESTAMO', '', 500, 0), contra('2115-0048-0004', 'I', 13, 0, 500),
  ]);
  assert.equal(et(r, 11), 'Financiamiento / partes relacionadas');
  assert.equal(et(r, 12), 'Financiamiento / partes relacionadas');
  assert.equal(et(r, 13), 'Contabilidad');
  assert.match(por(r, 13)[0].regla, /ligas/);
});

test('E9: cuenta bancaria = bloque más largo de 7+ dígitos; E17: folio también en la descripción', () => {
  assert.equal(N.Macro.ctaBanco('BBVA FID 5678 Cta. 0999888777', '1120-1'), '0999888777');
  assert.equal(N.Macro.ctaBanco('INVEX 5678', '1120-2'), '5678');
  assert.equal(N.Macro.ctaBanco('Bajío Cta. 1111222233', '1120-3'), '1111222233');
  const r = correr([linea(BAJIO, 'IC', 14, 'Ref: 1 Depósito 1106211 a la cuenta', '', 100, 0), contra('2150-0001', 'IC', 14, 0, 100)], { 1106211: 100 });
  assert.equal(et(r, 14), 'OK');
});

test('hoja Resultado: lo que suman sus I/DC/D se resta de CONTA (+) de la empresa (ya viene ahí); IC y lo que no suma no', () => {
  const tablas = {
    hoja1: [
      { rs: 'CIB', tipo: 'IC', etiqueta: 'Encontrados', cargo: 100 },
      { rs: 'CIB', tipo: 'I', etiqueta: 'No Especificado', cargo: 300 },
      { rs: 'CIB', tipo: 'D', etiqueta: 'Contabilidad', cargo: 5000 },
      { rs: 'CIB', tipo: 'DC', etiqueta: 'OOAM', cargo: 50 },
    ],
    bancoResumen: [{ rs: 'CIB', conta_mas: 1000, conta_menos: 0, inversas: 0, t_internos: 0 }],
  };
  const r = N.Clasifica.mes(tablas, {});
  const conta = r.hechos.filter((h) => h.renglon === 'CONTABILIDAD (+)').reduce((s, h) => s + h.monto, 0);
  assert.equal(conta, 650);
  assert.equal(tablas.bancoResumen[0].conta_mas, 1000, 'no toca la tabla original');
  assert.equal(r.sinEtiqueta.length, 0, 'Contabilidad se reconoce aunque CONFIG no la tenga');
});
