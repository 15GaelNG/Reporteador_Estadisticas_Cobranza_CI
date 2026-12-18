const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');

const N = nucleo();
const M = N.MacroComer;
// «Hoja 1» mínima: las columnas que usa la macro más una que se borra (Escriturado) y DescripcionObservacion (GPH)
const ENC = M.COLUMNAS.concat(['Escriturado', 'DescripcionObservacion']);
const serial = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000) + 25569;
function fila(o) { return ENC.map((c) => (o[c] !== undefined ? o[c] : c === 'FechaDocumento' ? serial('2026-11-10') : '')); }
function correr(filas, op) { return M.editado([ENC].concat(filas.map(fila)), Object.assign({ mes: '2026-11', rs: 'CIB', replica: true }, op || {})); }
// correr() = macro vieja (replica); corregido() = lo que sale por omisión
function corregido(filas, op) { return M.editado([ENC].concat(filas.map(fila)), Object.assign({ mes: '2026-11', rs: 'CIB' }, op || {})); }
const col = (r, k) => r.filas.map((f) => f[r.encabezado.indexOf(k)]);

test('columnas de Editado: las de la macro, DESARROLLO después de Contrato y Obs CI 1/2', () => {
  const r = correr([{ Contrato: 'ZZZQRO-PRUE-036', Banco: 'BANCO BAJIO' }]);
  assert.deepEqual(r.encabezado.slice(0, 4), ['Folio', 'Contrato', 'DESARROLLO', 'NombreCliente']);
  assert.deepEqual(r.encabezado.slice(-3), ['Obs CI 1', 'Obs CI 2', 'Regla CI']);
  assert.ok(!r.encabezado.includes('Escriturado'));
  assert.equal(col(r, 'DESARROLLO')[0], 'ZZZQRO');
});

test('cascada: el primer paso que aplica gana; el mes solo etiqueta lo que sigue vacío', () => {
  const r = correr([
    { CuentaBanco: 123456, DescripcionDocumento: 'ENGANCHE 1-1' },
    { Banco: 'BBVA OOAM QRO', DescripcionDocumento: 'ENGANCHE' },
    { DescripcionDocumento: 'PLAN DE CREDITO CESION DERECHOS 1- 3', FechaDocumento: serial('2026-10-05') },
    { ObservacionesDeposito: 'NO IDEN 03/10/2026' },
    { ObservacionesDeposito: 'POLIZA INVERSA 55' },
    { ObservacionesDeposito: 'TI DE CONTRATO X' },
    { DescripcionDocumento: 'ABONO A CAPITAL 1- 1' },
    { DescripcionDocumento: 'ENGANCHE DIFERIDO- 8' },
    { DescripcionDocumento: 'APARTADO' },
    { DescripcionDocumento: 'PAGO DE CONTADO' },
    { DescripcionDocumento: 'PLAN DE CREDITO 1- 30', FechaDocumento: serial('2026-10-31') },
    { DescripcionDocumento: 'PLAN DE CREDITO 1- 31', FechaDocumento: serial('2026-11-30') },
    { DescripcionDocumento: 'PLAN DE CREDITO 1- 32', FechaDocumento: serial('2026-12-01') },
  ]);
  assert.deepEqual(col(r, 'Obs CI 1'), ['CUENTA DE ORDEN', 'OOAM', 'CESIÓN DE DERECHOS', 'IDENTIFICADO DEL MES', 'MODIFICACIÓN DE PAGOS',
    'TRASPASO INTERNO', 'ABONO A CAPITAL', 'ENGANCHE', 'ENGANCHE', 'PAGO DE CONTADO', 'MES VENCIDO', 'MES CORRIENTE', 'MES ADELANTADO']);
  assert.equal(col(r, 'Obs CI 2')[2], 'MES VENCIDO', 'cesión: Obs CI 2 = mes por FechaDocumento');
});

test('bancos de EUA: «.» con NO IDEN/POLIZA INV/TI; a los demás se les agrega « - 1» a la cuenta', () => {
  const r = correr([
    { Banco: 'BANK OF AMERICA II', CuentaBanco: '900000000001 ', ObservacionesDeposito: 'NO IDEN 01/10/2026' },
    { Banco: 'BANK OF AMERICA II', CuentaBanco: '900000000001 ', DescripcionDocumento: 'PLAN DE CREDITO 1- 3' },
    { Banco: 'CHASE', CuentaBanco: 900000000002, ObservacionesDeposito: 'TI 4' },
  ]);
  assert.deepEqual(col(r, 'Obs CI 1'), ['.', 'MES CORRIENTE', '.']);
  assert.deepEqual(col(r, 'CuentaBanco'), ['900000000001 ', '900000000001  - 1', 900000000002]);
});

