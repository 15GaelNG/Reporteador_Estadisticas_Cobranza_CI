// Concepto de los pagos del COMER que no traen concepto (TRASPASO INTERNO, IDENTIFICADO DEL MES, OOAM y MODIFICACIÓN DE PAGOS), con la regla de mes:
//   documento de ENGANCHE / APARTADO → ENGANCHE · abono a capital → ABONO A CAPITAL · contado → PAGO DE CONTADO
//   mensualidad: v = mes de vencimiento (FechaDocumento), p = mes del depósito (FechaDeposito)
//     v == p → MES CORRIENTE · v < p → MES VENCIDO · v > p → MES ADELANTADO
// Validación: la misma regla sobre los pagos que Control Interno YA etiquetó (corriente/vencido/adelantado/enganche/abono)
// dice qué tanto reproduce su criterio. El producto sale de las mismas reglas del sistema (Producto.de, como Clasifica).
//   node tools/encontrados/concepto-comer.cjs <carpeta del mes con los COMER> <AAAA-MM> <salida.json>
const fs = require('fs');
const path = require('path');
const RAIZ = path.join(__dirname, '..', '..');
const { nucleo } = require(path.join(RAIZ, 'test/cargar.cjs'));
const F = require(path.join(RAIZ, 'tools/job/fuentes.cjs'));
const N = nucleo();
const [dir, mes, salida] = process.argv.slice(2);
const cfg = N.Clasifica.preparar({});

const MESES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, oct: 10, nov: 11, dic: 12 };
function ym(x) {
  if (x == null || x === '') return null;
  const n = Number(x);
  if (n > 30000 && n < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + n * 864e5); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
  const s = String(x).trim().toLowerCase();
  let m = /^(\d{4})-(\d{2})/.exec(s); if (m) return Number(m[1]) * 12 + Number(m[2]) - 1;
  m = /^(\d{1,2})\/([a-z]{3})\/(\d{4})/.exec(s); if (m && MESES[m[2]]) return Number(m[3]) * 12 + MESES[m[2]] - 1;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); if (m) return Number(m[3]) * 12 + Number(m[2]) - 1;
  return null;
}
const ETQ = { 'CESION DE DERECHOS': 'CESIÓN DE DERECHOS', 'MODIFICACION DE PAGOS': 'MODIFICACIÓN DE PAGOS' };
const clave = (x) => { const k = String(x || '').trim().toUpperCase().replace(/\s+/g, ' '); return ETQ[k] || k; };

/** Concepto por regla para un documento del COMER (null = no se puede decir). */
function concepto(desc, fdoc, fdep) {
  const d = String(desc || '').toUpperCase();
  if (/ENGANCHE|APARTADO/.test(d)) return 'ENGANCHE';
  if (/ABONO|CAPITAL/.test(d)) return 'ABONO A CAPITAL';
  if (/CONTADO/.test(d)) return 'PAGO DE CONTADO';
  const v = ym(fdoc), p = ym(fdep);
  if (v == null || p == null) return null;
  return v === p ? 'MES CORRIENTE' : v < p ? 'MES VENCIDO' : 'MES ADELANTADO';
}

