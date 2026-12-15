// Propuesta de a quién aplicar cada pago no aplicado / no especificado del ERP (Hoja1), con el motor del sistema.
// Uso: node propuestas.cjs <carpeta ERP> <AAAA-MM> <salida.csv>
// Formato común con la sesión de Memorial/OOAM: una fila por póliza, columnas fijas (ver COLS).
const fs = require('fs');
const path = require('path');
const RAIZ = 'C:/Users/Ciudad Maderas/reporteador';
const { nucleo } = require(path.join(RAIZ, 'test/cargar.cjs'));
const Fuentes = require(path.join(RAIZ, 'tools/job/fuentes.cjs'));
const Evidencia = require(path.join(RAIZ, 'tools/job/evidencia-erp.cjs'));
const N = nucleo();
const [dir, mes, salida] = process.argv.slice(2);
const CONF = JSON.parse(fs.readFileSync(path.join(RAIZ, 'tools/job/config.json'), 'utf8'));
const fuentes = Evidencia.fuentesDe(CONF, RAIZ);
const partes = fs.readdirSync(dir).filter((f) => Fuentes.reconocer(f) && /ERP\.xlsx$/i.test(f)).map((f) => Fuentes.leer(path.join(dir, f), f, N));
const hoja1 = Fuentes.juntar(partes).hoja1;
const ev = Evidencia.construir(hoja1, mes, fuentes);
const cfg = N.Clasifica.preparar({});
const ORIGEN = 'C:/Users/Ciudad Maderas/reporteador-datos/analisis/traspasos-origen.json';
// traspasos-origen.json usa la llave 'RS IC póliza monto'; se pasa a la del sistema (RS|póliza|centavos)
const tras = fs.existsSync(ORIGEN) ? Object.fromEntries(require(ORIGEN).map((o) => { const [rs, , pol, m] = String(o.k).split(' '); return [rs + '|' + pol + '|' + Math.round(Number(m) * 100), o]; })) : {};
const kl = Evidencia.llaveLote;
// fecha de aplicación en Neodata por empresa|folio (la más temprana), para la columna fecha_aplicacion
const sin0 = (x) => String(x == null ? '' : x).replace(/\D/g, '').replace(/^0+/, '');
const fApl = {};
if (fuentes.depositos && fs.existsSync(fuentes.depositos)) {
  for (const l of fs.readFileSync(fuentes.depositos, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const o = JSON.parse(l); const fol = sin0(o.FolioDeposito); if (!fol) continue;
    const kk = String(o.Empresa || '').toUpperCase() + '|' + fol, fa = String(o.FechaAplicacion || '').slice(0, 10);
    if (fa && !(fApl[kk] <= fa)) fApl[kk] = fa;
  }
}

const COLS = ['empresa', 'poliza', 'fecha_banco', 'monto', 'etiqueta_erp', 'motor', 'producto', 'concepto', 'lote_propuesto', 'id_venta',
  'fuentes_lote', 'fuentes_coinciden', 'acuerdo_lote', 'confianza', 'regla', 'traspaso', 'ya_en_neodata', 'evidencia', 'fecha_aplicacion'];
const filas = [];
const cuenta = { total: 0, conLote: 0, porConf: {}, porProd: {}, coinciden2: 0, traspaso: {} };
const fecha = (s) => { const n = Number(s); return n > 30000 && n < 80000 ? new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10) : String(s || '').slice(0, 10); };
for (const f of hoja1) {
  const et = String(f.etiqueta || '').trim();
  if (!/^(Encontrados|No Especificado|No Encontrado)$/i.test(et)) continue;
  const k = N.ProductoErp.llave(f);
  const e = ev.porLlave[k] || {};
  const d = N.ProductoErp.decidir(f, e, cfg.reglas);
  // candidatos de lote por fuente
  const cand = {};
  if (e.neodata && e.neodata.contratos[0]) cand.neodata = e.neodata.contratos[0];
  if (e.libro && kl(e.libro.lote)) cand.libro = e.libro.lote;
  const refVivo = e.referencia && (e.referencia.contratos.find((c) => !c.cancelado) || e.referencia.contratos[0]);
  if (refVivo) cand.referencia = refVivo.contrato;
  const llaves = Object.values(cand).map(kl).filter(Boolean);
  const votos = {}; llaves.forEach((x) => { votos[x] = (votos[x] || 0) + 1; });
  const mejor = Object.entries(votos).sort((a, b) => b[1] - a[1])[0];
  const lote = mejor ? (cand.neodata && kl(cand.neodata) === mejor[0] ? cand.neodata : cand.referencia && kl(cand.referencia) === mejor[0] ? cand.referencia : cand.libro) : '';
  // validación: lo que propondríamos SIN Neodata (solo libro + referencia) contra donde Neodata sí lo aplicó
  const sinNeo = [cand.referencia, cand.libro].filter((x) => kl(x));
  const loteSinNeo = sinNeo.length ? sinNeo[0] : '';
  // ¿libro y referencia dicen el mismo lote?
  const caso = cand.libro && cand.referencia ? (kl(cand.libro) === kl(cand.referencia) ? 'libro y referencia coinciden' : 'libro y referencia NO coinciden') : sinNeo.length ? 'una sola fuente (' + (cand.libro ? 'libro' : 'referencia') + ')' : 'sin fuente';
  if (cand.neodata) {
    const real = e.neodata.contratos.map(kl);
    const v = (cuenta.valida = cuenta.valida || { conNeodata: 0, sinPropuesta: 0, acierta: 0, falla: 0, fallas: [] });
    v.conNeodata++;
    const c = (v.porCaso = v.porCaso || {})[caso] = (v.porCaso || {})[caso] || { n: 0, acierta: 0 };
    c.n++; if (loteSinNeo && real.includes(kl(loteSinNeo))) c.acierta++;
    if (!loteSinNeo) v.sinPropuesta++;
    else if (real.includes(kl(loteSinNeo))) v.acierta++;
    else { v.falla++; if (v.fallas.length < 40) v.fallas.push([f.rs, String(f.num_poliza).replace(/\D/g, ''), Object.keys(cand).join('+'), cand.referencia && kl(cand.referencia) === kl(loteSinNeo) ? 'ref' : 'libro', kl(loteSinNeo).split('|').slice(1).join('-'), real.map((x) => x.split('|').slice(1).join('-')).join('/'), d.producto].join(' ')); }
  }
  const t = tras[k];
  const fila = {
    empresa: f.rs, poliza: f.num_poliza, fecha_banco: fecha(f.fecha), monto: Number(f.cargo).toFixed(2), etiqueta_erp: et, motor: 'lotes-casas',
    producto: d.producto, concepto: '', lote_propuesto: lote || '', id_venta: '',
    fuentes_lote: Object.keys(cand).join('+'), acuerdo_lote: cand.neodata ? 'Neodata ya lo aplicó' : caso, fuentes_coinciden: mejor ? mejor[1] : 0, confianza: d.confianza, regla: d.regla + ' ' + d.nombre,
    traspaso: t ? (t.tipo === 'reubicacion' ? 'reubicación' : 'pago de cliente en otra cuenta') : '',
    ya_en_neodata: e.neodata ? 'sí' : 'no', evidencia: d.motivo, fecha_aplicacion: e.neodata ? fApl[String(f.rs).toUpperCase() + '|' + sin0(f.folio)] || '' : '',
  };
  filas.push(fila);
  cuenta.total++; if (lote) cuenta.conLote++; if (mejor && mejor[1] >= 2) cuenta.coinciden2++;
  cuenta.porConf[d.confianza] = (cuenta.porConf[d.confianza] || 0) + 1;
  cuenta.porProd[d.producto] = (cuenta.porProd[d.producto] || 0) + 1;
  cuenta.acuerdo = cuenta.acuerdo || {}; cuenta.acuerdo[fila.acuerdo_lote] = (cuenta.acuerdo[fila.acuerdo_lote] || 0) + 1;
  if (fila.traspaso) cuenta.traspaso[fila.traspaso] = (cuenta.traspaso[fila.traspaso] || 0) + 1;
}
const q = (x) => { const s = String(x == null ? '' : x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
fs.writeFileSync(salida, '\ufeff' + COLS.join(',') + '\n' + filas.map((r) => COLS.map((c) => q(r[c])).join(',')).join('\n'));
const porEt = {}; filas.forEach((r) => { porEt[r.etiqueta_erp] = (porEt[r.etiqueta_erp] || 0) + 1; });
console.log(JSON.stringify(Object.assign(cuenta, { porEtiqueta: porEt }), null, 1));
