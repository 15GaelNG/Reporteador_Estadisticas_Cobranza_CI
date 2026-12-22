/**
 * Lo que la pantalla pide con google.script.run. Todo ya viene calculado por el job local:
 * aquí solo se valida el acceso, se leen los JSON (con caché) y se toman fotos.
 *
 * Toda llamada pasa por apiLlamar(token, nombre, args): valida la sesión (Sesion.js) y solo entonces corre la función
 * api… que se pidió. Llamarlas directo no sirve: exigirAcceso_ no encuentra sesión y truena.
 * Sin sesión solo se puede: apiIdentidad, apiEntrarGoogle, apiEntrarClave y apiSalir.
 */
var SESION_ = null;

function exigirAcceso_() {
  if (!SESION_) throw new Error('SESION: Inicia sesión para usar el Reporteador.');
  return { correo: SESION_.correo, nombre: SESION_.nombre, rol: SESION_.rol };
}

/** Solo desde el editor de Apps Script (quien corre es el dueño del proyecto). */
function soloEditor_() {
  var quien = Session.getActiveUser().getEmail();
  if (!quien || quien !== Session.getEffectiveUser().getEmail()) throw new Error('Esto solo se corre desde el editor de Apps Script.');
}

/**
 * Qué puede llamar cada rol (columna rol de USUARIOS). Un rol que no está aquí no puede nada.
 *   admin  todo.
 *   banco  solo «Desde el banco»: el corte le llega sin los hechos del Tablero (solo la lista de empresas).
 * vistas: los módulos que ve en el menú (la pantalla solo los esconde; quien manda es este mapa).
 */
var ROLES_ = {
  admin: { todo: true, vistas: ['bancos'] },   // por ahora el menú solo enseña «Desde el banco» (pedido del usuario, 22-dic-2026); null = todo
  banco: { api: { apiInicio: 1, apiCorte: 1, apiBancos: 1, apiBancosDetalle: 1, apiCambiarClave: 1 }, vistas: ['bancos'] },
};
function rol_() { return ROLES_[SESION_ && SESION_.rol] || null; }
function puede_(nombre) { var r = rol_(); return !!r && (r.todo || !!(r.api && r.api[nombre])); }

var SIN_SESION_ = { apiIdentidad: 1, apiEntrarGoogle: 1, apiEntrarClave: 1, apiSalir: 1, apiLlamar: 1 };
function apiLlamar(token, nombre, args) {
  nombre = String(nombre || '');
  var f = /^api[A-Z]\w*$/.test(nombre) && !SIN_SESION_[nombre] ? globalThis[nombre] : null;
  if (typeof f !== 'function') throw new Error('Llamada desconocida: ' + nombre);
  SESION_ = Sesion.validar(String(token || ''));
  try {
    if (!puede_(nombre)) {
      console.log(JSON.stringify({ ev: 'negado', correo: SESION_.correo, rol: SESION_.rol, api: nombre }));
      throw new Error(rol_() ? 'No tienes permiso para esto.' : 'Tu usuario no tiene un rol válido. Pide acceso a Control Interno.');
    }
    return f.apply(null, Array.isArray(args) ? args : []);
  } finally { SESION_ = null; }
}
function apiIdentidad() { return Sesion.identidad(); }
function apiEntrarGoogle() { return Sesion.conGoogle(); }
function apiEntrarClave(correo, clave) { return Sesion.conClave(String(correo || ''), String(clave || '')); }
function apiSalir(token) { Sesion.salir(String(token || '')); return true; }
/** Crear o cambiar la propia contraseña (con sesión, por apiLlamar). */
function apiCambiarClave(actual, nueva) { exigirAcceso_(); return Sesion.cambiarClave(SESION_, String(actual || ''), String(nueva || '')); }

/** Catálogos, cortes (vivos del job + fotos), serie y estado del job. */
function apiInicio() {
  var u = exigirAcceso_();
  var i = Artefactos.inicio();
  var cortes = i.cortes.concat(Artefactos.fotos()).sort(function (a, b) { return (b.mes + b.fecha).localeCompare(a.mes + a.fecha); });
  return {
    esquema: i.esquema, renglones: i.renglones, bloques: i.bloques, productos: i.productos,
    cortes: cortes, serie: rol_().todo ? i.serie : [], job: i.job, usuario: u, entorno: Config.nombreEntorno(),
    vistas: rol_().vistas,
  };
}

/** Un corte completo: hechos (compactos), calidad, bancos y oficial. */
function apiCorte(idCorte) {
  exigirAcceso_();
  var id = String(idCorte);
  if (!/^(VIVO_\d{4}-\d{2}|FOTO_[\w-]+)$/.test(id)) throw new Error('No existe el corte ' + id);
  var c = Artefactos.corte(id);
  if (rol_().todo) return c;
  // sin Tablero: solo el encabezado del corte y una fila vacía por empresa (para el selector de empresa)
  var k = c.columnas.indexOf('rs'), vistas = {};
  var hechos = c.hechos.filter(function (h) { if (vistas[h[k]]) return false; vistas[h[k]] = 1; return true; })
    .map(function (h) { return c.columnas.map(function (col, j) { return j === k ? h[k] : (typeof h[j] === 'number' ? 0 : ''); }); });
  return { esquema: c.esquema, corte: c.corte, columnas: c.columnas, hechos: hechos };
}

/** Movimientos de una celda: filtro = { corte, mes, rs, producto, renglon }. */
function apiDetalle(filtro) {
  exigirAcceso_();
  var f = filtro || {};
  var corte = String(f.corte || ('VIVO_' + f.mes));
  if (!/^(VIVO_\d{4}-\d{2}|FOTO_[\w-]+)$/.test(corte)) throw new Error('No existe el corte ' + corte);
  return Artefactos.detalle(corte, (f.rs || 'TODAS') + '|' + (f.producto || 'TODOS') + '|' + f.renglon);
}

/** Congela el vivo de un mes. */
function apiTomarFoto(mes, nota) {
  var u = exigirAcceso_();
  return Fotos.tomar(String(mes), String(nota || '').slice(0, 300), u.correo);
}
