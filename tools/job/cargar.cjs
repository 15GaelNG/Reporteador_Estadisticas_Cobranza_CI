#!/usr/bin/env node
/**
 * Job de carga del Reporteador: Excel de "01. Estadisticas" → artefactos JSON del tablero.
 *
 *   node tools/job/cargar.cjs                 todos los meses desde config.desde (solo los que cambiaron)
 *   node tools/job/cargar.cjs 2026-10         un mes
 *   node tools/job/cargar.cjs --forzar        recalcula aunque la huella no haya cambiado
 *   node tools/job/cargar.cjs --seco          calcula todo pero no sube nada
 *   node tools/job/cargar.cjs 2026-11 --local "<carpeta>"
 *                                             ese mes con los .xlsx de una carpeta local (cuando en Drive vienen como
 *                                             hojas de Google y no hay Excel que bajar); las corridas normales lo conservan
 *
 * Reglas de seguridad:
 *   - "01. Estadisticas" se usa SOLO con el token de lectura (listar y bajar).
 *   - Se escribe SOLO dentro de "Reporteador Estadísticas" (carpeta 30 Oro/cortes); antes de cada
 *     escritura se comprueba que la carpeta destino cuelga de ahí.
 *   - Node nunca escribe FOTO_* (las toma Apps Script) y Apps Script nunca escribe VIVO_, DETALLE_ ni INICIO.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { nucleo, RAIZ } = require('../../test/cargar.cjs');
const { cliente } = require('./google.cjs');
const Fuentes = require('./fuentes.cjs');
const Calcular = require('./calcular.cjs');
const Evidencia = require('./evidencia-erp.cjs');

const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const MESES = { '01': 'Enero', '02': 'Febrero', '03': 'Marzo', '04': 'Abril', '05': 'Mayo', '06': 'Junio', '07': 'Julio', '08': 'Agosto', '09': 'Septiembre', '10': 'Octubre', '11': 'Noviembre', '12': 'Diciembre' };
const args = process.argv.slice(2);
const SECO = args.includes('--seco');
const FORZAR = args.includes('--forzar');
const PEDIDOS = args.filter((a) => /^\d{4}-\d{2}$/.test(a));
const LOCAL = args.includes('--local') ? args[args.indexOf('--local') + 1] : null;
if (LOCAL && (PEDIDOS.length !== 1 || !fs.existsSync(LOCAL))) { console.error('--local va con UN mes y una carpeta que exista'); process.exit(2); }
const DIR_LOGS = path.join(__dirname, 'logs');
const CANDADO = path.join(__dirname, '.candado');

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const md5Archivo = (p) => md5(fs.readFileSync(p));
let bitacora = [];
function log(...x) {
  const linea = new Date().toISOString().slice(11, 19) + ' ' + x.join(' ');
  bitacora.push(linea);
  console.log(linea);
}

/** Una sola instancia a la vez (la tarea programada podría encimarse con una corrida a mano). */
function tomarCandado() {
  if (fs.existsSync(CANDADO)) {
    const { pid, desde } = JSON.parse(fs.readFileSync(CANDADO, 'utf8'));
    const vivo = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
    if (vivo && Date.now() - desde < 30 * 60 * 1000) { log('Ya hay otra carga corriendo (pid ' + pid + '); salgo.'); process.exit(0); }
  }
  fs.writeFileSync(CANDADO, JSON.stringify({ pid: process.pid, desde: Date.now() }));
}
function soltarCandado() { try { fs.unlinkSync(CANDADO); } catch { /* ya no estaba */ } }

/** Huella del código que calcula: si cambia el núcleo o el job, todo se recalcula. */
function huellaCodigo() {
  const archivos = [
    ...fs.readdirSync(path.join(RAIZ, 'src', 'core')).map((n) => path.join(RAIZ, 'src', 'core', n)),
    path.join(__dirname, 'calcular.cjs'), path.join(__dirname, 'fuentes.cjs'), path.join(__dirname, 'evidencia-erp.cjs'),
  ].sort();
  return sha(archivos.map((a) => fs.readFileSync(a, 'utf8')).join('\n'));
}

