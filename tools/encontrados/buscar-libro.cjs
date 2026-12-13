// Búsqueda amplia en TODOS los libros (oct–dic) para pagos dados: por referencia dentro del texto,
// por folio, o por mismo monto con un lote del mismo número. Imprime sin nombres.
// argv: lista "EMPRESA POLIZA" separada por comas (o "sinlibro" para todos los que no tienen renglón).
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const E = require(D + 'analisis/expedientes.json');
const filas = []; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => filas.push(Object.assign({ mes: m }, f)));
const cent = (x) => Math.round(Number(x || 0) * 100);
const num = (s) => { const m = String(s || '').toUpperCase().match(/-0*(\d+)(-C\d*)?$/); return m ? m[1] : ''; };
const limpio = (s) => String(s || '').replace(/\s+/g, ' ').split(' ').map((w) => (/^[A-ZÁÉÍÓÚÑa-záéíóúñ]{3,}$/.test(w) && !/^(SPEI|Deposito|Depósito|Efectivo|Recibo|Referencia|Ref3|Mensualidad|Entrega|Recursos|cuenta|INGRESOS|LOTES|CASAS|mxn|por|del|de|la|el|Hora|Institucion|contraparte|Ordenante|Cuenta|RFC|Recibido|RECIBIDO|APARTADO|ENGANCHE|PAGO|MENS|CASA|ABONO|CAPITAL|OCTUBRE|NOVIEMBRE|DICIEMBRE|Titular|TRANSFERENCIA|Maestra|SOLICITUD)$/i.test(w) ? '·' : w)).join(' ').slice(0, 150);
const arg = process.argv[2] || 'sinlibro';
const objetivo = arg === 'sinlibro' ? E.filter((e) => !e.r.libro || /débil/.test(e.por.join())) : E.filter((e) => arg.split(',').includes(e.r.empresa + ' ' + String(e.r.poliza).replace(/\D/g, '')));
for (const e of objetivo) {
  const r = e.r; const ref = String(r.ref || ''); const folio = String(r.folio || '');
  const nums = new Set([r.contrato_erp, r.neo_contrato, ...String(r.ref_contrato || '').split(' / '), ...e.refs.map((x) => x.split('{')[0])].map(num).filter(Boolean));
  const hits = filas.filter((f) => {
    const t = String(f.DESCRIPCION || '') + ' ' + String(f['FOLIO/VOUCHER'] || '') + ' ' + String(f['OBSERVACIONES ADMON'] || '');
    if (ref.length >= 6 && t.includes(ref)) return true;
    if (folio.length >= 6 && t.includes(folio)) return true;
    if (cent(f.INGRESOS) === cent(r.monto) && nums.has(num(f.LOTE))) return true;
    return false;
  });
  console.log(`== ${r.empresa} ${r.poliza} $${r.monto} ${r.fecha} ref ${ref || '-'} folio ${folio || '-'} → ${r.producto_final}`);
  hits.slice(0, 6).forEach((f) => console.log(`   ${f.libro} ${f.mes}:${f.fila} ${String(f.FECHA).slice(0, 10)} $${f.INGRESOS} «${f.CONCEPTO || ''}» lote ${f.LOTE || '-'} polIC ${f['POLIZA IC'] || '-'} | ${limpio(f.DESCRIPCION)} | obs ${limpio(f['OBSERVACIONES ADMON'])}`));
  if (!hits.length) console.log('   (nada)');
}
