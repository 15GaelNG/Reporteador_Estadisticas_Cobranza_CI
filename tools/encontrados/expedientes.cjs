// Arma un "expediente" por Encontrado con la evidencia CRUDA de cada fuente (no con mis conclusiones),
// le pone una calificación de dificultad y escribe un texto compacto para revisarlo a mano.
// Sin nombres: las descripciones libres se tapan (<N>) y no se imprimen nombre ni ncliente de Neodata.
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const R = require(D + 'analisis/encontrados-con-comentario.json');
const L = require(D + 'analisis/polizas-todas-lineas.json');
const libros = {}; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => { libros[m + '|' + f.libro + '|' + f.fila] = f; });
const neo = {}; fs.readFileSync(D + 'neo/depositos-2026-12-12/filas.jsonl', 'utf8').split('\n').filter(Boolean).forEach((l) => { const x = JSON.parse(l); (neo[String(x.FolioDeposito)] = neo[String(x.FolioDeposito)] || []).push(x); });
const cat = require(D + 'neo/catalogo-clientes.json'); const ci = Object.fromEntries(cat.columnas.map((c, i) => [c, i]));
const porRef = {}; cat.filas.forEach((f) => { const r = String(f[ci.Referencia] || '').trim(); if (r) (porRef[r] = porRef[r] || []).push(f[ci.Contrato] + '{' + f[ci.estatus] + (f[ci.Cancelado] === 'Sí' ? ',canc' : '') + '}[' + f[ci.Empresa] + ']'); });
const cent = (x) => Math.round(Number(x || 0) * 100);
const tapa = (s) => String(s || '').replace(/\s+/g, ' ').replace(/\b[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ.]{1,}(?:\s+(?:DE|DEL|LA|LOS|Y|[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ.]{1,})){1,}\b/g, (m) => (/^(INGRESOS?|SPEI|DEPOSITO|PAGO|TRANSF|ABONO|ENTREGA|TRASPASO|COMISION|IVA|NO IDENTIFICADOS?|STP|BANCO|CUENTA|REF|CONCEPTO|MENS|CAPITAL)/.test(m) && m.split(' ').length <= 3 ? m : '<N>')).slice(0, 170);
const lin = {}; L.forEach((l) => { (lin[l.empresa + '|' + l.NumPoliza] = lin[l.empresa + '|' + l.NumPoliza] || []).push(l); });
const base = (s) => { const m = String(s || '').toUpperCase().replace(/\s+/g, '-').match(/^([A-Z0-9]+)-.*?-?0*(\d+)(-C\d*)?$/); return m ? m[1] + '|' + m[2] : ''; };
const letra = (s) => (String(s || '').toUpperCase().match(/^[A-Z0-9]+-[A-Z0-9Ñ]*?([A-Z])-\d/) || [])[1] || '';
const out = [];
for (const r of R) {
  const num = String(r.poliza).replace(/\D/g, '');
  const ls = (lin[r.empresa + '|' + num] || []);
  const mias = ls.filter((l) => cent(l.Cargo) === cent(r.monto) || cent(l.Abono) === cent(r.monto));
  const erpTxt = [...new Set(mias.map((l) => [l.Cuenta, tapa(l.DescripcionPolizaDet || l.DescripcionPoliza), l.Proyecto, l.Referencia, l.CodigoCliente].filter(Boolean).join(' · ')))];
  const lb = r.libro ? libros[r.libro_mes + '|' + r.libro + '|' + r.libro_fila] : null;
  const nd = r.folio ? (neo[String(r.folio)] || []).filter((x) => x.empresa === r.empresa || x.Empresa === r.empresa || true) : [];
  const ndRes = [...new Set(nd.map((x) => x.Contrato + ' ' + String(x.FechaAplicacion || '').slice(0, 10) + ' $' + x.montodep + ' ' + (x.Banco || '') + ' ' + (x.CuentaBanco || '') + ' «' + (x.Concepto || '') + '/' + (x.Descri || '') + '»'))].slice(0, 4);
  const refs = r.ref ? porRef[String(r.ref)] || [] : [];
  const lotes = [r.libro_lote, r.neo_contrato && r.neo_contrato.split(' / ')[0], r.contrato_erp, ...String(r.ref_contrato || '').split(' / ')].filter(Boolean).filter((x) => !/^MMCQRO|NO IDENT|RENOMBRAR/i.test(x));
  const distintos = new Set(lotes.map(base).filter(Boolean)).size;
  const letras = new Set(lotes.map(letra).filter(Boolean));
  let dif = 0; const por = [];
  const add = (p, w) => { dif += w; por.push(p); };
  if (!r.libro) add('sin libro', 4);
  if (r.cruce_libro && !/póliza IC/.test(r.cruce_libro)) add('empate débil', 3);
  if (r.n <= 1) add('≤1 fuente', 3); else if (r.n === 2) add('2 fuentes', 1);
  if (distintos > 1) add('lotes distintos', 3);
  if (letras.size > 1) add('letras distintas', 3);
  if (r.tipo !== 'Pago de cliente') add(r.tipo, 2);
  if (/NO IDENT|sin concepto|Referencia|Contrato en|SALIDAS/.test(r.base)) add('base indirecta', 2);
  if (r.nota) add('nota', 3);
  if (r.producto_final === 'MEMORIAL' && !/MEMORIAL/.test(r.libro_concepto || '')) add('memorial sin concepto', 2);
  if (r.producto_final === 'CASAS' && r.crm_casas !== 'en_proceso') add('casas no en proceso', 1);
  if (r.libro && lb && cent(lb.INGRESOS) !== cent(r.monto)) add('monto libro ≠', 4);
  out.push({ k: r.empresa + ' ' + r.poliza + ' ' + r.monto, r, dif, por, erpTxt, lb: lb && { fecha: String(lb.FECHA).slice(0, 10), desc: tapa(lb.DESCRIPCION), ing: lb.INGRESOS, folio: tapa(lb['FOLIO/VOUCHER']), lote: lb.LOTE, conc: lb.CONCEPTO, polIC: lb['POLIZA IC'], obs: tapa(lb['OBSERVACIONES ADMON']), conta: tapa(lb['DESCRIPCION POLIZA (CONTA)']) }, ndRes, refs: refs.slice(0, 4), lineasPoliza: ls.length });
}
out.sort((a, b) => b.dif - a.dif);
fs.writeFileSync(D + 'analisis/expedientes.json', JSON.stringify(out));
const txt = out.map((e, i) => { const r = e.r; return `#${i + 1} [${e.dif}: ${e.por.join(', ')}]\n  ERP  ${r.empresa} ${r.cuenta} ${r.fecha} ${r.poliza} folio ${r.folio || '-'} $${r.monto} ref ${r.ref || '-'} | ${e.erpTxt.join(' || ') || '(sin línea con ese monto)'}\n` +
  `  LIB  ${e.lb ? `${r.libro} ${r.libro_mes}:${r.libro_fila} ${e.lb.fecha} $${e.lb.ing} «${e.lb.conc || ''}» lote ${e.lb.lote || '-'} polIC ${e.lb.polIC || '-'} | ${e.lb.desc} | obs ${e.lb.obs || '-'} | conta ${e.lb.conta || '-'}` : '(sin renglón)'}\n` +
  `  NEO  ${e.ndRes.join(' ; ') || '-'}   REF→ ${e.refs.join(' ; ') || '-'}   CRM ${r.crm_casas || '-'}\n  DICTAMEN ${r.producto_final} · ${r.tipo}${r.contrapartida ? ' · salida: ' + r.contrapartida : ''}`; }).join('\n');
fs.writeFileSync(D + 'analisis/expedientes.txt', txt);
const h = {}; out.forEach((e) => { const k = e.dif >= 6 ? '≥6' : e.dif >= 3 ? '3-5' : e.dif >= 1 ? '1-2' : '0'; h[k] = (h[k] || 0) + 1; });
console.log(h, 'top20%', out[Math.floor(out.length * 0.2)].dif);
