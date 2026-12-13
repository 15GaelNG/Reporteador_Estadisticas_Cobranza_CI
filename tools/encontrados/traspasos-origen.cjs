// Para cada Encontrado que llegó como "Entrega de Recursos" (INGRESOS TI OTRAS EMPRESAS) o salió como SALIDAS TI:
// ¿cuál es el depósito ORIGINAL del cliente? Se busca en todos los libros un renglón "SALIDAS TI OTRAS EMPRESAS"
// (o NO IDENTIFICADOS/INGRESOS) del mismo lote, con monto igual o que sume el total. Si existe → el cliente pagó en
// otra cuenta del grupo (dinero nuevo, solo cambió de empresa). Si no, y viene de la concentradora con REUBICACIÓN o un
// monto grande → reubicación/reestructura (dinero que ya estaba en el grupo).
const fs = require('fs');
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/';
const E = require(D + 'analisis/expedientes.json');
const F = []; for (const m of ['oct', 'nov', 'dic']) require(D + 'bancos/2026/' + m + '.json').filas.forEach((f) => F.push(Object.assign({ mes: m }, f)));
const lib = {}; F.forEach((f) => { lib[f.mes + '|' + f.libro + '|' + f.fila] = f; });
const cent = (x) => Math.round(Number(String(x || 0).replace(/[^\d.-]/g, '')) * 100);
const llave = (s) => { const m = String(s || '').toUpperCase().replace(/\s+/g, '-').match(/^([A-Z0-9]+)-([A-Z]+?)[A-Z]?-0*(\d+)/); return m ? m[1] + '|' + m[2].slice(0, 3) + '|' + m[3] : ''; };
const out = [];
for (const e of E.filter((x) => /Traspaso|otra empresa/.test(x.r.tipo))) {
  const r = e.r; const f = lib[r.libro_mes + '|' + r.libro + '|' + r.libro_fila] || {};
  const desc = String(f.DESCRIPCION || ''); const obs = String(f['OBSERVACIONES ADMON'] || '');
  const tot = (desc.match(/por ([\d,]+\.\d{2})/) || [])[1]; const total = tot ? cent(tot.replace(/,/g, '')) : cent(r.monto);
  const origenCta = (desc.match(/de la cuenta (\d+)/) || [])[1] || '';
  const k = llave(r.libro_lote);
  const fechaR = new Date(r.fecha);
  const cand = F.filter((x) => x !== f && /SALIDAS TI|NO IDENTIFICADO|INGRESOS/.test(String(x.CONCEPTO || '')) && !/INGRESOS TI/.test(String(x.CONCEPTO || '')) && llave(x.LOTE) === k && k
    && (cent(x.INGRESOS) === cent(r.monto) || cent(x.INGRESOS) === total) && (fechaR - new Date(String(x.FECHA).slice(0, 10))) / 864e5 >= -3 && (fechaR - new Date(String(x.FECHA).slice(0, 10))) / 864e5 <= 75);
  const salidaTI = cand.find((x) => /SALIDAS TI/.test(x.CONCEPTO)) || null;
  const pista = /REUBIC|REESTRUC/i.test(obs) ? 'REUBICACION' : /ENGANCHE|ENG-|ENGAPR/i.test(obs + desc) ? 'ENGANCHE' : /^MMCQRO/.test(r.libro_lote) ? 'MEMORIAL' : /Mensualidad|Ref3/.test(desc) && !/Entrega de Recursos/.test(desc) ? 'MENSUALIDAD' : '';
  let tipo;
  if (r.empresa && /SALIDAS TI/.test(r.libro_concepto)) tipo = 'cliente-otra-empresa-sale';
  else if (salidaTI || ['ENGANCHE', 'MEMORIAL', 'MENSUALIDAD'].includes(pista)) tipo = 'cliente-otra-cuenta';
  else tipo = 'reubicacion';
  out.push({ k: e.k, empresa: r.empresa, poliza: r.poliza, monto: r.monto, lote: r.libro_lote, total: total / 100, origenCta, pista, tipo,
    origen: salidaTI ? `${salidaTI.libro} ${salidaTI.mes}:${salidaTI.fila} ${String(salidaTI.FECHA).slice(0, 10)} $${salidaTI.INGRESOS} «${salidaTI.CONCEPTO}»` : '' });
}
fs.writeFileSync(D + 'analisis/traspasos-origen.json', JSON.stringify(out, null, 1));
out.forEach((o, i) => console.log(String(i + 1).padStart(2), o.empresa, String(o.monto).padStart(10), (o.lote || '').padEnd(20), (o.pista || '-').padEnd(11), o.tipo.padEnd(26), o.origen || ('origen cta ' + o.origenCta)));
const s = {}; out.forEach((o) => { s[o.tipo] = s[o.tipo] || [0, 0]; s[o.tipo][0]++; s[o.tipo][1] += o.monto; }); console.log(s);
