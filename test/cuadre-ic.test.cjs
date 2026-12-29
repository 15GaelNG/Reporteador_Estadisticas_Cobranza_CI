// Cuadre de la IC con Contabilidad (src/core/CuadreIc.js). Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');

const { CuadreIc: C, Xlsx } = nucleo();
const cerca = (a, b) => assert.ok(Math.abs(a - b) < 0.005, a + ' ≠ ' + b);

/** La hoja de una cuenta en los «Conceptos pólizas»: el renglón de IC y, en la fila 10, COMPROBACION. */
function hojaCuenta(ic) {
  const H = Array.from({ length: 12 }, () => ['', '', '', '']);
  H[3] = ['', '', 'INGRESOS COMERCIALIZACION', ic];
  H[4] = ['', '', 'INGRESOS VARIOS', 999];
  H[9] = ['', '', 'COMPROBACION', 0];
  H[10] = ['', '', 'DIFERENCIA', 0];
  return H;
}
/** RESUMEN: [nombre, cifra, fórmula] desde la fila 3, y TOTAL al final. */
function resumen(filas) {
  const valores = [[], []], formulas = [[], []];
  filas.forEach(([nombre, cifra, f]) => { valores.push(['', nombre, '', cifra]); formulas.push(['', '', '', f || '']); });
  valores.push(['', 'TOTAL', '', 0]);
  return { valores, formulas };
}
const HOJAS = { 1111: hojaCuenta(1205), 2222: hojaCuenta(750), 3333: hojaCuenta(10) };
const hoja = (n) => HOJAS[n] || null;
const CUENTAS = () => C.conceptos(resumen([
  ['EMPRESA', 0],
  ['CUENTA A 1111', 1500, "='1111'!D10"],
  ['CUENTA A BIS', 0, "='1111'!D11"],            // apunta a la DIFERENCIA de la misma hoja: no se cuenta dos veces
  ['CUENTA B 2222', 900, "='2222'!$D$10"],
  ['CHASE 3333', 10, "='3333'!D10"],              // en dólares
]), hoja, 'CIB');

const erp = (cuenta, banco, etiqueta, cargo, folio) => ({ tipo: 'IC', moneda: 'MXN', cuenta_contable: cuenta, cuenta: banco, etiqueta, cargo, cargo_bruto: cargo, folio: folio || '' });
const ERP = [
  erp('1120-0001-0001-0001', 'Banco Uno 00001111', 'OK', 600, '001'),
  erp('1120-0001-0001-0001', 'Banco Uno 00001111', 'OK', 405, '002'),
  erp('1120-0001-0001-0001', 'Banco Uno 00001111', 'Encontrados', 200),
  erp('1120-0001-0001-0002', 'Banco Dos 2222', 'OK', 300, '3'),
  { tipo: 'IC', moneda: 'USD', cuenta_contable: '1120-0002-0001-0001', cuenta: 'Banco EUA 3333', etiqueta: 'OK', cargo: 10, cargo_bruto: 10, folio: '' },
  { tipo: 'I', moneda: 'MXN', cuenta_contable: '1120-0001-0001-0002', cuenta: 'Banco Dos 2222', etiqueta: 'OK', cargo: 5000, cargo_bruto: 5000, folio: '' },
];
const ENC = ['CuentaBanco', 'Folio', 'Proyecto', 'MontoTotalAplicadoDocumento', 'Obs CI 1', 'MontoExcedente'];
const COMER = [ENC,
  ['00001111', '1', 'P1', 600, '', 0],
  ['00001111', '2', 'P1', 400, '', 5],
  ['2222', '3', 'P1', 300, '', 0],
  ['2222', '9', 'PX', 400, '', 0],              // proyecto que no viene en el ERP
  ['00001111 - 1', '4', 'P1', 999, '', 0],      // cuenta de EUA
  ['123456', '5', 'P1', 50, '', 0],             // cuenta de orden
  ['9999999999999', '6', 'P1', 77, 'Cuenta de orden', 0],
];
const PROYECTOS = { P1: 1 };

test('conceptos: la IC sale del renglón INGRESOS COMERCIALIZACION y cada hoja cuenta una vez', () => {
  const c = CUENTAS();
  assert.deepEqual(c.map((x) => x.nombre), ['CUENTA A 1111', 'CUENTA A BIS', 'CUENTA B 2222', 'CHASE 3333']);
  assert.deepEqual(c.map((x) => x.ic), [1205, 0, 750, 10]);
  assert.match(c[1].notas[0], /DIFERENCIA/);
  assert.deepEqual(c.map((x) => x.usd), [false, false, false, true]);
  assert.equal(c[2].hoja, '2222');
});

