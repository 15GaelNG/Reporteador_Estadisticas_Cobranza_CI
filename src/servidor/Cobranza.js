/**
 * Cobranza: los artefactos que deja tools/cobranza (en "30 Oro/cobranza"), tal cual.
 *
 *   COB_INDICE.b64     terrenos con 50%+ pagado, puntualidad (depósito y aplicación) y metadatos
 *   COB_LOTE-NN.b64    mensualidades y depósitos por lote; pedazo = crc32(lote) % N (lo calcula el navegador)
 *   COB_DIF.b64        conciliación sistema de casas ↔ NeoData
 *   COB_MES.b64        Cobranza del mes: cobranza ideal, cartera vencida y lo cobrado por empresa
 *   COB_SINID.b64      pagos sin identificar del ERP con su propuesta (tools/cobranza/sin_identificar.py)
 *   COB_CONCEPTOS.b64  Ingresos: renglones 13 y 17 repartidos por producto y concepto (tools/cobranza/conceptos.py)
 *
 * Son JSON → gzip → base64: viajan comprimidos y el navegador los abre (DecompressionStream).
 * A quien tiene todo se le mandan tal cual. A quien no, se abren y se recortan (por empresa y sin datos personales), con caché.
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

  function archivo(nombre) { var it = carpeta().getFilesByName(nombre); return it.hasNext() ? it.next() : null; }

  /** Texto base64 de un artefacto (null si no existe), con caché por versión del archivo. */
  function b64(nombre) {
    var f = archivo(nombre);
    if (!f) return null;
    return Cache.recordar('c:' + nombre + ':' + f.getLastUpdated().getTime(), function () { return f.getBlob().getDataAsString('US-ASCII'); });
  }

  // ── Recorte (docs/permisos.md): por empresa y sin datos personales. Se abre, se filtra y se vuelve a comprimir. ──
  function abrir(t) { return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(t), 'application/x-gzip')).getDataAsString('UTF-8')); }
  function cerrar(o) { return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(o), 'application/json')).getBytes()); }
  var deEmpresas = function (E, valor) { return String(valor == null ? '' : valor).split(/\s*\/\s*/).some(function (x) { return Recorte.es(E, x); }); };
  var llaveE = function (E) { return E ? Object.keys(E).sort().join(',') || '-' : '*'; };

  /** Sal secreta del seudónimo (en las propiedades del script; nunca sale del servidor). */
  function sal() {
    var p = PropertiesService.getScriptProperties(), s = p.getProperty('SEUDONIMO_SAL');
    if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SEUDONIMO_SAL', s); }
    return s;
  }
  /** Un código fijo en lugar del nombre (HMAC con sal secreta): agrupa igual, no dice quién es ni se adivina con una lista de nombres. */
  function seudonimo(memo, nombre) {
    var n = String(nombre == null ? '' : nombre).trim();
    if (!n) return n;
    if (!memo[n]) memo[n] = 'Cliente ' + Utilities.computeHmacSha256Signature(n, memo['\u0000sal'] || (memo['\u0000sal'] = sal())).slice(0, 5)
      .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
    return memo[n];
  }

  /** Tabla por columnas { cols, datos: { col: [...] } }: solo filas de sus empresas; sin personales si no tiene el permiso. */
  function tabla(x, E, colRs, personales) {
    if (!x || !x.cols || !x.datos) return x;
    var n = x.cols.length ? (x.datos[x.cols[0]] || []).length : 0, quedan = [];
    for (var i = 0; i < n; i++) if (!E || deEmpresas(E, x.datos[colRs] && x.datos[colRs][i])) quedan.push(i);
    var memo = {};
    x.cols.forEach(function (c) {
      var col = x.datos[c] || [];
      var nueva = E ? quedan.map(function (i) { return col[i]; }) : col;
      if (!personales && (c === 'nacimiento' || c === 'edad' || c === 'erp_desc')) nueva = nueva.map(function () { return null; });
      if (!personales && c === 'cliente') nueva = nueva.map(function (v) { return seudonimo(memo, v); });
      x.datos[c] = nueva;
    });
    return x;
  }

  /** El artefacto como lo puede ver quien llama (el de siempre si tiene todo). */
  function para(nombre, acceso, preparar) {
    var E = Recorte.de(acceso), personales = !!acceso.permisos['cobranza.personales'];
    if (!E && personales) return b64(nombre);
    var f = archivo(nombre);
    if (!f) return null;
    return Cache.recordar('cv:' + nombre + ':' + f.getLastUpdated().getTime() + ':' + llaveE(E) + ':' + (personales ? 1 : 0), function () {
      var x = abrir(b64(nombre));
      x = preparar(x, E, personales);
      if (x && x.meta) x.meta.recortado = { empresas: E ? Object.keys(E) : '*', personales: personales };
      return cerrar(x);
    });
  }

  /** lote → empresa, del índice (para recortar los pedazos de fichas). */
  function empresaDeLote() {
    var f = archivo('COB_INDICE.b64');
    if (!f) return {};
    return Cache.recordar('cl:' + f.getLastUpdated().getTime(), function () {
      var x = abrir(b64('COB_INDICE.b64')), L = x.datos.lote || [], R = x.datos.empresa || [], m = {};
      for (var i = 0; i < L.length; i++) m[L[i]] = R[i];
      return m;
    });
  }
  function pedazo(nombre, acceso) {
    var E = Recorte.de(acceso);
    if (!E) return b64(nombre);
    var f = archivo(nombre);
    if (!f) return null;
    return Cache.recordar('cv:' + nombre + ':' + f.getLastUpdated().getTime() + ':' + llaveE(E), function () {
      var x = abrir(b64(nombre)), m = empresaDeLote(), lotes = {};
      Object.keys(x.lotes || {}).forEach(function (k) { if (deEmpresas(E, m[k])) lotes[k] = x.lotes[k]; });
      x.lotes = lotes;
      return cerrar(x);
    });
  }

  return { b64: b64, para: para, tabla: tabla, pedazo: pedazo };
})();

