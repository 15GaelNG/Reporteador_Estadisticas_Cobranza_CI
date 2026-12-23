/**
 * Usuarios y permisos (pantalla de admin; docs/permisos.md › 5). Todo se guarda en CONFIG con candado, se valida contra
 * el catálogo y deja rastro en HISTORIAL. Al guardar se borra la caché de la lista y de los permisos: aplica al momento.
 *
 *   HISTORIAL  fecha | quien | que | antes | despues
 *   ACCESOS    fecha | correo | google | metodo | resultado | detalle   (entradas, contraseñas rechazadas, negaciones)
 */
var Bitacora = (function () {
  var ENC = {
    HISTORIAL: ['fecha', 'quien', 'que', 'antes', 'despues'],
    ACCESOS: ['fecha', 'correo', 'google', 'metodo', 'resultado', 'detalle'],
  };
  function hoja(nombre) {
    var k = 'hoja_lista:' + nombre;
    if (CacheService.getScriptCache().get(k)) return;
    Tablas.asegurar(Config.id('CONFIG_ID'), nombre, ENC[nombre]);
    CacheService.getScriptCache().put(k, '1', 21600);
  }
  var ahora = function () { return Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm:ss'); };
  var corto = function (x) { var t = typeof x === 'string' ? x : JSON.stringify(x == null ? '' : x); return t.length > 2000 ? t.slice(0, 2000) + '…' : t; };

  function cambio(quien, que, antes, despues) {
    // el cambio ya se hizo: si el historial falla, solo se avisa en el registro
    try { hoja('HISTORIAL'); Tablas.agregar(Config.id('CONFIG_ID'), 'HISTORIAL', [[ahora(), quien, que, corto(antes), corto(despues)]]); }
    catch (e) { console.warn('[bitacora] historial: ' + e.message); }
  }
  /** Nunca truena: la bitácora no debe tumbar una entrada. */
  function acceso(correo, metodo, resultado, detalle) {
    try {
      hoja('ACCESOS');
      var g = ''; try { g = Session.getActiveUser().getEmail(); } catch (e) { /* sin cuenta */ }
      Tablas.agregar(Config.id('CONFIG_ID'), 'ACCESOS', [[ahora(), String(correo || '').slice(0, 200), g, metodo, resultado, String(detalle || '').slice(0, 300)]]);
    } catch (e) { console.warn('[bitacora] ' + e.message); }
  }
  /** Las últimas n filas (las más nuevas primero). */
  function ultimas(nombre, n) {
    var t; try { t = Tablas.ultimas(Config.id('CONFIG_ID'), nombre, n); } catch (e) { return []; }
    var enc = t.enc;
    return t.filas.reverse().map(function (f) { var o = {}; enc.forEach(function (h, j) { o[h] = f[j] === undefined ? '' : f[j]; }); return o; });
  }
  return { cambio: cambio, acceso: acceso, ultimas: ultimas };
})();

var Admin = (function () {
  var DOMINIO = /^[^@\s]+@ciudadmaderas\.com$/i;
  var limpio = function (x) { return String(x == null ? '' : x).trim().toLowerCase(); };
  var libro = function () { return Config.id('CONFIG_ID'); };

  function conCandado(f) {
    var c = LockService.getScriptLock();
    if (!c.tryLock(15000)) throw new Error('Alguien más está guardando. Intenta de nuevo.');
    try { return f(); } finally { c.releaseLock(); Sesion.olvidarLista(); Permisos.olvidar(); }
  }
  var leer = function (hoja) { return Tablas.leer(libro(), hoja); };

  /** Las empresas que existen en los datos (para validar y para las casillas). */
  function empresasConocidas() {
    var m = { OTRAS: true };
    try { (Artefactos.inicio().serie || []).forEach(function (s) { (s.filas || []).forEach(function (f) { if (f[0]) m[String(f[0]).toUpperCase()] = true; }); }); } catch (e) { /* sin datos */ }
    try {
      var l = IngresosBanco.meses(), d = l.length && Artefactos.json('BANCOS_' + l[l.length - 1] + '.json');
      ((d && d.cuentas) || []).forEach(function (c) { if (c.rs) m[String(c.rs).toUpperCase()] = true; });
    } catch (e) { /* sin bancos */ }
    delete m.TODAS;
    return Object.keys(m).sort();
  }
  function rolesExistentes() {
    var m = { admin: true };
    leer('ROLES').forEach(function (r) { if (limpio(r.rol)) m[limpio(r.rol)] = true; });
    return m;
  }

  function datos() {
    var cat = Permisos.CATALOGO;
    return {
      catalogo: Object.keys(cat).map(function (k) { return { id: k, nombre: cat[k] }; }),
      empresas: empresasConocidas(),
      usuarios: leer('USUARIOS').map(function (u) {
        return { correo: limpio(u.correo), nota: String(u.nota || ''), rol: limpio(u.rol), empresas: String(u.empresas == null ? '' : u.empresas),
          activo: !/^no$/i.test(String(u.activo || '').trim()), tieneClave: !!String(u.clave || '') };
      }),
      roles: leer('ROLES').map(function (r) { return { rol: limpio(r.rol), permiso: String(r.permiso || '').trim(), nota: String(r.nota || '') }; }),
      excepciones: leer('EXCEPCIONES').map(function (r) { return { correo: limpio(r.correo), permiso: String(r.permiso || '').trim(), valor: String(r.valor || ''), nota: String(r.nota || '') }; }),
      modo: Sesion.modo(),
      historial: Bitacora.ultimas('HISTORIAL', 100),
      accesos: Bitacora.ultimas('ACCESOS', 150),
    };
  }

  function empresasValidas(t) {
    t = String(t == null ? '' : t).trim().toUpperCase();
    if (t === '*' || t === 'TODAS') return '*';
    var lista = t.split(/[\s,;]+/).filter(Boolean), conocidas = empresasConocidas();
    lista.forEach(function (e) { if (conocidas.indexOf(e) < 0) throw new Error('No conozco la empresa ' + e + '.'); });
    return lista.join(', ');
  }

  /** Alta o cambio de una persona: { correo, nota, rol, empresas, activo }. */
  function guardarUsuario(yo, u) {
    var correo = limpio(u.correo);
    if (!DOMINIO.test(correo) || correo.length > 120) throw new Error('El correo debe ser una cuenta de @ciudadmaderas.com.');
    var rol = limpio(u.rol);
    if (rol === 'invitado') throw new Error('El rol invitado es para quien entra sin estar en la lista: no se le da a nadie.');
    if (!rolesExistentes()[rol]) throw new Error('El rol «' + rol + '» no existe.');
    var fila = { correo: correo, nota: String(u.nota || '').trim().slice(0, 80), rol: rol, empresas: rol === 'admin' ? '*' : empresasValidas(u.empresas), activo: u.activo === false ? 'NO' : 'SÍ' };
    if (correo === limpio(yo) && (rol !== 'admin' || fila.activo === 'NO')) throw new Error('No puedes quitarte tu propio acceso de admin.');
    return conCandado(function () {
      var antes = leer('USUARIOS').filter(function (x) { return limpio(x.correo) === correo; })[0];
      if (u.nuevo && antes) throw new Error('Ese correo ya está en la lista: ábrelo desde la tabla para cambiarlo.');
      if (!u.nuevo && !antes) throw new Error('Esa persona ya no está en la lista.');
      Tablas.guardarFila(libro(), 'USUARIOS', 'correo', correo, fila);
      Bitacora.cambio(yo, antes ? 'usuario: ' + correo : 'alta: ' + correo,
        antes ? { nota: antes.nota, rol: antes.rol, empresas: antes.empresas, activo: antes.activo } : '', fila);
      return true;
    });
  }

  /** Reemplaza los permisos de un rol (crearlo = guardar uno nuevo). */
  function guardarRol(yo, rol, permisos, nota, borrando) {
    rol = limpio(rol);
    if (!/^[a-z0-9_.-]{2,30}$/.test(rol)) throw new Error('El nombre del rol: de 2 a 30 letras minúsculas, números, punto, guion o guion bajo.');
    if (rol === 'admin') throw new Error('El rol admin es fijo: siempre tiene todo.');
    if (Permisos.FIJOS[rol]) throw new Error('El rol ' + rol + ' es fijo: no se edita aquí.');
    var lista = (permisos || []).map(String).filter(function (k, i, a) { return a.indexOf(k) === i; });
    lista.forEach(function (k) { if (!Permisos.CATALOGO[k]) throw new Error('El permiso ' + k + ' no existe.'); });
    if (lista.indexOf('usuarios.admin') >= 0) throw new Error('Administrar usuarios solo lo tiene el rol admin.');
    if (!lista.length && !borrando) throw new Error('Un rol necesita al menos un permiso (para quitarlo usa Borrar).');
    return conCandado(function () {
      var todas = leer('ROLES'), antes = todas.filter(function (r) { return limpio(r.rol) === rol; }).map(function (r) { return r.permiso; });
      var filas = todas.filter(function (r) { return limpio(r.rol) !== rol; }).map(function (r) { return [limpio(r.rol), r.permiso, r.nota || '']; })
        .concat(lista.map(function (k) { return [rol, k, String(nota || '').slice(0, 120)]; }));
      Tablas.reemplazar(libro(), 'ROLES', ['rol', 'permiso', 'nota'], filas);
      Bitacora.cambio(yo, 'rol: ' + rol, antes, lista);
      return true;
    });
  }
  function borrarRol(yo, rol) {
    rol = limpio(rol);
    if (rol === 'admin') throw new Error('El rol admin no se puede borrar.');
    var usan = leer('USUARIOS').filter(function (u) { return limpio(u.rol) === rol; }).length;
    if (usan) throw new Error('Hay ' + usan + ' persona(s) con ese rol: cámbialas antes de borrarlo.');
    return guardarRol(yo, rol, [], '', true);
  }

  /** Reemplaza las excepciones de una persona: [{ permiso, valor: 'sí'|'no', nota }]. */
  function guardarExcepciones(yo, correo, lista) {
    correo = limpio(correo);
    if (!leer('USUARIOS').some(function (u) { return limpio(u.correo) === correo; })) throw new Error('Esa persona no está en la lista.');
    var filas = (lista || []).map(function (x) {
      var k = String(x.permiso || '');
      if (!Permisos.CATALOGO[k] || k === 'usuarios.admin') throw new Error('El permiso ' + k + ' no se puede dar por excepción.');
      return [correo, k, /^s/i.test(String(x.valor)) ? 'sí' : 'no', String(x.nota || '').slice(0, 120)];
    });
    return conCandado(function () {
      var todas = leer('EXCEPCIONES'), antes = todas.filter(function (r) { return limpio(r.correo) === correo; }).map(function (r) { return r.permiso + '=' + r.valor; });
      var resto = todas.filter(function (r) { return limpio(r.correo) !== correo; }).map(function (r) { return [limpio(r.correo), r.permiso, r.valor, r.nota || '']; });
      Tablas.reemplazar(libro(), 'EXCEPCIONES', ['correo', 'permiso', 'valor', 'nota'], resto.concat(filas));
      Bitacora.cambio(yo, 'excepciones: ' + correo, antes, filas.map(function (f) { return f[1] + '=' + f[2]; }));
      return true;
    });
  }

  /** Quién puede entrar: 'lista' (solo USUARIOS) o 'abierto' (cualquiera que Google deje pasar; Sesion.js › modo). */
  function cambiarModo(yo, m) {
    if (m !== 'lista' && m !== 'abierto') throw new Error('Modo de entrada desconocido.');
    return conCandado(function () {
      var antes = Sesion.modo();
      if (antes === m) return { modo: m };
      Sesion.fijarModo(m);
      Bitacora.cambio(yo, 'entrada', antes, m);
      console.log('[entrada] modo ' + antes + ' → ' + m + ' por ' + yo);
      return { modo: m };
    });
  }

  /** Una contraseña temporal (se ve una sola vez) y cierra sus sesiones. */
  function reiniciarClave(yo, correo) {
    correo = limpio(correo);
    var A = 'ABCDEFGHJKLMNPQRSTUVWXYZ', a = 'abcdefghijkmnpqrstuvwxyz', D = '23456789';
    var r = function (s) { return s.charAt(Math.floor(Math.random() * s.length)); };
    var temp = [0, 1, 2].map(function () { return r(A) + r(a) + r(a) + r(D); }).join('-');
    return conCandado(function () {
      if (!leer('USUARIOS').some(function (u) { return limpio(u.correo) === correo; })) throw new Error('Esa persona no está en la lista.');
      Sesion.fijarClave(correo, temp);
      Tablas.guardarFila(libro(), 'USUARIOS', 'correo', correo, { sesiones_desde: Date.now() });
      Bitacora.cambio(yo, 'contraseña reiniciada: ' + correo, '', '');
      return { clave: temp };
    });
  }
  function cerrarSesiones(yo, correo) {
    correo = limpio(correo);
    return conCandado(function () {
      if (!leer('USUARIOS').some(function (u) { return limpio(u.correo) === correo; })) throw new Error('Esa persona no está en la lista.');
      Tablas.guardarFila(libro(), 'USUARIOS', 'correo', correo, { sesiones_desde: Date.now() });
      Bitacora.cambio(yo, 'sesiones cerradas: ' + correo, '', '');
      return true;
    });
  }

  return { datos: datos, guardarUsuario: guardarUsuario, guardarRol: guardarRol, borrarRol: borrarRol, guardarExcepciones: guardarExcepciones,
    reiniciarClave: reiniciarClave, cerrarSesiones: cerrarSesiones, cambiarModo: cambiarModo };
})();

// ── Llamadas de la pantalla (por apiLlamar; Permisos.API las pide con usuarios.admin) ──
function apiAdminDatos() { acceso_(); return Admin.datos(); }
function apiAdminGuardarUsuario(u) { acceso_(); return Admin.guardarUsuario(SESION_.correo, u || {}); }
function apiAdminGuardarRol(rol, permisos, nota) { acceso_(); return Admin.guardarRol(SESION_.correo, rol, permisos, nota); }
function apiAdminBorrarRol(rol) { acceso_(); return Admin.borrarRol(SESION_.correo, rol); }
function apiAdminGuardarExcepciones(correo, lista) { acceso_(); return Admin.guardarExcepciones(SESION_.correo, correo, lista); }
function apiAdminReiniciarClave(correo) { acceso_(); return Admin.reiniciarClave(SESION_.correo, correo); }
function apiAdminCerrarSesiones(correo) { acceso_(); return Admin.cerrarSesiones(SESION_.correo, correo); }
function apiAdminModoEntrada(modo) { acceso_(); return Admin.cambiarModo(SESION_.correo, String(modo || '')); }
