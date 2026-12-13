// Pruebas de coherencia sobre TODOS los Encontrados: cada una es algo que una persona notaría al revisar.
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const E = require(D + 'analisis/expedientes.json');
const lib = {}; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => { lib[m + '|' + f.libro + '|' + f.fila] = f; });
const reglas = {
  'Neodata lo aplicó como CASA y no es Casas': (e) => /CASA/i.test(e.ndRes.join()) && e.r.producto_final !== 'CASAS',
  'Es Casas pero Neodata lo aplicó como lote (no casa)': (e) => e.r.producto_final === 'CASAS' && e.ndRes.length && !/CASA/i.test(e.ndRes.join()),
  'Observación de Admon dice CASA/ENG y no es Casas': (e) => e.lb && /\bCASA|ENG-|ENGANCHE CASA/i.test(e.lb.obs + ' ' + e.lb.desc) && e.r.producto_final !== 'CASAS',
  'Observación dice REUBICACIÓN y es pago de cliente': (e) => e.lb && /REUBIC|REESTRUC/i.test(e.lb.obs) && e.r.tipo === 'Pago de cliente',
  'Proyecto ERP MEM y no es Memorial': (e) => /-MEM\b/.test(e.erpTxt.join()) && e.r.producto_final !== 'MEMORIAL',
  'Es Memorial sin proyecto MEM': (e) => e.r.producto_final === 'MEMORIAL' && !/-MEM\b/.test(e.erpTxt.join()),
  'Libro de cuenta OOAM/SEGUROS/MEMORIAL y otro producto': (e) => e.r.libro && /OOAM|SEGUROS|MEMORIAL/i.test(e.r.libro) && !new RegExp((e.r.producto_final || '').slice(0, 5), 'i').test(e.r.libro),
  'Lote con estatus de casa en catálogo y es Lotes': (e) => e.r.producto_final === 'LOTES' && e.refs.some((x) => /\{(Casa|Apartado Casa|Casa 1)/.test(x)),
  'Monto del libro distinto al ERP': (e) => e.lb && Math.round(Number(e.lb.ing) * 100) !== Math.round(e.r.monto * 100),
  'Concepto Admon NO IDENTIFICADOS (se usó otra fuente)': (e) => e.lb && /NO IDENT/.test(e.lb.conc || ''),
  'Concepto Admon vacío': (e) => e.lb && !String(e.lb.conc || '').trim(),
};
for (const [n, f] of Object.entries(reglas)) {
  const h = E.filter(f);
  console.log(`\n## ${n}: ${h.length}`);
  h.slice(0, 25).forEach((e) => console.log(`   ${e.r.empresa} ${e.r.poliza} $${e.r.monto} → ${e.r.producto_final} | libro «${e.lb ? e.lb.conc : '-'}» ${e.r.libro_lote || '-'} ${e.r.libro ? '[' + e.r.libro.slice(0, 32) + ']' : ''} | neo ${e.ndRes[0] ? e.ndRes[0].replace(/^.*«/, '«') : '-'} | ref ${e.refs.slice(0, 2).join(' ; ')}`));
}
