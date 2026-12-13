// Prueba variantes de la regla casa/lote sobre los rasgos guardados por validar.cjs
//   node probar.cjs <dir> [--grupos]
const path = require('path');
const dir = process.argv[2];
const A = require(path.resolve(dir, 'rasgos-A.json')).filter((r) => r.real === 'CASAS' || r.real === 'LOTES');
const B = require(path.resolve(dir, 'rasgos-B.json')).filter((r) => r.real === 'CASAS' || r.real === 'LOTES');

if (process.argv.includes('--grupos')) {
  const L = process.argv.includes('--A') ? A : B;
  const G = {};
  for (const r of L) {
    const k = [r.rs === 'MPS' ? 'MPS' : '', r.concCasa ? 'concCASA' : r.concLotes ? 'concLOTES' : r.concTI ? 'concTI' : 'conc?', r.obsCasa ? 'obsCASA' : '', 'crm:' + (r.crm || '-'), r.loteEstCasa ? 'catLote:casa' : '', r.refEstCasa ? 'catRef:casa' : '', r.refProyCasa ? 'refProy:CAS' : '', r.refCasaC ? 'REF=CASA' : '', r.refLoteC ? 'REF=LOTE' : '', r.loteCasaC ? 'LOTE~CASA' : '', r.tieneRef ? '' : 'sinRef'].filter(Boolean).join(' ');
    G[k] = G[k] || { casa: 0, lote: 0 }; G[k][r.real === 'CASAS' ? 'casa' : 'lote']++;
  }
  Object.entries(G).sort((a, b) => b[1].casa + b[1].lote - a[1].casa - a[1].lote).slice(0, 40)
    .forEach(([k, v]) => console.log(String(v.casa + v.lote).padStart(7), (v.casa / (v.casa + v.lote) * 100).toFixed(1).padStart(6) + '% casa  ', k));
  process.exit(0);
}

const V = {
  actual: (r) => r.pred === 'CASAS',
  // propuesta: señales que en los datos son >90% casa; "en proceso" del CRM NO cuenta
  propuesta: (r) => r.rs === 'MPS' || r.concCasa || r.obsEngCasa || r.obsApCasa || r.refProyCasa
    || (r.crm === 'finalizados' && (r.loteEstCasa || r.refEstCasa))
    || (r.obsCasa && (r.crm === 'finalizados' || r.loteEstCasa || r.refEstCasa)),
  'sin catálogo por ref': (r) => r.rs === 'MPS' || r.concCasa || r.obsEngCasa || r.obsApCasa
    || (r.crm === 'finalizados' && r.loteEstCasa) || (r.obsCasa && (r.crm === 'finalizados' || r.loteEstCasa)),
  // NUEVA: manda la referencia pagada; sin referencia útil, la palabra de Admon con casa viva en el lote
  nueva: (r) => r.rs === 'MPS' || (r.refCasaC && !r.refLoteC)
    || ((!r.refLoteC || r.refCasaC) && (r.concCasa || r.obsCasa) && (r.loteCasaC || r.crm === 'finalizados')),
  'nueva + Admon gana a ref lote': (r) => r.rs === 'MPS' || (r.refCasaC && !r.refLoteC)
    || ((r.concCasa || r.obsCasa) && (r.loteCasaC || r.crm === 'finalizados')),
  'nueva + ref mixta = casa': (r) => r.rs === 'MPS' || r.refCasaC
    || ((!r.refLoteC) && (r.concCasa || r.obsCasa) && (r.loteCasaC || r.crm === 'finalizados')),
  'solo CRM finalizada': (r) => r.crm === 'finalizados',
  'catálogo lote casa': (r) => r.loteEstCasa,
  'CRM fin + cat lote': (r) => r.crm === 'finalizados' && r.loteEstCasa,
};
function medir(L, f) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of L) { const p = f(r), c = r.real === 'CASAS'; if (p && c) tp++; else if (p && !c) fp++; else if (!p && c) fn++; else tn++; }
  return { n: L.length, casasReales: tp + fn, detectadas: tp, falsasCasa: fp, perdidas: fn, 'recall%': +(tp / Math.max(1, tp + fn) * 100).toFixed(1), 'precision%': +(tp / Math.max(1, tp + fp) * 100).toFixed(1), 'acierto%': +((tp + tn) / L.length * 100).toFixed(2) };
}
for (const [n, f] of Object.entries(V)) {
  console.log(n.padEnd(22), 'B', JSON.stringify(medir(B, f)));
  console.log(''.padEnd(22), 'A', JSON.stringify(medir(A, f)));
}
