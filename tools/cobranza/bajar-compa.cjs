/**
 * SOLO LECTURA: copia local de la carpeta de datos del sistema de casas (los .b64 del compañero).
 * Baja únicamente los archivos cuyo md5 cambió. Nunca escribe en esa carpeta.
 *
 *   node tools/cobranza/bajar-compa.cjs
 *
 * Config: tools/cobranza/config.json › compa.carpeta (id de Drive) y compa.local (carpeta local).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cliente } = require('../job/google.cjs');

const CONF = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex');

(async () => {
  const G = cliente('lectura');
  const destino = CONF.compa.local;
  fs.mkdirSync(destino, { recursive: true });
  const archivos = (await G.hijos(CONF.compa.carpeta)).filter((f) => /\.b64$/.test(f.name));
  if (!archivos.length) throw new Error('La carpeta del compañero no trae archivos .b64: ¿cambió de lugar?');
  let bajados = 0;
  for (const f of archivos) {
    const local = path.join(destino, f.name);
    if (fs.existsSync(local) && md5(local) === f.md5Checksum) continue;
    await G.bajar(f.id, local);
    if (md5(local) !== f.md5Checksum) throw new Error(f.name + ': la copia no coincide con Drive (md5)');
    bajados++;
  }
  // lista de lo que hay en Drive: lo que ya no está se borra de la copia local
  const nombres = new Set(archivos.map((f) => f.name));
  for (const n of fs.readdirSync(destino)) if (/\.b64$/.test(n) && !nombres.has(n)) fs.unlinkSync(path.join(destino, n));
  const masNuevo = archivos.map((f) => f.modifiedTime).sort().pop();
  fs.writeFileSync(path.join(destino, 'META.json'), JSON.stringify({ archivos: archivos.length, modificado: masNuevo, revisado: new Date().toISOString() }));
  console.log('compa: ' + archivos.length + ' archivos · ' + bajados + ' bajados · más nuevo ' + masNuevo);
})().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
