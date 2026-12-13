// Último paso antes del Excel: el producto de cada Encontrado lo decide la regla del SISTEMA
// (src/core/ProductoErp.js, validada contra Neodata). Si cambia respecto al análisis previo, el comentario
// se reescribe con la evidencia de la regla para que nunca diga "casa" donde el sistema dice "lote".
//   node aplicar-reglas-sistema.cjs <carpeta ERP> <AAAA-MM>
const fs = require('fs');
const path = require('path');
const { nucleo, RAIZ } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');
const Evidencia = require('../job/evidencia-erp.cjs');
const N = nucleo(); const PE = N.ProductoErp; const cfg = N.Clasifica.preparar({});
const [dir, mes] = process.argv.slice(2);
const D = 'C:/Users/Ciudad Maderas/reporteador-datos/analisis/encontrados-con-comentario.json';
const R = require(D);
const F = Evidencia.fuentesDe(JSON.parse(fs.readFileSync(path.join(RAIZ, 'tools/job/config.json'), 'utf8')), RAIZ);
const hoja1 = Fuentes.juntar(fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N))).hoja1;
const ev = Evidencia.construir(hoja1, mes, F).porLlave;
const porLlave = {}; for (const f of hoja1) porLlave[PE.llave(f)] = f;
const MES = { oct: 'octubre', nov: 'noviembre', dic: 'diciembre' };
const cambios = {}; let n = 0;
for (const r of R) {
  const k = r.empresa + '|' + String(r.poliza).replace(/\D/g, '') + '|' + Math.round(r.monto * 100);
  const f = porLlave[k]; if (!f) continue;
  const e = ev[k] || {}; const d = PE.decidir(f, e, cfg.reglas);
  const antes = r.producto_final;
  const nuevo = d.producto === 'POR CLASIFICAR' && antes === 'POR IDENTIFICAR' ? antes : d.producto;
  r.regla = d.regla + ' · ' + d.nombre;
  if (nuevo === antes) continue;
  n++; cambios[antes + ' → ' + nuevo] = (cambios[antes + ' → ' + nuevo] || 0) + r.monto;
  const lib = e.libro;
  const vig = e.referencia ? e.referencia.contratos.filter((c) => !c.cancelado) : [];
  const crm = Object.values(e.casas || {})[0];
  const partes = [];
  if (lib) partes.push(`En el libro de Administración (${lib.donde.replace(/ · (\w+) fila/, (m, x) => ', ' + (MES[x] || x) + ', fila')}) lo marcaron «${lib.concepto}»${lib.lote ? ' con el lote ' + lib.lote : ''}${lib.obs && /CASA/i.test(lib.obs) ? ' y la observación dice casa' : ''}.`);
  if (vig.length) partes.push(`La referencia bancaria ${e.referencia.ref} es del contrato ${vig.map((c) => c.contrato + ' (' + c.estatus + ')').join(', ')} en el catálogo de Neodata.`);
  if (crm) partes.push(`En el CRM Casas el lote tiene la casa ${crm === 'en_proceso' ? 'en proceso' : crm === 'finalizados' ? 'terminada' : 'cancelada'}.`);
  const dudoso = /confirmar/.test(d.motivo) && crm === 'en_proceso';
  const porque = nuevo === 'LOTES' && antes === 'CASAS' && dudoso
    ? 'Administración lo marcó casa, pero no escribió que sea enganche o apartado de la casa, y la casa sigue en proceso. En pagos así ya aplicados en Neodata, 4 de cada 7 fueron del lote: la evidencia no alcanza para decir casa. Se deja en Lotes con confianza BAJA; conviene confirmarlo con Administración.'
    : nuevo === 'LOTES' && antes === 'CASAS'
    ? 'Se pagó con la referencia del contrato del lote y no hay contrato de casa vigente (o la casa está cancelada): con esos datos, 98% de los pagos terminan aplicados al plan del lote en Neodata. La palabra "casa" de Administración sola no alcanza.'
    : nuevo === 'CASAS' ? 'La regla validada contra Neodata lo identifica como pago de la casa: ' + d.motivo + '.' : d.motivo + '.';
  r.producto_final = nuevo;
  r.confianza = d.confianza;
  r.comentario = (`Producto ${nuevo === 'LOTES' ? 'Lotes' : nuevo === 'CASAS' ? 'Casas' : nuevo} (antes ${antes}; corregido con la regla validada del sistema, ${d.regla}). ` + partes.join(' ') + ' ' + porque).replace(/\s+/g, ' ').trim();
}
fs.writeFileSync(D, JSON.stringify(R));
console.log('cambiados', n); Object.entries(cambios).forEach(([k, v]) => console.log('  ', k, v.toFixed(2)));
const S = {}; for (const r of R) S[r.producto_final] = (S[r.producto_final] || 0) + r.monto;
console.log(Object.entries(S).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v.toFixed(2)).join(' | '));
