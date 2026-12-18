#!/usr/bin/env node
/**
 * Copia con fecha de los libros de bancos de Administración (SOLO LECTURA: listar y exportar, token de lectura).
 *
 *   node tools/bancos/bajar-libros.cjs [AAAA]      (por omisión, el año en curso)
 *
 * Baja «BANCOS ADMINISTRACION/<razón>/<año>» y también «DOLARES», que no separa por año: ahí se toma el año del nombre.
 * Cada corrida queda en <bancos.libros>/<AAAA-MM-DD>/ con su indice.json. Los libros cambian después del cierre, así que
 * una copia nunca se pisa con otra fecha; si un libro no cambió desde la copia anterior, se reutiliza sin volver a bajarlo.
 */
const fs = require('fs');
const path = require('path');
const { cliente } = require('../job/google.cjs');

const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'job', 'config.json'), 'utf8'));
const CARPETA = 'application/vnd.google-apps.folder';
const HOJA = 'application/vnd.google-apps.spreadsheet';
const anio = process.argv.slice(2).find((a) => /^\d{4}$/.test(a)) || String(new Date().getFullYear());
const limpio = (n) => n.trim().replace(/[\\/:*?"<>|]/g, '_');

/** Última copia anterior a `hoy`: { id → { archivo, modificado } } */
function copiaAnterior(raiz, hoy) {
  const dias = fs.existsSync(raiz) ? fs.readdirSync(raiz).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= hoy).sort().reverse() : [];
  for (const d of dias) {
    const p = path.join(raiz, d, 'indice.json');
    if (fs.existsSync(p)) return Object.fromEntries(JSON.parse(fs.readFileSync(p, 'utf8')).libros.map((l) => [l.id, l]));
  }
  return {};
}

async function listar(G) {
  const libros = [];
  for (const r of await G.hijos(CONF.apoyo_erp.bancos_folder_id, 'id,name,mimeType')) {
    if (r.mimeType !== CARPETA) continue;
    const campos = 'id,name,mimeType,modifiedTime,shortcutDetails';
    if (/^D[OÓ]LARES$/i.test(r.name.trim())) {
      for (const l of await G.hijos(r.id, campos)) if (l.mimeType !== CARPETA && l.name.includes(anio)) libros.push(Object.assign({ razon: 'DOLARES' }, l));
      continue;
    }
    for (const a of await G.hijos(r.id, 'id,name,mimeType')) {
      if (a.mimeType !== CARPETA || !a.name.includes(anio)) continue;
      for (const l of await G.hijos(a.id, campos)) if (l.mimeType !== CARPETA) libros.push(Object.assign({ razon: r.name.trim() }, l));
    }
  }
  return libros.filter((l) => !/^Copia de/i.test(l.name));
}

async function main() {
  const G = cliente('lectura');
  const raiz = CONF.bancos.libros;
  const ahora = new Date();
  const hoy = ahora.getFullYear() + '-' + String(ahora.getMonth() + 1).padStart(2, '0') + '-' + String(ahora.getDate()).padStart(2, '0');
  const antes = copiaAnterior(raiz, hoy);
  const cola = await listar(G), hechos = [], fallas = [];
  let reutilizados = 0;
  console.log('libros', anio + ':', cola.length, '(DOLARES:', cola.filter((l) => l.razon === 'DOLARES').length + ')');
  async function obrero() {
    while (cola.length) {
      const l = cola.shift();
      try {
        let id = l.id, mime = l.mimeType, modificado = l.modifiedTime;
        if (mime.endsWith('.shortcut')) {
          id = l.shortcutDetails.targetId; mime = l.shortcutDetails.targetMimeType;
          modificado = (await G.info(id, 'modifiedTime')).modifiedTime;
        }
        const archivo = path.join(raiz, hoy, l.razon, limpio(l.name) + '.xlsx');
        const previo = antes[id];
        if (previo && previo.modificado === modificado && fs.existsSync(previo.archivo)) {
          if (previo.archivo !== archivo) { fs.mkdirSync(path.dirname(archivo), { recursive: true }); fs.copyFileSync(previo.archivo, archivo); }
          reutilizados++;
        } else if (mime === HOJA) await G.exportarLibro(id, archivo);
        else await G.bajar(id, archivo);
        hechos.push({ razon: l.razon, nombre: l.name.trim(), id, modificado, archivo });
      } catch (e) { fallas.push({ razon: l.razon, nombre: l.name, error: String(e.message || e).slice(0, 200) }); }
    }
  }
  await Promise.all([obrero(), obrero(), obrero()]);
  hechos.sort((a, b) => (a.razon + a.nombre).localeCompare(b.razon + b.nombre));
  fs.mkdirSync(path.join(raiz, hoy), { recursive: true });
  fs.writeFileSync(path.join(raiz, hoy, 'indice.json'), JSON.stringify({ bajado: ahora.toISOString(), anio, libros: hechos, fallas }, null, 1));
  console.log('listos', hechos.length, '· sin cambios', reutilizados, '· fallas', fallas.length, '→', path.join(raiz, hoy));
  fallas.forEach((f) => console.log('  FALLÓ', f.razon, f.nombre, f.error));
  return fallas.length ? 1 : 0;
}

main().then((c) => process.exit(c), (e) => { console.error(String(e.message || e)); process.exit(2); });
