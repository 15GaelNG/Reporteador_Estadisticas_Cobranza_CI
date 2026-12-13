/**
 * Evidencia para decidir el producto de las pólizas del ERP (renglones 13–17). Corre en la PC.
 * Junta, para cada póliza de la Hoja1, lo que dicen las otras fuentes; las REGLAS que deciden con
 * esto viven en src/core/ProductoErp.js (aquí no se decide nada, solo se busca).
 *
 * Fuentes (todas opcionales; si falta una, esa evidencia no aparece y las reglas siguen):
 *   libros      carpeta con <mes>.json de los libros de bancos de Admon (oct.json, nov.json…), solo lectura
 *   depositos   filas.jsonl de depósitos aplicados en Neodata (la descarga más reciente)
 *   catalogo    catalogo-clientes.json de Neodata (Referencia → contrato, estatus, cancelado)
 *   casas       carpeta con en_proceso/, finalizados/, cancelados/ (filas.jsonl) del CRM Casas
 *   revisiones  archivos JSON { decisiones: [{ k: 'EMP|póliza|monto', producto, tipo?, confianza, comentario }] }
 *
 *   const ev = Evidencia.construir(hoja1, '2026-11', fuentes)  →  { porLlave: { llave: ev }, resumen, huella }
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ABR = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
const sin0 = (s) => dig(s).replace(/^0+/, '');
const cent = (x) => Math.round(Number(String(x == null ? 0 : x).replace(/[^\d.-]/g, '')) * 100);
const mayus = (s) => String(s == null ? '' : s).toUpperCase().trim();
const serialDeIso = (iso) => { const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? null : Math.round(d / 864e5) + 25569; };
const serialDe = (v) => (typeof v === 'number' ? v : /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? serialDeIso(v) : Number(v) || null);
const llaveLote = (lote) => { const m = /^([A-Z0-9]+)-([A-ZÑ]+?)[A-Z]?-0*(\d+)/.exec(mayus(lote).replace(/\s+/g, '-')); return m ? m[1] + '|' + m[2].slice(0, 3) + '|' + m[3] : ''; };
const leerJsonl = (p) => fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

const cache = {};
function una(clave, fn) { if (!(clave in cache)) cache[clave] = fn(); return cache[clave]; }

/** Meses del libro a revisar: el anterior, el del ERP y el siguiente (un depósito se registra a veces fuera de mes). */
function mesesLibro(mes) {
  const [a, m] = mes.split('-').map(Number);
  return [-1, 0, 1].map((d) => { const x = new Date(Date.UTC(a, m - 1 + d, 1)); return { anio: x.getUTCFullYear(), abr: ABR[x.getUTCMonth()], orden: d === 0 ? 0 : d === 1 ? 1 : 2 }; });
}

function libros(dir, mes) {
  const filas = [];
  for (const mm of mesesLibro(mes)) {
    const p = path.join(dir.replace(/\d{4}$/, String(mm.anio)), mm.abr + '.json');
    if (!fs.existsSync(p)) continue;
    una('libro:' + p, () => require(p).filas).forEach((f) => filas.push(Object.assign({ _mes: mm.abr, _orden: mm.orden, _s: serialDe(f.FECHA) }, f)));
  }
  const nums = {}; // libro → números de cuenta en su nombre
  const idx = {};  // libro → { pol, fol, monto }
  for (const f of filas) {
    if (!nums[f.libro]) nums[f.libro] = { razon: f.razon, nums: (String(f.libro).match(/\d{4,}/g) || []).map((n) => n.replace(/^0+/, '')) };
    if (!(typeof f.INGRESOS === 'number' && f.INGRESOS > 0)) continue;
    const p = (idx[f.libro] = idx[f.libro] || { pol: {}, fol: {}, monto: {} });
    const pol = dig(f['POLIZA IC']); if (pol) (p.pol[pol] = p.pol[pol] || []).push(f);
    const fol = sin0(f['FOLIO/VOUCHER']); if (fol) (p.fol[fol] = p.fol[fol] || []).push(f);
    (p.monto[cent(f.INGRESOS)] = p.monto[cent(f.INGRESOS)] || []).push(f);
  }
  const de = (razon, cta) => { const k = sin0(cta); return Object.keys(nums).filter((n) => nums[n].razon === razon && nums[n].nums.some((x) => x === k || x.startsWith(k) || k.startsWith(x) || (k.length === 4 && x.endsWith(k)))); };
  return { filas, idx, de };
}

