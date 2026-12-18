// Ligas entre movimientos (src/core/Ligas.js). Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');

const N = nucleo();
const L = N.Ligas;
const ENC = ['Cuenta', 'DescripcionCuenta', 'Proyecto', 'MesPoliza', 'Fecha', 'TipoPoliza', 'NumPoliza', 'FechaProbablePago',
  'DescripcionPoliza', 'DescripcionPolizaDet', 'PolizaRevisada', 'Cancelada', 'EdoPoliza', 'EnDisputa', 'Cargo', 'Abono'];
const B1 = ['1120-0001-0001-0002', 'Banco Uno Cta. 1111222233'];
const B2 = ['1120-0001-0001-0003', 'Banco Dos Cta. 4444555566'];
function linea(cuenta, tipo, num, desc, det, cargo, abono, fecha, mes) {
  return [cuenta[0], cuenta[1], 'P1', mes || 202611, fecha || '2026-11-10', tipo, num, '', desc, det || '', '', 'No', '', '', cargo, abono];
}
const contra = (c, d, tipo, num, desc, det, cargo, abono, fecha) => linea([c, d || 'contrapartida'], tipo, num, desc, det, cargo, abono, fecha);
const movsDe = (rs, lineas) => L.movimientos(L.polizas([ENC].concat(lineas), rs), { empresas: EMPRESAS });
const EMPRESAS = [{ rs: 'CIB', patron: 'EMPRESA CENTRO' }, { rs: 'FRO', patron: 'EMPRESA ROMITA' }, { rs: 'PHC', patron: 'EMPRESA PROMO' }];
const de = (res, tipo) => res.ligas.filter((l) => l.tipo === tipo);

test('ID: EMPRESA-MesPoliza-TIPO-NUM.línea, con el mes de MesPoliza y no del archivo', () => {
  const m = movsDe('CIB', [
    contra('2150-0001', '', 'I', 5, 'x', '', 0, 100), linea(B1, 'I', 5, 'x', '', 100, 0),
    linea(B1, 'DC', 939, 'y', '', 50, 0, '2026-12-01', 202612), contra('2150-0001', '', 'DC', 939, 'y', '', 0, 50, '2026-12-01'),
  ]);
  assert.deepEqual(m.map((x) => x.id), ['CIB-202611-I-5.2', 'CIB-202612-DC-939.1']);
});

test('usd: la complementaria se liga con su base en la misma póliza', () => {
  const base = ['1160-0023-0008-0003', 'Bank of America 1234'], comp = ['1160-0023-0008-0004', 'Bank of America 1234 (COMPLEMENTARIA)'];
  const m = movsDe('PHC', [linea(base, 'IC', 7, 'Dep', 'Depósito 0812345', 5000, 0), linea(comp, 'IC', 7, 'Dep', '', 88300, 0), contra('2150-0001', '', 'IC', 7, 'Dep', '', 0, 93300)]);
  const r = L.ligar(m, { comer: { PHC: [{ folio: '812345', monto: 93300, lote: 'L1' }] } });
  assert.equal(de(r, 'usd').length, 1);
  assert.equal(de(r, 'usd')[0].confianza, 'alta');
  const c = de(r, 'comer')[0];
  assert.equal(c.confianza, 'alta');
  assert.ok(c.favor.includes('base + complementaria = monto del COMER'));
});

test('comer: folio y monto iguales → alta; folio con otro monto → media con el motivo en contra', () => {
  const m = movsDe('CIB', [
    linea(B1, 'IC', 1, 'Dep', 'Depósito 0700001 x', 1000, 0), contra('2150-0001', '', 'IC', 1, '', '', 0, 1000),
    linea(B1, 'IC', 2, 'Dep', 'Depósito 0700002 x', 999, 0), contra('2150-0001', '', 'IC', 2, '', '', 0, 999),
  ]);
  const r = L.ligar(m, { comer: { CIB: [{ folio: '700001', monto: 1000 }, { folio: '700002', monto: 1000 }] } });
  const [a, b] = de(r, 'comer');
  assert.equal(a.confianza, 'alta');
  assert.equal(a.a, 'CIB-COMER-700001');
  assert.equal(b.confianza, 'media');
  assert.match(b.contra[0], /monto distinto/);
});

test('inversa: la IC cita su póliza original (alta); la D cita «I-76 dd/mm/aaaa»; si no está cargada, media', () => {
  const m = movsDe('CIB', [
    linea(B1, 'IC', 10, 'Dep', 'Depósito 0700010', 500, 0, '2026-10-30', 202610), contra('2150-0001', '', 'IC', 10, '', '', 0, 500, '2026-10-30'),
    linea(B1, 'IC', 20, 'POLIZA INVERSA POR MOTIVO DE CANCELACION.Folio deposito: 700010Depósito cancelado: Datos de la póliza anteriorNúmero de póliza: 10Tipo de póliza: ICMes: 202610Fecha: 2026-10-30', '', 0, 500),
    contra('2150-0001', '', 'IC', 20, '', '', 500, 0),
    linea(B1, 'D', 30, 'POLIZA INVERSA DEPOSITOS POR IDENTIFICAR CTA 2222 I-76 31/07/2026', '', 0, 80), contra('2150-0001', '', 'D', 30, '', '', 80, 0),
  ]);
  const r = L.ligar(m, {});
  const inv = de(r, 'inversa');
  assert.equal(inv[0].a, 'CIB-202610-IC-10.1');
  assert.equal(inv[0].confianza, 'alta');
  assert.equal(inv[1].a, 'CIB-202607-I-76');
  assert.equal(inv[1].confianza, 'media');
  assert.match(inv[1].contra[0], /no está en los datos cargados/);
});

