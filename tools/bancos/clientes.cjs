/**
 * ¿Cuántos clientes pagaron? Personas sin repetir y lotes (o contratos) por empresa × producto, desde los depósitos del mes.
 * Solo conteos: los nombres sirven aquí para juntar los lotes de una misma persona y no salen de este módulo.
 * Reglas: docs/reglas-de-negocio.md §5 y §5.1.
 *
 * El lote de cada depósito ya viene del motor: el contrato del pago del COMER si el depósito liga con uno; si no, el que
 * escribió Administración (con las siglas corregidas de config.json › bancos.clientes.alias). Quién es su dueño, el primero:
 *   - La clave exacta en el inventario de clientes de Neodata (`dl neo inventory`: Contrato o Vivienda → nombre y RFC; el contrato
 *     sin sufijo gana sobre -C1, -C2), luego en el inventario del CRM (`dl crm inventory`, lotes contratados, apartados o de
 *     intercambio) y luego en la lista de clientes de OOAM.
 *   - Si ninguna la trae, su lote base en ese mismo orden (agua, seguros, trámites y mantenimiento usan el lote del terreno con
 *     otra letra al final del condominio). Base = desarrollo + condominio sin su última letra + número sin ceros.
 *   - Memorial: el número final del lote del banco es el id de la venta (`dl gph memorial-sales`); la referencia, de respaldo.
 *   - Mantenimiento: además de los renglones del banco, los pagos del mes en el COMER de GPH (contrato y nombre).
 *   - Agua de desarrollos adherentes (de terceros; OOAM les da agua): cada lote es una toma = un cliente, sin nombre.
 *     Es adherente el desarrollo (primer tramo del lote) que no está en ningún padrón de Maderas (Neodata, CRM), o el que
 *     está en config.json › bancos.clientes.adherentes. Su factibilidad (concepto «FACTIBILIDAD») la pagan las desarrolladoras:
 *     no cuenta clientes y se dice aparte (la «constancia de factibilidad» la pide una persona: esa no).
 *   - Sin dueño encontrado (un lote de un desarrollo de Maderas que no se encuentra): el lote cuenta como un cliente y el conteo
 *     sale «aprox» si son muchos; se dice cuántos lotes y cuánto dinero van así.
 * Persona = el titular (persona física o moral); los copropietarios no se cuentan. Se junta por nombre normalizado, en el mismo
 * orden en todas las fuentes (Neodata lo trae con los apellidos primero: se arma con sus campos). Si un nombre trae dos o más
 * RFC se parte por RFC; dos nombres con el mismo RFC se juntan solo si se parecen. Vale entre productos y empresas: el dueño
 * de un terreno que paga agua y mantenimiento cuenta una vez. Los nombres de relleno («DISPONIBLE»…) no son persona.
 */
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');
const { claveLote } = require('./tipos.cjs');

/** Productos que pagan clientes y se cuentan; lo demás (no es venta, sin producto, devoluciones) no tiene clientes. */
const PRODUCTOS = ['LOTES', 'CASAS', 'MANTENIMIENTO', 'OOAM', 'MEMORIAL', 'SEGUROS', 'PREDIALES', 'DESLINDES', 'GASTOS ADMON'];
/** Más de esta parte de los lotes sin persona encontrada: el conteo de clientes sale «aprox» (≈). */
const APROX = 0.05;
/** Trámites sueltos (no son de ningún producto): además de cada uno, juntos en TRAMITES, contados sin repetir. */
const TRAMITES = ['PREDIALES', 'DESLINDES', 'GASTOS ADMON'];

