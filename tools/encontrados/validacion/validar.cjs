// Validación de las reglas de producto del ERP contra la "verdad" de Neodata (dónde se aplicó el dinero).
//   node validar.cjs <neo-depositos.jsonl> [--salida dir]
// Llave A: Encontrados jul–nov que Neodata aplicó después (mismo folio y monto) → ¿la regla acertó?
// Llave B: pagos ya aplicados, ligados a su renglón del libro de Admon (lote + monto + fecha) → simulamos
//          que son Encontrados (sin Neodata) y medimos cada señal casa/lote.
// No imprime nombres: las observaciones se tapan.
const fs = require('fs');
const path = require('path');
const { nucleo, RAIZ } = require('../../../test/cargar.cjs');
const Fuentes = require('../../job/fuentes.cjs');
const Evidencia = require('../../job/evidencia-erp.cjs');
const N = nucleo();
const PE = N.ProductoErp;
const cfg = N.Clasifica.preparar({});
const DATOS = 'C:/Users/Ciudad Maderas/reporteador-datos';
const neoPath = process.argv[2];
const VENTANA = process.argv.includes('--ventana') ? Number(process.argv[process.argv.indexOf('--ventana') + 1]) : 3; // días entre depósito (libro) y fecha de la verdad
const SAL = process.argv.includes('--salida') ? process.argv[process.argv.indexOf('--salida') + 1] : path.join(DATOS, 'analisis/validacion');
fs.mkdirSync(SAL, { recursive: true });

