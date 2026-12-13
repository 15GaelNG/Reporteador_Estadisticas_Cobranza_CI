// Cruce de los Encontrados de noviembre contra libros de Admon (oct/nov/dic) y depósitos de Neodata (nov-dic).
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const j = require(D + 'analisis/pagos_2026-11.json');
const H = j.encabezado, c = (n) => H.indexOf(n);
const dig = (s) => String(s ?? '').replace(/\D/g, ''), sin0 = (s) => s.replace(/^0+/, '');
const cent = (x) => Math.round(Number(x) * 100);
const serial = (iso) => { const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? null : Math.round(d / 864e5) + 25569; };
const iso = (s) => new Date((s - 25569) * 864e5).toISOString().slice(0, 10);
// ---------- libros ----------
const L = [];
for (const m of ['nov', 'dic', 'oct']) { const p = D + 'bancos/2026/' + m + '.json'; if (fs.existsSync(p)) require(p).filas.forEach((f) => { if (typeof f.INGRESOS === 'number' && f.INGRESOS > 0 && f.INGRESOS < 50e6) { f._mes = m; f._s = serial(f.FECHA); L.push(f); } }); }
const libros = {}; for (const f of L) if (!libros[f.libro]) libros[f.libro] = { razon: f.razon, nums: (f.libro.match(/\d{4,}/g) || []).map(sin0) };
const librosDe = (razon, cta) => { const k = sin0(dig(cta)); return Object.entries(libros).filter(([, v]) => v.razon === razon && v.nums.some((n) => n === k || n.startsWith(k) || k.startsWith(n) || (k.length === 4 && n.endsWith(k)))).map(([n]) => n); };
const idx = {}; for (const f of L) { const p = (idx[f.libro] = idx[f.libro] || { pol: {}, fol: {}, monto: {} }); const pol = dig(f['POLIZA IC']); if (pol) (p.pol[pol] = p.pol[pol] || []).push(f); const fol = sin0(dig(f['FOLIO/VOUCHER'])); if (fol) (p.fol[fol] = p.fol[fol] || []).push(f); (p.monto[cent(f.INGRESOS)] = p.monto[cent(f.INGRESOS)] || []).push(f); }
const usados = new Set(); const libre = (a) => (a || []).filter((f) => !usados.has(f));
const orden = { nov: 0, dic: 1, oct: 2 };
// ---------- neodata ----------
const N = {};
for (const ln of fs.readFileSync(D + 'neo/depositos-2026-12-12/filas.jsonl', 'utf8').trim().split('\n')) {
  const o = JSON.parse(ln); const fol = sin0(dig(o.FolioDeposito)); if (!fol) continue;
  const k = o.Empresa + '|' + fol; const n = (N[k] = N[k] || { porC: {}, contratos: new Set(), aplic: new Set(), filas: 0 });
  n.porC[o.Contrato] = Math.max(n.porC[o.Contrato] || 0, Number(o.montodep) || 0); n.monto = Object.values(n.porC).reduce((s, x) => s + x, 0); n.contratos.add(o.Contrato); n.aplic.add(String(o.FechaAplicacion).slice(0, 10)); n.filas++;
}
// ---------- producto ----------
const letra = (lote) => { const m = String(lote || '').toUpperCase().match(/^[A-Z0-9]+-[A-Z0-9Ñ]*?([A-Z])-\d+/); return m ? m[1] : ''; };
const porLetra = { H: 'LOTES', C: 'LOTES', O: 'OOAM', S: 'SEGUROS' };
const CONC = [
  [/TI OTRAS EMPRESAS/, 'TRASPASO INTERNO'], [/MEMORIAL/, 'MEMORIAL'], [/CASA/, 'CASAS'], [/PROTECCION MADERAS/, 'SEGUROS'],
  [/TOMA|CONSUMO|MEDIDOR|RECONEXION|PIPA|FACTIBILIDAD|OOAM/, 'OOAM'], [/FLEX/, 'FLEX'], [/INGRESOS LOTES/, 'LOTES'],
  [/PREDIAL/, 'LOTES'], [/EXCEDENTE|CESI[OÓ]N|DESLINDE|GASTOS ADMIN/, 'LOTES'], [/LIVING/, 'LIVING MADERAS'], [/NO IDENTIFICADO/, 'POR IDENTIFICAR'],
  [/COMISION E IVA POR NEGOCIOS AFILIADOS/, 'OTROS INGRESOS'], [/CONTABILIDAD/, 'CONTABILIDAD'],
];
const deConcepto = (k) => { for (const [re, p] of CONC) if (re.test(String(k || '').toUpperCase())) return p; return ''; };
// ---------- cruce ----------
const enc = j.filas.filter((f) => f[c('Etiqueta')] === 'Encontrados');
const out = [];
for (const e of enc) {
  const razon = e[c('Empresa')], monto = cent(e[c('Cargo')]) - cent(e[c('Abono')] || 0);
  const pol = dig(e[c('NumPoliza')]), fol = sin0(dig(e[c('Folio')])), fecha = Number(e[c('Fecha')]);
  const cands = librosDe(razon, e[c('Cta. Banco')]);
  let hit = null, via = '';
  const prueba = (fn, v) => { if (hit) return; for (const lb of cands) { const p = idx[lb]; if (!p) continue; const a = fn(p).sort((x, y) => orden[x._mes] - orden[y._mes]); if (a.length) { hit = a[0]; via = v; return; } } };
  prueba((p) => libre(p.pol[pol]).filter((f) => cent(f.INGRESOS) === monto), 'póliza IC + monto');
  if (fol) prueba((p) => libre(p.fol[fol]).filter((f) => cent(f.INGRESOS) === monto), 'folio + monto');
  prueba((p) => { const a = libre(p.monto[monto]).filter((f) => f._s && Math.abs(f._s - fecha) <= 3); if (a.length === 1) return a; return a.filter((f) => f._s === fecha).length === 1 ? a.filter((f) => f._s === fecha) : []; }, 'monto + fecha');
  if (hit) usados.add(hit);
  const neo = fol ? N[razon + '|' + fol] : null;
  const contratoNeo = neo ? [...neo.contratos].join(' / ') : '';
  const pConc = hit ? deConcepto(hit.CONCEPTO) : '';
  const loteLibro = hit ? String(hit.LOTE || '') : '';
  const contratoERP = String(e[c('Contrato')] || '');
  const pLetra = porLetra[letra(contratoNeo.split(' / ')[0] || loteLibro || contratoERP)] || (/^MMCQRO/.test(loteLibro + contratoERP) ? 'MEMORIAL' : '');
  // decisión: el concepto de Admon manda en traspasos / memorial / seguros / ooam; si no, la letra del contrato
  let producto = '', base = '';
  if (pConc === 'TRASPASO INTERNO') { producto = 'TRASPASO INTERNO'; base = 'Libro Admon: ' + hit.CONCEPTO; }
  else if (pConc === 'POR IDENTIFICAR' && pLetra) { producto = pLetra; base = 'Lote del libro Admon (marcado NO IDENTIFICADO)'; }
  else if (pConc && pConc !== 'LOTES' && pConc !== 'CONTABILIDAD') { producto = pConc; base = 'Libro Admon: ' + hit.CONCEPTO; }
  else if (pLetra) { producto = pLetra; base = contratoNeo ? 'Contrato en Neodata' : (loteLibro ? 'Lote del libro Admon' : 'Contrato en la póliza'); }
  else if (pConc) { producto = pConc; base = 'Libro Admon: ' + hit.CONCEPTO; }
  else { producto = e[c('Producto')] || 'POR IDENTIFICAR'; base = 'Sin renglón en libro ni Neodata (' + (e[c('Cómo se supo')] || '') + ')'; }
  out.push({
    empresa: razon, cuenta: e[c('Cta. Banco')], fecha: iso(fecha), poliza: e[c('TipoPoliza')] + ' ' + e[c('NumPoliza')], folio: fol, monto: monto / 100,
    producto, base, producto_antes: e[c('Producto')],
    libro: hit ? hit.libro : '', libro_mes: hit ? hit._mes : '', libro_fila: hit ? hit.fila : '', libro_concepto: hit ? hit.CONCEPTO : '', libro_lote: loteLibro, libro_obs: hit ? (hit['OBSERVACIONES ADMON'] || '') : '', cruce_libro: via,
    neo_contrato: contratoNeo, neo_aplicacion: neo ? [...neo.aplic].sort().join(' / ') : '', neo_monto: neo ? Math.round(neo.monto * 100) / 100 : '', neo_cuadra: neo ? Math.abs(neo.monto * 100 - monto) < 2 : '',
    contrato_erp: contratoERP,
  });
}
fs.writeFileSync(D + 'analisis/encontrados-cruce-final.json', JSON.stringify(out));
const S = (a) => a.reduce((s, r) => s + r.monto, 0);
const grupo = (fn) => { const g = {}; out.forEach((r) => { const k = fn(r); (g[k] = g[k] || []).push(r); }); return Object.entries(g).sort((a, b) => S(b[1]) - S(a[1])); };
console.log('Encontrados', out.length, S(out).toFixed(2));
console.log('\nPRODUCTO FINAL'); grupo((r) => r.producto).forEach(([k, a]) => console.log('  ', k.padEnd(18), String(a.length).padStart(5), S(a).toFixed(2).padStart(14)));
console.log('\nBASE'); grupo((r) => r.base.replace(/: .*/, '')).forEach(([k, a]) => console.log('  ', k.padEnd(40), a.length, S(a).toFixed(2)));
console.log('\nLIBRO: cruce'); grupo((r) => r.cruce_libro ? r.cruce_libro + ' (' + r.libro_mes + ')' : 'sin renglón').forEach(([k, a]) => console.log('  ', k.padEnd(30), a.length, S(a).toFixed(2)));
console.log('\nNEODATA'); grupo((r) => !r.folio ? 'sin folio (memorial)' : r.neo_contrato ? ('aplicado ' + (r.neo_cuadra ? 'monto cuadra' : 'monto NO cuadra') + ' · ' + (r.neo_aplicacion.slice(0, 7))) : 'no está en Neodata').forEach(([k, a]) => console.log('  ', k.padEnd(40), a.length, S(a).toFixed(2)));
console.log('\nANTES → AHORA'); grupo((r) => r.producto_antes + ' → ' + r.producto).forEach(([k, a]) => console.log('  ', k.padEnd(36), a.length, S(a).toFixed(2)));
