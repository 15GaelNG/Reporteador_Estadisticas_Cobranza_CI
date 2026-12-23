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
  assert.deepStrictEqual(C.buscaMemorial('MMMXXX-PAQT-123456'), ['R7:123456', 'R6:123456', 'I:123456']);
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

test('clientes: memorial por la referencia de la venta y mantenimiento por los pagos del COMER de GPH', () => {
  const F = fuentes({}, {}, { 'R6:123456': dueño('LUZ DOS') });
  const gph = [{ cliente: 'Luz  Dos', lotes: ['AAAXXX-BBBM-9'] }, { cliente: 'Otro', lotes: ['AAAXXX-BBBM-8'], orden: true }];
  const r = C.contar([fila('E1', 'MEMORIAL', 'MMMXXX-PAQT-123456', 3)], gph, F);
  assert.strictEqual(r.clientes.E1.MEMORIAL.clientes, 1);
  assert.strictEqual(r.clientes.E1.MEMORIAL.aprox, false);
  assert.strictEqual(r.clientes.GPH.MANTENIMIENTO.lotes, 1, 'la cuenta de orden no cuenta');
  assert.strictEqual(r.clientes.TODAS.TODOS.clientes, 1, 'el mismo nombre en memorial y mantenimiento es una persona');
});

test('clientes: no cuenta lo que no es de clientes', () => {
  const r = C.contar([fila('E1', 'NO ES VENTA', 'AAAXXX-BBBH-1', 9), fila('E1', 'SIN PRODUCTO', 'AAAXXX-BBBH-2', 9)], null, fuentes());
  assert.deepStrictEqual(r.clientes, {});
});

test('fuentes: lee el inventario de Neodata por contrato y vivienda, el CRM solo con dueño y Memorial por referencia', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parte2-'));
  const escribir = (rel, filas) => { fs.mkdirSync(path.join(dir, rel), { recursive: true }); fs.writeFileSync(path.join(dir, rel, 'filas.jsonl'), filas.map((x) => JSON.stringify(x)).join('\n') + '\n'); };
  escribir('neo/2026-01-01_EMPRESA-E1', [{ Contrato: 'AAAXXX-BBBH-001', Vivienda: 'AAAXXX-BBBH-001', NombreCompleto: 'Ána Uno', RFC: 'UNOA800101XX1' }]);
  escribir('crm/2026-01-01', [{ nombreLote: 'AAAXXX-DDDH-002', nombreCliente: 'Beto Dos', idStatusLote: 2 }, { nombreLote: 'AAAXXX-DDDH-003', nombreCliente: 'Alguien', idStatusLote: 1 }]);
  escribir('mem/2026-01-01', [{ idVenta: 7, referencia: '10601123456', nombreCliente: 'Luz Tres' }]);
  const avisos = [], F = C.fuentes({ neo_inventario: path.join(dir, 'neo'), crm_inventario: path.join(dir, 'crm'), memorial_ventas: path.join(dir, 'mem'), ooam_clientes: path.join(dir, 'no-hay'), adherentes: ['lisxxx'] }, avisos);
  assert.deepStrictEqual(F.exacto.get('AAAXXX-BBBH-001'), { nombre: 'ANA UNO', rfc: 'UNOA800101' });
  assert.strictEqual(F.base.get('AAAXXX-BBB-1').nombre, 'ANA UNO');
  assert.strictEqual(F.exacto.get('AAAXXX-DDDH-002').nombre, 'BETO DOS');
  assert.strictEqual(F.exacto.has('AAAXXX-DDDH-003'), false, 'un lote disponible no tiene dueño');
  assert.strictEqual(F.memorial.get('R6:123456').nombre, 'LUZ TRES');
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
