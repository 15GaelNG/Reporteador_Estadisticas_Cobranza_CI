// Parte 2 de Ingresos: cuántos clientes pagaron (tools/bancos/clientes.cjs), pagos pendientes de aplicar
// (tools/bancos/pendientes.cjs) y su recorte por empresa (src/servidor/Recorte.js). Datos inventados: el repositorio es público.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const C = require('../tools/bancos/clientes.cjs');
const P = require('../tools/bancos/pendientes.cjs');

const dueño = (nombre, rfc) => ({ nombre, rfc: rfc || '' });
const fuentes = (exacto, base, memorial) => ({ exacto: new Map(Object.entries(exacto || {})), base: new Map(Object.entries(base || {})), memorial: new Map(Object.entries(memorial || {})) });
const fila = (rs, producto, lote, pesos) => ({ rs, producto, lote, monto: Math.round(pesos * 100) });

test('lote base: el del terreno y el del agua son el mismo (sin la última letra del condominio ni los ceros)', () => {
  assert.strictEqual(C.base('AAAXXX-BBBH-007'), 'AAAXXX-BBB-7');
  assert.strictEqual(C.base('AAAXXX-BBBO-07'), 'AAAXXX-BBB-7');
  assert.strictEqual(C.base('sin forma'), '');
  assert.deepStrictEqual(C.buscaMemorial('MMMXXX-PAQT-123456'), ['I:123456', 'R7:123456', 'R6:123456'], 'primero el id de la venta');
  assert.deepStrictEqual(C.llavesMemorial('45', '10609123456'), ['I:45', 'R6:123456', 'R7:9123456']);
});

test('clientes: una persona con terreno, agua y mantenimiento cuenta una vez en «Todos»; por producto, en cada uno', () => {
  const F = fuentes({ 'AAAXXX-BBBH-1': dueño('ANA UNO', 'UNOA800101') }, { 'AAAXXX-BBB-1': dueño('ANA UNO', 'UNOA800101') });
  const r = C.contar([fila('E1', 'LOTES', 'AAAXXX-BBBH-1', 100), fila('E1', 'OOAM', 'AAAXXX-BBBO-01', 10), fila('E2', 'MANTENIMIENTO', 'AAAXXX-BBBM-1', 5)], null, F);
  assert.strictEqual(r.clientes.TODAS.TODOS.clientes, 1);
  assert.strictEqual(r.clientes.TODAS.TODOS.lotes, 3);
  assert.strictEqual(r.clientes.E1.LOTES.clientes, 1);
  assert.strictEqual(r.clientes.E1.OOAM.clientes, 1);
  assert.strictEqual(r.clientes.E2.MANTENIMIENTO.clientes, 1);
  assert.strictEqual(r.clientes.TODAS.TODOS.aprox, false);
});

test('clientes: homónimos con RFC distinto son dos; el mismo RFC con el nombre escrito distinto es uno', () => {
  const F = fuentes({ 'AAAXXX-BBBH-1': dueño('JOSE PEREZ', 'PERJ800101'), 'AAAXXX-BBBH-2': dueño('JOSE PEREZ', 'PERJ900202'), 'AAAXXX-BBBH-3': dueño('JOSE PERES', 'PERJ900202'), 'AAAXXX-BBBH-4': dueño('JOSE PEREZ') });
  const r = C.contar(['1', '2', '3', '4'].map((n) => fila('E1', 'LOTES', 'AAAXXX-BBBH-' + n, 1)), null, F);
  assert.strictEqual(r.clientes.E1.LOTES.lotes, 4);
  assert.strictEqual(r.clientes.E1.LOTES.clientes, 2, 'el lote 4 (sin RFC) se va con el primer RFC de su nombre');
});

test('clientes: sin dueño cuenta por lote, con «aprox» y cuánto dinero; sin lote no cuenta pero se suma aparte', () => {
  const r = C.contar([fila('E1', 'OOAM', 'ZZZXXX-CCCO-1', 50), fila('E1', 'OOAM', 'ZZZXXX-CCCO-2', 25), fila('E1', 'OOAM', '', 7)], null, fuentes());
  const x = r.clientes.E1.OOAM;
  assert.deepStrictEqual([x.clientes, x.lotes, x.aprox, x.sinNombre, x.montoSinNombre], [2, 2, true, 2, 75]);
  assert.strictEqual(r.sinLote.E1.OOAM, 700);
});

