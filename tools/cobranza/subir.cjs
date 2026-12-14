/**
 * Sube los COB_*.b64 (los arma tools/cobranza/cargar.py) a "Reporteador Estadísticas/30 Oro/cobranza".
 * Mismo candado que el job de Ingresos: solo escribe si 30 Oro está dentro de "Reporteador Estadísticas",
 * y solo toca archivos que ya están en la carpeta cobranza. Lo que no cambió (mismo md5) no se sube.
 *
 *   node tools/cobranza/subir.cjs [--seco]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cliente } = require('../job/google.cjs');

const JOB = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'job', 'config.json'), 'utf8'));
const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const SECO = process.argv.includes('--seco');
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

(async () => {
  const lectura = cliente('lectura');
  const oro = await lectura.info(JOB.sistema.oro, 'id,name,parents');
  const raiz = await lectura.info(oro.parents[0], 'id,name');
  if (raiz.name !== JOB.sistema.nombre_raiz) throw new Error('30 Oro no está dentro de "' + JOB.sistema.nombre_raiz + '"; no escribo nada.');
  const escritura = SECO ? null : cliente('escritura');
  let carpeta = (await lectura.hijos(oro.id)).find((f) => f.name === CONF.drive_carpeta && f.mimeType.endsWith('folder'));
  if (!carpeta && !SECO) carpeta = await escritura.crearCarpeta(CONF.drive_carpeta, oro.id);
  const existentes = {};
  if (carpeta) for (const f of await lectura.hijos(carpeta.id)) existentes[f.name] = f;

  const locales = fs.readdirSync(CONF.salida).filter((n) => /^COB_.*\.b64$/.test(n)).sort();
  if (!locales.some((n) => n === 'COB_INDICE.b64')) throw new Error('No hay COB_INDICE.b64 en ' + CONF.salida + ': corre cargar.py');
  const cuenta = { igual: 0, creado: 0, actualizado: 0, seco: 0, borrado: 0 };
  // el índice va al final: la pantalla no ve un índice nuevo con pedazos viejos
  for (const nombre of locales.filter((n) => n !== 'COB_INDICE.b64').concat('COB_INDICE.b64')) {
    const buf = fs.readFileSync(path.join(CONF.salida, nombre));
    const ya = existentes[nombre];
    if (ya && ya.md5Checksum === md5(buf)) { cuenta.igual++; continue; }
    if (SECO) { cuenta.seco++; continue; }
    if (ya && !(ya.parents || []).includes(carpeta.id)) throw new Error(nombre + ' no está en la carpeta cobranza; no lo toco.');
    await escritura.subir({ id: ya && ya.id, nombre, padre: carpeta.id, mime: 'text/plain', datos: buf });
    cuenta[ya ? 'actualizado' : 'creado']++;
  }
  console.log('cobranza: ' + JSON.stringify(cuenta));
})().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
