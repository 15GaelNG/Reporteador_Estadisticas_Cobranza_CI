// Cuántas fuentes independientes respaldan cada Encontrado y si coinciden en el lote.
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const R = require(D + 'analisis/encontrados-final.json');
const V = require(D + 'analisis/validar-casas.json');
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '-').replace(/-0*(\d+)$/, '-$1').trim();
// catálogo resuelto de Neodata (lotes-neo.csv: id, etiqueta, contexto)
const cat = new Set(fs.readFileSync(D + 'analisis/lotes-neo.csv', 'utf8').split(/\r?\n/).slice(1).map((l) => norm((l.split(',')[1] || '').replace(/"/g, ''))));
const S = (a) => a.reduce((s, r) => s + r.monto, 0);
const out = R.map((r, i) => {
  const lotes = { erp: norm(r.contrato_erp), libro: norm(r.libro_lote), neo: norm(r.neo_contrato.split(' / ')[0]) };
  const presentes = Object.entries(lotes).filter(([, v]) => v && /-/.test(v));
  const distintos = new Set(presentes.map(([, v]) => v));
  const fuentes = [r.libro ? 'libro' : '', r.neo_contrato ? 'neodata' : '', r.contrato_erp ? 'póliza' : '', V[i].crm_casas ? 'crm casas' : ''].filter(Boolean);
  return { ...r, fuentes, n: fuentes.length, coinciden: distintos.size <= 1, lote: presentes.length ? presentes[0][1] : '', en_catalogo: presentes.some(([, v]) => cat.has(v)), crm_casas: V[i].crm_casas };
});
fs.writeFileSync(D + 'analisis/encontrados-validado.json', JSON.stringify(out));
const g = (arr, fn) => { const m = {}; arr.forEach((r) => { const k = fn(r); (m[k] = m[k] || []).push(r); }); return Object.entries(m).sort((a, b) => S(b[1]) - S(a[1])); };
const p = (t, arr, fn) => { console.log('\n== ' + t); g(arr, fn).forEach(([k, a]) => console.log('  ', String(a.length).padStart(5), S(a).toFixed(2).padStart(14), k)); };
p('Fuentes por pago', out, (r) => r.n + ' fuente(s): ' + r.fuentes.join(' + '));
p('Lote coincide entre fuentes (sin Memorial: usa otra numeración)', out.filter((r) => r.n >= 2 && r.producto !== 'MEMORIAL'), (r) => r.coinciden ? 'coincide' : 'NO coincide');
console.log('\nNO coinciden:'); out.filter((r) => r.n >= 2 && !r.coinciden && r.producto !== 'MEMORIAL').forEach((r) => console.log('   ', r.empresa, r.monto, 'erp', r.contrato_erp, '| libro', r.libro_lote, '| neo', r.neo_contrato, '|', r.producto));
p('LOTES sin Neodata: ¿lote existe en catálogo Neodata?', out.filter((r) => r.producto === 'LOTES' && !r.neo_contrato), (r) => (r.en_catalogo ? 'en catálogo' : 'NO en catálogo') + ' · ' + r.fuentes.join('+'));
p('Una sola fuente, por producto', out.filter((r) => r.n === 1), (r) => r.producto + ' · ' + r.fuentes.join(''));
