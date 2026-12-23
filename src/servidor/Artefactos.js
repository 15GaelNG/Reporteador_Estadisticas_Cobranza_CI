/**
 * Los artefactos que dejó el job en "30 Oro/cortes" (y las fotos), con caché.
 *
 *   INICIO.json               catálogos, cortes vivos, serie, huellas y errores del job
 *   VIVO_AAAA-MM.json         un corte en vivo completo (lo que pinta el tablero)
 *   DETALLE_AAAA-MM.json.gz   movimientos por celda (rs|producto|renglón), los más grandes
 *   FOTO_<mes>_<fecha>.json   foto congelada (la escribe Fotos); su descripción lleva el resumen
 *
 * La llave de caché lleva la fecha de modificación del archivo: si el job lo reemplaza, la caché
 * vieja deja de usarse sola (sin invalidar a mano).
 */
var Cache = (function () {
  var TROZO = 90000; // CacheService admite 100 KB por llave

  function leer(k) {
    var c = CacheService.getScriptCache();
    var n = c.get(k + ':n');
    if (!n) return null;
    var llaves = [];
    for (var i = 0; i < Number(n); i++) llaves.push(k + ':' + i);
    var partes = c.getAll(llaves), txt = '';
    for (var j = 0; j < llaves.length; j++) {
      if (partes[llaves[j]] == null) return null;
      txt += partes[llaves[j]];
    }
    return txt;
  }

  function guardar(k, txt, segundos) {
    var mapa = {}, cuantos = Math.ceil(txt.length / TROZO) || 1;
    for (var j = 0; j < cuantos; j++) mapa[k + ':' + j] = txt.slice(j * TROZO, (j + 1) * TROZO);
    mapa[k + ':n'] = String(cuantos);
    try { CacheService.getScriptCache().putAll(mapa, segundos || 21600); } catch (e) { /* demasiado grande: se sirve sin guardar */ }
  }

  /** Llaves largas (llevan texto que manda la pantalla) se resumen: CacheService no admite más de 250 caracteres. */
  function llaveSegura(k) {
    k = String(k);
    return k.length <= 180 ? k : 'h:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, k, Utilities.Charset.UTF_8));
  }
  /** JSON con caché: armar() solo corre si no estaba. */
  function recordar(llave, armar, segundos) {
    llave = llaveSegura(llave);
    var txt = leer(llave);
    if (txt) return JSON.parse(txt);
    var valor = armar();
    guardar(llave, JSON.stringify(valor), segundos);
    return valor;
  }

  /** Borra una entrada (basta con su contador de trozos). */
  function olvidar(llave) { try { CacheService.getScriptCache().remove(llaveSegura(llave) + ':n'); } catch (e) { /* vence sola */ } }

  return { recordar: recordar, olvidar: olvidar };
})();

var Artefactos = (function () {
  function archivo(nombre) {
    var it = Config.carpetaCortes().getFilesByName(nombre);
    return it.hasNext() ? it.next() : null;
  }

  function texto(f) {
    var blob = f.getBlob();
    if (/\.gz$/.test(f.getName())) return Utilities.ungzip(blob.setContentType('application/x-gzip')).getDataAsString('UTF-8');
    return blob.getDataAsString('UTF-8');
  }

  /** Un artefacto JSON (o null si no existe), con caché por versión del archivo. */
  function json(nombre) {
    var f = archivo(nombre);
    if (!f) return null;
    return Cache.recordar('a:' + nombre + ':' + f.getLastUpdated().getTime(), function () { return JSON.parse(texto(f)); });
  }

  function inicio() {
    var i = json('INICIO.json');
    if (!i) throw new Error('Todavía no hay datos: corre la carga (tools/job/cargar.cjs).');
    if (Config.ESQUEMAS.indexOf(i.esquema) < 0) throw new Error('Los datos son de una versión (' + i.esquema + ') que esta pantalla no conoce: actualiza el Reporteador.');
    var f = archivo('INICIO.json');
    var p = Drive.Files.get(f.getId(), { fields: 'appProperties' }).appProperties || {};
    i.job = { generado: i.generado, latido: p.latido || i.generado, errores: i.errores || [] };
    return i;
  }

  /** Resúmenes de las fotos (van en la descripción de cada FOTO_…json). */
  function fotos() {
    var ver = PropertiesService.getScriptProperties().getProperty('FOTOS_VER') || '0';
    // 5 minutos: una foto que se borra en Drive deja de salir en la lista sin esperar a que caduque la caché
    return Cache.recordar('fotos:v2:' + ver, function () {
      var out = [];
      var it = Config.carpetaCortes().searchFiles("title contains 'FOTO_' and trashed = false");
      while (it.hasNext()) {
        var f = it.next();
        if (!/^FOTO_.*\.json$/.test(f.getName())) continue;
        try { out.push(JSON.parse(f.getDescription() || '{}')); } catch (e) { /* foto sin resumen: se omite */ }
      }
      return out.filter(function (c) { return c && c.id; });
    }, 300);
  }

  function corte(id) {
    var c = json(id + '.json');
    if (!c) throw new Error('No existe el corte ' + id);
    return c;
  }

  /** Un grupo del detalle de un corte (vivo: DETALLE_mes; foto: su propia copia). */
  function detalle(idCorte, llave) {
    var nombre = /^FOTO_/.test(idCorte) ? idCorte + '.detalle.json.gz' : 'DETALLE_' + idCorte.replace(/^VIVO_/, '') + '.json.gz';
    var f = archivo(nombre);
    if (!f) return { filas: [], total: 0, sinDetalle: true };
    return Cache.recordar('d:' + nombre + ':' + f.getLastUpdated().getTime() + ':' + llave, function () {
      var d = JSON.parse(texto(f));
      return d.grupos[llave] || { filas: [], total: 0 };
    });
  }

  return { archivo: archivo, json: json, inicio: inicio, fotos: fotos, corte: corte, detalle: detalle };
})();