test('empresa con ERP: razón por razón, grupos y causa de la diferencia', () => {
  const e = C.empresa('CIB', CUENTAS(), ERP, COMER, { proyectosErp: PROYECTOS });
  assert.equal(e.conErp, true);
  assert.equal(e.grupos.length, 2);
  const [a, b] = e.grupos;
  // A y A BIS comparten cuenta del ERP: un solo grupo
  assert.deepEqual(a.cuentas.map((x) => x.nombre), ['CUENTA A 1111', 'CUENTA A BIS']);
  cerca(a.ic, 1205);
  cerca(a.razones.aplicado, 1000); cerca(a.razones.encontrados, 200); cerca(a.razones.excedente, 5);
  cerca(a.dif, 0);
  // B: 400 de un proyecto que no viene en el ERP; la diferencia es del lado de los faltantes
  cerca(b.razones.aplicado, 700);
  cerca(b.dif, 50);
  cerca(b.causas.faltantes, 50); cerca(b.causas.presentes, 0);
  assert.deepEqual(b.causas.sinErp.proyectos, ['PX']);
  cerca(b.causas.sinErp.aplicado, 400);
  // ni cuentas de EUA, ni de orden, ni pólizas que no son IC, ni lo que está en dólares
  cerca(e.sinCuenta.ic, 0); cerca(e.sinCuenta.dif, 0);
  cerca(e.total.ic, 1955); cerca(e.total.dif, 50); cerca(e.total.razones.aplicado, 1700);
  assert.deepEqual(e.fuera.map((x) => x.nombre), ['CHASE 3333']);
  assert.ok(e.avisos.some((t) => /CUENTA A BIS/.test(t)));
  // sin números de cuenta completos en la salida
  assert.ok(e.grupos.every((g) => g.comer.every((k) => k.replace(/\D/g, '').length <= 6)));
});

test('un depósito con IC distinta de lo aplicado sale del lado de los presentes', () => {
  const otro = ERP.map((f) => (f.folio === '3' ? Object.assign({}, f, { cargo: 310, cargo_bruto: 310 }) : f));
  const b = C.empresa('CIB', CUENTAS(), otro, COMER, { proyectosErp: PROYECTOS }).grupos[1];
  cerca(b.dif, 50);   // la IC de Contabilidad no cambia
  cerca(b.causas.presentes, 10);
  assert.deepEqual(b.causas.distinto, { n: 1, monto: 10 });
});

test('sin ERP (GPH): la IC se compara solo con el COMER; MPS no aplica', () => {
  const g = C.empresa('GPH', CUENTAS(), null, COMER, {});
  assert.equal(g.conErp, false);
  cerca(g.grupos[0].dif, 1205 - 1005);
  assert.deepEqual(g.grupos[0].causas, { sinErp: null });
  const m = C.empresa('MPS', CUENTAS(), null, COMER, {});
  assert.ok(m.noAplica);
  assert.equal(m.grupos, undefined);
});

test('ligas por número: con sus ceros, y «empieza con» sin los ceros de la izquierda', () => {
  const cuentas = [{ fila: 3, nombre: 'FID 55550001', hoja: '55550001', ic: 1, usd: false, notas: [] },
    { fila: 4, nombre: 'FID 55550001-2', hoja: '55550001-2', ic: 2, usd: false, notas: [] },
    { fila: 5, nombre: 'BANCO 0011', hoja: '0011', ic: 3, usd: false, notas: [] }];
  const E = C.erpCuentas([erp('1120-0001-0001-0011', '0555500010202', 'Encontrados', 9), erp('1120-0001-0001-0012', '55550001', 'Encontrados', 8),
    erp('1120-0001-0001-0013', 'Banco 7770011', 'Encontrados', 7)]);
  C.ligar(cuentas, E, [], {});
  assert.deepEqual(cuentas[0].erp.sort(), ['1120-0001-0001-0011', '1120-0001-0001-0012']);
  assert.deepEqual(cuentas[1].erp.sort(), ['1120-0001-0001-0011', '1120-0001-0001-0012']);   // la «-2» va con las dos: quedan en un grupo
  assert.deepEqual(cuentas[2].erp, ['1120-0001-0001-0013']);   // termina en 0011; «11» suelto no liga con todo
});

test('Xlsx.formulas: mismo acomodo que los valores, con «=»', () => {
  const xml = '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="D1"><f>\'8784\'!D28</f><v>5</v></c></row>' +
    '<row r="3"><c r="B3" t="s"><v>0</v></c><c r="D3"><f>SUM(A1:A2)</f><v>2</v></c></row></sheetData>';
  assert.deepEqual(Xlsx.formulas(xml, 10, 8), [['', '', '', "='8784'!D28"], [], ['', '', '', '=SUM(A1:A2)']]);
});

test('redondear y máscara', () => {
  assert.deepEqual(C.redondear({ a: 1.005000001, b: [2.3333], c: 'x' }), { a: 1.01, b: [2.33], c: 'x' });
  assert.equal(C.mascara('0123456789012'), '…789012');
});

test('ajuste a mano: «=cifra-N20» y las pólizas IC que la hoja marca «No conciliadas»', () => {
  const H = hojaCuenta(1205), F = H.map(() => []);
  F[3] = ['', '', '', '=1300-N20'];
  H[19] = Array(19).fill('');
  H[19][7] = 'IC'; H[19][13] = 95; H[19][18] = 'No conciliadas';
  H[20] = Array(19).fill('');
  H[20][7] = 'I'; H[20][13] = 5000; H[20][18] = 'No conciliadas';   // no es IC: no cuenta
  const [x] = C.conceptos(resumen([['CUENTA C 4444', 0, "='4444'!D10"]]), (n) => (n === '4444' ? { valores: H, formulas: F } : null), 'CIB');
  cerca(x.ic, 1205);
  cerca(x.ajuste.base, 1300); cerca(x.ajuste.monto, -95);
  assert.deepEqual(x.ajuste.noConciliadas, { n: 1, monto: 95 });
  // una referencia simple no es ajuste
  F[3] = ['', '', '', '=+AK8'];
  assert.equal(C.conceptos(resumen([['CUENTA C 4444', 0, "='4444'!D10"]]), (n) => ({ valores: H, formulas: F }), 'CIB')[0].ajuste, undefined);
});
