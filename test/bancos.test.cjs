// Motor de bancos (src/core/Bancos.js) con datos inventados: nada real, el repositorio es público.
const test = require('node:test');
const assert = require('node:assert');
const { nucleo } = require('./cargar.cjs');
const F = require('../tools/bancos/fuentes.cjs');

const N = nucleo(), B = N.Bancos;
const igual = (a, b, m) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m);
const mov = (fila, a, c, d, d2) => ({ fila, fecha: 46330, a: a * 100, c: c * 100, d, d2: d2 || '' });
const ren = (fila, a, concepto, lote, desc, extra) => Object.assign({ fila, fecha: 46330, a: a * 100, e: 0, concepto, lote: lote || '', desc: desc || '', ic: '', usd: 0 }, extra);
const REGLAS = B.compilar([
  { clave: '0001112223', lado: 'abono', categoria: 'traspaso_grupo' },
  { clave: '014680001112223014', lado: 'abono', categoria: 'plazo' },
  { clave: 'Mesa de Dinero', lado: 'abono', categoria: 'mesa_dinero' },
  { clave: 'CHEQUE DEVUELTO', lado: 'cargo', categoria: 'devolucion_venta' },
]);
const GRUPO = { nombres: 'EMPRESA UNO|EMPRESA DOS', cuentas: ['99887766'] };
const total = (r) => r.partes.reduce((s, p) => s + p.monto, 0);

test('patron: los comodines y escapes de CONTAR.SI, sin distinguir mayúsculas', () => {
  assert.ok(B.patron('abc*xyz').test('--ABC algo XYZ--'));
  assert.ok(B.patron('a?c').test('abc') && !B.patron('a?c').test('ac'));
  assert.ok(B.patron('a~*c').test('a*c') && !B.patron('a~*c').test('abc'));
  assert.ok(B.patron('S.A. (1)').test('x s.a. (1) y') && !B.patron('S.A.').test('SXAX'));
});

test('ingreso del estado: cada movimiento resta una sola vez por lado, con la clave más larga', () => {
  const r = B.ingresoEstado([mov(1, 100, 0, 'cliente'), mov(2, 50, 0, 'CTA 014680001112223014 x'), mov(3, 0, 30, 'cheque devuelto')], REGLAS, []);
  assert.strictEqual(r.ingreso, 7000);
  igual(r.quitado, { plazo: 5000, devolucion_venta: 3000 });
});

test('excepciones: mandan sobre las claves y avisan si ya no encuentran su renglón', () => {
  const r = B.ingresoEstado([mov(1, 100, 0, 'cliente')], REGLAS, [{ fila: 1, lado: 'abono', monto: 40, categoria: 'traspaso_grupo' }, { fila: 9, lado: 'abono', monto: 1, categoria: 'plazo' }]);
  assert.strictEqual(r.ingreso, 6000);
  assert.strictEqual(r.excepcionesSinUso, 1);
});

test('cuenta con estado y libro: se quita el renglón del traspaso y el resto se reparte exacto', () => {
  const datos = { movs: [mov(1, 100, 0, 'pago'), mov(2, 100, 0, 'De 0001112223 Recibo # 7654321'), mov(3, 80, 0, 'terminal')], reglas: REGLAS,
    renglones: [ren(5, 100, 'INGRESOS LOTES (MENS)', 'AAAAAA-BBBH-001', 'pago'), ren(6, 100, 'CONTABILIDAD', '', 'De otra Recibo # 7654321'), ren(7, 50, 'PROTECCION MADERAS', 'AAAAAA-BBBS-001'), ren(8, 30, 'TOMA', 'AAAAAA-BBBO-001'),
      { fila: 9, fecha: '', a: 999900, e: 0, concepto: '', lote: '', desc: 'acumulado', ic: '' }] };
  const r = B.cuenta({ rs: 'AAA', libro: 'X' }, datos);
  assert.strictEqual(r.ingreso, 18000); assert.strictEqual(total(r), 18000); assert.strictEqual(r.resto, 0); assert.strictEqual(r.nivel, 'estado');
  igual(r.partes.map((p) => [p.producto, p.monto]), [['LOTES', 10000], ['SEGUROS', 5000], ['OOAM', 3000]]);
});

