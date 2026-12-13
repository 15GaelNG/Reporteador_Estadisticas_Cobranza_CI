// Valida los Encontrados clasificados como CASAS contra el CRM Casas (en proceso / finalizados / cancelados).
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const R = require(D + 'analisis/encontrados-final.json');
const leer = (n) => fs.readFileSync(D + 'casas/' + n + '/filas.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '-').trim();
const crm = {};
for (const n of ['en_proceso', 'finalizados', 'cancelados']) {
  const filas = leer(n);
  if (n === 'en_proceso') console.log('columnas', Object.keys(filas[0]).filter((k) => /lote|nombre|proceso|fecha|estatus/i.test(k)).join(', '));
  for (const f of filas) { const k = norm(f.nombreLote || f.lote || f.Lote); if (k) (crm[k] = crm[k] || new Set()).add(n); }
}
const S = (a) => a.reduce((s, r) => s + r.monto, 0);
const lote = (r) => norm(r.neo_contrato.split(' / ')[0] || r.libro_lote || r.contrato_erp);
for (const prod of ['CASAS', 'LOTES', 'TRASPASO INTERNO']) {
  const a = R.filter((r) => r.producto === prod);
  const g = {}; a.forEach((r) => { const k = crm[lote(r)] ? [...crm[lote(r)]].sort().join('+') : 'no está en CRM Casas'; (g[k] = g[k] || []).push(r); });
  console.log('\n' + prod, a.length, S(a).toFixed(2));
  Object.entries(g).sort((x, y) => S(y[1]) - S(x[1])).forEach(([k, b]) => console.log('   ', String(b.length).padStart(4), S(b).toFixed(2).padStart(13), k));
}
const sin = R.filter((r) => r.producto === 'CASAS' && !crm[lote(r)]);
console.log('\nCASAS sin proceso en el CRM (muestra):'); sin.slice(0, 15).forEach((r) => console.log('   ', r.empresa, lote(r), r.monto, r.libro_concepto));
fs.writeFileSync(D + 'analisis/validar-casas.json', JSON.stringify(R.map((r) => ({ folio: r.folio, poliza: r.poliza, empresa: r.empresa, crm_casas: crm[lote(r)] ? [...crm[lote(r)]].join('+') : '' }))));