test('clientes: memorial por el id de la venta (no por la referencia de otra) y mantenimiento por los pagos del COMER de GPH', () => {
  const F = fuentes({}, {}, { 'I:123456': dueño('LUZ DOS'), 'R6:123456': dueño('OTRA VENTA') });
  const gph = [{ cliente: 'Luz  Dos', lotes: ['AAAXXX-BBBM-9'] }, { cliente: 'Otro', lotes: ['AAAXXX-BBBM-8'], orden: true }];
  const r = C.contar([fila('E1', 'MEMORIAL', 'MMMXXX-PAQT-123456', 3)], gph, F);
  assert.strictEqual(r.clientes.E1.MEMORIAL.clientes, 1);
  assert.strictEqual(r.clientes.E1.MEMORIAL.aprox, false);
  assert.strictEqual(r.clientes.GPH.MANTENIMIENTO.lotes, 1, 'la cuenta de orden no cuenta');
  assert.strictEqual(r.clientes.TODAS.TODOS.clientes, 1, 'el mismo nombre en memorial y mantenimiento es una persona');
});

test('clientes: el RFC junta solo nombres parecidos (también con un error de dedo); el relleno no es persona', () => {
  assert.strictEqual(C.parecidos('ANA PEREZ LOPEZ', 'ANA PERES LOPEZ'), true);
  assert.strictEqual(C.parecidos('MARIA LUISA PEREZ LOPEZ', 'MARIA LUISA GARCIA RUIZ'), false, 'RFC copiado a otra persona');
  const F = fuentes({ 'AAAXXX-BBBH-1': dueño('ANA PEREZ LOPEZ', 'PELA800101'), 'AAAXXX-BBBH-2': dueño('ANA PERES LOPEZ', 'PELA800101'), 'AAAXXX-BBBH-3': dueño('JUAN GARCIA RUIZ', 'PELA800101') });
  const r = C.contar(['1', '2', '3'].map((n) => fila('E1', 'LOTES', 'AAAXXX-BBBH-' + n, 1)), null, F);
  assert.strictEqual(r.clientes.E1.LOTES.clientes, 2);
  assert.deepStrictEqual([C.persona('Disponible'), C.persona('Lote libre'), C.persona('Juan Libreros')], ['', '', 'JUAN LIBREROS']);
});

test('clientes: las siglas mal escritas del libro se corrigen antes de buscar al dueño', () => {
  const F = Object.assign(fuentes({ 'AAAXXX-BBBO-1': dueño('ANA UNO') }), { alias: new Map([['AAAXYX', 'AAAXXX']]), desarrollos: new Set(['AAAXXX']) });
  const r = C.contar([fila('E1', 'OOAM', 'AAAXYX-BBBO-1', 5), fila('E1', 'OOAM', '', 2)], null, F);
  assert.deepStrictEqual([r.clientes.E1.OOAM.sinNombre, r.clientes.E1.OOAM.grupos.maderas.clientes], [0, 1]);
});

test('clientes: no cuenta lo que no es de clientes', () => {
  const r = C.contar([fila('E1', 'NO ES VENTA', 'AAAXXX-BBBH-1', 9), fila('E1', 'SIN PRODUCTO', 'AAAXXX-BBBH-2', 9)], null, fuentes());
  assert.deepStrictEqual(r.clientes, {});
});