function depositos(p) {
  return una('dep:' + p, () => {
    const N = {}, ultLote = {};
    for (const o of leerJsonl(p)) {
      // última aplicación a un plan del LOTE (no de casa), por lote: sirve para saber si el lote ya estaba liquidado
      const kl = llaveLote(o.Contrato), fa = String(o.FechaAplicacion || o.fechadep || '').slice(0, 10);
      if (kl && fa && !/CASA/.test(mayus(o.Descri)) && !(ultLote[kl] > fa)) ultLote[kl] = fa;
      const fol = sin0(o.FolioDeposito); if (!fol) continue;
      const n = (N[mayus(o.Empresa) + '|' + fol] = N[mayus(o.Empresa) + '|' + fol] || { contratos: [], conceptos: [] });
      if (o.Contrato && !n.contratos.includes(o.Contrato)) n.contratos.push(o.Contrato);
      for (const c of [o.Concepto, o.Descri]) if (c && !n.conceptos.includes(String(c))) n.conceptos.push(String(c));
    }
    return { porFolio: N, ultLote };
  });
}

function catalogo(p) {
  return una('cat:' + p, () => {
    const c = require(p); const i = (n) => c.columnas.indexOf(n);
    const porRef = {}, porLote = {};
    for (const f of c.filas) {
      const o = { contrato: f[i('Contrato')] || f[i('Vivienda')], estatus: f[i('estatus')] || '', cancelado: f[i('Cancelado')] === 'Sí', empresa: f[i('Empresa')], proyecto: f[i('Proyecto')] || '' };
      const r = sin0(f[i('Referencia')]); if (r) (porRef[r] = porRef[r] || []).push(o);
      const kl = llaveLote(o.contrato); if (kl) (porLote[kl] = porLote[kl] || []).push(o);
    }
    return { porRef, porLote };
  });
}

function casas(dir) {
  return una('casas:' + dir, () => {
    const crm = {}, pagado = {}; const pref = { en_proceso: 3, finalizados: 2, cancelados: 1 };
    for (const n of Object.keys(pref)) {
      const p = path.join(dir, n, 'filas.jsonl'); if (!fs.existsSync(p)) continue;
      for (const f of leerJsonl(p)) {
        const k = llaveLote(f.nombreLote || f.lote); if (!k) continue;
        if (!crm[k] || pref[n] > pref[crm[k]]) crm[k] = n;
        // porcentajePagado del CRM Casas = % pagado del LOTE (cuadra con cliente_Pagado de Neodata)
        const pc = Number(f.porcentajePagado); if (n === 'en_proceso' && pc >= 0) pagado[k] = Math.max(pagado[k] || 0, pc);
      }
    }
    return { estado: crm, pagado };
  });
}

function revisiones(archivos) {
  const R = {};
  for (const a of archivos || []) {
    if (!fs.existsSync(a)) continue;
    for (const d of JSON.parse(fs.readFileSync(a, 'utf8')).decisiones || []) {
      const [emp, pol, monto] = String(d.k).split('|');
      R[mayus(emp) + '|' + dig(pol) + '|' + cent(monto)] = { producto: d.producto, tipo: d.tipo || '', confianza: d.confianza || 'media', comentario: d.comentario || '', archivo: path.basename(a) };
    }
  }
  return R;
}

/** ¿El dinero que llegó como "INGRESOS TI OTRAS EMPRESAS" es un pago de cliente que cayó en otra cuenta, o una reubicación? */
function tipoTraspaso(f, filas, monto, fechaSerial) {
  const desc = String(f.DESCRIPCION || ''), obs = String(f['OBSERVACIONES ADMON'] || '');
  const tot = (desc.match(/por \$?([\d,]+\.\d{2})/i) || [])[1]; const total = tot ? cent(tot.replace(/,/g, '')) : monto;
  const k = llaveLote(f.LOTE);
  const salida = k && filas.find((x) => x !== f && /SALIDAS TI/.test(String(x.CONCEPTO || '')) && llaveLote(x.LOTE) === k
    && (cent(x.INGRESOS) === monto || cent(x.INGRESOS) === total) && x._s && fechaSerial - x._s >= -3 && fechaSerial - x._s <= 75);
  const pista = /REUBIC|REESTRUC/i.test(obs) ? 'REUBICACION' : /ENGANCHE|ENG-|ENGAPR/i.test(obs + desc) ? 'ENGANCHE' : /^MMCQRO/i.test(String(f.LOTE)) ? 'MEMORIAL'
    : /Mensualidad|Ref3/.test(desc) && !/Entrega de Recursos/.test(desc) ? 'MENSUALIDAD' : '';
  const cliente = !!salida || ['ENGANCHE', 'MEMORIAL', 'MENSUALIDAD'].includes(pista);
  return { tipo: cliente ? 'cliente-otra-cuenta' : 'reubicacion', pista, origen: salida ? salida.libro + ' ' + salida._mes + ':' + salida.fila : '' };
}

