/**
 * La entrada al Reporteador: con la cuenta de Google o con correo y contraseña. Quién entra lo dice la pestaña USUARIOS
 * del libro CONFIG (correo, rol, nota y clave). La web app solo abre para el dominio, así que Google siempre dice quién es.
 *
 *   clave     la huella de la contraseña, nunca la contraseña: v2$<iteraciones>$<sal>$<hash>, PBKDF2-HMAC-SHA256 (la misma
 *             forma que Inventario). La escribe la app cuando la persona crea o cambia su contraseña.
 *   sesión    token al azar en CacheService con una copia en las propiedades del script (la caché a veces pierde entradas).
 *             Vence tras INACTIVIDAD_MIN sin usar la app y nunca pasa de DURACION_H desde que se creó.
 *   intentos  5 contraseñas malas seguidas bloquean ese correo 15 minutos.
 *
 * Modo de entrada (propiedad del script ENTRADA_MODO; lo cambia un admin en «Usuarios y permisos»). Sin la propiedad:
 * abierto en producción (así estaba antes del sistema de permisos) y lista en cualquier otro ambiente.
 *   lista     solo entra quien está en USUARIOS (también con un valor que no sea «abierto»). Sin lista (pestaña vacía o
 *             ilegible) no entra nadie.
 *   abierto   entra quien Google deje pasar (la web app solo abre para el dominio), aunque no se lea su correo ni el libro
 *             CONFIG: quien no está en la lista entra como «invitado» (Permisos.js: solo «Desde el banco»). Quien está en
 *             la lista conserva su rol; quien está con activo = NO no entra, ni así.
 * activo = NO deja fuera sin borrar la fila. La sesión queda ligada a la cuenta de Google con que se abrió: el token
 * copiado a otra cuenta no sirve. Qué puede hacer cada quien lo decide Permisos.js, no esta sesión.
 */