test('traspaso partido en el libro: ancla con descripción (aun en 0) y desglose debajo, suma exacta', () => {
  for (const ancla of [ren(5, 60, 'INGRESOS TI OTRAS EMPRESAS', '', 'De 0001112223 Recibo # 7654321'), ren(5, 0, '', 'OK', 'De 0001112223 Recibo # 7654321')]) {
    const r = B.cuenta({ rs: 'AAA', libro: 'X' }, { movs: [mov(1, 100, 0, 'De 0001112223 Recibo # 7654321'), mov(2, 10, 0, 'cliente')], reglas: REGLAS,
      renglones: [ren(4, 10, 'CONSUMO'), ancla, ren(6, 40, 'MADERAS FLEX INVERSION'), ren(7, ancla.a ? 0 : 60, 'MADERAS FLEX INVERSION')] });
    igual(r.partes.map((p) => [p.producto, p.monto]), [['OOAM', 1000]]);
  }
});

test('lo que no se explica queda a la vista: la suma de las partes siempre es el ingreso', () => {
  const r = B.cuenta({ rs: 'AAA', libro: 'X' }, { movs: [mov(1, 100, 0, 'pago')], reglas: REGLAS, renglones: [ren(5, 70, 'INGRESOS LOTES')] });
  assert.strictEqual(total(r), 10000); assert.strictEqual(r.resto, 3000);
  assert.ok(r.partes.some((p) => p.producto === B.SIN && p.monto === 3000)); assert.ok(r.avisos.length);
});

test('depósitos del mes anterior en el libro: salen solo si explican exacto la diferencia', () => {
  const datos = (extra) => ({ movs: [mov(1, 100, 0, 'pago')], reglas: REGLAS, inicioMes: 46327, renglones: [ren(5, 100, 'CONSUMO'), ren(6, 20, 'CONSUMO', '', '', { fecha: 46326 })].concat(extra || []) });
  assert.strictEqual(B.cuenta({ rs: 'AAA', libro: 'X' }, datos()).resto, 0);
  assert.strictEqual(B.cuenta({ rs: 'AAA', libro: 'X' }, datos([ren(7, 5, 'CONSUMO')])).resto, -2500);
});

test('cuenta solo con libro: quita contabilidad y al ordenante del grupo, no a quien solo lo menciona', () => {
  const r = B.cuenta({ rs: 'AAA', libro: 'X', regla: 'general' }, { grupo: GRUPO, renglones: [ren(1, 10, 'INGRESOS LOTES'), ren(2, 20, 'CONTABILIDAD'), ren(3, 30, '', '', 'SPEI Ordenante: EMPRESA UNO SA | x'), ren(4, 40, '', '', 'SPEI Ordenante: CLIENTE | EMPRESA UNO')] });
  assert.strictEqual(r.ingreso, 5000); assert.strictEqual(r.nivel, 'libro');
});

test('crédito renovado: solo cuenta la diferencia contra el pago del mismo día, y no es venta', () => {
  const r = B.cuenta({ rs: 'AAA', libro: 'X', regla: 'bajio' }, { grupo: GRUPO, renglones: [ren(1, 5e6, 'CONTABILIDAD', '', 'Disposición Crédito por 5'), ren(2, 0, 'CONTABILIDAD', '', 'Pago Parcial Crédito', { e: 4e8 }), ren(3, 7, 'CONSUMO')] });
  assert.strictEqual(r.ingreso, 1e8 + 700);
  assert.ok(r.partes.some((p) => p.producto === B.NOVENTA && p.monto === 1e8));
});