const A_REPARTIR = new Set(['TRASPASO INTERNO', 'IDENTIFICADO DEL MES', 'OOAM', 'MODIFICACIÓN DE PAGOS']);
const PRUEBA = new Set(['ENGANCHE', 'ABONO A CAPITAL', 'MES CORRIENTE', 'MES ADELANTADO', 'MES VENCIDO', 'PAGO DE CONTADO']);
const reparto = {}, partes = {}, sistema = {}, matriz = {};   // partes: capital, interés y moratorio de cada reparto
let filasLeidas = 0;
for (const nombre of fs.readdirSync(dir).filter((n) => /COMER/i.test(n) && /\.xlsx$/i.test(n)).sort()) {
  const r = F.reconocer(nombre);
  if (!r || r.fuente.tipo !== 'comer') continue;
  const rs = r.rs;
  const h = N.Xlsx.hoja(F.lectorLocal(path.join(dir, nombre)), /^Editado$/i, { filas: 400000, cols: 30 });
  const v = h.valores, enc = v[0].map((x) => String(x).trim());
  const i = Object.fromEntries(enc.map((c, k) => [c, k]));
  for (const fila of v.slice(1)) {
    const etiqueta = clave(fila[i['Obs CI 1']]);
    if (!etiqueta) continue;
    const total = Number(fila[i.MontoTotalAplicadoDocumento]) || 0;
    const f = { rs, folio: fila[i.Folio], contrato: fila[i.Contrato], banco: fila[i.Banco], cuenta_banco: fila[i.CuentaBanco], nombre_proyecto: fila[i.NombreProyecto],
      desc_documento: fila[i.DescripcionDocumento], desc_plan: fila[i.DescripcionPlanPago], obs_ci1: etiqueta, total };
    const producto = N.Producto.de(cfg.reglas, 'comer', f);
    const c = concepto(f.desc_documento, fila[i.FechaDocumento], fila[i.FechaDeposito]);
    filasLeidas++;
    if (A_REPARTIR.has(etiqueta)) {
      const k = [rs, etiqueta, producto, c || 'POR REVISAR'].join('|');
      reparto[k] = (reparto[k] || 0) + total;
      const pt = (partes[k] = partes[k] || [0, 0, 0]);
      pt[0] += Number(fila[i.MontoPagoCapital]) || 0; pt[1] += Number(fila[i.MontoPagoInteres]) || 0;
      pt[2] += (Number(fila[i.MontoPagoMoratorio]) || 0) + (Number(fila[i.MontoPagoIvaMoratorio]) || 0);
      const ks = [rs, etiqueta, producto].join('|');
      sistema[ks] = (sistema[ks] || 0) + total;
    } else if (PRUEBA.has(etiqueta)) {
      const k = etiqueta + ' → ' + (c || 'sin dato');
      const x = (matriz[k] = matriz[k] || { n: 0, monto: 0 }); x.n++; x.monto += total;
    }
  }
}
// acierto de la regla contra la etiqueta de CI, por monto
const porEtq = {};
for (const [k, x] of Object.entries(matriz)) {
  const [etq, regla] = k.split(' → ');
  const e = (porEtq[etq] = porEtq[etq] || { n: 0, monto: 0, aciertaN: 0, aciertaMonto: 0 });
  e.n += x.n; e.monto += x.monto;
  if (etq === regla) { e.aciertaN += x.n; e.aciertaMonto += x.monto; }
}
const out = { mes, filasLeidas, reparto: Object.entries(reparto).map(([k, m]) => { const [rs, renglon, producto, concepto] = k.split('|'); const pt = partes[k] || [0, 0, 0], r2 = (x) => Math.round(x * 100) / 100;
  return { rs, renglon, producto, concepto, monto: r2(m), capital: r2(pt[0]), interes: r2(pt[1]), moratorio: r2(pt[2]) }; }),
  validacion: porEtq, matriz };
fs.writeFileSync(salida, JSON.stringify(out, null, 1));
console.log(mes, 'filas', filasLeidas);
for (const [e, x] of Object.entries(porEtq)) console.log(' ', e.padEnd(16), 'renglones', String(x.n).padStart(6), '· acierta', (x.aciertaN / x.n * 100).toFixed(1) + '%', '· por monto', (x.aciertaMonto / x.monto * 100).toFixed(1) + '%');
const totR = {}; out.reparto.forEach((r) => { const k = r.renglon + ' → ' + r.concepto; totR[k] = (totR[k] || 0) + r.monto; });
Object.entries(totR).sort().forEach(([k, m]) => console.log('  reparto', k.padEnd(40), m.toFixed(2).padStart(15)));