var Sesion = (function () {
  var HOJA = 'USUARIOS', COL_CLAVE = 'clave';
  var INACTIVIDAD_MIN = 120, DURACION_H = 12, RENOVAR_MIN = 5;
  var MAX_FALLOS = 5, SEG_BLOQUEO = 15 * 60, ITERACIONES = 3000, MINIMO = 8;
  var PREFIJO_COPIA = 'sesion_copia_';
  var PROP_MODO = 'ENTRADA_MODO', SIN_CORREO = 'cuenta-de-la-empresa';

  var cache = function () { return CacheService.getScriptCache(); };
  var props = function () { return PropertiesService.getScriptProperties(); };
  var limpio = function (correo) { return String(correo == null ? '' : correo).trim().toLowerCase(); };

  // ── Usuarios ──────────────────────────────────────────────────────────────────────────
  function lista() {
    return Cache.recordar('usuarios:' + Math.floor(Date.now() / 6e5), function () { return Tablas.leer(Config.id('CONFIG_ID'), HOJA); }, 600);
  }
  function olvidarLista() { Cache.olvidar('usuarios:' + Math.floor(Date.now() / 6e5)); }
  /** 'abierto' o 'lista'. Sin la propiedad: abierto en producción, lista en otro ambiente. Valor raro o error al leer: 'lista'. */
  function modo() {
    try {
      var v = props().getProperty(PROP_MODO);
      if (v == null || v === '') return Config.nombreEntorno() ? 'lista' : 'abierto';
      return limpio(v) === 'abierto' ? 'abierto' : 'lista';
    } catch (e) { return 'lista'; }
  }
  function fijarModo(m) { props().setProperty(PROP_MODO, m === 'abierto' ? 'abierto' : 'lista'); }
  var invitado = function (c) { return { correo: c || SIN_CORREO, rol: 'invitado', nota: c ? '' : 'Cuenta de la empresa', empresas: '*', clave: '' }; };

  /** La fila de ese correo; null si no tiene acceso (no está, está inactiva o no hay lista). En modo abierto, el invitado. */
  function usuario(correo) {
    var c = limpio(correo), abierto = modo() === 'abierto', L;
    if (c.length > 200) return null;
    if (c === SIN_CORREO) return abierto ? invitado('') : null;
    // en modo abierto, una lista ilegible no deja fuera a nadie: todos entran como invitados
    try { L = lista(); } catch (e) { if (!abierto) throw e; console.warn('[entrada] sin lista, todos invitados: ' + e.message); L = []; }
    var u = c ? L.filter(function (x) { return limpio(x.correo) === c; })[0] || null : null;
    if (u) return /^no$/i.test(String(u.activo == null ? '' : u.activo).trim()) ? null : u;
    return abierto ? invitado(c) : null;
  }
  function publico(u) { return { correo: limpio(u.correo), nombre: String(u.nota || '').trim() || limpio(u.correo), rol: String(u.rol || 'consulta').toLowerCase() }; }

  // ── Contraseñas ───────────────────────────────────────────────────────────────────────
  var bytes = function (t) { return Utilities.newBlob(String(t)).getBytes(); };
  var hex = function (b) { return b.map(function (x) { return ('0' + ((x + 256) % 256).toString(16)).slice(-2); }).join(''); };
  function iguales(a, b) {
    a = String(a || ''); b = String(b || '');
    var d = a.length ^ b.length;
    for (var i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    return d === 0;
  }
  function pbkdf2(clave, sal, n) {
    var llave = bytes(clave), u = Utilities.computeHmacSha256Signature(bytes(sal).concat([0, 0, 0, 1]), llave), t = u.slice();
    for (var i = 1; i < n; i++) { u = Utilities.computeHmacSha256Signature(u, llave); for (var j = 0; j < t.length; j++) t[j] ^= u[j]; }
    return hex(t);
  }
  function huella(clave) {
    var sal = Utilities.getUuid().replace(/-/g, '');
    return 'v2$' + ITERACIONES + '$' + sal + '$' + pbkdf2(clave, sal, ITERACIONES);
  }
  function confirma(u, clave) {
    var p = String(u[COL_CLAVE] || '').split('$'), n = Number(p[1]);
    // las iteraciones vienen de la hoja: acotadas, para que una celda alterada no tumbe el servicio
    return p.length === 4 && p[0] === 'v2' && n >= 1000 && n <= 20000 && iguales(pbkdf2(clave, p[2], n), p[3]);
  }
  /** Lo que debe traer una contraseña nueva; truena con el motivo. */
  function revisarNueva(nueva, u) {
    var n = String(nueva || ''), falta = [];
    if (n.length < MINIMO) falta.push('al menos ' + MINIMO + ' caracteres');
    if (!/[A-ZÁÉÍÓÚÑ]/.test(n)) falta.push('una mayúscula');
    if (!/[a-záéíóúñ]/.test(n)) falta.push('una minúscula');
    if (!/\d/.test(n)) falta.push('un número');
    if (falta.length) throw new Error('A la contraseña le falta: ' + falta.join(', ') + '.');
    var c = limpio(u.correo).split('@')[0];
    if (c && n.toLowerCase().indexOf(c) >= 0) throw new Error('La contraseña no puede llevar tu correo.');
  }

  // ── Sesiones ──────────────────────────────────────────────────────────────────────────
  var claveCopia = function (token) { return PREFIJO_COPIA + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token), Utilities.Charset.UTF_8)); };
  function guardar(token, s) {
    var seg = Math.min(INACTIVIDAD_MIN * 60, Math.floor((DURACION_H * 3600000 - (Date.now() - s.creada)) / 1000));
    if (seg < 1) return false;
    cache().put('sesion_' + token, JSON.stringify(s), seg);
    try { props().setProperty(claveCopia(token), JSON.stringify({ e: Date.now() + seg * 1000, s: s })); } catch (e) { console.warn('[sesion] sin copia: ' + e.message); }
    return true;
  }
  function leer(token) {
    if (!token) return null;
    var raw = cache().get('sesion_' + token);
    if (raw) return JSON.parse(raw);
    var g = props().getProperty(claveCopia(token));
    if (!g) return null;
    var c = JSON.parse(g);
    if (c.e <= Date.now()) { props().deleteProperty(claveCopia(token)); return null; }
    cache().put('sesion_' + token, JSON.stringify(c.s), Math.floor((c.e - Date.now()) / 1000));
    return c.s;
  }
  /** Quita las copias vencidas (o con más de DURACION_H de vida, como las de un año de antes), a lo más una vez por hora. */
  function limpiarCopias() {
    try {
      if (cache().get('copias_limpias')) return;
      cache().put('copias_limpias', '1', 3600);
      var todas = props().getProperties(), ahora = Date.now();
      Object.keys(todas).forEach(function (k) {
        if (k.indexOf(PREFIJO_COPIA) !== 0) return;
        var vence = 0, creada = 0;
        try { var c = JSON.parse(todas[k]); vence = c.e; creada = (c.s && c.s.creada) || 0; } catch (e) { /* ilegible: se quita */ }
        if (!(vence > ahora) || ahora - creada > DURACION_H * 3600000) props().deleteProperty(k);
      });
    } catch (e) { console.warn('[sesion] no se limpiaron las copias: ' + e.message); }
  }
  function nueva(u, metodo) {
    var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, ''), ahora = Date.now();
    var s = publico(u);
    s.creada = ahora; s.renovada = ahora; s.metodo = metodo; s.google = limpio(Session.getActiveUser().getEmail());
    guardar(token, s);
    limpiarCopias();
    console.log('[entrada] ' + s.correo + ' por ' + metodo);
    Bitacora.acceso(s.correo, metodo, 'entró', '');
    return { token: token, usuario: { correo: s.correo, nombre: s.nombre, rol: s.rol, tieneClave: !!String(u[COL_CLAVE] || '') } };
  }

  /** La sesión de ese token; renueva su vencimiento. Truena si no sirve (la pantalla lo reconoce por «SESION:»). */
  function validar(token) {
    var s = leer(token);
    if (!s || Date.now() - s.creada > DURACION_H * 3600000) { salir(token); throw new Error('SESION: Tu sesión venció. Vuelve a entrar.'); }
    // ligada a la cuenta de Google con que se abrió
    if (s.google && limpio(Session.getActiveUser().getEmail()) !== s.google) throw new Error('SESION: Esta sesión es de otra cuenta de Google. Vuelve a entrar.');
    // quien ya no está en la lista sale aunque tenga sesión
    var u = usuario(s.correo);
    if (!u) { salir(token); throw new Error('SESION: Tu cuenta ya no tiene acceso al Reporteador.'); }
    // un admin cerró sus sesiones (o le reinició la contraseña)
    if (Number(u.sesiones_desde) > s.creada) { salir(token); throw new Error('SESION: Tu sesión se cerró. Vuelve a entrar.'); }
    s.rol = publico(u).rol;
    if (Date.now() - s.renovada > RENOVAR_MIN * 60000) { s.renovada = Date.now(); try { guardar(token, s); } catch (e) { /* vence a su hora */ } }
    return s;
  }
  function salir(token) {
    if (!token) return;
    try { cache().remove('sesion_' + token); props().deleteProperty(claveCopia(token)); } catch (e) { /* ya no estaba */ }
  }

  // ── Entrar ────────────────────────────────────────────────────────────────────────────
  /** Lo que la pantalla de entrada muestra antes de entrar: la cuenta de Google y si puede seguir con ella. */
  function identidad() {
    var correo = Session.getActiveUser().getEmail(), u = usuario(correo);
    return u ? { coincide: true, correo: limpio(correo), nombre: publico(u).nombre } : { coincide: false, correo: limpio(correo) };
  }
  function conGoogle() {
    var correo = Session.getActiveUser().getEmail();
    if (!correo && modo() !== 'abierto') throw new Error('No se pudo leer tu cuenta de Google. Entra con tu correo y contraseña.');
    var u = usuario(correo);
    if (!u) throw new Error('Tu cuenta (' + limpio(correo) + ') no tiene acceso al Reporteador. Pídelo a Control Interno.');
    return nueva(u, 'google');
  }
  var claveFallos = function (correo) { return 'entrada_fallos_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, limpio(correo), Utilities.Charset.UTF_8)); };
  /** Cuenta el intento antes de revisar la contraseña, con candado: intentos al mismo tiempo no brincan el bloqueo. */
  function contarIntento(correo) {
    var candado = LockService.getScriptLock();
    if (!candado.tryLock(25000)) throw new Error('El servidor está ocupado. Intenta de nuevo.');
    try {
      var f = Number(cache().get(claveFallos(correo)) || 0);
      if (f >= MAX_FALLOS) throw new Error('Demasiados intentos con este correo. Espera 15 minutos o entra con tu cuenta de Google.');
      cache().put(claveFallos(correo), String(f + 1), SEG_BLOQUEO);
    } finally { candado.releaseLock(); }
  }
  function conClave(correo, clave) {
    if (!limpio(correo) || limpio(correo).length > 200 || String(clave).length > 200) throw new Error('Correo o contraseña incorrectos.');
    contarIntento(correo);
    var u = usuario(correo);
    // correo desconocido, sin contraseña o contraseña mala: el mismo mensaje y el mismo tiempo
    var ok = u && String(u[COL_CLAVE] || '') ? confirma(u, clave) : (pbkdf2(clave, 'relleno', ITERACIONES), false);
    if (!ok) {
      console.warn('[entrada] contraseña rechazada: ' + limpio(correo) + ' desde ' + limpio(Session.getActiveUser().getEmail()));
      Bitacora.acceso(correo, 'contraseña', 'rechazada', '');
      throw new Error('Correo o contraseña incorrectos.');
    }
    cache().remove(claveFallos(correo));
    return nueva(u, 'contraseña');
  }

  /** Crear o cambiar la contraseña, ya con sesión. Si ya tenía, pide la actual. */
  function cambiarClave(sesion, actual, nuevaClave) {
    var u = usuario(sesion.correo);
    if (!u || !Tablas.fila(Config.id('CONFIG_ID'), HOJA, 'correo', sesion.correo)) throw new Error('Tu cuenta no está en la lista de usuarios: pide a Control Interno que te agregue.');
    if (String(u[COL_CLAVE] || '')) { contarIntento(sesion.correo); if (!confirma(u, actual)) throw new Error('La contraseña actual no es correcta.'); cache().remove(claveFallos(sesion.correo)); }
    if (!String(u[COL_CLAVE] || '') && sesion.metodo !== 'google') throw new Error('Para crear tu primera contraseña entra con tu cuenta de Google.');
    revisarNueva(nuevaClave, u);
    var candado = LockService.getScriptLock();
    if (!candado.tryLock(25000)) throw new Error('El servidor está ocupado. Intenta de nuevo.');
    try { Tablas.escribir(Config.id('CONFIG_ID'), HOJA, 'correo', sesion.correo, COL_CLAVE, huella(nuevaClave)); } finally { candado.releaseLock(); }
    olvidarLista();
    console.log('[entrada] contraseña nueva: ' + sesion.correo);
    return { ok: true };
  }

  /** Pone una contraseña (la temporal que genera un admin). */
  function fijarClave(correo, clave) { Tablas.escribir(Config.id('CONFIG_ID'), HOJA, 'correo', correo, COL_CLAVE, huella(clave)); }

  return { modo: modo, fijarModo: fijarModo, usuario: usuario, olvidarLista: olvidarLista, fijarClave: fijarClave, identidad: identidad, conGoogle: conGoogle, conClave: conClave, validar: validar, salir: salir, cambiarClave: cambiarClave, MINIMO: MINIMO };
})();
