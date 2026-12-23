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

/** Lo que puede quien llama (Permisos.de): { admin, permisos, empresas, vistas }. Lo pone apiLlamar. */
function acceso_() { if (!SESION_ || !SESION_.acceso) throw new Error('SESION: Inicia sesión para usar el Reporteador.'); return SESION_.acceso; }
function tiene_(permiso) { return !!acceso_().permisos[permiso]; }

var SIN_SESION_ = { apiIdentidad: 1, apiEntrarGoogle: 1, apiEntrarClave: 1, apiSalir: 1, apiLlamar: 1 };
function apiLlamar(token, nombre, args) {
  nombre = String(nombre || '');
  var f = /^api[A-Z]\w*$/.test(nombre) && !SIN_SESION_[nombre] ? globalThis[nombre] : null;
  if (typeof f !== 'function') throw new Error('Llamada desconocida: ' + nombre);
  SESION_ = Sesion.validar(String(token || ''));
  try {
    SESION_.acceso = Permisos.de(Sesion.usuario(SESION_.correo));
    if (!Permisos.llamada(SESION_.acceso, nombre)) {
      console.log(JSON.stringify({ ev: 'negado', correo: SESION_.correo, rol: SESION_.rol, api: nombre }));
      throw new Error(SESION_.acceso.vistas.length ? 'No tienes permiso para esto.' : 'Tu usuario todavía no tiene permisos. Pide acceso a Control Interno.');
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
  var i = Artefactos.inicio(), a = acceso_(), E = Recorte.de(a);
  var cortes = i.cortes.concat(Artefactos.fotos()).sort(function (a, b) { return (b.mes + b.fecha).localeCompare(a.mes + a.fecha); });
  var serie = i.serie;
  if (E) { var r = Recorte.inicio(E, cortes, serie); cortes = r.cortes; serie = r.serie; }
  // sin Tablero ni Cortes: de cada corte solo qué mes es (ni totales, ni archivos, ni notas)
  if (!a.permisos['tablero.ver'] && !a.permisos['cortes.ver']) cortes = cortes.map(soloFecha_);
  return {
    esquema: i.esquema, renglones: i.renglones, bloques: i.bloques, productos: i.productos,
    cortes: a.admin ? cortes : cortes.map(function (c) { var o = {}; Object.keys(c).forEach(function (k) { if (k !== 'por') o[k] = c[k]; }); return o; }),
    serie: a.permisos['tablero.ver'] ? serie : [], job: a.permisos['carga.ver'] ? i.job : null,
    usuario: u, entorno: Config.nombreEntorno(), modo: Sesion.modo(),
    vistas: a.vistas, permisos: Object.keys(a.permisos), empresas: a.empresas, admin: a.admin,
  };
}

/** Un corte completo: hechos (compactos), calidad, bancos y oficial. */
function apiCorte(idCorte) {
  exigirAcceso_();
  var id = String(idCorte);
  if (!/^(VIVO_\d{4}-\d{2}|FOTO_[\w-]+)$/.test(id)) throw new Error('No existe el corte ' + id);
  var c = Artefactos.corte(id), E = Recorte.de(acceso_());
  if (E) c = Recorte.corte(E, c);
  if (tiene_('tablero.ver')) return c;
  // sin Tablero: solo el encabezado del corte y una fila vacía por empresa (para el selector de empresa)
  var k = c.columnas.indexOf('rs'), vistas = {};
  var hechos = c.hechos.filter(function (h) { if (vistas[h[k]]) return false; vistas[h[k]] = 1; return true; })
    .map(function (h) { return c.columnas.map(function (col, j) { return j === k ? h[k] : (typeof h[j] === 'number' ? 0 : ''); }); });
  return { esquema: c.esquema, corte: soloFecha_(c.corte), columnas: c.columnas, hechos: hechos };
}
function soloFecha_(c) { return { id: c.id, mes: c.mes, tipo: c.tipo, fecha: c.fecha };
}

/** Movimientos de una celda: filtro = { corte, mes, rs, producto, renglon }. */
function apiDetalle(filtro) {
  exigirAcceso_();
  var f = filtro || {};
  var corte = String(f.corte || ('VIVO_' + f.mes));
  if (!/^(VIVO_\d{4}-\d{2}|FOTO_[\w-]+)$/.test(corte)) throw new Error('No existe el corte ' + corte);
  var resto = '|' + String(f.producto || 'TODOS').slice(0, 40) + '|' + String(f.renglon).slice(0, 10), E = Recorte.de(acceso_());
  if (!E) return Artefactos.detalle(corte, String(f.rs || 'TODAS').slice(0, 20) + resto);
  return Recorte.juntarDetalle(Recorte.empresasDetalle(E, f.rs).map(function (rs) { return Artefactos.detalle(corte, rs + resto); }))
    || { filas: [], total: 0 };
}

/** Congela el vivo de un mes. */
function apiTomarFoto(mes, nota) {
  var u = exigirAcceso_();
  return Fotos.tomar(String(mes), String(nota || '').slice(0, 300), u.correo);
}
