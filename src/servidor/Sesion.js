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
 * Sin lista (pestaña vacía): en pruebas entra todo el dominio con Google, como admin; en producción nadie.
 */
var Sesion = (function () {
  var HOJA = 'USUARIOS', COL_CLAVE = 'clave';
  // por ahora la sesión no caduca (pedido del usuario, 22-dic-2026): un año de vida y de inactividad. Antes: 120 min y 12 h.
  var INACTIVIDAD_MIN = 60 * 24 * 365, DURACION_H = 24 * 365, RENOVAR_MIN = 5, CACHE_MAX_SEG = 21600;
  var MAX_FALLOS = 5, SEG_BLOQUEO = 15 * 60, ITERACIONES = 3000, MINIMO = 8;
  var PREFIJO_COPIA = 'sesion_copia_';
  // ABIERTO (por ahora, pedido del usuario 22-dic-2026): no se revisa la lista USUARIOS ni el dominio del correo. Quién
  // entra lo decide solo Google (la web app está publicada para el dominio); todos con el rol «banco». false = como antes.
  var ABIERTO = true, SIN_CORREO = 'cuenta-de-la-empresa';

  var cache = function () { return CacheService.getScriptCache(); };
  var props = function () { return PropertiesService.getScriptProperties(); };
  var limpio = function (correo) { return String(correo == null ? '' : correo).trim().toLowerCase(); };

  // ── Usuarios ──────────────────────────────────────────────────────────────────────────
  function lista() {
    return Cache.recordar('usuarios:' + Math.floor(Date.now() / 6e5), function () { return Tablas.leer(Config.id('CONFIG_ID'), HOJA); }, 600);
  }
  function olvidarLista() { try { cache().remove('usuarios:' + Math.floor(Date.now() / 6e5)); } catch (e) { /* vence sola */ } }
  /** La fila de ese correo, o una de admin si la lista está vacía en pruebas; null si no tiene acceso. */
  function usuario(correo) {
    if (ABIERTO) { var a = limpio(correo) || SIN_CORREO; return { correo: a, rol: 'banco', nota: a === SIN_CORREO ? 'Cuenta de la empresa' : '', clave: '' }; }
    var L = lista(), c = limpio(correo);
    if (!c) return null;
    if (!L.length) return Config.nombreEntorno() ? { correo: c, rol: 'admin', nota: '', clave: '' } : null;
    return L.filter(function (x) { return limpio(x.correo) === c; })[0] || null;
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
    var p = String(u[COL_CLAVE] || '').split('$');
    return p.length === 4 && p[0] === 'v2' && iguales(pbkdf2(clave, p[2], Number(p[1])), p[3]);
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
    cache().put('sesion_' + token, JSON.stringify(s), Math.min(seg, CACHE_MAX_SEG));   // la caché no guarda más de 6 h; lo demás lo sostiene la copia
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
    cache().put('sesion_' + token, JSON.stringify(c.s), Math.max(1, Math.min(CACHE_MAX_SEG, Math.floor((c.e - Date.now()) / 1000))));
    return c.s;
  }
  /** Quita las copias vencidas, a lo más una vez por hora. */
  function limpiarCopias() {
    try {
      if (cache().get('copias_limpias')) return;
      cache().put('copias_limpias', '1', 3600);
      var todas = props().getProperties(), ahora = Date.now();
      Object.keys(todas).forEach(function (k) {
        if (k.indexOf(PREFIJO_COPIA) !== 0) return;
        var vence = 0;
        try { vence = JSON.parse(todas[k]).e; } catch (e) { /* ilegible: se quita */ }
        if (!(vence > ahora)) props().deleteProperty(k);
      });
    } catch (e) { console.warn('[sesion] no se limpiaron las copias: ' + e.message); }
  }
  function nueva(u, metodo) {
    var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, ''), ahora = Date.now();
    var s = publico(u);
    s.creada = ahora; s.renovada = ahora; s.metodo = metodo;
    guardar(token, s);
    limpiarCopias();
    console.log('[entrada] ' + s.correo + ' por ' + metodo);
    return { token: token, usuario: { correo: s.correo, nombre: s.nombre, rol: s.rol, tieneClave: !!String(u[COL_CLAVE] || '') } };
  }

  /** La sesión de ese token; renueva su vencimiento. Truena si no sirve (la pantalla lo reconoce por «SESION:»). */
  function validar(token) {
    var s = leer(token);
    if (!s || Date.now() - s.creada > DURACION_H * 3600000) { salir(token); throw new Error('SESION: Tu sesión venció. Vuelve a entrar.'); }
    // quien ya no está en la lista sale aunque tenga sesión
    var u = usuario(s.correo);
    if (!u) { salir(token); throw new Error('SESION: Tu cuenta ya no tiene acceso al Reporteador.'); }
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
    if (!correo && !ABIERTO) throw new Error('No se pudo leer tu cuenta de Google. Entra con tu correo y contraseña.');
    var u = usuario(correo);
    if (!u) throw new Error('Tu cuenta (' + limpio(correo) + ') no tiene acceso al Reporteador. Pídelo a Control Interno.');
    return nueva(u, 'google');
  }
  var claveFallos = function (correo) { return 'entrada_fallos_' + limpio(correo); };
  function conClave(correo, clave) {
    var f = Number(cache().get(claveFallos(correo)) || 0);
    if (f >= MAX_FALLOS) throw new Error('Demasiados intentos con este correo. Espera 15 minutos o entra con tu cuenta de Google.');
    var u = usuario(correo);
    // correo desconocido, sin contraseña o contraseña mala: el mismo mensaje
    if (!u || !confirma(u, clave)) {
      cache().put(claveFallos(correo), String(f + 1), SEG_BLOQUEO);
      console.warn('[entrada] contraseña rechazada: ' + limpio(correo));
      throw new Error('Correo o contraseña incorrectos.');
    }
    cache().remove(claveFallos(correo));
    return nueva(u, 'contraseña');
  }

  /** Crear o cambiar la contraseña, ya con sesión. Si ya tenía, pide la actual. */
  function cambiarClave(sesion, actual, nuevaClave) {
    var u = usuario(sesion.correo);
    if (!u || !Tablas.fila(Config.id('CONFIG_ID'), HOJA, 'correo', sesion.correo)) throw new Error('Tu cuenta no está en la lista de usuarios: pide a Control Interno que te agregue.');
    if (String(u[COL_CLAVE] || '') && !confirma(u, actual)) throw new Error('La contraseña actual no es correcta.');
    revisarNueva(nuevaClave, u);
    Tablas.escribir(Config.id('CONFIG_ID'), HOJA, 'correo', sesion.correo, COL_CLAVE, huella(nuevaClave));
    olvidarLista();
    console.log('[entrada] contraseña nueva: ' + sesion.correo);
    return { ok: true };
  }

  return { identidad: identidad, conGoogle: conGoogle, conClave: conClave, validar: validar, salir: salir, cambiarClave: cambiarClave, MINIMO: MINIMO };
})();