test('fuentes: lee el inventario de Neodata por contrato y vivienda, el CRM solo con dueño y Memorial por referencia', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parte2-'));
  const escribir = (rel, filas) => { fs.mkdirSync(path.join(dir, rel), { recursive: true }); fs.writeFileSync(path.join(dir, rel, 'filas.jsonl'), filas.map((x) => JSON.stringify(x)).join('\n') + '\n'); };
  escribir('neo/2026-01-01_EMPRESA-E1', [{ Contrato: 'AAAXXX-BBBH-001', Vivienda: 'AAAXXX-BBBH-001', Nombre: 'Ána', ApellidoPaterno: 'Uno', ApellidoMaterno: '', NombreCompleto: 'Uno Ána', RFC: 'UNOA800101XX1' },
    { Contrato: 'AAAXXX-BBBH-004', NombreCompleto: 'Disponible' }]);
  escribir('crm/2026-01-01', [{ nombreLote: 'AAAXXX-DDDH-002', nombreCliente: 'Beto Dos', idStatusLote: 2 }, { nombreLote: 'AAAXXX-DDDH-003', nombreCliente: 'Alguien', idStatusLote: 1 }]);
  escribir('mem/2026-01-01', [{ idVenta: 7, referencia: '10601123456', nombreCliente: 'Luz Tres' }]);
  const avisos = [], F = C.fuentes({ neo_inventario: path.join(dir, 'neo'), crm_inventario: path.join(dir, 'crm'), memorial_ventas: path.join(dir, 'mem'), ooam_clientes: path.join(dir, 'no-hay'), adherentes: ['lisxxx'] }, avisos);
  assert.deepStrictEqual(F.exacto.get('AAAXXX-BBBH-001'), { nombre: 'ANA UNO', rfc: 'UNOA800101' }, 'Neodata con el nombre primero, como las demás fuentes');
  assert.strictEqual(F.exacto.has('AAAXXX-BBBH-004'), false, 'DISPONIBLE no es dueño');
  assert.strictEqual(F.base.get('AAAXXX-BBB-1').nombre, 'ANA UNO');
  assert.strictEqual(F.exacto.get('AAAXXX-DDDH-002').nombre, 'BETO DOS');
  assert.strictEqual(F.exacto.has('AAAXXX-DDDH-003'), false, 'un lote disponible no tiene dueño');
  assert.strictEqual(F.memorial.get('I:7').nombre, 'LUZ TRES');
  assert.strictEqual(avisos.length, 1, 'falta OOAM: avisa y sigue');
  assert.deepStrictEqual([...F.desarrollos].sort(), ['AAAXXX'], 'los desarrollos de Maderas salen de Neodata y del CRM');
  assert.deepStrictEqual([...F.adherentes], ['LISXXX']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pendientes: CSV con comillas y BOM; ya aplicados, siguen, sin dato, confianza y reubicaciones', () => {
  const t = '\uFEFFempresa,poliza,monto,producto,confianza,ya_en_neodata,traspaso,evidencia\r\n' +
    'E1,1,100.50,LOTES,alta,sí,,"texto, con coma"\r\nE1,2,50,LOTES,baja,no,reubicación,"dice ""hola"""\r\nE2,3,10,MEMORIAL,alta,no aplica (GPH),,\r\n';
  const r = P.resumir(P.csv(t)).porRs;
  assert.deepStrictEqual([r.E1.LOTES.n, r.E1.LOTES.monto, r.E1.LOTES.ya, r.E1.LOTES.siguen], [2, 15050, [1, 10050], [1, 5000]]);
  assert.deepStrictEqual([r.E1.LOTES.confianza.alta, r.E1.LOTES.confianza.baja, r.E1.LOTES.reubicacion], [[1, 10050], [1, 5000], [1, 5000]]);
  assert.deepStrictEqual(r.E2.MEMORIAL.sinDato, [1, 1000]);
  assert.strictEqual(P.leer(os.tmpdir(), '1999-01'), null, 'sin archivo del mes: no hay bloque');
});

test('pendientes: el estado al día (aplicados-AAAA-MM.csv) manda sobre la marca vieja; lo que no cruza usa la marca', () => {
  const prop = P.csv('empresa,poliza,monto,producto,confianza,ya_en_neodata\nE1,1,10,LOTES,alta,no\nE1,2,20,LOTES,alta,no\nE1,3,5,MEMORIAL,alta,no aplica (GPH)\nE1,4,7,OOAM,baja,no aplica\nE1,9,1,LOTES,baja,sí\n');
  const apl = P.csv('\uFEFFempresa,poliza,monto,estado,fecha_aplicacion,fuente\nE1,1,10.00,aplicado,2026-12-01,Sistema A (1-ene)\nE1,2,20,pendiente,,Sistema A (1-ene)\nE1,3,5,cancelado,,Sistema B (2-ene)\nE1,4,7,sin dato,,Sistema C\n');
  const r = P.resumir(prop, apl), g = r.porRs.E1;
  assert.deepStrictEqual([g.LOTES.ya, g.LOTES.siguen, g.MEMORIAL.cancelado, g.OOAM.sinDato], [[2, 1100], [1, 2000], [1, 500], [1, 700]]);
  assert.deepStrictEqual([r.estadoDe, r.sinCruce, r.cortes], ['aplicados', 1, { 'Sistema A (1-ene)': 2, 'Sistema B (2-ene)': 1, 'Sistema C': 1 }]);
  assert.strictEqual(P.resumir(prop).estadoDe, 'ya_en_neodata');
});

