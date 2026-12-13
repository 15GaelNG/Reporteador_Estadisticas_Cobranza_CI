// ¿La referencia con que pagó el cliente es la referencia de un proceso de CRM Casas?
//   node ref-crm-casas.cjs <carpeta ERP> <AAAA-MM>
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../../test/cargar.cjs');
const Fuentes = require('../../job/fuentes.cjs');
const N = nucleo(); const PE = N.ProductoErp;
const [dir, mes] = process.argv.slice(2);
const sin0 = (s) => String(s == null ? '' : s).replace(/\D/g, '').replace(/^0+/, '');
const leer = (p) => fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const C = 'C:/Users/Ciudad Maderas/reporteador-datos/casas';
const porRef = {};
for (const est of ['en_proceso', 'finalizados', 'cancelados']) {
  for (const p of leer(path.join(C, est, 'filas.jsonl'))) {
    const r = sin0(p.referencia); if (!r) continue;
    (porRef[r] = porRef[r] || []).push({ est, lote: p.nombreLote, apartado: String(p.fechaApartado || '').slice(0, 10), enganche: Number(p.totalEnganche) || 0, pagado: Number(p.montoPagado) || 0, paso: p.nombreProceso });
  }
}
console.log('procesos de casas con referencia:', Object.keys(porRef).length);
// ¿la referencia de casas es la misma que la del contrato del lote en el catálogo, o es otra?
const cat = require('C:/Users/Ciudad Maderas/reporteador-datos/neo/catalogo-clientes.json'); const ci = (n) => cat.columnas.indexOf(n);
const catRef = {}; for (const f of cat.filas) { const r = sin0(f[ci('Referencia')]); if (r) (catRef[r] = catRef[r] || []).push(f[ci('estatus')]); }
const cruce = {}; for (const r of Object.keys(porRef)) { const k = catRef[r] ? 'en catálogo como: ' + [...new Set(catRef[r])].join('/') : 'NO está en el catálogo de Neodata'; cruce[k] = (cruce[k] || 0) + 1; }
console.log('referencias de CRM Casas vs catálogo de Neodata:'); Object.entries(cruce).sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([k, v]) => console.log('  ', String(v).padStart(5), k));
const hoja1 = Fuentes.juntar(fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N))).hoja1;
const disp = fs.existsSync('C:/Users/Ciudad Maderas/reporteador-datos/analisis/validacion/disputa-nov.json') && mes === '2026-11' ? new Set(require('C:/Users/Ciudad Maderas/reporteador-datos/analisis/validacion/disputa-nov.json').map((d) => d.rs + '|' + sin0(d.poliza) + '|' + Math.round(d.monto * 100))) : new Set();
const T = { encontrados: 0, conRefCasas: 0, monto: 0, mismoLote: 0, disputados: disp.size, disputadosConRefCasas: 0, montoDisp: 0 };
const porEst = {};
for (const f of hoja1) {
  if (!/^Encontrados$/i.test(String(f.etiqueta).trim())) continue; T.encontrados++;
  const ref = sin0((String(f.desc_poliza).match(/Ref:?\s*(\d+)/i) || [])[1]); const p = ref && porRef[ref];
  if (!p) continue;
  T.conRefCasas++; T.monto += Number(f.cargo); porEst[p[0].est] = (porEst[p[0].est] || 0) + 1;
  if (disp.has(PE.llave(f))) { T.disputadosConRefCasas++; T.montoDisp += Number(f.cargo); }
}
console.log(T, 'por estado del proceso:', porEst);
