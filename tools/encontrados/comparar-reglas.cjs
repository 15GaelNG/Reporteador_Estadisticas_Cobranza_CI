// ¿Las reglas del sistema (src/core/ProductoErp.js) dan lo mismo que la revisión de noviembre?
// Lee los ERP del mes, arma la evidencia y decide cada póliza; compara contra el Excel revisado.
//   node tools/encontrados/comparar-reglas.cjs <carpeta ERP> <AAAA-MM> [--sin-revision]
const fs = require('fs');
const path = require('path');
const { nucleo, RAIZ } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');
const Evidencia = require('../job/evidencia-erp.cjs');
const N = nucleo();
const [dir, mes] = process.argv.slice(2);
const sinRevision = process.argv.includes('--sin-revision');
const CONF = JSON.parse(fs.readFileSync(path.join(RAIZ, 'tools/job/config.json'), 'utf8'));
const fuentes = Evidencia.fuentesDe(CONF, RAIZ);
if (sinRevision) fuentes.revisiones = [];
const partes = fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N));
const hoja1 = Fuentes.juntar(partes).hoja1;
const t0 = Date.now();
const ev = Evidencia.construir(hoja1, mes, fuentes);
console.log('evidencia', ev.resumen, ((Date.now() - t0) / 1000).toFixed(1) + ' s');
const cfg = N.Clasifica.preparar({});
const enc = hoja1.filter((f) => /^Encontrados$/i.test(String(f.etiqueta).trim()));
const ref = {};
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/analisis/encontrados-con-comentario.json';
if (fs.existsSync(D)) for (const r of require(D)) ref[r.empresa + '|' + String(r.poliza).replace(/\D/g, '') + '|' + Math.round(r.monto * 100)] = r;
const cuenta = {}, difs = [], conf = {}, porRegla = {};
let iguales = 0, monto = 0;
for (const f of enc) {
  const k = N.ProductoErp.llave(f);
  const d = N.ProductoErp.decidir(f, ev.porLlave[k], cfg.reglas);
  monto += Number(f.cargo);
  cuenta[d.producto] = (cuenta[d.producto] || 0) + Number(f.cargo);
  conf[d.confianza] = (conf[d.confianza] || 0) + 1;
  porRegla[d.regla + ' ' + d.nombre] = (porRegla[d.regla + ' ' + d.nombre] || 0) + 1;
  const r = ref[k];
  if (!r) continue;
  if (r.producto_final === d.producto) iguales++;
  else difs.push([f.rs, f.num_poliza, Number(f.cargo).toFixed(2), 'revisión: ' + r.producto_final, 'reglas: ' + d.producto, d.regla, d.motivo.replace(/[A-ZÁÉÍÓÚÑ]{3,}( [A-ZÁÉÍÓÚÑ]{3,}){2,}/g, '<N>')]);
}
const fmt = (n) => n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
console.log('\nEncontrados:', enc.length, fmt(monto));
Object.entries(cuenta).sort((a, b) => b[1] - a[1]).forEach(([p, v]) => console.log('  ', p.padEnd(16), fmt(v).padStart(16)));
console.log('\nPor regla:', porRegla);
console.log('Confianza:', conf);
console.log('\nIguales a la revisión:', iguales, 'de', Object.keys(ref).length ? enc.length : '(sin referencia)', '| distintos:', difs.length);
difs.forEach((x) => console.log('  ', x.join(' | ')));