test('clientes: los trámites cuentan juntos sin repetir (una persona con predial y deslinde es una)', () => {
  const F = fuentes({ 'AAAXXX-BBBH-1': dueño('ANA UNO'), 'AAAXXX-BBBH-2': dueño('ANA UNO'), 'AAAXXX-BBBH-3': dueño('BETO DOS') });
  const r = C.contar([fila('E1', 'PREDIALES', 'AAAXXX-BBBH-1', 10), fila('E1', 'DESLINDES', 'AAAXXX-BBBH-2', 20), fila('E1', 'GASTOS ADMON', 'AAAXXX-BBBH-3', 5)], null, F);
  assert.deepStrictEqual([r.clientes.E1.TRAMITES.clientes, r.clientes.E1.TRAMITES.lotes], [2, 3]);
  assert.strictEqual(r.clientes.E1.PREDIALES.clientes, 1);
  assert.strictEqual(r.clientes.TODAS.TODOS.clientes, 2, 'TRAMITES no cuenta dos veces en el total');
});

test('aplicados-erp: la IC entra a 2150 y la DC con el mismo folio la saca; si el folio cambia, misma Ref y monto; sin DC, una D posible', () => {
  const E = require('../tools/bancos/aplicados-erp.cjs');
  const L = (tipo, num, cuenta, cargo, abono, det, fecha) => ({ tipo, num, cuenta, cargo, abono, det, desc: '', fecha: fecha || '2026-01-05' });
  const filas = [
    L('IC', '1', '1120-9', 1000, 0, 'Ref: 111 Depósito 501 a la cuenta'), L('IC', '1', '2150-0001', 0, 1000, 'Ref: 111 Depósito 501 a la cuenta'),
    L('DC', '7', '2150-0001', 1000, 0, 'Ref: 111 Depósito 501 aplicado al cliente X'),
    L('IC', '2', '2150-0005', 0, 500, 'Ref: 222 Depósito 502 a la cuenta'), L('DC', '8', '2150-0005', 500, 0, 'Ref: 222 Depósito 900 aplicado al cliente Y'),
    L('IC', '3', '2150-0001', 0, 300, 'Ref: 333 Depósito 503 a la cuenta'), L('D', '4', '2150-0001', 300, 0, 'Reclasificación', '2026-01-09'),
    L('IC', '5', '2150-0001', 0, 70, 'Ref: 555 Depósito 505 a la cuenta'),
    L('IC', '6', '1120-9', 40, 0, 'Ref: 666 Depósito 506'), L('IC', '6', '4100-1', 0, 40, 'Ref: 666 Depósito 506'),
  ];
  const r = E.estados(filas, [{ poliza: '1', monto: 1000 }, { poliza: '2', monto: 500 }, { poliza: '3', monto: 300, fecha_banco: '2026-01-04' }, { poliza: '5', monto: 70 }, { poliza: '6', monto: 40 }, { poliza: '99', monto: 1 }]);
  assert.deepStrictEqual(r.map((x) => x.estado), ['aplicado', 'aplicado', 'posible', 'sigue', 'sin 2150', 'no está']);
  assert.deepStrictEqual([r[0].aplica, r[1].aplica, r[2].aplica, r[0].cuenta], ['DC 7', 'DC 8', 'D 4', '2150-0001']);
});