const texto = (v) => (v == null ? '' : String(v).trim());
const nombre = (v) => texto(v).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9Ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
const rfc10 = (v) => { const x = texto(v).toUpperCase().replace(/[^A-ZÑ&0-9]/g, ''); return /^[A-ZÑ&]{4}\d{6}/.test(x) && !/^(XAXX|XEXX)/.test(x) ? x.slice(0, 10) : ''; };
const lote = (v) => texto(v).replace(/\s/g, '').toUpperCase();
/** Lote base: desarrollo + condominio sin su última letra + número sin ceros (el mismo para el terreno y su agua). */
const base = (v) => { const m = /^([A-Z0-9]+)-([A-ZÑ0-9]*?)[A-Z]-0*(\d+)/.exec(lote(v)); return m ? m[1] + '-' + m[2] + '-' + m[3] : ''; };
/** Llaves de una venta de Memorial: el idVenta y los últimos 6 y 7 dígitos de su referencia. */
const llavesMemorial = (idVenta, referencia) => { const r = texto(referencia).replace(/\D/g, ''); return ['I:' + Number(texto(idVenta))].concat(r ? ['R6:' + r.slice(-6), 'R7:' + r.slice(-7)] : []); };
/**
 * Las llaves con que se busca un lote de Memorial del banco (AAAAAA-AAAA-999999): su número final es el id de la venta.
 * La referencia es solo de respaldo: sus últimos dígitos se enciman con los id de otras ventas, y buscando primero por ella
 * casi todos los lotes tomaban el dueño de otra venta.
 */
const buscaMemorial = (v) => { const n = (/(\d+)\s*$/.exec(lote(v)) || [])[1]; return n ? ['I:' + Number(n), 'R7:' + n.slice(-7), 'R6:' + n.slice(-6)] : []; };
/** Lotes del CRM que sí tienen dueño (contratado, apartado, intercambio). */
const VENDIDO = new Set(['2', '3', '9']);
/** Nombres de relleno («DISPONIBLE», «LIBRE»…): no son persona en ninguna fuente. Palabras completas: hay apellidos que las contienen. */
const RELLENO = /DISPONIBLE|(^| )(LIBRE|NULL)( |$)|SIN CLIENTE|SIN NOMBRE|^N ?A$/;
/** El nombre de una persona, o vacío si es de relleno. */
const persona = (v) => { const n = nombre(v); return RELLENO.test(n) ? '' : n; };
/**
 * Dos nombres con el mismo RFC son la misma persona solo si se parecen: comparten al menos dos palabras (una si alguno tiene
 * una sola) y alguna de sus dos últimas (los apellidos). Un RFC copiado a otra persona no las vuelve una.
 */
function parecidos(a, b) {
  const A = a.split(' ').filter((w) => w.length > 2), B = b.split(' ').filter((w) => w.length > 2), en = (w, L) => L.some((v) => casi(w, v));
  const comunes = A.filter((w) => en(w, B)).length, cola = B.slice(-2);
  return comunes >= Math.min(2, A.length, B.length) && (A.length < 2 || B.length < 2 || A.slice(-2).some((w) => en(w, cola)));
}
/** La misma palabra, o con una letra distinta, de más o de menos (error de dedo) si tiene 4 letras o más. */
function casi(x, y) {
  if (x === y) return true;
  if (Math.min(x.length, y.length) < 4 || Math.abs(x.length - y.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < x.length && j < y.length) { if (x[i] === y[j]) { i++; j++; continue; } if (++d > 1) return false; if (x.length > y.length) i++; else if (y.length > x.length) j++; else { i++; j++; } }
  return d + (x.length - i) + (y.length - j) <= 1;
}

/**
 * Nombre de Neodata en el orden de las demás fuentes (nombre + apellidos). Su NombreCompleto trae los apellidos primero, y
 * así la misma persona no se juntaba con su agua (OOAM) ni con el CRM. Sin campos separados (personas morales), el completo.
 */
const nombreNeo = (l) => nombre([campo(l, 'Nombre'), campo(l, 'ApellidoPaterno'), campo(l, 'ApellidoMaterno')].join(' ')) || nombre(campo(l, 'NombreCompleto'));

/** Renglones de un .jsonl sin cargarlo entero (el inventario de Neodata pesa cientos de MB). */
function* lineas(archivo) {
  const fd = fs.openSync(archivo, 'r'), buf = Buffer.alloc(1 << 22), dec = new StringDecoder('utf8');
  let resto = '';
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const t = resto + dec.write(buf.subarray(0, n)), partes = t.split('\n');
      resto = partes.pop();
      for (const l of partes) if (l.trim()) yield l;
    }
    resto += dec.end();
    if (resto.trim()) yield resto;
  } finally { fs.closeSync(fd); }
}
/** Un campo de texto de un renglón JSON sin leer el renglón entero (176 columnas). */
function campo(linea, k) {
  const m = new RegExp('"' + k + '"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|null)').exec(linea);
  return m && m[1] !== 'null' ? JSON.parse(m[1]) : '';
}