test('producto: concepto, letra del lote, empresa y cuenta; Flex no es producto', () => {
  const p = (concepto, lote, ctx) => B.productoDe({ concepto, lote }, Object.assign({ rs: 'AAA', libro: 'X' }, ctx)).producto;
  assert.strictEqual(p('INGRESOS CASAS'), 'CASAS'); assert.strictEqual(p('MADERAS FLEX INVERSION'), 'LOTES'); assert.strictEqual(p('Cesión de Derecho', '', { libro: '1 OOAM' }), 'OOAM');
  assert.strictEqual(p('SALIDAS TI OTRAS EMPRESAS', 'AAAAAA-BBBM-001'), 'MANTENIMIENTO'); assert.strictEqual(p('CONTABILIDAD', 'AAAAAA-BBBH-001'), B.SIN);
  assert.strictEqual(p('', '', { rs: 'GPH' }), 'MANTENIMIENTO'); assert.strictEqual(p('PREDIALES'), 'PREDIALES'); assert.strictEqual(p('', ''), B.SIN);
});

test('COMER: corrige casa/lote y parte peso por peso; no toca agua ni seguros', () => {
  const k = { exacto: true, filas: [{ producto: 'CASAS', tipo: 'ENGANCHE', monto: 600 }, { producto: 'LOTES', tipo: 'MES CORRIENTE', monto: 400 }] };
  igual(B.partir(ren(1, 10, 'INGRESOS LOTES'), { rs: 'AAA', libro: 'X' }, () => k).map((p) => [p.producto, p.tipo, p.monto]), [['CASAS', 'ENGANCHE', 600], ['LOTES', 'MES CORRIENTE', 400]]);
  assert.ok(B.partir(ren(1, 10, 'CONSUMO'), { rs: 'AAA', libro: 'X' }, () => k).every((p) => p.producto === 'OOAM'));
  const mixto = B.partir(ren(1, 9, 'INGRESOS LOTES'), { rs: 'AAA', libro: 'X' }, () => ({ exacto: false, filas: k.filas }));
  igual(mixto.map((p) => [p.producto, p.tipo, p.monto]), [['LOTES', '', 900]]);
});

test('COMER: si decide el producto, también el lote (Administración lo escribió en otro formato); si no, queda el del libro', () => {
  const k = { exacto: true, filas: [{ producto: 'LOTES', tipo: 'MES CORRIENTE', monto: 1000, k: 'AAAAAA-BBBH-001' }] };
  const datos = (lote, concepto, comer) => ({ renglones: [ren(5, 10, concepto || 'INGRESOS LOTES', lote)], comer: () => comer || k });
  const lote = (d) => B.cuenta({ rs: 'AAA', libro: 'X', regla: 'general' }, d).filas.map((f) => f.lote);
  igual(lote(datos('BBB CONDOMINIO 1')), ['AAAAAA-BBBH-001']);
  igual(lote(datos('AAAAAA-BBBO-001', 'CONSUMO')), ['AAAAAA-BBBO-001'], 'el agua no toma el lote del COMER');
  const dos = { exacto: false, filas: [{ producto: 'LOTES', tipo: '', monto: 300, k: 'AAAAAA-BBBH-001' }, { producto: 'LOTES', tipo: '', monto: 300, k: 'AAAAAA-BBBH-002' }] };
  igual(lote(datos('', '', dos)), [''], 'sin un solo contrato no se adivina');
});