test('pendientes: corte del mes con el COMER — aplicado solo si su fecha de aplicación cae en el mes; el ERP no cuenta', () => {
  const prop = P.csv('empresa,poliza,monto,producto,confianza,ya_en_neodata\nE1,1,10,LOTES,alta,no\nE1,2,20,LOTES,alta,no\nE1,3,5,LOTES,alta,no\nE1,4,7,MEMORIAL,alta,no\nE1,5,2,OOAM,baja,no\nE1,6,1,LOTES,baja,no\nE1,7,3,LOTES,baja,no\nE1,8,4,LOTES,baja,no\n');
  const apl = P.csv('empresa,poliza,monto,estado,fecha_aplicacion,fuente\nE1,1,10,aplicado,2026-01-31,S\nE1,2,20,aplicado,2026-02-03,S\nE1,3,5,pendiente,,S\nE1,4,7,cancelado,2026-01-20,S\nE1,5,2,sin dato,,S\nE1,6,1,pendiente,,S\nE1,8,4,aplicado,,S\n');
  const r = P.resumir(prop, apl, null, null, '2026-01'), L = r.porRs.E1.LOTES.cierre, M = r.porRs.E1.MEMORIAL.cierre;
  assert.deepStrictEqual([L.aplicado, L.quedaron, L.despues, L.siguen, L.sinDato], [[1, 1000], [3, 2600], [1, 2000], [2, 600], [2, 700]],
    'el 2 se aplicó en febrero: quedó al cierre; el 7 no está en aplicados y el 8 no tiene fecha: sin dato');
  assert.deepStrictEqual(M.cancelado, [1, 700]);
  assert.deepStrictEqual(r.porRs.E1.OOAM.cierre.sinDato, [1, 200], 'el agua no pasa por el COMER: sin dato');
  assert.deepStrictEqual(r.cierre, { regla: 'comer', mes: '2026-01', sinFecha: 1 });
  assert.strictEqual(P.resumir(prop, apl).cierre, null, 'sin mes no hay corte del mes');
  assert.strictEqual(P.resumir(prop, null, null, null, '2026-01').cierre, null, 'sin fechas de aplicación no hay corte del mes');
  const suma = ['aplicado', 'cancelado', 'sinDato', 'quedaron'].reduce((a, k) => a + L[k][1], 0);
  assert.strictEqual(suma, r.porRs.E1.LOTES.monto, 'aplicado + cancelado + sin dato + quedaron = lo que llegó');
  assert.strictEqual(L.despues[1] + L.siguen[1], L.quedaron[1], 'después + siguen = quedaron');
});

test('recorte: clientes y pendientes solo de sus empresas; «todas» solo si es una', () => {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'servidor', 'Recorte.js'), 'utf8') + ';this.Recorte = Recorte;', ctx);
  const d = { cuentas: [], meta: null, clientes: { E1: { LOTES: { clientes: 3 } }, E2: { LOTES: { clientes: 4 } }, TODAS: { LOTES: { clientes: 6 } } }, sinLote: { E1: { LOTES: 1 }, E2: { LOTES: 2 } }, pendientes: { porRs: { E1: {}, E2: {} } } };
  const uno = ctx.Recorte.bancos({ E1: true }, d);
  assert.deepStrictEqual(Object.keys(uno.clientes).sort(), ['E1', 'TODAS']);
  assert.strictEqual(uno.clientes.TODAS.LOTES.clientes, 3);
  assert.deepStrictEqual(Object.keys(uno.sinLote), ['E1']);
  assert.deepStrictEqual(Object.keys(uno.pendientes.porRs), ['E1']);
  const d2 = Object.assign({}, d, { pendientes: { porRs: { E1: {} }, estadoDe: 'aplicados', cortes: ['Sistema A'] } });
  assert.deepStrictEqual(ctx.Recorte.bancos({ E1: true }, d2).pendientes.cortes, ['Sistema A'], 'la fecha de corte llega también con recorte');
  const dos = ctx.Recorte.bancos({ E1: true, E2: true }, d);
  assert.deepStrictEqual(Object.keys(dos.clientes).sort(), ['E1', 'E2'], 'con varias empresas no se manda «todas»');
});

test('agua: adherentes por toma (en la lista o fuera de los padrones), factibilidad aparte y sin nombre solo de Maderas', () => {
  const F = fuentes({}, { 'MADXXX-AAA-1': dueño('ANA UNO') });
  F.adherentes = new Set(['LISXXX']); F.desarrollos = new Set(['MADXXX', 'LISXXX']);
  const r = C.contar([fila('E1', 'OOAM', 'MADXXX-AAAO-1', 10), fila('E1', 'OOAM', 'MADXXX-AAAO-2', 4), fila('E1', 'OOAM', 'LISXXX-BBBO-1', 3), fila('E1', 'OOAM', 'NUEXXX-CCCO-1', 2),
    fila('E1', 'OOAM', 'NUEXXX-CCCO-2', 2), { rs: 'E1', producto: 'OOAM', lote: '', concepto: 'FACTIBILIDAD (ADHERENTES)', monto: 90000 }, { rs: 'E1', producto: 'OOAM', lote: '', concepto: 'CONSUMO', monto: 500 }], null, F);
  const g = r.clientes.E1.OOAM.grupos;
  assert.deepStrictEqual([g.maderas.clientes, g.adherentes.clientes, g.adherentes.lotes, g.sinNombre.lotes], [1, 3, 3, 1]);
  assert.deepStrictEqual([r.clientes.E1.OOAM.clientes, r.clientes.E1.OOAM.sinNombre], [5, 1]);
  assert.deepStrictEqual([r.factibilidad.E1, r.sinLote.E1.OOAM], [90000, 500]);
});