/**
 * Lee las fuentes de nombres. `conf` = { neo_inventario: carpeta de `dl neo inventory`, ooam_clientes: carpeta de `dl ooam clients` }.
 * Del inventario se toman las descargas de empresa completa (…_EMPRESA-…), la más nueva primero.
 * Lo que falte se avisa y el conteo sigue sin esa fuente.
 */
function fuentes(conf, avisos) {
  const c = conf || {}, out = { exacto: new Map(), base: new Map(), memorial: new Map(), desarrollos: new Set(), adherentes: new Set((c.adherentes || []).map((x) => texto(x).toUpperCase())),
    alias: new Map(Object.entries(c.alias || {}).map(([k, v]) => [texto(k).toUpperCase(), texto(v).toUpperCase()])) };
  if (!out.adherentes.size) avisos.push('Clientes: no hay lista de desarrollos adherentes (config.json › bancos.clientes.adherentes); su agua sale «sin nombre»');
  const carpetas = (dir, si) => (dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(si).sort().reverse().map((n) => path.join(dir, n)).filter((d) => fs.existsSync(path.join(d, 'filas.jsonl'))) : []);
  const ponerBase = (k, x) => { const b = base(k); if (b && x.nombre && !out.base.has(b)) out.base.set(b, x); };
  // 1. Neodata: contrato y vivienda → nombre y RFC (la descarga más nueva gana; el contrato sin sufijo, sobre -C1, -C2)
  const inv = carpetas(c.neo_inventario, (n) => /_EMPRESA-/.test(n));
  if (!inv.length) avisos.push('Clientes: no encuentro el inventario de clientes de Neodata (dl neo inventory); sin él casi todo se cuenta por lote');
  const deNeo = new Map();
  for (const d of inv) for (const l of lineas(path.join(d, 'filas.jsonl'))) {
    const x = { nombre: nombreNeo(l), rfc: rfc10(campo(l, 'RFC')) };
    if (RELLENO.test(x.nombre)) x.nombre = '';
    for (const v of [campo(l, 'Contrato'), campo(l, 'Vivienda')]) {
      const k = claveLote(v); if (!k) continue;
      out.desarrollos.add(k.split('-')[0]);
      const ya = deNeo.get(k), exacto = lote(v) === k;
      if (ya && (ya.carpeta !== d || ya.exacto || !exacto)) continue;
      deNeo.set(k, { x, exacto, carpeta: d });
    }
  }
  for (const [k, y] of deNeo) { if (y.x.nombre) out.exacto.set(k, y.x); ponerBase(k, y.x); }
  // 2. CRM: nombre del lote → cliente, solo lotes con dueño
  const crm = carpetas(c.crm_inventario, (n) => /^\d{4}-\d{2}-\d{2}/.test(n))[0];
  if (!crm) avisos.push('Clientes: no encuentro el inventario de lotes del CRM (dl crm inventory)');
  else for (const l of lineas(path.join(crm, 'filas.jsonl'))) {
    const r = JSON.parse(l), n = persona(r.nombreCliente), d0 = claveLote(r.nombreLote).split('-')[0];
    if (d0) out.desarrollos.add(d0);
    if (!VENDIDO.has(texto(r.idStatusLote)) || !n) continue;
    const x = { nombre: n, rfc: '' }, k = claveLote(r.nombreLote);
    if (k && !out.exacto.has(k)) out.exacto.set(k, x);
    ponerBase(r.nombreLote, x);
  }
  // 3. OOAM: lote → cliente (de respaldo)
  const oo = carpetas(c.ooam_clientes, (n) => /^\d{4}-\d{2}-\d{2}/.test(n))[0];
  if (!oo) avisos.push('Clientes: no encuentro la lista de clientes de OOAM (dl ooam clients)');
  else for (const l of lineas(path.join(oo, 'filas.jsonl'))) {
    const r = JSON.parse(l), n = persona(r.nombreCliente);
    if (!n) continue;
    const x = { nombre: n, rfc: '' }, k = claveLote(r.numLote);
    if (k && !out.exacto.has(k)) out.exacto.set(k, x);
    ponerBase(r.numLote, x);
  }
  // 4. Memorial: venta → cliente
  const mem = carpetas(c.memorial_ventas, (n) => /^\d{4}-\d{2}-\d{2}/.test(n))[0];
  if (!mem) avisos.push('Clientes: no encuentro las ventas de Memorial (dl gph memorial-sales); memorial se cuenta por lote');
  else for (const l of lineas(path.join(mem, 'filas.jsonl'))) {
    const r = JSON.parse(l), n = persona(r.nombreCliente);
    if (n) llavesMemorial(r.idVenta, r.referencia).forEach((k) => { if (!out.memorial.has(k)) out.memorial.set(k, { nombre: n, rfc: '' }); });
  }
  return out;
}

