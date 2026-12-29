/**
 * Cuadre de la póliza IC con Contabilidad: el artefacto que deja tools/cuadre-ic/calcular.cjs en «30 Oro/cortes».
 *   CUADRE_IC_AAAA-MM.json  por empresa, las cuentas de Contabilidad (agrupadas si comparten cuenta del ERP o del COMER)
 *                           con su IC, cada razón que la explica y la diferencia, con su causa. Sin nombres ni folios.
 * Aquí no se calcula nada (docs/cuadre-ic.md).
 */
function apiCuadreIc(mes) {
  exigirAcceso_();
  var lista = [], it = Config.carpetaCortes().searchFiles("title contains 'CUADRE_IC_' and trashed = false");
  while (it.hasNext()) { var m = /^CUADRE_IC_(\d{4}-\d{2})\.json$/.exec(it.next().getName()); if (m) lista.push(m[1]); }
  lista.sort();
  if (!lista.length) return null;
  var elegido = lista.indexOf(String(mes || '')) >= 0 ? String(mes) : lista[lista.length - 1];
  var datos = Artefactos.json('CUADRE_IC_' + elegido + '.json');
  // quien no tiene todas las empresas solo recibe las suyas
  var E = Recorte.de(acceso_());
  if (E && datos) {
    datos = JSON.parse(JSON.stringify(datos));   // copia: el objeto puede venir de la caché
    datos.empresas = (datos.empresas || []).filter(function (e) { return Recorte.es(E, e.rs); });
  }
  return { meses: lista, datos: datos };
}
