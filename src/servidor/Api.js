/**
 * Lo que la pantalla pide con google.script.run. Todo ya viene calculado por el job local:
 * aquí solo se valida el acceso, se leen los JSON (con caché) y se toman fotos.
 *
 * El arranque no espera ninguna llamada: doGet incrusta en la página el inicio y los dos cortes
 * más probables (el vivo más reciente y su mes anterior). Ver Code.js › arranque_.
 */
function exigirAcceso_() {
  var correo = Session.getActiveUser().getEmail();
  var lista = Cache.recordar('usuarios:' + Math.floor(Date.now() / 6e5), function () { return Tablas.leer(Config.id('CONFIG_ID'), 'USUARIOS'); }, 600);
  // sin lista: en pruebas entra todo el dominio; en producción nadie (si la pestaña se borra o se vacía, no se abre sola)
  if (!lista.length && Config.nombreEntorno()) return { correo: correo, rol: 'admin' };
  var u = lista.filter(function (x) { return String(x.correo).trim().toLowerCase() === String(correo).toLowerCase(); })[0];
  if (!u) throw new Error('Tu cuenta (' + (correo || 'sin correo') + ') no tiene acceso al Reporteador. Pídelo a Control Interno.');
  return { correo: correo, rol: String(u.rol || 'consulta').toLowerCase() };
}

/** Catálogos, cortes (vivos del job + fotos), serie y estado del job. */
function apiInicio() {
  var u = exigirAcceso_();
  var i = Artefactos.inicio();
  var cortes = i.cortes.concat(Artefactos.fotos()).sort(function (a, b) { return (b.mes + b.fecha).localeCompare(a.mes + a.fecha); });
  return {
    esquema: i.esquema, renglones: i.renglones, bloques: i.bloques, productos: i.productos,
    cortes: cortes, serie: i.serie, job: i.job, usuario: u, entorno: Config.nombreEntorno(),
  };
}

/** Un corte completo: hechos (compactos), calidad, bancos y oficial. */
function apiCorte(idCorte) {
  exigirAcceso_();
  return Artefactos.corte(String(idCorte));
}

/** Movimientos de una celda: filtro = { corte, mes, rs, producto, renglon }. */
function apiDetalle(filtro) {
  exigirAcceso_();
  var f = filtro || {};
  var corte = String(f.corte || ('VIVO_' + f.mes));
  return Artefactos.detalle(corte, (f.rs || 'TODAS') + '|' + (f.producto || 'TODOS') + '|' + f.renglon);
}

/** Congela el vivo de un mes. */
function apiTomarFoto(mes, nota) {
  var u = exigirAcceso_();
  return Fotos.tomar(String(mes), String(nota || '').slice(0, 300), u.correo);
}