const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
const sin0 = (s) => dig(s).replace(/^0+/, '');
const cent = (x) => Math.round(Number(String(x == null ? 0 : x).replace(/[^\d.-]/g, '')) * 100);
const mayus = (s) => String(s == null ? '' : s).toUpperCase().trim();
const serial = (v) => { if (typeof v === 'number') return v; const d = new Date(String(v).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? null : Math.round(d / 864e5) + 25569; };
const tapa = (s) => String(s || '').replace(/[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ]+( [A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑa-záéíóúñ]+){1,}/g, (m) => (/CASA|LOTE|ENGANCHE|APARTADO|MENS|PAGO|ABONO|CAPITAL|TRASPASO|INGRESO|DEPOSITO|PREDIAL|CANCEL/i.test(m) ? m : '<N>')).slice(0, 90);
const leerJsonl = (p) => fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const conf = JSON.parse(fs.readFileSync(path.join(RAIZ, 'tools/job/config.json'), 'utf8'));
const F = Evidencia.fuentesDe(conf, RAIZ); F.revisiones = [];

// ---------- la verdad: cómo lo aplicó Neodata ----------
const CASA_TXT = /CASA/;
const CASA_PROY = /-CAS-|-CAL$|CASAS/;
function verdad(filas) {
  const prods = new Set();
  for (const r of filas) {
    const emp = mayus(r.Empresa), c = mayus(r.Contrato || r.Vivienda), plan = mayus(r.Descri) + ' ' + mayus(r.Concepto), proy = mayus(r.proyecto);
    let p;
    if (emp === 'GPH') p = 'MANTENIMIENTO';
    else if (/^MM/.test(c) || /MEM/.test(proy) || /MEMORIAL/.test(plan)) p = 'MEMORIAL';
    else if (/FLEX/.test(plan + ' ' + proy)) p = 'MADERAS FLEX';
    else if (emp === 'MPS' || CASA_TXT.test(plan) || CASA_PROY.test(proy)) p = 'CASAS';
    else { const l = PE.letra(c); p = l === 'O' ? 'OOAM' : l === 'S' ? 'SEGUROS' : l === 'M' ? 'MANTENIMIENTO' : 'LOTES'; }
    prods.add(p);
  }
  return prods.size === 1 ? [...prods][0] : 'MIXTO:' + [...prods].sort().join('+');
}

console.time('carga');
const neo = leerJsonl(neoPath);
const porFolio = {};
for (const r of neo) { const k = mayus(r.Empresa) + '|' + sin0(r.FolioDeposito); if (sin0(r.FolioDeposito)) (porFolio[k] = porFolio[k] || []).push(r); }

// catálogo: contrato → referencia; referencia → contratos (con proyecto)
const cat = require(F.catalogo); const ci = (n) => cat.columnas.indexOf(n);
const refDe = {}, porRef = {}, porLote = {};
for (const f of cat.filas) {
  const r = sin0(f[ci('Referencia')]); const c = mayus(f[ci('Contrato')] || f[ci('Vivienda')]);
  const o = { contrato: c, estatus: f[ci('estatus')] || '', cancelado: f[ci('Cancelado')] === 'Sí', proyecto: f[ci('Proyecto')] || '', empresa: f[ci('Empresa')] };
  if (r) { (porRef[r] = porRef[r] || []).push(o); if (!o.cancelado || !refDe[c]) refDe[c] = r; }
  const kl0 = PE.llaveLote(c); if (kl0) (porLote[kl0] = porLote[kl0] || []).push(o);
}
// CRM casas
const crm = {}; const pref = { en_proceso: 3, finalizados: 2, cancelados: 1 };
for (const n of Object.keys(pref)) { const p = path.join(F.casas, n, 'filas.jsonl'); if (!fs.existsSync(p)) continue; for (const f of leerJsonl(p)) { const k = PE.llaveLote(f.nombreLote || f.lote); if (k && (!crm[k] || pref[n] > pref[crm[k]])) crm[k] = n; } }
console.timeEnd('carga');

// rasgos de cada caso, para probar variantes de la regla sin recorrer todo otra vez
const featA = [], featB = [];
// contrato de casa: estatus con CASA salvo "Apartado Casa" (es el lote con la casa apartada), o proyecto de casas
const esCasaC = (c) => (/CASA/i.test(c.estatus) && !/APARTADO/i.test(c.estatus)) || CASA_PROY.test(mayus(c.proyecto));
function rasgos(real, rs, e, d, proyErp, kl) {
  const lib = e.libro || {}; const conc = mayus(lib.concepto), obs = mayus(lib.obs);
  const vigRef = e.referencia ? e.referencia.contratos.filter((c) => !c.cancelado) : [];
  const vigLote = (porLote[kl] || []).filter((c) => !c.cancelado);
  return { real, pred: d.producto, regla: d.regla, rs: mayus(rs), libro: !!e.libro, via: lib.via || '',
    concCasa: /CASA/.test(conc), concLotes: /INGRESOS LOTES|PREDIAL|EXCEDENTE|CESI[OÓ]N|DESLINDE|GASTOS ADMIN|STP MES ANTERIOR/.test(conc), concTI: /TI OTRAS/.test(conc), concNoId: /NO IDENTIFICADO/.test(conc),
    obsCasa: /\bCASA\b|ENG-CASA|^\s*CASAS\s*$/.test(obs), obsEngCasa: /ENGANCHE CASA|ENG-CASA/.test(obs), obsApCasa: /APARTADO CASA/.test(obs),
    crm: crm[kl] || '', refEstCasa: vigRef.some((c) => /CASA/i.test(c.estatus)), refProyCasa: vigRef.some((c) => CASA_PROY.test(mayus(c.proyecto))), nRef: vigRef.length,
    loteEstCasa: vigLote.some((c) => /CASA/i.test(c.estatus)), loteProyCasa: vigLote.some((c) => CASA_PROY.test(mayus(c.proyecto))), nLote: vigLote.length,
    proyErpCasa: CASA_PROY.test(mayus(proyErp)), letra: PE.letra((lib.lote) || ''),
    refCasaC: vigRef.some(esCasaC), refLoteC: vigRef.some((c) => !esCasaC(c)), loteCasaC: vigLote.some(esCasaC),
    refEst: [...new Set(vigRef.map((c) => c.estatus))].join('/'), tieneRef: !!e.referencia };
}
const MESES = [['2026-07', DATOS + '/01. Estadisticas/2026/07. Julio'], ['2026-08', DATOS + '/01. Estadisticas/2026/08. Agosto'], ['2026-09', DATOS + '/01. Estadisticas/2026/09. Septiembre'], ['2026-10', DATOS + '/01. Estadisticas/2026/10. Octubre'], ['2026-11', DATOS + '/erp/2026-11']];
const informe = { A: {}, B: {} };
const matriz = (M, real, pred) => { M[real] = M[real] || {}; M[real][pred] = (M[real][pred] || 0) + 1; };

// ================= LLAVE A =================
const errA = [], MA = {}, porReglaA = {};
let totA = 0, conVerdad = 0, okA = 0;
for (const [mes, dir] of MESES) {
  if (!fs.existsSync(dir)) continue;
  const hoja1 = Fuentes.juntar(fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N))).hoja1;
  const ev = Evidencia.construir(hoja1, mes, F).porLlave;
  for (const f of hoja1) {
    if (!/^Encontrados$/i.test(String(f.etiqueta).trim())) continue;
    totA++;
    const filas = (porFolio[mayus(f.rs) + '|' + sin0(f.folio)] || []).filter((r) => Math.abs(cent(r.montodep) - cent(f.cargo)) <= 100);
    if (!filas.length) continue;
    conVerdad++;
    const real = verdad(filas);
    const e = Object.assign({}, ev[PE.llave(f)] || {}); delete e.neodata; // sin la respuesta
    const d = PE.decidir(f, e, cfg.reglas);
    matriz(MA, real, d.producto);
    featA.push(rasgos(real, f.rs, e, d, f.proyecto, PE.llaveLote((e.libro && e.libro.lote) || (e.referencia && e.referencia.contratos[0] && e.referencia.contratos[0].contrato) || filas[0].Contrato)));
    const k = d.regla; porReglaA[k] = porReglaA[k] || { n: 0, ok: 0 }; porReglaA[k].n++;
    if (d.producto === real) { okA++; porReglaA[k].ok++; }
    else errA.push({ mes, rs: f.rs, poliza: f.num_poliza, monto: Number(f.cargo), real, pred: d.producto, regla: d.regla, motivo: tapa(d.motivo), contratoNeo: filas[0].Contrato, plan: filas[0].Descri, proyNeo: filas[0].proyecto, proyErp: f.proyecto,
      libro: e.libro ? e.libro.concepto + ' | obs ' + tapa(e.libro.obs) + ' | lote ' + e.libro.lote : '—', crm: JSON.stringify(e.casas || {}), ref: e.referencia ? e.referencia.contratos.map((c) => c.contrato + '{' + c.estatus + (c.cancelado ? ',canc' : '') + '}').join(' ') : '—' });
  }
}
informe.A = { encontrados: totA, conVerdad, aciertos: okA, pct: +(okA / Math.max(1, conVerdad) * 100).toFixed(2), matriz: MA, porRegla: porReglaA, errores: errA.length };