function construir(hoja1, mes, fuentes) {
  const F = fuentes || {};
  const L = F.libros && fs.existsSync(F.libros) ? libros(F.libros, mes) : null;
  const N = F.depositos && fs.existsSync(F.depositos) ? depositos(F.depositos) : null;
  const C = F.catalogo && fs.existsSync(F.catalogo) ? catalogo(F.catalogo) : null;
  const K = F.casas && fs.existsSync(F.casas) ? casas(F.casas) : null;
  const R = revisiones(F.revisiones);
  const filas = hoja1.filter((f) => !/^OK$/i.test(String(f.etiqueta || '').trim()));
  const ev = {}, usados = new Set();
  const llave = (f) => mayus(f.rs) + '|' + dig(f.num_poliza) + '|' + cent(f.cargo);

  // 1) evidencia que no depende del libro
  for (const f of filas) {
    const k = llave(f); const e = (ev[k] = ev[k] || {});
    const fol = sin0(f.folio);
    if (N && fol && N.porFolio[mayus(f.rs) + '|' + fol]) e.neodata = N.porFolio[mayus(f.rs) + '|' + fol];
    const ref = sin0((String(f.desc_poliza || '').match(/Ref:?\s*(\d+)/i) || [])[1]);
    if (C && ref && C.porRef[ref]) e.referencia = { ref, contratos: C.porRef[ref] };
    if (R[k]) e.revision = R[k];
  }
  // 2) libro de Admon: primero los empates fuertes de TODAS las pólizas, luego los débiles
  if (L) {
    const pasos = [
      ['poliza', (f, p, m) => (p.pol[dig(f.num_poliza)] || []).filter((x) => cent(x.INGRESOS) === m)],
      ['folio', (f, p, m) => (sin0(f.folio) ? p.fol[sin0(f.folio)] || [] : []).filter((x) => cent(x.INGRESOS) === m)],
      ['monto-fecha', (f, p, m) => {
        const s = serialDe(f.fecha); const a = (p.monto[m] || []).filter((x) => !usados.has(x) && x._s && s && Math.abs(x._s - s) <= 3);
        if (a.length === 1) return a; const mismoDia = a.filter((x) => x._s === s); return mismoDia.length === 1 ? mismoDia : [];
      }],
    ];
    for (const [via, buscar] of pasos) {
      for (const f of filas) {
        const k = llave(f); const e = ev[k]; if (e.libro) continue;
        const m = cent(f.cargo);
        for (const lb of L.de(mayus(f.rs), f.cuenta)) {
          const p = L.idx[lb]; if (!p) continue;
          const hit = buscar(f, p, m).filter((x) => !usados.has(x)).sort((a, b) => a._orden - b._orden)[0];
          if (!hit) continue;
          // empate débil que cae en OTRO lote que el de Neodata / referencia → no se usa
          if (via === 'monto-fecha' && llaveLote(hit.LOTE) && !/MMCQRO|NO IDENTIFICADO|NO RENOMBRAR/i.test(hit.LOTE + ' ' + hit.CONCEPTO)) {
            const otros = [].concat(e.neodata ? e.neodata.contratos : [], e.referencia ? e.referencia.contratos.filter((c) => !c.cancelado).map((c) => c.contrato) : []).map(llaveLote).filter(Boolean);
            if (otros.length && !otros.includes(llaveLote(hit.LOTE))) continue;
          }
          usados.add(hit);
          e.libro = { concepto: hit.CONCEPTO || '', lote: hit.LOTE || '', obs: hit['OBSERVACIONES ADMON'] || '', desc: hit.DESCRIPCION || '', via, donde: hit.libro + ' · ' + hit._mes + ' fila ' + hit.fila };
          if (/TI OTRAS EMPRESAS/.test(mayus(hit.CONCEPTO)) && !/SALIDAS/.test(mayus(hit.CONCEPTO))) e.traspaso = tipoTraspaso(hit, L.filas, m, serialDe(f.fecha));
          break;
        }
      }
    }
  }
  // 3) catálogo: todos los contratos del lote (¿tiene contrato de casa vigente?)
  if (C) {
    for (const e of Object.values(ev)) {
      const l = (e.neodata && e.neodata.contratos[0]) || (e.libro && llaveLote(e.libro.lote) && e.libro.lote) || (e.referencia && e.referencia.contratos[0] && e.referencia.contratos[0].contrato);
      const kl = llaveLote(l); if (kl && C.porLote[kl]) e.lote = { contratos: C.porLote[kl] };
    }
  }
  // 4) CRM Casas para los lotes que aparecen en la evidencia
  if (K) {
    for (const e of Object.values(ev)) {
      const lotes = [].concat(e.neodata ? e.neodata.contratos : [], e.libro ? [e.libro.lote] : [], e.referencia ? e.referencia.contratos.map((c) => c.contrato) : []);
      for (const l of lotes) { const st = K.estado[llaveLote(l)]; if (st) (e.casas = e.casas || {})[l] = st; }
    }
    // 5) ¿el lote ya estaba liquidado cuando llegó el pago? CRM Casas 100% pagado y Neodata sin aplicaciones
    //    al lote desde la fecha del pago (si el pago fuera del lote, Neodata se lo habría aplicado).
    for (const f of filas) {
      const e = ev[llave(f)]; if (!e || !e.libro) continue;
      const kl = llaveLote(e.libro.lote); const s = serialDe(f.fecha);
      if (!kl || !s || !(K.pagado[kl] >= 99.99)) continue;
      const fp = new Date(Date.UTC(1899, 11, 30) + s * 864e5).toISOString().slice(0, 10);
      const ult = N ? N.ultLote[kl] || '' : null;
      if (ult !== null && ult < fp) e.liquidado = { pagado: K.pagado[kl], ultimaAplicacionLote: ult || 'antes de la descarga', fechaPago: fp };
    }
  }
  const resumen = {
    polizas: filas.length,
    libro: Object.values(ev).filter((e) => e.libro).length,
    neodata: Object.values(ev).filter((e) => e.neodata).length,
    referencia: Object.values(ev).filter((e) => e.referencia).length,
    revision: Object.values(ev).filter((e) => e.revision).length,
    fuentes: ['libros', 'depositos', 'catalogo', 'casas'].filter((x) => F[x] && fs.existsSync(F[x])).concat(Object.keys(R).length ? ['revisiones'] : []),
  };
  return { porLlave: ev, resumen, huella: huella(F, mes) };
}