test('casa o lote sin liga: manda el COMER si todos los pagos del lote en el mes dicen lo mismo; si no, Administración', () => {
  const casaDe = (r, lote) => ({ 'AAAAAA-BBBH-001': 'LOTES', 'AAAAAA-BBBH-002': 'CASAS' })[lote] || '';
  const prod = (concepto, lote) => B.cuenta({ rs: 'AAA', libro: 'X', regla: 'general' }, { renglones: [ren(5, 10, concepto, lote)], casaDe }).filas[0].producto;
  assert.strictEqual(prod('INGRESOS CASAS', 'AAAAAA-BBBH-001'), 'LOTES');
  assert.strictEqual(prod('INGRESOS LOTES', 'AAAAAA-BBBH-002'), 'CASAS');
  assert.strictEqual(prod('INGRESOS CASAS', 'AAAAAA-BBBH-003'), 'CASAS', 'sin pagos o mezclados: lo de Administración');
  assert.strictEqual(prod('PROTECCION MADERAS', 'AAAAAA-BBBH-001'), 'SEGUROS', 'solo entre casa y lote');
});

test('liga con el COMER: solo pólizas con el mismo monto, y STP se busca en el mes anterior', () => {
  const M = (monto, producto) => ({ polizas: { 'AAA|12': { monto, folios: ['5'] } }, pagos: { 'AAA|5': [{ producto, tipo: 'ENGANCHE', monto: 1000, contrato: 'AAAAAA-BBBH-001' }] } });
  const filas = [ren(1, 10, 'INGRESOS LOTES', '', '', { ic: '12' }), ren(2, 10, 'STP MES ANTERIOR', '', '', { ic: '0012' })];
  const de = F.ligaComer({ AAA: filas }, M(1000, 'CASAS'), M(1000, 'LOTES')).de('AAA');
  assert.strictEqual(de(filas[0]).filas[0].producto, 'CASAS'); assert.strictEqual(de(filas[1]).filas[0].producto, 'LOTES');
  assert.strictEqual(F.ligaComer({ AAA: filas }, M(999, 'CASAS'), null).de('AAA')(filas[0]), null);
});

test('al detalle no pasan nombres: ni en el lote ni en un concepto fuera del catálogo', () => {
  const r = B.cuenta({ rs: 'AAA', libro: 'X' }, { movs: [mov(1, 10, 0, 'pago')], reglas: REGLAS, renglones: [ren(5, 10, 'PERSONA INVENTADA', 'OTRA PERSONA')] });
  assert.ok(!JSON.stringify(r).includes('PERSONA'));
});

test('capital, interés y moratorio: solo cuando el COMER explica exacto el depósito', () => {
  const filas = [{ producto: 'LOTES', tipo: 'MES VENCIDO', monto: 1000, capital: 600, interes: 300, moratorio: 100 }];
  const con = (exacto) => B.cuenta({ rs: 'AAA', libro: 'X', regla: 'general' }, { renglones: [ren(1, 10, 'INGRESOS LOTES')], comer: () => ({ exacto, filas }), grupo: { nombres: '$^', cuentas: [] } }).partes[0];
  const a = con(true), b = con(false);
  igual([a.capital, a.interes, a.moratorio, a.monto], [600, 300, 100, 1000]);
  igual([b.capital, b.interes, b.moratorio, b.monto], [0, 0, 0, 1000]);
});

test('salió y regresó: no cuenta si vuelve de la misma CLABE o es cheque propio; el monto igual solo no basta', () => {
  const X = 'SPEI Cuenta: 000111222333444555', Y = 'SPEI Cuenta: 999888777666555444';
  const sale = (fila, e, desc, fecha) => ren(fila, 0, 'CONTABILIDAD', '', desc, { e: e * 100, fecha });
  const entra = (fila, a, desc, extra) => ren(fila, a, 'CONTABILIDAD', '', desc, extra);
  const r = (filas) => Object.keys(B.regresos(filas)).map(Number);
  igual(r([sale(1, 50, X, 46320), entra(2, 50, X)]), [2]);
  igual(r([sale(1, 50, X, 46320), entra(2, 50, Y)]), [], 'otra cuenta');
  igual(r([sale(1, 50, X, 46320), entra(2, 50, X, { ic: '77' })]), [], 'con póliza es de un cliente');
  igual(r([sale(1, 50, X, 46280), entra(2, 50, X)]), [], 'más de 31 días');
  igual(r([sale(1, 50, X, 46340), entra(2, 50, X)]), [], 'la salida es posterior');
  igual(r([sale(1, 50, X, 46320), entra(2, 50, X), entra(3, 50, X)]), [2], 'una salida, un regreso');
  igual(r([sale(1, 50, '', 46328), entra(2, 50, 'Deposito con cheque a nuestro cargo')]), [2]);
});