// ================= LLAVE B =================
// libros de Admon por mes: razon|centavos → filas
const ABR = { '06': 'jun', '07': 'jul', '08': 'ago', '09': 'sep', '10': 'oct', '11': 'nov', '12': 'dic' };
const libroIdx = {};
for (const ab of Object.values(ABR)) {
  const p = path.join(F.libros, ab + '.json'); if (!fs.existsSync(p)) continue;
  for (const r of require(p).filas) { if (!(typeof r.INGRESOS === 'number' && r.INGRESOS > 0)) continue; const k = mayus(r.razon) + '|' + cent(r.INGRESOS); r._s = serial(r.FECHA); r._mes = ab; (libroIdx[k] = libroIdx[k] || []).push(r); }
}
const senales = {}; // señal → {casaReal, loteReal}
const marca = (s, real) => { senales[s] = senales[s] || { CASAS: 0, LOTES: 0 }; if (real === 'CASAS' || real === 'LOTES') senales[s][real]++; };
const MB = {}, errB = []; let ligados = 0, okB = 0, totB = 0, sinLibro = 0; const porReglaB = {};
const visto = new Set();
for (const [k, filas] of Object.entries(porFolio)) {
  const r0 = filas[0]; const fd = String(r0.fechadep || r0.FechaAplicacion || '').slice(0, 7);
  if (!(fd >= '2026-07' && fd <= '2026-11')) continue;
  const real = verdad(filas); if (/^MIXTO/.test(real)) continue;
  totB++;
  const contrato = mayus(r0.Contrato || r0.Vivienda); const kl = PE.llaveLote(contrato); const s = serial(r0.fechadep);
  const cands = (libroIdx[mayus(r0.Empresa) + '|' + cent(r0.montodep)] || []).filter((x) => !visto.has(x) && PE.llaveLote(x.LOTE) === kl && x._s && s && s - x._s >= -3 && s - x._s <= VENTANA);
  if (cands.length !== 1) { sinLibro++; continue; }
  const lb = cands[0]; visto.add(lb); ligados++;
  const ref = refDe[contrato];
  const e = { libro: { concepto: lb.CONCEPTO || '', lote: lb.LOTE || '', obs: lb['OBSERVACIONES ADMON'] || '', desc: lb.DESCRIPCION || '', via: 'poliza', donde: lb.libro + ' ' + lb._mes + ':' + lb.fila } };
  if (ref && porRef[ref]) e.referencia = { ref, contratos: porRef[ref] };
  if (porLote[kl]) e.lote = { contratos: porLote[kl] };
  const est = crm[kl]; if (est) e.casas = { [contrato]: est };
  const f = { rs: r0.Empresa, num_poliza: '0', cargo: r0.montodep, proyecto: '', desc_poliza: '' };
  const d = PE.decidir(f, e, cfg.reglas);
  // señales sueltas
  const conc = mayus(e.libro.concepto), obs = mayus(e.libro.obs);
  marca('todas', real);
  if (/CASA/.test(conc)) marca('S1 concepto Admon con CASA', real);
  if (/INGRESOS LOTES/.test(conc)) marca('S1b concepto INGRESOS LOTES', real);
  if (/\bCASA\b|ENG-CASA/.test(obs)) marca('S2 obs Admon con CASA', real);
  if (/ENGANCHE CASA/.test(obs)) marca('S2b obs ENGANCHE CASA', real);
  if (/APARTADO CASA/.test(obs)) marca('S2c obs APARTADO CASA', real);
  if (est === 'en_proceso') marca('S3 CRM en proceso', real);
  if (est === 'finalizados') marca('S3b CRM finalizada', real);
  if (est === 'cancelados') marca('S3c CRM cancelada', real);
  if (!est) marca('S3d no está en CRM', real);
  const vig = e.referencia ? e.referencia.contratos.filter((c) => !c.cancelado) : [];
  if (vig.some((c) => /CASA/i.test(c.estatus))) marca('S4 catálogo estatus CASA', real);
  if (vig.some((c) => CASA_PROY.test(mayus(c.proyecto)))) marca('S5 catálogo proyecto -CAS-/-CAL', real);
  if (vig.length > 1) marca('S6 ref con varios contratos vigentes', real);
  if (mayus(r0.Empresa) === 'MPS') marca('S7 empresa MPS', real);
  matriz(MB, real, d.producto);
  featB.push(rasgos(real, r0.Empresa, e, d, '', kl));
  const kr = d.regla; porReglaB[kr] = porReglaB[kr] || { n: 0, ok: 0 }; porReglaB[kr].n++;
  if (d.producto === real) { okB++; porReglaB[kr].ok++; }
  else if (errB.length < 4000) errB.push({ mes: fd, rs: r0.Empresa, contrato, real, pred: d.producto, regla: d.regla, motivo: tapa(d.motivo), plan: r0.Descri, proyNeo: r0.proyecto, concepto: e.libro.concepto, obs: tapa(e.libro.obs), crm: est || '—', ref: vig.map((c) => c.contrato + '{' + c.estatus + '|' + c.proyecto.slice(-8) + '}').join(' ') });
}
informe.B = { depositosCasaLote: totB, ligadosAlLibro: ligados, sinLibroUnico: sinLibro, aciertos: okB, pct: +(okB / Math.max(1, ligados) * 100).toFixed(2), matriz: MB, porRegla: porReglaB, senales };
fs.writeFileSync(path.join(SAL, 'rasgos-A.json'), JSON.stringify(featA));
fs.writeFileSync(path.join(SAL, 'rasgos-B.json'), JSON.stringify(featB));
fs.writeFileSync(path.join(SAL, 'informe.json'), JSON.stringify(informe, null, 1));
fs.writeFileSync(path.join(SAL, 'errores-A.json'), JSON.stringify(errA, null, 1));
fs.writeFileSync(path.join(SAL, 'errores-B.json'), JSON.stringify(errB, null, 1));
console.log(JSON.stringify({ A: Object.assign({}, informe.A), B: Object.assign({}, informe.B) }, null, 1));
