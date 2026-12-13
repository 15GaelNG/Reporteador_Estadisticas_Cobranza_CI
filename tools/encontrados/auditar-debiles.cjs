// Empates con el libro solo por monto+fecha: ¿el lote del libro coincide con el de las otras fuentes?
const R = require('C:/Users/Ciudad Maderas/reporteador-datos/analisis/encontrados-con-comentario.json');
const base = (s) => String(s || '').toUpperCase().replace(/\s+/g, '-').replace(/-C\d*$/, '').replace(/-0*(\d+)$/, '-$1');
for (const r of R.filter((x) => /monto/.test(x.cruce_libro) && !/póliza|folio/.test(x.cruce_libro))) {
  const otros = [r.contrato_erp, ...String(r.ref_contrato || '').split(' / '), r.neo_contrato].filter(Boolean).map(base);
  const ok = !otros.length || otros.includes(base(r.libro_lote));
  console.log(ok ? 'OK ' : 'XX ', r.empresa, r.monto, r.fecha, 'libro', r.libro_lote, r.libro_concepto, '| erp', r.contrato_erp, '| ref', r.ref_contrato, '| neo', r.neo_contrato, '→', r.producto_final);
}