/** Huella de las fuentes de apoyo (tamaño + fecha): si cambian, el mes se recalcula. */
function huella(F, mes) {
  const archivos = [];
  if (F.libros) for (const mm of mesesLibro(mes)) archivos.push(path.join(F.libros.replace(/\d{4}$/, String(mm.anio)), mm.abr + '.json'));
  for (const x of [F.depositos, F.catalogo].concat(F.revisiones || [])) if (x) archivos.push(x);
  if (F.casas) for (const n of ['en_proceso', 'finalizados', 'cancelados']) archivos.push(path.join(F.casas, n, 'filas.jsonl'));
  return crypto.createHash('sha256').update(archivos.map((a) => { try { const s = fs.statSync(a); return a + ':' + s.size + ':' + s.mtimeMs; } catch { return a + ':-'; } }).join('|')).digest('hex');
}

/** Rutas de las fuentes desde config.json (apoyo_erp); los depósitos de Neodata: la descarga más reciente. */
function fuentesDe(conf, raiz) {
  const a = conf.apoyo_erp; if (!a) return null;
  const abs = (p) => (path.isAbsolute(p) ? p : path.join(raiz, p));
  let depositos = '';
  if (a.depositos_dir && fs.existsSync(a.depositos_dir)) {
    const d = fs.readdirSync(a.depositos_dir).filter((n) => /^depositos-\d{4}-\d{2}-\d{2}$/.test(n)).sort().pop();
    if (d) depositos = path.join(a.depositos_dir, d, 'filas.jsonl');
  }
  const revs = [];
  for (const patron of a.revisiones || []) {
    const dir = path.dirname(abs(patron)), re = new RegExp('^' + path.basename(patron).replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$');
    if (fs.existsSync(dir)) fs.readdirSync(dir).filter((n) => re.test(n)).forEach((n) => revs.push(path.join(dir, n)));
  }
  return { libros: a.libros, depositos, catalogo: a.catalogo, casas: a.casas, revisiones: revs };
}

module.exports = { construir, fuentesDe, huella, llaveLote };