/**
 * filas: [{ rs, producto, lote, concepto, monto (centavos) }] — los depósitos del mes.
 * gph:   [{ cliente, lotes: [contrato], orden }] — los pagos del COMER de GPH del mes (o null).
 * Devuelve { rs | 'TODAS': { producto | 'TODOS': { clientes, lotes, aprox, sinNombre, montoSinNombre (pesos) } } } y el dinero sin
 * lote por rs × producto (centavos). sinNombre = lotes sin dueño encontrado: cada uno cuenta como un cliente.
 * Agua (OOAM) trae además grupos: maderas (dueño del lote) · adherentes (toma = cliente) · sinNombre; y la factibilidad
 * que pagan las desarrolladoras (sin lote) va por rs en `factibilidad` (centavos). `diag`: lotes sin nombre por desarrollo.
 */
function contar(filas, gph, F) {
  const alias = (F && F.alias) || new Map(), exacto = (F && F.exacto) || new Map(), porBase = (F && F.base) || new Map(), memorial = (F && F.memorial) || new Map(), adherentes = (F && F.adherentes) || new Set(), maderas = (F && F.desarrollos) || new Set();
  const nodos = new Map(), usos = [], sinLote = {}, factibilidad = {}, diag = {};
  const nodo = (id, x) => { let y = nodos.get(id); if (!y) nodos.set(id, (y = { nombre: '', rfc: '' })); if (x && !y.nombre && x.nombre) y.nombre = x.nombre; if (x && !y.rfc && x.rfc) y.rfc = x.rfc; return id; };
  const dueño = (producto, l) => {
    if (producto === 'MEMORIAL') { for (const k of buscaMemorial(l)) if (memorial.has(k)) return memorial.get(k); return null; }
    return exacto.get(claveLote(l)) || porBase.get(base(l)) || null;
  };
  for (const f of filas) {
    if (!PRODUCTOS.includes(f.producto)) continue;
    if (!texto(f.lote)) {
      // la factibilidad la pagan las desarrolladoras; la «constancia de factibilidad» la pide una persona
      if (f.producto === 'OOAM' && /FACTIBILIDAD/i.test(texto(f.concepto)) && !/CONSTANCIA/i.test(texto(f.concepto))) { factibilidad[f.rs] = (factibilidad[f.rs] || 0) + f.monto; continue; }
      const s = (sinLote[f.rs] = sinLote[f.rs] || {}); s[f.producto] = (s[f.producto] || 0) + f.monto; continue;
    }
    // siglas mal escritas en el libro (config.json › bancos.clientes.alias)
    const l0 = lote(f.lote), d0 = l0.split('-')[0], lt = alias.has(d0) ? alias.get(d0) + l0.slice(d0.length) : l0;
    const k = claveLote(lt), desarrollo = k.split('-')[0];
    if (f.producto === 'OOAM' && !adherentes.has(desarrollo) && maderas.size && !maderas.has(desarrollo)) diag['ADH ' + desarrollo] = (diag['ADH ' + desarrollo] || 0) + 1;
    if (f.producto === 'OOAM' && (adherentes.has(desarrollo) || (maderas.size && !maderas.has(desarrollo)))) { usos.push({ rs: f.rs, producto: 'OOAM', lote: k, id: nodo('T:' + k), ok: true, monto: f.monto, grupo: 'adherentes' }); continue; }
    const x = dueño(f.producto, lt);
    if (!x) diag[f.producto + ' ' + desarrollo] = (diag[f.producto + ' ' + desarrollo] || 0) + 1;
    usos.push({ rs: f.rs, producto: f.producto, lote: k, id: nodo((x ? 'D:' : 'L:') + f.producto + '|' + k, x), ok: !!x, monto: f.monto, grupo: f.producto === 'OOAM' ? (x ? 'maderas' : 'sinNombre') : '' });
  }
  for (const p of gph || []) {
    if (p.orden) continue;
    const n = persona(p.cliente);
    for (const c of p.lotes || []) {
      const k = claveLote(c), x = dueño('MANTENIMIENTO', c) || (n ? { nombre: n, rfc: '' } : null);
      usos.push({ rs: 'GPH', producto: 'MANTENIMIENTO', lote: k, id: nodo((x ? 'D:' : 'L:') + 'MANTENIMIENTO|' + k, x), ok: !!x, monto: 0 });
    }
  }
  // personas: unión por nombre (partido por RFC si el nombre trae varios) y por RFC, este solo entre nombres parecidos
  const ids = [...nodos.keys()], padre = new Map(ids.map((x) => [x, x]));
  const raiz = (x) => { let r = x; while (padre.get(r) !== r) r = padre.get(r); while (padre.get(x) !== r) { const s = padre.get(x); padre.set(x, r); x = s; } return r; };
  const unir = (a, b) => { const x = raiz(a), y = raiz(b); if (x !== y) padre.set(x, y); };
  const rfcs = new Map();
  for (const id of ids) { const x = nodos.get(id); if (x.nombre && x.rfc) (rfcs.get(x.nombre) || rfcs.set(x.nombre, new Set()).get(x.nombre)).add(x.rfc); }
  const primero = new Map(), ancla = (k, id) => { if (primero.has(k)) unir(id, primero.get(k)); else primero.set(k, id); };
  for (const id of ids) {
    const x = nodos.get(id);
    if (x.nombre) { const rs = rfcs.get(x.nombre); ancla(rs && rs.size > 1 ? 'N:' + x.nombre + '|' + (x.rfc || [...rs].sort()[0]) : 'N:' + x.nombre, id); }
    if (x.rfc && !x.nombre) ancla('R:' + x.rfc, id);
  }
  const porRfc = new Map();
  for (const id of ids) { const x = nodos.get(id); if (x.rfc && x.nombre) { const m = porRfc.get(x.rfc) || porRfc.set(x.rfc, new Map()).get(x.rfc); if (!m.has(x.nombre)) m.set(x.nombre, id); } }
  for (const m of porRfc.values()) { const L = [...m]; for (let i = 1; i < L.length; i++) for (let j = 0; j < i; j++) if (parecidos(L[i][0], L[j][0])) unir(L[i][1], L[j][1]); }
  // cada combinación por separado: las personas no se suman entre productos ni entre empresas
  const grupos = {};
  for (const u of usos) for (const rs of [u.rs, 'TODAS']) for (const p of [u.producto, 'TODOS'].concat(TRAMITES.includes(u.producto) ? ['TRAMITES'] : [])) {
    const g = ((grupos[rs] = grupos[rs] || {})[p] = grupos[rs][p] || { personas: new Set(), lotes: new Set(), sin: new Set(), montoSin: 0, sub: {} });
    const k = u.producto + '|' + u.lote;
    g.personas.add(raiz(u.id)); g.lotes.add(k); if (!u.ok) { g.sin.add(k); g.montoSin += u.monto; }
    if (u.grupo && p !== 'TODOS') { const s = (g.sub[u.grupo] = g.sub[u.grupo] || { personas: new Set(), lotes: new Set(), monto: 0 }); s.personas.add(raiz(u.id)); s.lotes.add(k); s.monto += u.monto; }
  }
  const clientes = {};
  for (const [rs, ps] of Object.entries(grupos)) for (const [p, g] of Object.entries(ps)) {
    const x = { clientes: g.personas.size, lotes: g.lotes.size, aprox: g.sin.size > APROX * g.lotes.size, sinNombre: g.sin.size, montoSinNombre: Math.round(g.montoSin) / 100 };
    if (Object.keys(g.sub).length) x.grupos = Object.fromEntries(Object.entries(g.sub).map(([k, s]) => [k, { clientes: s.personas.size, lotes: s.lotes.size, monto: Math.round(s.monto) / 100 }]));
    (clientes[rs] = clientes[rs] || {})[p] = x;
  }
  return { clientes, sinLote, factibilidad, diag };
}

module.exports = { fuentes, contar, PRODUCTOS, TRAMITES, nombre, persona, parecidos, rfc10, base, buscaMemorial, llavesMemorial, lineas, campo };