async function main() {
  const t0 = Date.now();
  tomarCandado();
  const N = nucleo();
  const lectura = cliente('lectura');
  const escritura = SECO ? null : cliente('escritura');
  const errores = [];

  // ── Destino: 30 Oro/cortes, verificado ────────────────────────────────────────────
  const oro = await lectura.info(CONF.sistema.oro, 'id,name,parents');
  const raiz = await lectura.info(oro.parents[0], 'id,name');
  if (raiz.name !== CONF.sistema.nombre_raiz) throw new Error('La carpeta 30 Oro no está dentro de "' + CONF.sistema.nombre_raiz + '" (está en "' + raiz.name + '"); no escribo nada.');
  const enOro = await lectura.hijos(oro.id);
  let carpetaCortes = enOro.find((f) => f.name === CONF.sistema.carpeta_cortes && f.mimeType.endsWith('folder'));
  if (!carpetaCortes && !SECO) carpetaCortes = await escritura.crearCarpeta(CONF.sistema.carpeta_cortes, oro.id);
  const existentes = {};
  if (carpetaCortes) for (const f of await lectura.hijos(carpetaCortes.id)) existentes[f.name] = f;
  const previo = existentes['INICIO.json'] ? JSON.parse(await lectura.bajarTexto(existentes['INICIO.json'].id)) : null;

  async function publicar(nombre, datos, mime) {
    const buf = Buffer.isBuffer(datos) ? datos : Buffer.from(datos, 'utf8');
    // copia local de los artefactos (respaldo y vista previa con datos reales: tools/vista-previa.cjs)
    fs.mkdirSync(CONF.artefactos_local, { recursive: true });
    fs.writeFileSync(path.join(CONF.artefactos_local, nombre), buf);
    const ya = existentes[nombre];
    if (ya && ya.md5Checksum === md5(buf)) return 'igual';
    if (SECO) return 'seco';
    // candado de escritura: el destino tiene que ser la carpeta cortes de 30 Oro
    if (ya && !(ya.parents || []).includes(carpetaCortes.id)) throw new Error(nombre + ' no está en la carpeta cortes; no lo toco.');
    const r = await escritura.subir({ id: ya && ya.id, nombre, padre: carpetaCortes.id, mime, datos: buf });
    existentes[nombre] = { id: r.id, md5Checksum: r.md5Checksum, parents: [carpetaCortes.id], name: nombre };
    return ya ? 'actualizado' : 'creado';
  }

  // ── CONFIG (reglas, etiquetas, ajustes, productos) ────────────────────────────────
  const crudo = await lectura.pestañas(CONF.sistema.config, ['REGLAS', 'ETIQUETAS', 'AJUSTES', 'PRODUCTOS']);
  const huellaBase = sha(huellaCodigo() + JSON.stringify(crudo));

  // ── Meses en el origen: 01. Estadisticas/AAAA/MM. Mes ─────────────────────────────
  const meses = {};
  for (const anio of await lectura.hijos(CONF.origen.carpeta, 'id,name,mimeType')) {
    if (!/^\d{4}$/.test(anio.name) || !anio.mimeType.endsWith('folder')) continue;
    for (const m of await lectura.hijos(anio.id, 'id,name,mimeType')) {
      const mm = /^(\d{2})\./.exec(m.name);
      if (!mm || !m.mimeType.endsWith('folder')) continue;
      const id = anio.name + '-' + mm[1];
      if (id >= CONF.desde || CONF.meses_extra.includes(id)) meses[id] = m;
    }
  }
  const aProcesar = Object.keys(meses).sort().filter((m) => !PEDIDOS.length || PEDIDOS.includes(m));
  log('Meses en origen:', Object.keys(meses).sort().join(', ') || '(ninguno)', '| a revisar:', aProcesar.join(', '));

  const resultado = {}; // mes → { corte, serie }
  const huellas = Object.assign({}, previo && previo.huellas);
  for (const c of (previo && previo.cortes) || []) resultado[c.mes] = { corte: c, serie: (previo.serie || []).find((s) => s.mes === c.mes) || { mes: c.mes, filas: [] } };

  async function calcularMes(mes, archivos, partes, tm, huella) {
    const fuentesErp = Evidencia.fuentesDe(CONF, RAIZ);
    const tablas = Fuentes.juntar(partes);
    if (fuentesErp && tablas.hoja1.length) {
      const ev = Evidencia.construir(tablas.hoja1, mes, fuentesErp);
      tablas.evidenciaErp = ev.porLlave;
      const s = ev.resumen;
      log(mes + ': evidencia ERP · ' + s.polizas + ' pólizas · libro ' + s.libro + ' · Neodata ' + s.neodata + ' · referencia ' + s.referencia + ' · a mano ' + s.revision + ' · fuentes: ' + s.fuentes.join(', '));
    }
    const config = Calcular.configDe(N, crudo, mes);
    const r = Calcular.mes(N, mes, tablas, config, {
      fecha: new Date().toISOString(),
      archivos: archivos.map((f) => ({ id: f.id, nombre: f.name, md5: f.md5Checksum, modificado: f.modifiedTime })),
    });
    const vivo = JSON.stringify(r.vivo);
    const detalle = zlib.gzipSync(JSON.stringify(r.detalle), { level: 9 });
    const e1 = await publicar('VIVO_' + mes + '.json', vivo, 'application/json');
    const e2 = await publicar('DETALLE_' + mes + '.json.gz', detalle, 'application/gzip');
    for (const c of r.vivo.calidad.filter((x) => x.nivel === 'error')) log('   ' + mes + ' calidad ' + c.regla + ' ' + (c.rs || '') + ' ' + (c.detalle || '') + ' esperado ' + c.esperado + ' obtenido ' + c.obtenido + ' dif ' + c.diferencia);
    huellas[mes] = huella || sha(huellaBase + archivos.map((f) => f.name + ':' + f.md5Checksum).sort().join('|'));
    resultado[mes] = { corte: r.vivo.corte, serie: r.serie };
    log(mes + ': neto ' + r.resumen.neto.toLocaleString('es-MX', { minimumFractionDigits: 2 }) + ' · ' + r.resumen.hechos + ' hechos · ' + r.resumen.errores + ' errores de calidad · VIVO ' + (vivo.length / 1024).toFixed(0) + ' KB (' + e1 + ') · DETALLE ' + (detalle.length / 1024).toFixed(0) + ' KB (' + e2 + ') · ' + ((Date.now() - tm) / 1000).toFixed(1) + ' s');
  }

  for (const mes of aProcesar) {
    const tm = Date.now();
    try {
      if (LOCAL) {
        // mes desde una carpeta local: mismos cálculos, la huella sale de los md5 locales
        const locales = fs.readdirSync(LOCAL).filter((n) => !n.startsWith('~') && Fuentes.reconocer(n));
        if (!locales.length) { log(mes + ': la carpeta local no tiene Excel reconocibles.'); continue; }
        const archivosL = locales.map((n) => ({ id: 'local', name: n, md5Checksum: md5Archivo(path.join(LOCAL, n)), modifiedTime: fs.statSync(path.join(LOCAL, n)).mtime.toISOString() }));
        const partesL = archivosL.map((f) => Fuentes.leer(path.join(LOCAL, f.name), f.name, N));
        log(mes + ': ' + locales.length + ' Excel de la carpeta local');
        await calcularMes(mes, archivosL, partesL, tm);
        continue;
      }
      const archivos = (await lectura.hijos(meses[mes].id)).filter((f) => Fuentes.reconocer(f.name));
      if (!archivos.length) { log(mes + ': sin Excel reconocibles; se omite.'); continue; }
      const recientes = archivos.filter((f) => Date.now() - new Date(f.modifiedTime).getTime() < CONF.minutos_estable * 60000);
      if (recientes.length) { log(mes + ': ' + recientes.map((f) => f.name).join(', ') + ' se modificó hace menos de ' + CONF.minutos_estable + ' min; espero a la próxima vuelta.'); continue; }
      const fuentesErp = Evidencia.fuentesDe(CONF, RAIZ);
      const huellaErp = fuentesErp ? Evidencia.huella(fuentesErp, mes) : '';
      const huella = sha(huellaBase + huellaErp + archivos.map((f) => f.name + ':' + f.md5Checksum).sort().join('|'));
      if (!FORZAR && huellas[mes] === huella && existentes['VIVO_' + mes + '.json']) { log(mes + ': sin cambios.'); continue; }

      // copia local por md5: reusa la que ya está (o una semilla), baja solo lo que cambió
      const sub = path.join(mes.slice(0, 4), mes.slice(5) + '. ' + MESES[mes.slice(5)]);
      const partes = [];
      for (const f of archivos) {
        const local = path.join(CONF.copia_local, sub, f.name);
        if (!(fs.existsSync(local) && md5Archivo(local) === f.md5Checksum)) {
          const semilla = CONF.semillas.map((s) => path.join(s, sub, f.name)).find((p) => fs.existsSync(p) && md5Archivo(p) === f.md5Checksum);
          fs.mkdirSync(path.dirname(local), { recursive: true });
          if (semilla) { fs.copyFileSync(semilla, local); log(mes + ': ' + f.name + ' ← copia local'); }
          else { await lectura.bajar(f.id, local); log(mes + ': ' + f.name + ' ← Drive (' + (Number(f.size) / 1e6).toFixed(1) + ' MB)'); }
          if (md5Archivo(local) !== f.md5Checksum) throw new Error(f.name + ': la copia local no coincide con Drive (md5)');
        }
        partes.push(Fuentes.leer(local, f.name, N));
      }
      await calcularMes(mes, archivos, partes, tm, huella);
    } catch (e) {
      errores.push({ mes, error: String(e.message || e) });
      log(mes + ': ERROR ' + (e.message || e));
    }
  }

  // ── INICIO al final: si algo falló antes, el tablero sigue con lo anterior ─────────
  const config = Calcular.configDe(N, crudo, '');
  const lista = Object.keys(resultado).sort().map((m) => ({ vivo: { corte: resultado[m].corte }, serie: resultado[m].serie }));
  const inicio = Calcular.inicio(N, lista, config, { generado: new Date().toISOString(), huellas, errores });
  const cambio = !previo || JSON.stringify(Object.assign({}, previo, { generado: 0 })) !== JSON.stringify(Object.assign({}, inicio, { generado: 0 }));
  const e = cambio ? await publicar('INICIO.json', JSON.stringify(inicio), 'application/json') : 'igual';
  // latido: el tablero sabe que el job sigue vivo aunque no haya habido cambios (solo metadatos)
  if (!SECO && existentes['INICIO.json']) {
    if (!(existentes['INICIO.json'].parents || [carpetaCortes.id]).includes(carpetaCortes.id)) throw new Error('INICIO.json fuera de cortes');
    await escritura.propiedades(existentes['INICIO.json'].id, { latido: new Date().toISOString(), errores: String(errores.length) });
  }
  log('INICIO (' + e + ') · ' + lista.length + ' meses · ' + errores.length + ' errores · total ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s' + (SECO ? ' · SECO: no se subió nada' : ''));
  return errores.length ? 1 : 0;
}

main().then((codigo) => { finalizar(); process.exit(codigo); }, (e) => { log('FALLÓ: ' + (e.stack || e)); finalizar(); process.exit(2); });

function finalizar() {
  soltarCandado();
  try {
    fs.mkdirSync(DIR_LOGS, { recursive: true });
    fs.appendFileSync(path.join(DIR_LOGS, new Date().toISOString().slice(0, 7) + '.log'), bitacora.join('\n') + '\n');
  } catch { /* la bitácora no debe tumbar la carga */ }
}
