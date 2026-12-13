// Muestra renglones de los libros (oct–dic) por póliza IC, por lote (número y clave) o por texto. Sin nombres.
// argv: consultas separadas por ";"  →  "pol:IPQ:2036"  |  "lote:CARH-076"  |  "libro:<cuenta>:nov:411"
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const filas = []; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => filas.push(Object.assign({ mes: m }, f)));
const limpio = (s) => String(s || '').replace(/\s+/g, ' ').split(' ').map((w) => (/^[A-ZÁÉÍÓÚÑa-záéíóúñ]{3,}$/.test(w) && !/^(SPEI|Deposito|Depósito|Efectivo|Recibo|Referencia|Ref3|Mensualidad|Entrega|Recursos|cuenta|INGRESOS|LOTES|CASAS|CASA|mxn|por|del|de|la|el|Hora|Ordenante|Cuenta|RFC|Recibido|RECIBIDO|APARTADO|ENGANCHE|PAGO|MENS|ABONO|CAPITAL|Titular|REUBICACION|REUBICACIÓN|TINTERNO|Maestra|SOLICITUD|DEPOSITO|EFECTIVO|DEVOLUCION|ERRONEO|TRASPASO|PRACTIC|FOLIO|mantenimiento|MANTENIMIENTO|agua|AGUA|OOAM|LOTE|lote|pago|casa|enganche|apartado|mensualidad)$/i.test(w) ? '·' : w)).join(' ').slice(0, 170);
for (const q of process.argv[2].split(';')) {
  const [t, a, b, c] = q.split(':');
  const hits = filas.filter((f) => t === 'pol' ? f.libro.includes(a) && String(f['POLIZA IC'] || '') === b
    : t === 'lote' ? String(f.LOTE || '').toUpperCase().includes(a) : t === 'texto' ? (String(f.DESCRIPCION) + ' ' + f['OBSERVACIONES ADMON']).includes(a)
      : f.libro.includes(a) && f.mes === b && String(f.fila) === c);
  console.log('== ' + q + ' (' + hits.length + ')');
  hits.slice(0, 14).forEach((f) => console.log(`   ${f.libro} ${f.mes}:${f.fila} ${String(f.FECHA).slice(0, 10)} +${f.INGRESOS || 0} -${f.EGRESOS || 0} «${f.CONCEPTO || ''}» lote ${f.LOTE || '-'} polIC ${f['POLIZA IC'] || '-'} | ${limpio(f.DESCRIPCION)} | folio ${limpio(f['FOLIO/VOUCHER'])} | obs ${limpio(f['OBSERVACIONES ADMON'])}`));
}