test('el mes de trabajo decide vencido/corriente/adelantado (GPH de noviembre se corrió con octubre)', () => {
  const filas = [{ DescripcionDocumento: 'MANTENIMIENTO', FechaDocumento: serial('2026-11-15'), DescripcionObservacion: '' }];
  assert.equal(col(correr(filas, { rs: 'GPH' }), 'Obs CI 1')[0], 'MES CORRIENTE');
  assert.equal(col(correr(filas, { rs: 'GPH', mes: '2026-10' }), 'Obs CI 1')[0], 'MES ADELANTADO');
  assert.equal(col(correr(filas, { rs: 'GPH' }), 'Obs CI 2')[0], 'MANTENIMIENTO');
});

test('GPH: traspasos, inversas y cuenta de orden por DescripcionObservacion pisan Obs CI 1 y 2', () => {
  const r = correr([
    { DescripcionDocumento: 'MANTENIMIENTO', DescripcionObservacion: 'Traspaso interno de la 4' },
    { DescripcionDocumento: 'MULTA POR RUIDO' },
    { DescripcionDocumento: 'MANTENIMIENTO - FC', DescripcionPlanPago: 'CUOTA' },
  ], { rs: 'GPH' });
  assert.deepEqual(col(r, 'Obs CI 1').slice(0, 1), ['TRASPASO INTERNO']);
  assert.deepEqual(col(r, 'Obs CI 2'), ['TRASPASO INTERNO', 'MULTA', '']);
});

test('correcciones: van siempre; replica = la macro vieja', () => {
  const filas = [{ DescripcionDocumento: 'PAGO CON CHEQUE' }, { DescripcionDocumento: 'CESIÓN DE DERECHOS' }, { ObservacionesDeposito: 'TIENDA 5' }];
  assert.deepEqual(col(correr(filas), 'Obs CI 1'), ['ENGANCHE', 'MES CORRIENTE', 'TRASPASO INTERNO']);
  assert.deepEqual(col(corregido(filas), 'Obs CI 1'), ['MES CORRIENTE', 'CESIÓN DE DERECHOS', 'MES CORRIENTE'], 'por omisión van todas');
  assert.deepEqual(corregido(filas).resumen.correcciones, Object.keys(M.CORRECCIONES));
});

test('corrección eua: sin «.», mismo concepto que México; columna Origen junto a Banco', () => {
  const filas = [
    { Banco: 'BANK OF AMERICA II', CuentaBanco: '900000000001 ', ObservacionesDeposito: 'NO IDEN 01/11/2026' },
    { Banco: 'CHASE', CuentaBanco: 900000000003, ObservacionesDeposito: 'POLIZA INVERSA 3' },
    { Banco: 'CHASE', CuentaBanco: 900000000003, ObservacionesDeposito: 'TI 4' },
    { Banco: 'BBVA', ObservacionesDeposito: 'NO IDEN 01/11/2026' },
  ];
  const r = corregido(filas);
  assert.deepEqual(col(r, 'Obs CI 1'), ['IDENTIFICADO DEL MES', 'MODIFICACIÓN DE PAGOS', 'TRASPASO INTERNO', 'IDENTIFICADO DEL MES']);
  assert.equal(col(r, 'Regla CI')[0], 'observación NO IDEN (banco EUA)');
  assert.deepEqual(col(r, 'Origen'), ['EUA', 'EUA', 'EUA', 'México']);
  assert.equal(r.encabezado[r.encabezado.indexOf('Banco') + 1], 'Origen');
  assert.deepEqual(col(correr(filas), 'Obs CI 1').slice(0, 3), ['.', '.', '.']);
});

test('mesDe y error sin mes', () => {
  assert.deepEqual(M.mesDe('Noviembre 2026'), { anio: 2026, mes: 11 });
  assert.deepEqual(M.mesDe('2026-07'), { anio: 2026, mes: 7 });
  assert.throws(() => M.editado([ENC], {}), /mes de trabajo/);
});