test('solicitud: entrada con S# ↔ salida con el mismo S# y monto (el lote viene de la línea hermana)', () => {
  const m = movsDe('IPQ', [
    linea(B1, 'I', 21, 'S#900111 L#AAAXXX-BBB1-008 TINTERNO A PHC', 'S#900111 L#AAAXXX-BBB1-008 TINTERNO A PHC', 6200, 0, '2026-11-18'),
    contra('2115-0002', '', 'I', 21, '', 'S#900111 L#AAAXXX-BBB1-008 TINTERNO A PHC', 0, 6200, '2026-11-18'),
    linea(B1, 'TEA', 704, 'Transferencia', '9990001112223 S#900111', 0, 6200, '2026-11-26'),
    contra('2115-0002', '', 'TEA', 704, '', 'S#900111 L#AAAXXX-BBB1-008 TRASPASO INTERNO', 6200, 0, '2026-11-26'),
  ]);
  const sal = m.find((x) => x.tipo === 'TEA');
  assert.equal(sal.lote, 'AAAXXX-BBB1-008');
  const s = de(L.ligar(m, {}), 'solicitud')[0];
  assert.equal(s.confianza, 'alta');
  assert.equal(s.de, 'IPQ-202611-I-21.1');
  assert.equal(s.a, 'IPQ-202611-TEA-704.1');
});

test('propia: traspaso entre dos cuentas de la empresa en una póliza solo de bancos', () => {
  const m = movsDe('CIB', [linea(B1, 'D', 40, 'TRASPASO', '', 0, 3000), linea(B2, 'D', 40, 'TRASPASO', '', 3000, 0)]);
  const p = de(L.ligar(m, {}), 'propia')[0];
  assert.equal(p.confianza, 'alta');
  assert.equal(p.de, 'CIB-202611-D-40.1');
});

test('préstamo entre empresas: las subcuentas se nombran entre sí → alta; si la otra no lo registró y vuelve, sale-y-regresa', () => {
  const cib = movsDe('CIB', [
    linea(B1, 'E', 50, 'PRESTAMO', '', 0, 2500000, '2026-11-03'), contra('2115-0048-0003', 'EMPRESA ROMITA SA', 'E', 50, '', '', 2500000, 0, '2026-11-03'),
    linea(B1, 'E', 60, 'PAGO PRESTAMO', '', 0, 7000123.45, '2026-11-26'), contra('2115-0048-0004', 'EMPRESA PROMO SA', 'E', 60, '', '', 7000123.45, 0, '2026-11-26'),
    linea(B1, 'I', 64, 'DEPOSITOS PARTES RELACIONADAS MULTIPLES EMPRESAS NOVIEMBRE', '', 7000123.45, 0, '2026-11-30'),
    contra('2115-0048-0004', 'EMPRESA PROMO SA', 'I', 64, '', '', 0, 7000123.45, '2026-11-30'),
  ]);
  const fro = movsDe('FRO', [linea(B2, 'I', 7, 'PRESTAMO DE CIB', '', 2500000, 0, '2026-11-06'), contra('1160-0058-0006', 'EMPRESA CENTRO SA', 'I', 7, '', '', 0, 2500000, '2026-11-06')]);
  const phc = movsDe('PHC', [linea(B2, 'I', 1, 'otro', '', 10, 0), contra('2150-0001', '', 'I', 1, '', '', 0, 10)]);
  const r = L.ligar(cib.concat(fro, phc), {});
  const p = de(r, 'prestamo')[0];
  assert.equal(p.a, 'FRO-202611-I-7.1');
  assert.equal(p.confianza, 'alta');
  assert.ok(p.favor.includes('+3 días'));
  const s = de(r, 'sale-y-regresa')[0];
  assert.equal(s.de, 'CIB-202611-E-60.1');
  assert.equal(s.a, 'CIB-202611-I-64.1');
  assert.match(s.contra[0], /PHC no tiene ningún movimiento/);
});

