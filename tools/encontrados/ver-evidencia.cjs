// Muestra la evidencia y la decisión de producto de pólizas del ERP (nombres tapados).
//   node tools/encontrados/ver-evidencia.cjs <carpeta ERP> <AAAA-MM> EMP|póliza|monto [...] [--sin-revision]
const fs = require('fs');
const path = require('path');
const { nucleo, RAIZ } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');
const Evidencia = require('../job/evidencia-erp.cjs');
const N = nucleo();
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [dir, mes, ...pedidas] = args;
const F = Evidencia.fuentesDe(JSON.parse(fs.readFileSync(path.join(RAIZ, 'tools/job/config.json'), 'utf8')), RAIZ);
if (process.argv.includes('--sin-revision')) F.revisiones = [];
const hoja1 = Fuentes.juntar(fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N))).hoja1;
const ev = Evidencia.construir(hoja1, mes, F).porLlave;
const tapa = (s) => String(s || '').replace(/[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ]+( [A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ]+){2,}/g, '<N>').slice(0, 160);
const cfg = N.Clasifica.preparar({});
for (const p of pedidas) {
  const [emp, pol, monto] = p.split('|');
  const k = emp.toUpperCase() + '|' + pol + '|' + Math.round(Number(monto) * 100);
  const f = hoja1.find((x) => N.ProductoErp.llave(x) === k);
  if (!f) { console.log(p, '→ no está en la Hoja1'); continue; }
  const e = ev[k] || {}; const l = e.libro;
  const d = N.ProductoErp.decidir(f, e, cfg.reglas);
  console.log('\n' + p + ' → ' + d.producto + ' (' + d.regla + ' ' + d.nombre + ', ' + d.confianza + ') ' + d.motivo);
  console.log('  póliza   ', tapa(f.desc_poliza), '| proyecto', f.proyecto);
  console.log('  libro    ', l ? l.donde + ' [' + l.via + '] «' + l.concepto + '» lote ' + l.lote + ' | obs ' + tapa(l.obs) + ' | desc ' + tapa(l.desc) : '—');
  console.log('  neodata  ', e.neodata ? e.neodata.contratos.join(' / ') + ' «' + e.neodata.conceptos.join(' / ') + '»' : '—');
  console.log('  ref      ', e.referencia ? e.referencia.ref + ' → ' + e.referencia.contratos.map((c) => c.contrato + '{' + c.estatus + (c.cancelado ? ',canc' : '') + '}').join(' ') : '—');
  console.log('  CRM casas', e.casas ? JSON.stringify(e.casas) : '—', '| traspaso', e.traspaso ? JSON.stringify(e.traspaso) : '—', '| a mano', e.revision ? e.revision.producto : '—');
}
