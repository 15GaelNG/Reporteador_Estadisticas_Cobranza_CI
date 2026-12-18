/**
 * Esquema de compra de un pago de lote: '' normal · flex · reestructura | reubicacion | excedente | fusion (Upgrade) · sin-lote.
 * Los pagos no lo dicen: lo dice el lote. Upgrade sale del reporte de reestructura del CRM; Flex, del proyecto del COMER o del libro.
 * Flex es un esquema temporal: que un lote lo haya sido en otro mes no cuenta (decisión del usuario, 18-dic-2026).
 * No cambia montos ni productos. Regla completa en docs/motor-bancos.md › Esquema de compra.
 */
const fs = require('fs');
const path = require('path');
const { claveLote } = require('./tipos.cjs');

const ES_LOTE = /^[A-Z0-9]+-[A-ZÑ0-9]+-[A-Z]?\d+[A-Z]?$/;
const etapa = (lote) => lote.split('-').slice(0, 2).join('-');
const serie = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(v || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 + 25569 : null; };
/** Fecha del libro: número de Excel o texto d/m/aaaa; si no se entiende, fin de mes. */
function dia(v, finMes) {
  if (typeof v === 'number') return Math.floor(v);
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v || ''));
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) / 864e5 + 25569 : serie(v) || finMes;
}
function proceso(t) {
  const s = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return /^FUSION/.test(s) ? 'fusion' : /^REUBICACION EXCEDENTE/.test(s) ? 'excedente' : /^REUBICACION/.test(s) ? 'reubicacion' : /^REESTRUCTURA/.test(s) ? 'reestructura' : '';
}

/** Última descarga del reporte de reestructura: { dia, lotes: lote → [{ desde, esquema }] del más reciente al más viejo } */
function reporte(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  const d = fs.readdirSync(dir).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x) && fs.existsSync(path.join(dir, x, 'filas.jsonl'))).sort().pop();
  if (!d) return null;
  const filas = fs.readFileSync(path.join(dir, d, 'filas.jsonl'), 'utf8').split('\n').filter((x) => x.trim()).map((x) => JSON.parse(x));
  return { dia: d, lotes: indice(filas), raros: filas.filter((r) => !proceso(r.tipoProceso)).length };
}
function indice(filas) {
  const lotes = {};
  for (const r of filas) {
    const k = claveLote(r.nombreLote), desde = serie(r.fechaApartado), esquema = proceso(r.tipoProceso);
    if (ES_LOTE.test(k) && desde && esquema) (lotes[k] = lotes[k] || []).push({ desde, esquema });
  }
  Object.values(lotes).forEach((L) => L.sort((a, b) => b.desde - a.desde));
  return lotes;
}

/** de(renglón) → esquema. fuentes: { upgrade: índice, etapasFlex: [], finMes } */
function clasificador(f) {
  const etapas = new Set(f.etapasFlex || []);
  return (r) => {
    const k = claveLote(r.lote), hay = ES_LOTE.test(k);
    if (/\bFLEX\b/i.test(r.concepto || '') || (hay && etapas.has(etapa(k)))) return 'flex';
    if (!hay) return 'sin-lote';
    const d = dia(r.fecha, f.finMes), x = (f.upgrade[k] || []).find((p) => p.desde <= d);
    return x ? x.esquema : '';
  };
}

module.exports = { reporte, indice, clasificador, etapa };
