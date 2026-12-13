// Los Encontrados de noviembre donde la regla nueva y la revisión a mano no coinciden: ¿qué dicen las fuentes?
const fs = require('fs');
const path = require('path');
const { nucleo, RAIZ } = require('../../../test/cargar.cjs');
const Fuentes = require('../../job/fuentes.cjs');
const Evidencia = require('../../job/evidencia-erp.cjs');
const N = nucleo(); const PE = N.ProductoErp; const cfg = N.Clasifica.preparar({});
const dir = 'C:/Users/Ciudad Maderas/reporteador-datos/erp/2026-11';
const F = Evidencia.fuentesDe(JSON.parse(fs.readFileSync(path.join(RAIZ, 'tools/job/config.json'), 'utf8')), RAIZ); F.revisiones = [];
const hoja1 = Fuentes.juntar(fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N))).hoja1;
const ev = Evidencia.construir(hoja1, '2026-11', F).porLlave;
const ref = {}; for (const r of require('C:/Users/Ciudad Maderas/reporteador-datos/analisis/encontrados-con-comentario.json')) ref[r.empresa + '|' + String(r.poliza).replace(/\D/g, '') + '|' + Math.round(r.monto * 100)] = r;
const G = {}; const lista = [];
for (const f of hoja1) {
  if (!/^Encontrados$/i.test(String(f.etiqueta).trim())) continue;
  const k = PE.llave(f); const e = ev[k] || {}; const d = PE.decidir(f, e, cfg.reglas); const r = ref[k];
  if (!r || r.producto_final === d.producto) continue;
  const lib = e.libro || {}; const conc = String(lib.concepto || '').toUpperCase(), obs = String(lib.obs || '').toUpperCase();
  const vig = e.referencia ? e.referencia.contratos.filter((c) => !c.cancelado) : [];
  const lote = (e.lote ? e.lote.contratos : []).filter((c) => !c.cancelado);
  const crm = Object.values(e.casas || {})[0] || '-';
  const g = [r.producto_final + '→' + d.producto, /CASA/.test(conc) ? 'concCASA' : /INGRESOS LOTES/.test(conc) ? 'concLOTES' : conc ? 'conc:' + conc.slice(0, 14) : 'sinLibro', /ENGANCHE CASA|ENG-CASA/.test(obs) ? 'obsENG-CASA' : /APARTADO CASA/.test(obs) ? 'obsAP-CASA' : /\bCASA\b/.test(obs) ? 'obsCASA' : '', 'crm:' + crm, 'ref:' + ([...new Set(vig.map((c) => c.estatus))].join('/') || '-'), 'lote:' + ([...new Set(lote.map((c) => c.estatus))].join('/') || '-')].filter(Boolean).join(' ');
  G[g] = G[g] || { n: 0, monto: 0 }; G[g].n++; G[g].monto += Number(f.cargo);
  lista.push({ rs: f.rs, poliza: f.num_poliza, monto: Number(f.cargo), folio: f.folio, revision: r.producto_final, regla: d.producto, grupo: g, lote: (e.libro && e.libro.lote) || (vig[0] && vig[0].contrato) || '' });
}
Object.entries(G).sort((a, b) => b[1].monto - a[1].monto).forEach(([k, v]) => console.log(String(v.n).padStart(4), v.monto.toFixed(0).padStart(10), ' ', k));
fs.writeFileSync('C:/Users/Ciudad Maderas/reporteador-datos/analisis/validacion/disputa-nov.json', JSON.stringify(lista, null, 1));
