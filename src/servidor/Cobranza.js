/**
 * Cobranza: los artefactos que deja tools/cobranza (en "30 Oro/cobranza"), tal cual.
 *
 *   COB_INDICE.b64     terrenos con 50%+ pagado, puntualidad (depósito y aplicación) y metadatos
 *   COB_LOTE-NN.b64    mensualidades y depósitos por lote; pedazo = crc32(lote) % N (lo calcula el navegador)
 *   COB_DIF.b64        conciliación sistema de casas ↔ NeoData
 *   COB_SINID.b64      pagos sin identificar del ERP con su propuesta (tools/cobranza/sin_identificar.py)
 *   COB_CONCEPTOS.b64  Ingresos: renglones 13 y 17 repartidos por producto y concepto (tools/cobranza/conceptos.py)
 *
 * Son JSON → gzip → base64: viajan comprimidos y el navegador los abre (DecompressionStream).
 * Aquí no se abren ni se recalcula nada; solo se valida el acceso y se cachean.
 */
var Cobranza = (function () {
  function carpeta() {
    var p = PropertiesService.getScriptProperties();
    var guardado = Config.prop('COBRANZA_ID');
    if (guardado) return DriveApp.getFolderById(guardado);
    var padres = Config.carpetaCortes().getParents();
    while (padres.hasNext()) {
      var it = padres.next().getFoldersByName('cobranza');
      if (it.hasNext()) { var c = it.next(); p.setProperty('COBRANZA_ID', c.getId()); return c; }
    }
    throw new Error('Todavía no hay datos de Cobranza: falta la carpeta "30 Oro/cobranza" (la crea tools/cobranza/subir.cjs).');
  }

  /** Texto base64 de un artefacto (null si no existe), con caché por versión del archivo. */
  function b64(nombre) {
    var it = carpeta().getFilesByName(nombre);
    if (!it.hasNext()) return null;
    var f = it.next();
    return Cache.recordar('c:' + nombre + ':' + f.getLastUpdated().getTime(), function () { return f.getBlob().getDataAsString('US-ASCII'); });
  }

  return { b64: b64 };
})();

/** Índice de Cobranza (base64 de JSON en gzip). */
function apiCobranza() {
  exigirAcceso_();
  var t = Cobranza.b64('COB_INDICE.b64');
  if (!t) throw new Error('Todavía no hay datos de Cobranza: corre tools/cobranza (cargar.py y subir.cjs).');
  return t;
}

/** Un pedazo de fichas por lote (n = crc32(lote) % pedazos, lo calcula el navegador). */
function apiCobranzaPedazo(n) {
  exigirAcceso_();
  var i = Number(n);
  if (!(i >= 0 && i < 1000) || Math.floor(i) !== i) throw new Error('Pedazo inválido');
  return Cobranza.b64('COB_LOTE-' + (i < 10 ? '0' : '') + i + '.b64') || '';
}

/** Pagos sin identificar (no aplicados / no especificados del ERP) con la propuesta de a quién aplicarlos. */
function apiCobranzaSinId() {
  exigirAcceso_();
  var t = Cobranza.b64('COB_SINID.b64');
  if (!t) throw new Error('Todavía no hay propuestas de pagos sin identificar: corre tools/cobranza/sin_identificar.py y subir.cjs.');
  return t;
}

/** Ingresos · producto → concepto: los no aplicados / no especificados repartidos en su concepto ('' si aún no hay). */
/** Ingresos por cuenta contra REPORTES del INFORME del mes (COB_CUENTAS, lo arma una herramienta local). */
function apiCuentas() {
  exigirAcceso_();
  try { return Cobranza.b64('COB_CUENTAS.b64') || ''; } catch (e) { return ''; }
}

function apiConceptos() {
  exigirAcceso_();
  try { return Cobranza.b64('COB_CONCEPTOS.b64') || ''; } catch (e) { return ''; }
}

/** Conciliación sistema de casas ↔ NeoData. */
function apiCobranzaDif() {
  exigirAcceso_();
  return Cobranza.b64('COB_DIF.b64') || '';
}
