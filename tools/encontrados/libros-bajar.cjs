// SOLO LECTURA (GET/export). Baja copia .xlsx de los libros 2026 a reporteador-datos/bancos/2026.
const fs = require('fs'), path = require('path');
const { cliente } = require('C:/Users/Ciudad Maderas/reporteador/tools/job/google.cjs');
const G = cliente('lectura');
const DEST = 'C:/Users/Ciudad Maderas/reporteador-datos/bancos/2026';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const libros = require(path.join(__dirname, 'libros-2026.json')).filter((l) => !/^Copia de/i.test(l.name));
(async () => {
  // tokens: reutiliza el renovador del cliente vía una petición barata
  const { execSync } = require('child_process');
  const cola = libros.slice(); const hechos = []; const fallas = [];
  async function obrero() {
    while (cola.length) {
      const l = cola.shift();
      let id = l.id, mime = l.mimeType;
      try {
        if (mime.endsWith('.shortcut')) { const t = await G.info(id, 'shortcutDetails'); id = t.shortcutDetails.targetId; mime = t.shortcutDetails.targetMimeType; }
        const destino = path.join(DEST, l.razon, l.name.trim().replace(/[\\/:*?"<>|]/g, '_') + '.xlsx');
        if (mime === "application/vnd.google-apps.spreadsheet") await G.exportar(id, destino);
        else await G.bajar(id, destino);
        hechos.push({ razon: l.razon, nombre: l.name.trim(), id, archivo: destino, modificado: l.modifiedTime });
        process.stdout.write('.');
      } catch (e) { fallas.push({ nombre: l.name, error: String(e).slice(0, 200) }); process.stdout.write('x'); }
    }
  }
  async function exportar(id, destino) {
    // export de Drive v3 (permitido con drive.readonly)
    const url = `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(XLSX)}`;
    const r = await G._pedir(url);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino + '.part', Buffer.from(await r.arrayBuffer()));
    fs.renameSync(destino + '.part', destino);
  }
  await Promise.all([obrero(), obrero(), obrero()]);
  fs.writeFileSync(path.join(DEST, 'indice.json'), JSON.stringify({ bajado: new Date().toISOString(), hechos, fallas }, null, 1));
  console.log('\nbajados', hechos.length, 'fallas', fallas.length); fallas.forEach((f) => console.log(' ', f.nombre, f.error));
})().catch((e) => { console.error(String(e)); process.exit(1); });
