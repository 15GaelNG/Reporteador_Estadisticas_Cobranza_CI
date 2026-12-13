// Resumen legible de informe.json de validar.cjs
const i = require(require('path').resolve(process.argv[2], 'informe.json'));
const p = (o) => JSON.stringify(o);
console.log('A', p({ enc: i.A.encontrados, conVerdad: i.A.conVerdad, ok: i.A.aciertos, pct: i.A.pct }));
console.log('A matriz (real → predicho)'); for (const [r, m] of Object.entries(i.A.matriz)) console.log('  ', r.padEnd(26), p(m));
console.log('A por regla', p(i.A.porRegla));
console.log('B', p({ tot: i.B.depositosCasaLote, ligados: i.B.ligadosAlLibro, sinLibro: i.B.sinLibroUnico, ok: i.B.aciertos, pct: i.B.pct }));
console.log('B matriz'); for (const [r, m] of Object.entries(i.B.matriz)) console.log('  ', r.padEnd(10), p(m));
console.log('B por regla', p(i.B.porRegla));
console.log('Señales (de los ligados: cuántos eran casa de verdad)');
for (const [k, v] of Object.entries(i.B.senales)) { const t = v.CASAS + v.LOTES; console.log('  ', k.padEnd(42), 'n', String(t).padStart(6), ' casa', String(v.CASAS).padStart(5), ' =', (v.CASAS / t * 100).toFixed(1) + '%'); }