test('libros en dólares: completa los pesos que faltan sin tocar lo demás', () => {
  const usd = (fila, a, dolares, tc, extra) => ren(fila, a, 'INGRESOS LOTES', '', 'Dep ' + fila, Object.assign({ usd: dolares * 100, tc }, extra));
  const a = [usd(1, 200, 10, 20), usd(2, 0, 5, 0), usd(3, 0, 5, 0, { concepto: 'CONTABILIDAD' })];
  B.completarPesos(a); igual(a.map((x) => x.a), [20000, 10000, 0]);
  const b = [usd(1, 150, 10, 20, { desc: 'Z' }), usd(2, 40, 10, 20, { desc: 'Z' })];
  B.completarPesos(b); igual(b.map((x) => x.a), [15000, 5000]);
  const c = [usd(1, 200, 10, 20, { desc: 'Z' }), usd(2, 200, 10, 20, { desc: 'Z' })];
  igual(B.completarPesos(c), [], 'dos depósitos iguales no son uno partido');
});

// ── tipo de pago (tools/bancos/tipos.cjs) ──
const T = require('../tools/bancos/tipos.cjs');
const pago = (i, monto, extra) => Object.assign({ i, mes: 'act', rs: 'AAA', folio: 'F' + i, k: 'XX1-YYY-001', monto, tipo: 'MES CORRIENTE', fd: 100, fdoc: 100, doc: '', plan: '', capital: monto, interes: 0, moratorio: 0 }, extra);
const dep = (id, monto, extra) => Object.assign({ id, rs: 'AAA', lote: 'XX1-YYY-001', fecha: 100, monto }, extra);
const reglas = (o) => Object.fromEntries(Object.entries(o).map(([k, t]) => [k, t.regla[0]]));

test('tipo de pago de lotes: cada pago del COMER se usa una sola vez y el monto debe ser igual', () => {
  igual(reglas(T.lotes([dep('a', 500), dep('b', 500), dep('c', 501)], [pago(1, 500)])), { a: 'A' });
  igual(reglas(T.lotes([dep('a', 500, { fecha: 102.5 })], [pago(1, 500)])), { a: 'B' });
  igual(reglas(T.lotes([dep('a', 500)], [pago(1, 500, { rs: 'BBB', fd: 105 })])), { a: 'E' });
  igual(reglas(T.lotes([dep('a', 500, { lote: 'XX1-YYY-002' })], [pago(1, 500)])), {}, 'otro lote');
  const r = T.lotes([dep('a', 333), dep('b', 667)], [pago(1, 400), pago(2, 600, { folio: 'F1', tipo: 'ENGANCHE' })]);
  igual(reglas(r), { a: 'D', b: 'D' });
  igual([r.a, r.b].map((x) => x.partes.reduce((s, p) => s + p.monto, 0)), [333, 667], 'sin perder centavos');
});

test('tipo de pago de lotes: póliza que otro depósito repite', () => {
  const polizas = { P: { monto: 500, pagos: [pago(1, 500, { fd: 1, rs: 'AAA' })], renglones: [{ id: 'a', monto: 500 }, { id: 'ajeno', monto: 90 }] } };
  igual(reglas(T.lotes([dep('a', 500, { poliza: 'P' }), dep('ajeno', 90, { poliza: 'P', lote: '' })], polizas.P.pagos, polizas)), { a: '0' });
});