/** Índice de Cobranza (base64 de JSON en gzip). */
function apiCobranza() {
  var a = acceso_();
  var t = Cobranza.para('COB_INDICE.b64', a, function (x, E, p) {
    x = Cobranza.tabla(x, E, 'empresa', p);
    if (E) { x.referencia = null; if (x.meta) x.meta.universo = null; }   // agregados de todas las empresas
    return x;
  });
  if (!t) throw new Error('Todavía no hay datos de Cobranza: corre tools/cobranza (cargar.py y subir.cjs).');
  return t;
}

/** Un pedazo de fichas por lote (n = crc32(lote) % pedazos, lo calcula el navegador). */
function apiCobranzaPedazo(n) {
  var a = acceso_(), i = Number(n);
  if (!(i >= 0 && i < 1000) || Math.floor(i) !== i) throw new Error('Pedazo inválido');
  return Cobranza.pedazo('COB_LOTE-' + (i < 10 ? '0' : '') + i + '.b64', a) || '';
}

/** Cobranza del mes (Análisis de Cobranza): sumas por empresa; con recorte solo quedan sus empresas. */
function apiCobranzaMes() {
  var a = acceso_();
  var t = Cobranza.para('COB_MES.b64', a, function (x, E) {
    if (!E) return x;
    (x.meses || []).forEach(function (m) {
      m.empresas = m.empresas.filter(function (e) { return Recorte.es(E, e); });
      ['ideal', 'vencida', 'cobrado', 'cdti'].forEach(function (k) {
        var o = {};
        m.empresas.forEach(function (e) { if (m[k] && m[k][e] != null) o[e] = m[k][e]; });
        m[k] = o;
      });
      Object.keys(m.diaCorte || {}).forEach(function (d) {
        var o = {};
        m.empresas.forEach(function (e) { o[e] = m.diaCorte[d][e]; });
        m.diaCorte[d] = o;
      });
      m.notas = [];
    });
    // los totales que CI publicó sin libro son de todas las empresas: con recorte no van
    if (x.meta) x.meta.publicados = {};
    return x;
  });
  if (!t) throw new Error('Todavía no hay datos de Cobranza del mes: falta armar COB_MES y subirlo.');
  return t;
}

/** Pagos sin identificar (no aplicados / no especificados del ERP) con la propuesta de a quién aplicarlos. */
function apiCobranzaSinId() {
  var a = acceso_();
  var t = Cobranza.para('COB_SINID.b64', a, function (x, E, p) {
    x = Cobranza.tabla(x, E, 'empresa', p);
    if (E && x.meta) x.meta.resumen = null;
    return x;
  });
  if (!t) throw new Error('Todavía no hay propuestas de pagos sin identificar: corre tools/cobranza/sin_identificar.py y subir.cjs.');
  return t;
}

/** Ingresos · producto → concepto: los no aplicados / no especificados repartidos en su concepto ('' si aún no hay). */
function apiConceptos() {
  var a = acceso_();
  try {
    return Cobranza.para('COB_CONCEPTOS.b64', a, function (x, E) {
      x = Cobranza.tabla(x, E, 'rs', true);
      if (E && x.meta && x.meta.diferencias) x.meta.diferencias = x.meta.diferencias.filter(function (d) { return Recorte.es(E, d.rs); });
      if (E && x.meta && !Recorte.es(E, 'GPH')) x.meta.tiposGph = [];
      return x;
    }) || '';
  } catch (e) { return ''; }
}

/** Conciliación sistema de casas ↔ NeoData. */
function apiCobranzaDif() {
  // no trae empresa: solo para quien tiene todas
  if (Recorte.de(acceso_())) throw new Error('La conciliación es de todas las empresas: no está disponible con tu alcance.');
  return Cobranza.b64('COB_DIF.b64') || '';
}
