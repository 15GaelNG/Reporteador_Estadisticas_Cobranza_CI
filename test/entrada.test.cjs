// Entrada (src/servidor/Sesion.js) y permisos (Permisos.js) con Apps Script simulado. Correos inventados: el repo es público.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

/** Un Apps Script de mentira: props, caché, la hoja USUARIOS/ROLES y la cuenta de Google de quien abre. */
function ambiente({ usuarios = [], roles = [], modo = null, google = '', libroRoto = false, entorno = 'PRUEBAS' } = {}) {
  const props = new Map(modo == null ? [] : [['ENTRADA_MODO', modo]]), cache = new Map();
  const hojas = { USUARIOS: usuarios, ROLES: roles, EXCEPCIONES: [] };
  const bytes = (x) => Array.from(Buffer.from(x));
  const ctx = {
    console: { log() {}, warn() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, String(v)),
      deleteProperty: (k) => props.delete(k), getProperties: () => Object.fromEntries(props) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    Cache: { recordar: (k, armar) => armar(), olvidar() {} },
    Config: { id: () => 'LIBRO', nombreEntorno: () => entorno },
    Tablas: { leer: (_id, hoja) => { if (libroRoto) throw new Error('sin acceso al libro'); return hojas[hoja] || []; }, fila: (_i, _h, _c, v) => usuarios.find((u) => u.correo === v) || null },
    Session: { getActiveUser: () => ({ getEmail: () => ctx.__google }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Bitacora: { acceso() {}, cambio() {} },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      newBlob: (t) => ({ getBytes: () => bytes(String(t)) }),
      computeHmacSha256Signature: (v, k) => bytes(crypto.createHmac('sha256', Buffer.from(k.map((b) => (b + 256) % 256))).update(Buffer.from(v.map((b) => (b + 256) % 256))).digest()),
      computeDigest: (_a, t) => bytes(crypto.createHash('sha256').update(String(t)).digest()),
      base64EncodeWebSafe: (b) => Buffer.from(b.map((x) => (x + 256) % 256)).toString('base64url'),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    },
    __google: google,
  };
  vm.createContext(ctx);
  for (const f of ['Sesion.js', 'Permisos.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'servidor', f), 'utf8') + '\nthis.' + f.replace('.js', '') + ' = ' + f.replace('.js', '') + ';', ctx);
  return { S: ctx.Sesion, P: ctx.Permisos, props, entra: (g) => { ctx.__google = g; } };
}
const UNO = { correo: 'uno@empresa.test', rol: 'banco', nota: 'Uno', activo: 'SÍ', empresas: '*' };
const BAJA = { correo: 'baja@empresa.test', rol: 'banco', nota: 'Baja', activo: 'NO', empresas: '*' };

test('modo: sin la propiedad, abierto en producción y lista en pruebas; un valor raro es «lista»', () => {
  assert.strictEqual(ambiente().S.modo(), 'lista');
  assert.strictEqual(ambiente({ entorno: '' }).S.modo(), 'abierto');
  assert.strictEqual(ambiente({ entorno: '', modo: 'lista' }).S.modo(), 'lista');
  assert.strictEqual(ambiente({ entorno: '', modo: 'otra cosa' }).S.modo(), 'lista');
  assert.strictEqual(ambiente({ modo: 'sí' }).S.modo(), 'lista');
  assert.strictEqual(ambiente({ modo: ' Abierto ' }).S.modo(), 'abierto');
});

test('lista: solo entra quien está activo en USUARIOS; sin lista o libro ilegible, nadie', () => {
  const { S } = ambiente({ usuarios: [UNO, BAJA] });
  assert.strictEqual(S.usuario('UNO@empresa.test').rol, 'banco');
  assert.strictEqual(S.usuario('otro@empresa.test'), null);
  assert.strictEqual(S.usuario('baja@empresa.test'), null);
  assert.strictEqual(S.usuario(''), null);
  assert.strictEqual(S.usuario('cuenta-de-la-empresa'), null);
  assert.strictEqual(ambiente().S.usuario('uno@empresa.test'), null);
  assert.throws(() => ambiente({ libroRoto: true }).S.usuario('uno@empresa.test'));
});

test('abierto: quien no está entra de invitado (aun sin correo o sin libro); el de la lista conserva su rol; el inactivo no entra', () => {
  const { S } = ambiente({ usuarios: [UNO, BAJA], modo: 'abierto' });
  assert.strictEqual(S.usuario('uno@empresa.test').rol, 'banco');
  assert.strictEqual(S.usuario('otro@empresa.test').rol, 'invitado');
  assert.strictEqual(S.usuario('').correo, 'cuenta-de-la-empresa');
  assert.strictEqual(S.usuario('baja@empresa.test'), null);
  assert.strictEqual(ambiente({ modo: 'abierto', libroRoto: true }).S.usuario('uno@empresa.test').rol, 'invitado');
});

test('invitado: solo «Desde el banco», sin admin; nadie más hereda sus permisos', () => {
  const { S, P } = ambiente({ modo: 'abierto' });
  const a = P.de(S.usuario('otro@empresa.test'));
  assert.deepStrictEqual(Array.from(a.vistas), ['bancos']);
  assert.deepStrictEqual(Object.keys(a.permisos).sort(), ['banco.admon', 'banco.depositos', 'banco.ver']);
  assert.strictEqual(a.admin, false);
  assert.ok(P.llamada(a, 'apiBancos') && !P.llamada(a, 'apiCobranzaMes') && !P.llamada(a, 'apiAdminModoEntrada'));
  // un rol desconocido no tiene nada
  assert.deepStrictEqual(Array.from(P.de({ correo: 'x@empresa.test', rol: 'nadie' }).vistas), []);
});

test('Google sin correo: en lista truena; en abierto entra como la cuenta de la empresa', () => {
  assert.throws(() => ambiente({ usuarios: [UNO] }).S.conGoogle(), /No se pudo leer tu cuenta/);
  const r = ambiente({ modo: 'abierto' }).S.conGoogle();
  assert.strictEqual(r.usuario.correo, 'cuenta-de-la-empresa');
  assert.strictEqual(r.usuario.rol, 'invitado');
});

test('pasar de abierto a lista cierra las sesiones de los invitados, no las de la lista', () => {
  const E = ambiente({ usuarios: [UNO], modo: 'abierto', google: 'otro@empresa.test' });
  const inv = E.S.conGoogle();
  E.entra('uno@empresa.test');
  const uno = E.S.conGoogle();
  E.S.fijarModo('lista');
  assert.strictEqual(E.S.validar(uno.token).correo, 'uno@empresa.test');
  E.entra('otro@empresa.test');
  assert.throws(() => E.S.validar(inv.token), /^Error: SESION: /);
});

test('producción sin la propiedad: quien no está en la lista entra como invitado, el de la lista con su rol', () => {
  const { S } = ambiente({ usuarios: [UNO], entorno: '' });
  assert.strictEqual(S.usuario('uno@empresa.test').rol, 'banco');
  assert.strictEqual(S.usuario('otro@empresa.test').rol, 'invitado');
});