test('tipo de pago de GPH: terminales por cuenta y día; lo aproximado nunca pasa de lo que dicen los folios', () => {
  const folio = (f, monto, extra) => Object.assign({ folio: f, cta: 'C', fecha: 100, monto, ref: '', metodo: '04', terminal: true, cliente: '', lotes: [], tipos: [{ monto, tipoFinal: 'MES VENCIDO', capital: monto }] }, extra);
  const venta = (id, monto, fecha) => ({ id, cuenta: 'C', fecha, monto, d: 'Negocios Afiliados', d2: '' });
  let r = T.gph([venta('a', 700, 101), venta('b', 300, 101)], [folio('1', 600), folio('2', 400)]);
  igual(r.bloques.C.map((b) => [b.respaldo, b.partes[0].monto]), [['bloque', 1000]]);
  r = T.gph([venta('a', 1000, 101)], [folio('1', 970)]);
  igual(r.bloques.C.map((b) => [b.respaldo, b.partes[0].monto]), [['aprox', 970]]);
  r = T.gph([venta('a', 1000, 101)], [folio('1', 500)]);
  igual(r.bloques, {});
});

test('el tipo encontrado solo se usa si sus partes suman exacto el renglón', () => {
  const con = (monto) => B.cuenta({ rs: 'AAA', libro: 'X', regla: 'general' }, { renglones: [ren(1, 10, 'INGRESOS LOTES')], tipos: { 1: { respaldo: 'comer', partes: [{ tipo: 'ENGANCHE', monto }] } }, grupo: { nombres: '$^', cuentas: [] } }).partes;
  igual(con(1000).map((p) => [p.tipo, p.respaldo, p.monto]), [['ENGANCHE', 'comer', 1000]]);
  igual(con(999).map((p) => [p.tipo, p.respaldo, p.monto]), [['', '', 1000]]);
});

// ── palabras de la pantalla (glosario) ──
test('glosario de «Desde el banco»: nombres cortos, explicaciones breves y sin cifras', () => {
  const fs = require('fs'), path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '../src/html/js/glosario-bancos.html'), 'utf8').replace(/<\/?script>/g, '');
  const G = new Function(js + '; return GlosarioBancos;')();
  const pares = [].concat(...Object.values(G.CONCEPTOS).map((x) => Object.values(x)), Object.values(G.MOTIVOS), Object.values(G.VIA), Object.values(G.RESPALDO), Object.values(G.EJES), Object.values(G.ESQUEMAS));
  const textos = pares.map((x) => x[1]).concat(Object.values(G.PARTES), Object.values(G.TIPOS), Object.values(G.TARJETAS));
  igual(pares.filter((x) => !x[0] || x[0].length > 24).map((x) => x[0]), []);
  igual(textos.filter((t) => !t || t.length > 170 || /\$|\d{3}/.test(t)), []);
  igual(G.concepto('CONCEPTO QUE NO EXISTE', 'LOTES'), null);
  igual(G.concepto('INGRESOS CASAS', 'LOTES')[0], 'Lote, anotado como casa');
});

// ── esquema de compra (tools/bancos/esquemas.cjs) ──
const E = require('../tools/bancos/esquemas.cjs');
test('esquema de compra: lo dice el lote; Upgrade solo desde su apartado y con el proceso vigente ese día', () => {
  const fila = (nombreLote, fechaApartado, tipoProceso) => ({ nombreLote, fechaApartado, tipoProceso });
  const upgrade = E.indice([fila('XX1-YYY-001', '2026-11-10 09:00:00.000', 'Reubicación'), fila('XX1-YYY-002', '2024-01-05', 'Reestructura'), fila('XX1-YYY-002', '2026-12-01', 'Fusión excedente'), fila('XX1-YYY-003', '2024-01-05', 'Reubicación excedente')]);
  const de = E.clasificador({ upgrade, etapasFlex: ['XX1-FLXH'], finMes: 46356 });
  const r = (lote, fecha, concepto) => de({ lote, fecha, concepto: concepto || 'INGRESOS LOTES' });
  igual(r('XX1-YYY-001', 46335.9), '', 'un día antes del apartado');
  igual(r('XX1-YYY-001', 46336.2), 'reubicacion', 'el mismo día');
  igual(r('xx1 - yyy - 001', '10/11/2026'), 'reubicacion', 'fecha escrita como texto');
  igual(r('XX1-YYY-002', 46340), 'reestructura', 'el proceso posterior al pago no cuenta');
  igual(r('XX1-YYY-003', 46340), 'excedente');
  igual(r('XX1-YYY-004', 46340), '');
  igual([r('XX1-FLXH-010', 46340), r('', 46340, 'MADERAS FLEX INVERSION')], ['flex', 'flex']);
  igual(r('NO IDENTIFICADO', 46340), 'sin-lote');
});

