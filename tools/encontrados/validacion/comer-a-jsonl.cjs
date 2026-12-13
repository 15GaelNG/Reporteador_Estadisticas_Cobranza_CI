// COMER jul–oct (copia local de 01. Estadisticas) → filas tipo "depósitos de Neodata" para validar.
// Un renglón por documento aplicado; montodep = suma de lo aplicado con ese folio en ese mes.
//   node comer-a-jsonl.cjs <salida.jsonl>
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../../test/cargar.cjs');
const Fuentes = require('../../job/fuentes.cjs');
const N = nucleo();
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/01. Estadisticas/2026';
const iso = (v) => (typeof v === 'number' ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const out = fs.createWriteStream(process.argv[2]);
let n = 0;
for (const m of fs.readdirSync(D)) {
  const dir = path.join(D, m);
  const comer = Fuentes.juntar(fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /COMER/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N))).comer;
  const suma = {};
  for (const r of comer) { const k = r.rs + '|' + r.folio; suma[k] = (suma[k] || 0) + (Number(r.total) || 0); }
  for (const r of comer) {
    out.write(JSON.stringify({ Empresa: r.rs, FolioDeposito: r.folio, Contrato: r.contrato, Descri: r.desc_plan, Concepto: r.desc_documento, proyecto: r.nombre_proyecto, montodep: Math.round(suma[r.rs + '|' + r.folio] * 100) / 100, fechadep: iso(r.fecha_aplicacion), CuentaBanco: r.cuenta_banco, obs_ci1: r.obs_ci1, mesComer: m }) + '\n');
    n++;
  }
  console.log(m, comer.length);
}
out.end(); console.log('filas', n);