test('cobranza cruzada: folio TI del COMER de B ↔ salida de A por lote, monto y FechaDeposito; con otro lote es reubicación', () => {
  const ipq = movsDe('IPQ', [
    linea(B1, 'TEA', 435, 'Transferencia', '111222 S#900222', 0, 123456.78, '2026-11-17'),
    contra('2115-0004', '', 'TEA', 435, '', 'S#900222 L#AAAXXX-OLD1-041 x', 123456.78, 0, '2026-11-17'),
    linea(B1, 'TEA', 704, 'Transferencia', '9990001 S#900111', 0, 6200, '2026-11-26'),
    contra('2115-0002', '', 'TEA', 704, '', 'S#900111 L#AAAXXX-BBB1-008 TRASPASO INTERNO', 6200, 0, '2026-11-26'),
  ]);
  const enc = ['Folio', 'Contrato', 'MontoTotalAplicadoDocumento', 'FechaDeposito', 'ObservacionesDeposito', 'Obs CI 1'];
  const folios = L.foliosComer([enc,
    ['700299', 'AAAXXX-BBB1-008', 5801.48, '26/nov/2026', 'TI IPQ 18/11/2026', 'TRASPASO INTERNO'],
    ['700299', 'AAAXXX-BBB1-008', 398.52, '26/nov/2026', 'TI IPQ 18/11/2026', 'TRASPASO INTERNO'],
    ['700069', 'AAAXXX-NEW1-089', 123456.78, '17/nov/2026', 'TI IPQ 01/11/2026', 'TRASPASO INTERNO'],
    ['800001', 'AAAXXX-ZZZ1-001', 100, '17/nov/2026', 'TI PHC 01/11/2026', 'TRASPASO INTERNO'],
  ], 'PHC');
  assert.equal(folios[0].monto, 6200);
  const r = L.ligar(ipq, { comer: { PHC: folios } });
  const c = de(r, 'cruzada')[0];
  assert.equal(c.de, 'IPQ-202611-TEA-704.1');
  assert.equal(c.a, 'PHC-COMER-700299');
  assert.equal(c.confianza, 'alta');
  const re = de(r, 'reubicacion')[0];
  assert.equal(re.a, 'PHC-COMER-700069');
  assert.equal(re.confianza, 'media');
  assert.match(re.contra[0], /lote distinto/);
  assert.equal(r.sinPareja.length, 0, 'el TI de la misma empresa (PHC en PHC) no busca pareja entre empresas');
});

test('duplicado: mismo monto con centavos, día y cuenta en dos pólizas → aviso de confianza baja', () => {
  const m = movsDe('CIB', [
    linea(B1, 'I', 5, 'TRASPASO DE RECURSOS', '', 4321.09, 0), contra('2115-0048', 'otra', 'I', 5, '', '', 0, 4321.09),
    linea(B1, 'I', 67, 'TRASPASO DE RECURSOS', '', 4321.09, 0), contra('2115-0048', 'otra', 'I', 67, '', '', 0, 4321.09),
  ]);
  const d = de(L.ligar(m, {}), 'duplicado')[0];
  assert.equal(d.confianza, 'baja');
});

test('hojas: cinco columnas al final de Resultado (encabezado azul) y las hojas Ligas, Ligas resumen y Sin pareja', () => {
  const valores = [ENC, linea(B1, 'D', 40, 'TRASPASO', '', 0, 3000), linea(B2, 'D', 40, 'TRASPASO', '', 3000, 0)];
  const res = N.Macro.hoja1(valores, 'CIB', { comer: {} });
  const { movs, res: lr } = L.deArchivo(valores, 'CIB', {});
  const hojas = L.agregarAHojas(N.Macro.hojasSalida(res, { rs: 'CIB' }), res.filas, movs, lr);
  const r = hojas.find((h) => h.nombre === 'Resultado');
  const e = r.filas[0];
  assert.deepEqual(e.slice(-5), ['ID', 'Ligado con', 'Tipo de liga', 'Confianza', 'Motivos']);
  assert.ok(r.opciones.destacar.includes(e.length - 1));
  assert.equal(r.filas[1][e.indexOf('Tipo de liga')], 'propia');
  assert.deepEqual(hojas.map((h) => h.nombre).slice(-3), ['Ligas', 'Ligas resumen', 'Sin pareja']);
});

test('solicitud: una salida que paga varias entradas con el mismo S# → todas alta si suman al centavo', () => {
  const m = movsDe('PHC', [
    linea(B1, 'I', 53, 'x', 'S#900333 L#AAAXXX-CCC1-074', 1111.11, 0, '2026-10-31'), contra('2115-0002', '', 'I', 53, '', '', 0, 1111.11, '2026-10-31'),
    linea(B1, 'I', 54, 'x', 'S#900333 L#AAAXXX-CCC1-074', 2222.22, 0, '2026-10-31'), contra('2115-0002', '', 'I', 54, '', '', 0, 2222.22, '2026-10-31'),
    linea(B1, 'TEA', 9, 'Transferencia', 'S#900333', 0, 3333.33, '2026-11-06'), contra('2115-0002', '', 'TEA', 9, '', '', 3333.33, 0, '2026-11-06'),
  ]);
  const s = de(L.ligar(m, {}), 'solicitud');
  assert.equal(s.length, 2);
  assert.ok(s.every((l) => l.confianza === 'alta' && l.a === 'PHC-202611-TEA-9.1'));
});
