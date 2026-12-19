/**
 * Mantenimiento (se corre desde el editor de Apps Script).
 *
 *   quitarActivadores()   borra los activadores de la versión 1 (cola cada 15 min). Correr UNA vez
 *                         al pasar a la versión 2: la carga ya la hace el job local.
 *   revisarInstalacion()  dice si están las propiedades y si ya hay datos del job.
 */
function quitarActivadores() {
  exigirAcceso_();
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); n++; });
  ['COLA_TRABAJANDO', 'COLA_SEGUIR'].forEach(function (k) { PropertiesService.getScriptProperties().deleteProperty(k); });
  return registrar_('Listo: ' + n + ' activadores borrados. La carga ahora la hace tools/job/cargar.cjs.');
}

function revisarInstalacion() {
  exigirAcceso_();
  var p = PropertiesService.getScriptProperties();
  var faltan = ['MODELO_ID', 'CONFIG_ID'].filter(function (k) { return !p.getProperty(k); });
  var datos;
  try { var i = Artefactos.inicio(); datos = 'Datos: ' + i.cortes.length + ' meses, generados ' + i.generado; } catch (e) { datos = 'Datos: ' + e.message; }
  return registrar_([faltan.length ? 'Faltan propiedades: ' + faltan.join(', ') : 'Propiedades: OK', datos].join(' · '));
}

/** El editor no muestra lo que devuelve una función: se escribe también en el registro de ejecución. */
function registrar_(texto) {
  console.log(texto);
  return texto;
}
