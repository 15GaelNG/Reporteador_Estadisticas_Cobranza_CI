/**
 * Dónde vive todo. Los IDs van en las propiedades del script (Configuración del proyecto ›
 * Propiedades del script); se conservan de la instalación original:
 *
 *   MODELO_ID   libro MODELO (en "30 Oro"; junto a él está la carpeta "cortes")
 *   CONFIG_ID   libro CONFIG (reglas, etiquetas, ajustes, usuarios) — lo edita Control Interno
 *   CORTES_ID   carpeta "30 Oro/cortes" (se busca sola la primera vez y se guarda)
 *
 * Desde la versión 2 los datos los calcula el job local (tools/job/cargar.cjs) y los deja como
 * JSON en "cortes": INICIO.json, VIVO_AAAA-MM.json y DETALLE_AAAA-MM.json.gz. Apps Script solo
 * los lee y escribe las fotos (FOTO_…). Nunca toca carpetas de Administración.
 */
var Config = (function () {
  var ZONA = 'America/Mexico_City';
  var ESQUEMAS = [2]; // versiones de artefactos que esta pantalla sabe leer

  function props() { return PropertiesService.getScriptProperties(); }

  function id(clave) {
    var v = props().getProperty(clave);
    if (!v) throw new Error('Falta ' + clave + ' en las propiedades del script.');
    return v;
  }

  /** Carpeta de artefactos: 30 Oro/cortes (la crea el job). */
  function carpetaCortes() {
    var guardado = props().getProperty('CORTES_ID');
    if (guardado) return DriveApp.getFolderById(guardado);
    var padres = DriveApp.getFileById(id('MODELO_ID')).getParents();
    while (padres.hasNext()) {
      var it = padres.next().getFoldersByName('cortes');
      if (it.hasNext()) { var c = it.next(); props().setProperty('CORTES_ID', c.getId()); return c; }
    }
    throw new Error('Todavía no hay datos: falta la carpeta "30 Oro/cortes" (la crea la carga, tools/job/cargar.cjs).');
  }

  return { ZONA: ZONA, ESQUEMAS: ESQUEMAS, id: id, carpetaCortes: carpetaCortes };
})();
