// Producto final + tipo de movimiento + comentario (por qué se decidió así) para cada Encontrado.
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const R = require(D + 'analisis/encontrados-validado.json');
const cent = (x) => Math.round(Number(x) * 100);
const tea = require(D + 'analisis/traspasos-sheet1.json').filter((f) => f.TipoPoliza === 'TEA' && f.lado === 'Abono' && /^1120/.test(String(f.Cuenta)));
const libros = {}; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => { libros[m + '|' + f.libro + '|' + f.fila] = f; });
const mes = { nov: 'noviembre', dic: 'diciembre', oct: 'octubre' };
const letraDe = (l) => (String(l || '').toUpperCase().match(/^[A-Z0-9]+-[A-Z0-9Ñ]*?([A-Z])-\d/) || [])[1] || '';
const NOMBRE_LETRA = { H: 'H = lote habitacional', C: 'C = condominio comercial (se cobra como lote)', O: 'O = OOAM', S: 'S = Seguros' };
const fmt = (n) => '$' + Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usadosTea = new Set();
// Revisión a mano: origen de cada traspaso y decisiones puntuales (ganan sobre la regla automática)
const origenes = fs.existsSync(D + 'analisis/traspasos-origen.json') ? Object.fromEntries(require(D + 'analisis/traspasos-origen.json').map((o) => [o.k, o])) : {};
const manual = Object.fromEntries(require('./revision-manual-2026-11.json').decisiones.map((x) => [x.k, x]));
const proyectos = fs.existsSync(D + 'analisis/expedientes.json') ? Object.fromEntries(require(D + 'analisis/expedientes.json').map((e) => [e.k, ((e.erpTxt[0] || '').split(' · ').find((x) => /^[A-Z]{3}-[A-Z]{3}-/.test(x)) || '')])) : {};
const PLAZA = { LEO: 'JAL', APA: 'GTO' };
const mismaPlaza = (proy, lote) => { const p = (String(proy).match(/^[A-Z]{3}-([A-Z]{3})-/) || [])[1]; const l = (String(lote || '').toUpperCase().match(/^[A-Z]{3}([A-Z]{3})-/) || [])[1]; return p && l && (PLAZA[p] || p) === l; };
const llaveM = (r) => r.empresa + '|' + String(r.poliza).replace(/\D/g, '') + '|' + Number(r.monto);
for (const r of R) {
  // Empate débil (solo monto+fecha) que cae en OTRO lote que el de Neodata / póliza / referencia → se descarta ese renglón.
  const mismoLote = (a, b) => { const p = (s) => { const m = String(s || '').toUpperCase().replace(/\s+/g, '-').match(/^([A-Z0-9]+)-.*?-?0*(\d+)(-C\d*)?$/); return m ? m[1] + '|' + m[2] : ''; }; return p(a) && p(a) === p(b); };
  const otros = [r.neo_contrato.split(' / ')[0], r.contrato_erp, ...String(r.ref_contrato || '').split(' / ')].filter((x) => x && !/^MMCQRO/.test(x));
  r.nota = '';
  if (r.cruce_libro && !/póliza|folio/.test(r.cruce_libro) && r.libro_lote && !/^MMCQRO/.test(r.libro_lote) && otros.length && !otros.some((o) => mismoLote(o, r.libro_lote)) && !/NO IDENTIFICADO|NO RENOMBRAR/.test(r.libro_lote + r.libro_concepto)) {
    const elegido = otros[0]; const L = letraDe(elegido) || letraDe(otros.find((o) => letraDe(o)));
    r.nota = `El renglón del libro que empataba solo por monto y fecha (${r.libro}, fila ${r.libro_fila}) es de otro lote (${r.libro_lote}), así que no se usó. `;
    r.fuentes = (r.fuentes || []).filter((x) => x !== 'libro'); r.n = r.fuentes.length;
    Object.assign(r, { libro: '', libro_mes: '', libro_fila: '', libro_concepto: '', libro_lote: '', libro_obs: '', cruce_libro: '' });
    r.producto = { H: 'LOTES', C: 'LOTES', O: 'OOAM', S: 'SEGUROS' }[L] || r.producto;
    if (r.producto === 'TRASPASO INTERNO' || r.producto === 'POR IDENTIFICAR') r.producto = 'LOTES';
  }
  // La póliza del ERP lo registró a un contrato O (agua) o S (seguro) del mismo lote que Admon marcó como lote → se avisa.
  const lErp = letraDe(r.contrato_erp), lLib = letraDe(r.libro_lote);
  if (r.libro && (lErp === 'O' || lErp === 'S') && lLib && lLib !== lErp && mismoLote(r.contrato_erp, r.libro_lote))
    r.nota += `REVISAR: la póliza del ERP lo registró al contrato ${r.contrato_erp} (${NOMBRE_LETRA[lErp]}), pero Administración lo capturó como ${r.libro_concepto} en ${r.libro_lote}; se dejó lo que dice Administración. `;
  const fila = r.libro ? libros[r.libro_mes + '|' + r.libro + '|' + r.libro_fila] : null;
  const dondeLibro = r.libro ? `el libro de bancos de Administración «${r.libro}» (pestaña ${mes[r.libro_mes] || r.libro_mes}, fila ${r.libro_fila})` : '';
  const empate = r.cruce_libro ? (/póliza IC/.test(r.cruce_libro) ? 'mismo número de póliza IC y mismo monto' : /folio/.test(r.cruce_libro) ? 'mismo folio y mismo monto' : 'mismo monto y misma fecha') : '';
  const confirma = [];
  if (r.neo_contrato) confirma.push(`Neodata lo aplicó al contrato ${r.neo_contrato} el ${r.neo_aplicacion} por el mismo monto`);
  if (r.ref_contrato && !r.neo_contrato) confirma.push(`la referencia bancaria ${r.ref} es del contrato ${r.ref_contrato} en el catálogo de Neodata`);
  if (r.contrato_erp && !/^MMCQRO/.test(r.contrato_erp)) confirma.push(`la póliza del ERP trae el contrato ${r.contrato_erp}`);
  if (r.crm_casas) confirma.push(`el lote tiene proceso de casa en el CRM Casas (${r.crm_casas.replace('_', ' ')})`);
  const conf = confirma.length ? ' Lo confirma: ' + confirma.join('; ') + '.' : ' No hay otra fuente que lo confirme.';
  let tipo = 'Pago de cliente', producto = r.producto, c = '';
  if (r.producto === 'TRASPASO INTERNO' && /SALIDAS TI/.test(r.libro_concepto)) {
    tipo = 'Pago de cliente de otra empresa (se traspasa)';
    producto = /^MMCQRO/.test(r.libro_lote) ? 'MEMORIAL' : 'LOTES';
    c = `En ${dondeLibro} Administración lo marcó «${r.libro_concepto}»: el cliente depositó en una cuenta de esta empresa, pero el lote ${r.libro_lote} es de otra, y Administración se lo traspasa. Es dinero nuevo de un cliente, solo que de otra empresa del grupo. Producto = el del lote (${producto}).` + conf;
  } else if (r.producto === 'OOAM') {
    c = `La póliza del ERP lo registró al contrato ${r.contrato_erp} y la referencia bancaria ${r.ref || ''} es de ese mismo lote en Neodata (${r.ref_contrato || 'sin dato'}); ${NOMBRE_LETRA.O} → OOAM.`;
  } else if (r.producto === 'TRASPASO INTERNO' && origenes[r.empresa + ' ' + r.poliza + ' ' + r.monto] && origenes[r.empresa + ' ' + r.poliza + ' ' + r.monto].tipo === 'cliente-otra-cuenta') {
    const o = origenes[r.empresa + ' ' + r.poliza + ' ' + r.monto];
    tipo = 'Pago de cliente recibido en otra cuenta del grupo';
    const obs = String(r.libro_obs || '') + ' ' + String(r.libro_concepto || '');
    producto = /^MMCQRO/.test(r.libro_lote) ? 'MEMORIAL' : /CASA/i.test(obs) || r.crm_casas === 'en_proceso' && /ENGANCHE/.test(o.pista) ? 'CASAS' : 'LOTES';
    c = `En ${dondeLibro} Administración lo marcó «${r.libro_concepto}» (Entrega de Recursos${o.origenCta ? ' desde la cuenta ' + o.origenCta : ''}), lote ${r.libro_lote}. ` +
      (o.origen ? `El depósito original del cliente está en ${o.origen}: el cliente pagó en una cuenta de otra empresa del grupo y Administración se lo pasó a la que le toca. ` : `Es ${o.pista === 'MEMORIAL' ? 'un pago de Memorial' : o.pista === 'ENGANCHE' ? 'un enganche' : 'una mensualidad'} que el cliente depositó en otra cuenta del grupo y Administración pasó a la que le toca. `) +
      `Es dinero nuevo de un cliente (no una reubicación). Producto = el del lote (${producto}).`;
  } else if (r.producto === 'TRASPASO INTERNO') {
    tipo = 'Reubicación (no es dinero nuevo)';
    const obs = String(r.libro_obs || '') + ' ' + String(r.libro_concepto || '');
    producto = /^MMCQRO/.test(r.libro_lote) ? 'MEMORIAL' : /CASA/i.test(obs) ? 'CASAS' : 'LOTES';
    const desc = String(fila && fila.DESCRIPCION || '');
    const tot = desc.match(/por \$?([\d,]+\.\d{2})/i); const total = tot ? cent(tot[1].replace(/,/g, '')) : cent(r.monto);
    const origen = (desc.match(/de la cuenta (\d+)/i) || [])[1];
    const deOrigen = (x) => !origen || String(x.DescripcionCuenta || '').replace(/\D/g, '').replace(/^0+/, '').startsWith(origen.slice(0, 6)) || String(x.DescripcionCuenta || '').includes(origen.slice(0, 6));
    const t = tea.find((x) => !usadosTea.has(x) && deOrigen(x) && (cent(x.Abono) === total || cent(x.Abono) === cent(r.monto)));
    if (t && cent(t.Abono) === cent(r.monto)) usadosTea.add(t);
    c = `En ${dondeLibro} Administración lo marcó «${r.libro_concepto}»: es una "Entrega de Recursos"${origen ? ' desde la cuenta ' + origen : ''}${total !== cent(r.monto) ? ' (una sola transferencia de ' + fmt(total / 100) + ' repartida en varios lotes)' : ''}. ` +
      `Es dinero que el cliente ya había pagado por otro lote y se pasó al lote ${r.libro_lote} por reubicación o reestructura: no es dinero nuevo para el grupo. ` +
      `Salida comprobada: ${/SIN SALIDA/.test(r.contrapartida) ? 'no se encontró la salida en los libros' : 'en ' + r.contrapartida}` + (t ? `; en el ERP está como póliza TEA ${t.NumPoliza} (${t.archivo}).` : '; en el ERP no se encontró la TEA.') +
      ` Producto = el del lote destino (${producto}).`;
  } else if (r.producto === 'MEMORIAL') {
    c = `La póliza del ERP trae el contrato de Memorial ${r.contrato_erp} (texto MMCQRO, proyecto MEM)` + (r.libro ? ` y en ${dondeLibro} Administración lo marcó «${r.libro_concepto}»${r.libro_concepto === 'NO IDENTIFICADOS' ? ', pero capturó el lote ' + r.libro_lote : ''}.` : '; no se empató 1 a 1 con un renglón del libro, pero su referencia aparece en el libro Memorial FID 4477 (cuenta exclusiva de Memorial) en pagos del mismo contrato, repartidos en varios cobros con tarjeta.') + ' Memorial no se aplica en Neodata, por eso no tiene folio ahí.';
  } else if (r.producto === 'CASAS') {
    c = `En ${dondeLibro} Administración lo marcó «${r.libro_concepto}» (se empató por ${empate}). Aunque el lote ${r.lote || r.libro_lote} lleve H, el pago es de la casa.` + conf + (r.neo_contrato ? '' : ' Casas no se aplica en Neodata, por eso no aparece ahí.');
  } else if (r.producto === 'LOTES') {
    const l = r.libro_lote && letraDe(r.libro_lote) ? r.libro_lote : r.neo_contrato ? r.neo_contrato.split(' / ')[0] : String(r.ref_contrato || '').split(' / ')[0] || r.contrato_erp || r.lote;
    const L = letraDe(l);
    if (/^Referencia/.test(r.base)) c = `Ni el libro de Administración ni Neodata lo tenían identificado. La referencia bancaria del depósito (${r.ref}) pertenece al contrato vigente ${r.ref_contrato} en el catálogo de clientes de Neodata; ${NOMBRE_LETRA[L] || 'letra ' + L} → Lotes. Conviene que Administración lo aplique.`;
    else if (/NO IDENTIFICADO/.test(r.base)) c = `En ${dondeLibro} Administración lo dejó como «NO IDENTIFICADOS», pero capturó el lote ${r.libro_lote}; ${NOMBRE_LETRA[L] || ''} → Lotes.` + conf;
    else if (r.libro) c = `En ${dondeLibro} Administración lo marcó «${r.libro_concepto || 'sin concepto'}» con el lote ${r.libro_lote} (se empató por ${empate}). ${NOMBRE_LETRA[L] || 'Lote'} → Lotes.` + conf + (r.libro_concepto === 'STP MES ANTERIOR' ? ' «STP mes anterior» = se registró el último día del mes anterior y el dinero entró en noviembre.' : '');
    else c = `No se encontró su renglón en el libro de Administración. ${r.neo_contrato ? 'Neodata lo aplicó al contrato ' + r.neo_contrato + ' el ' + r.neo_aplicacion + ' por el mismo monto' : r.contrato_erp ? 'La póliza del ERP trae el contrato ' + r.contrato_erp : 'La referencia bancaria ' + r.ref + ' es del contrato ' + r.ref_contrato + ' en el catálogo de Neodata'}; ${NOMBRE_LETRA[L] || ''} → Lotes.`;
  } else if (r.producto === 'LIVING MADERAS') {
    c = `En ${dondeLibro} Administración lo marcó «LIVING MADERAS». No es lote, casa, memorial, seguro ni OOAM: se deja con el nombre que le puso Administración.`;
  } else if (r.producto === 'OTROS INGRESOS') {
    c = `En ${dondeLibro} Administración lo marcó «${r.libro_concepto}»: es la comisión e IVA que el banco devuelve por las terminales (negocios afiliados). No es pago de un cliente.`; tipo = 'Ingreso del banco (no es de cliente)';
  } else {
    tipo = 'Sin identificar';
    c = `No está en el libro de Administración (se buscó por póliza, folio, monto y fecha en octubre, noviembre y diciembre), ni en los depósitos de Neodata, ni su referencia bancaria (${r.ref || 'viene en 0'}) existe en el catálogo de clientes. Hay que preguntarle a Administración de quién es.`;
  }
  let confianza = r.n >= 3 || (r.libro && /póliza IC/.test(r.cruce_libro) && r.n >= 2 && !r.nota) ? 'alta' : r.n >= 2 ? 'media' : 'baja';
  if (tipo.startsWith('Reubicación') && r.libro && /póliza IC/.test(r.cruce_libro)) confianza = 'alta';
  let texto = (r.nota + c).replace(/\s+/g, ' ').trim();
  const proy = proyectos[r.empresa + ' ' + r.poliza + ' ' + r.monto] || '';
  const loteRef = r.libro_lote || r.contrato_erp || String(r.ref_contrato || '').split(' / ')[0];
  if (confianza === 'baja' && producto === 'MEMORIAL') { confianza = 'media'; }
  else if (confianza === 'baja' && producto !== 'POR IDENTIFICAR' && mismaPlaza(proy, loteRef)) { confianza = 'media'; texto += ` Además, la póliza del ERP es del proyecto ${proy}, de la misma plaza que el lote ${loteRef}.`; }
  const m = manual[llaveM(r)];
  if (m) { producto = m.producto; tipo = m.tipo || (tipo.startsWith('Sin') || tipo.startsWith('Ingreso del banco') ? 'Pago de cliente' : tipo); confianza = m.confianza; texto = 'Revisado a mano: ' + m.comentario; m.usado = true; }
  if (producto === 'POR IDENTIFICAR') confianza = 'baja';
  Object.assign(r, { producto_final: producto, tipo, confianza, comentario: texto });
}
const sinUsar = Object.values(manual).filter((x) => !x.usado).map((x) => x.k);
if (sinUsar.length) { console.error('Decisiones manuales sin pago:', sinUsar); process.exit(1); }
fs.writeFileSync(D + 'analisis/encontrados-con-comentario.json', JSON.stringify(R));
const S = (a) => a.reduce((s, r) => s + r.monto, 0); const g = {}; R.forEach((r) => { const k = r.producto_final + ' | ' + r.tipo; (g[k] = g[k] || []).push(r); });
Object.entries(g).sort((a, b) => S(b[1]) - S(a[1])).forEach(([k, a]) => console.log(String(a.length).padStart(5), S(a).toFixed(2).padStart(14), k));
console.log('\nEjemplos:'); ['LOTES', 'CASAS', 'MEMORIAL', 'TRASPASO INTERNO', 'POR IDENTIFICAR'].forEach((p) => { const r = R.find((x) => x.producto === p); console.log('-', p, ':', r.comentario.replace(/[A-ZÁÉÍÓÚÑ]{3,}( [A-ZÁÉÍÓÚÑ]{3,}){2,}/g, '<N>')); });
const largo = R.map((r) => r.comentario.length); console.log('\nlargo comentario min/max', Math.min(...largo), Math.max(...largo), 'vacíos', R.filter((r) => !r.comentario).length);