test('esquema de compra: separa solo Lotes y no mueve el total', () => {
  const con = (esquema) => B.cuenta({ rs: 'AAA', libro: 'X', regla: 'general' }, { renglones: [ren(1, 10, 'INGRESOS LOTES'), ren(2, 20, 'INGRESOS LOTES'), ren(3, 5, 'MANTENIMIENTO')], esquema, grupo: { nombres: '$^', cuentas: [] } });
  const a = con(null), b = con((r) => (r.fila === 1 ? 'flex' : ''));
  igual(a.ingreso, b.ingreso);
  igual(b.partes.filter((p) => p.producto === 'LOTES').map((p) => [p.esquema, p.monto]).sort(), [['', 2000], ['flex', 1000]]);
  igual(b.partes.filter((p) => p.producto !== 'LOTES').every((p) => p.esquema === ''), true);
});

test('traspaso repartido sin fecha ni descripción: sale completo y el total no cambia; si no suma exacto, se queda', () => {
  const sin = (fila, a) => ren(fila, a, 'INGRESOS LOTES', 'AAAAAA-BBBH-001', '', { fecha: '' });
  const con = (ultimo) => B.cuenta({ rs: 'AAA', libro: 'X' }, { movs: [mov(1, 100, 0, 'De 0001112223 Recibo # 7654321'), mov(2, 10, 0, 'cliente'), mov(3, 100, 0, 'terminal')], reglas: REGLAS,
    renglones: [ren(4, 10, 'CONSUMO'), ren(5, 70, 'INGRESOS LOTES'), sin(6, 40), sin(7, 35), sin(8, ultimo), ren(9, 30, 'INGRESOS LOTES')] });
  const a = con(25), b = con(24);
  assert.strictEqual(a.ingreso, 11000); assert.strictEqual(total(a), 11000); assert.strictEqual(a.resto, 0);
  igual(a.partes.map((p) => [p.producto, p.monto]), [['LOTES', 10000], ['OOAM', 1000]]);
  assert.strictEqual(b.ingreso, 11000); assert.strictEqual(total(b), 11000); assert.strictEqual(b.resto, -9900);
});

test('«Pendientes N» en el libro: explica la diferencia exacta como pago sin identificar; si no es exacta, sigue a la vista', () => {
  const con = (pendiente) => B.cuenta({ rs: 'AAA', libro: 'X' }, { movs: [mov(1, 100, 0, 'terminal')], reglas: REGLAS, renglones: [ren(4, 0, '', 'PENDIENTE', 'terminal', { pendiente }), ren(5, 70, 'INGRESOS LOTES')] });
  const a = con(3000), b = con(2000);
  assert.strictEqual(a.ingreso, 10000); assert.strictEqual(total(a), 10000); assert.strictEqual(a.resto, 0);
  assert.ok(a.partes.some((p) => p.producto === B.SIN && p.motivo === 'Pendiente de detallar' && p.monto === 3000));
  assert.strictEqual(total(b), 10000); assert.strictEqual(b.resto, 3000);
});
