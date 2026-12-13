// "Ref:" del depósito (ERP) ↔ columna Referencia del catálogo de clientes de Neodata.
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const cat = require(D + 'neo/catalogo-clientes.json');
const col = cat.columnas, ci = (n) => col.indexOf(n);
console.log('columnas', col.join(', '));
const sin0 = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
const porRef = {};
for (const f of cat.filas) { const r = sin0(f[ci('Referencia')]); if (r) (porRef[r] = porRef[r] || []).push(f); }
const j = require(D + 'analisis/pagos_2026-11.json'); const H = j.encabezado, c = (n) => H.indexOf(n);
const V = require(D + 'analisis/encontrados-validado.json');
const enc = j.filas.filter((f) => f[c('Etiqueta')] === 'Encontrados');
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '-').replace(/-0*(\d+)$/, '-$1');
let con = 0, coincide = 0, difiere = 0; const S = { pend: [] };
enc.forEach((e, i) => {
  const ref = sin0((String(e[c('DescripcionPoliza')]).match(/Ref:?\s*(\d+)/i) || [])[1]);
  const hits = ref ? (porRef[ref] || []) : [];
  const v = V[i];
  if (hits.length) {
    con++;
    const contr = hits.map((h) => norm(h[ci('Contrato')] || h[ci('Vivienda')]));
    if (v.lote && contr.includes(norm(v.lote))) coincide++; else if (v.lote) { difiere++; S.dif = (S.dif || []).concat([v.producto + ' | lote ' + v.lote + ' | ref → ' + contr.join(' / ')]); }
    v.ref_contrato = hits.filter((h) => h[ci('Cancelado')] !== 'Sí').map((h) => h[ci('Contrato')] || h[ci('Vivienda')]).join(' / ') || hits.map((h) => h[ci('Contrato')]).join(' / ');
    if (v.fuentes && !v.fuentes.includes('referencia')) { v.fuentes.push('referencia'); v.n = v.fuentes.length; }
  }
  v.ref = ref;
  if (v.producto === 'POR IDENTIFICAR' && v.ref_contrato) {
    const k = v.ref_contrato.split(' / ')[0]; const l = (k.match(/^[A-Z0-9]+-[A-Z0-9Ñ]*?([A-Z])-\d/) || [])[1];
    const p = { H: 'LOTES', C: 'LOTES', O: 'OOAM', S: 'SEGUROS' }[l];
    if (p) Object.assign(v, { producto: p, clase: 'Ingreso de cliente', base: 'Referencia bancaria → contrato vigente en Neodata ' + k });
  }
  if (v.producto === 'POR IDENTIFICAR') S.pend.push({ e: v.empresa, monto: v.monto, ref, hits: hits.map((h) => h[ci('Empresa')] + ' ' + (h[ci('Contrato')] || h[ci('Vivienda')]) + ' cancelado=' + h[ci('Cancelado')]) });
});
console.log('Encontrados con Ref en el catálogo:', con, 'de', enc.length, '| lote coincide', coincide, '| difiere', difiere);
require('fs').writeFileSync(D + 'analisis/encontrados-validado.json', JSON.stringify(V));
console.log('\nDifieren:'); (S.dif || []).forEach((x) => console.log('  ', x));
console.log('\nPendientes:'); S.pend.forEach((p) => console.log('  ', p.e, p.monto, 'ref', p.ref, '→', p.hits.join(' ; ') || 'sin coincidencia'));
