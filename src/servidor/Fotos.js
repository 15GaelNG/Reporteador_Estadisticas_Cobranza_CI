/**
 * Fotos: copia congelada del vivo de un mes. Nunca se modifica ni se borra.
 *   FOTO_<mes>_<aaaammdd-hhmm>.json          el corte, con tipo 'foto', quién y cuándo
 *   FOTO_<mes>_<aaaammdd-hhmm>.detalle.json.gz  el detalle del momento (así el clic en una celda
 *                                             de una foto muestra lo que había entonces)
 * La descripción del .json lleva el resumen (id, mes, fecha, por, nota, neto, bancos) para listar
 * las fotos sin abrirlas.
 */
var Fotos = (function () {
  function tomar(mes, nota, usuario) {
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      var vivo = Artefactos.archivo('VIVO_' + mes + '.json');
      if (!vivo) throw new Error('El mes ' + mes + ' no tiene datos para fotografiar.');
      var ahora = new Date();
      var id = 'FOTO_' + mes + '_' + Utilities.formatDate(ahora, Config.ZONA, 'yyyyMMdd-HHmm');
      if (Artefactos.archivo(id + '.json')) throw new Error('Ya hay una foto de este minuto.');
      var c = JSON.parse(vivo.getBlob().getDataAsString('UTF-8'));
      c.corte = Object.assign({}, c.corte, { id: id, tipo: 'foto', fecha: ahora.toISOString(), por: usuario || '', nota: nota || '', de: c.corte.id, datosAl: c.corte.fecha });
      c.calidad = (c.calidad || []).map(function (h) { return Object.assign({}, h, { id_corte: id }); });
      var carpeta = Config.carpetaCortes();
      var f = carpeta.createFile(id + '.json', JSON.stringify(c), 'application/json');
      var resumen = {}; ['id', 'mes', 'tipo', 'fecha', 'por', 'nota', 'neto', 'bancos', 'datosAl'].forEach(function (k) { resumen[k] = c.corte[k]; });
      f.setDescription(JSON.stringify(resumen));
      var det = Artefactos.archivo('DETALLE_' + mes + '.json.gz');
      if (det) det.makeCopy(id + '.detalle.json.gz', carpeta);
      PropertiesService.getScriptProperties().setProperty('FOTOS_VER', String(Date.now()));
      return id;
    } finally { lock.releaseLock(); }
  }

  return { tomar: tomar };
})();
