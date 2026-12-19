/**
 * Lectores del motor de bancos (solo lectura): estados de cuenta pegados en las plantillas de Administración, libros de
 * bancos, y la liga póliza IC → folio → COMER. Devuelven lo que pide src/core/Bancos.js; no deciden nada.
 */
const fs = require('fs');
const path = require('path');
const { lectorLocal } = require('../job/fuentes.cjs');
const { claveLote } = require('./tipos.cjs');

const MES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const CARPETA = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const texto = (v) => (v === undefined || v === null ? '' : String(v).trim());
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ctaLimpia = (v) => texto(v).replace(/\.0+$/, '');
const mesAnterior = (mes) => { const [a, m] = mes.split('-').map(Number); return m === 1 ? (a - 1) + '-12' : a + '-' + String(m - 1).padStart(2, '0'); };

/** Fecha del COMER («29/nov/2026», «2026-11-29» o número de Excel) → número de Excel. */
function serie(v) {
  if (typeof v === 'number') return Math.floor(v);
  let m = /^(\d{1,2})\/([a-z]{3})[a-z]*\/(\d{4})/i.exec(texto(v));
  if (m) { const i = MES.indexOf(m[2].toUpperCase()); return i < 0 ? null : Date.UTC(+m[3], i, +m[1]) / 864e5 + 25569; }
  m = /^(\d{4})-(\d\d)-(\d\d)/.exec(texto(v));
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 864e5 + 25569 : /^\d{5}(\.\d+)?$/.test(texto(v)) ? Math.floor(Number(v)) : null;
}

function conLector(archivo, fn) {
  const L = lectorLocal(archivo);
  try { return fn(L); } catch (e) { throw new Error(path.basename(archivo) + ': ' + e.message); } finally { L.cerrar(); }
}
/** Exige encabezados: si Administración mueve una columna, se detiene en vez de sumar otra cosa. */
function exigir(valores, fila, esperado, donde) {
  const f = (valores[fila - 1] || []).map((x) => texto(x).toUpperCase());
  for (const [col, re] of Object.entries(esperado)) if (!re.test(f[col] || '')) throw new Error(donde + ': en la fila ' + fila + ' esperaba ' + re + ' en la columna ' + (Number(col) + 1) + ' y dice «' + (f[col] || '') + '»');
}

/** { archivo: ruta } con las plantillas del mes, o falla si falta o sobra alguna. */
function plantillas(dir, archivos) {
  const nombres = fs.readdirSync(dir).filter((n) => !/^~\$/.test(n) && /\.xls[xm]$/i.test(n));
  const out = {};
  for (const [k, a] of Object.entries(archivos)) {
    const c = nombres.filter((n) => new RegExp(a.nombre, 'i').test(n));
    if (c.length > 1) throw new Error('Hay ' + c.length + ' archivos para «' + k + '» en la carpeta de plantillas: ' + c.join(' · '));
    if (c.length) out[k] = path.join(dir, c[0]);
  }
  return out;
}

/** Movimientos por cuenta: { 'archivo|cuenta u hoja': [mov] } */
function estados(N, dir, catalogo) {
  const rutas = plantillas(dir, catalogo.archivos), cent = N.Bancos.cent, out = {}, faltan = [];
  const num = (v) => (typeof v === 'number' ? cent(v) : 0); // Excel solo suma números; un texto con cifras no cuenta
  for (const [k, a] of Object.entries(catalogo.archivos)) {
    const usan = catalogo.cuentas.filter((c) => c.estado && c.estado.archivo === k);
    if (!rutas[k]) { if (usan.length) faltan.push(k); continue; }
    conLector(rutas[k], (L) => {
      if (a.formato === 'bajio') {
        const v = N.Xlsx.hoja(L, new RegExp(a.hoja, 'i'), { filas: Infinity, cols: 8 }).valores;
        exigir(v, 8, { 0: /CUENTA/, 4: /CARGO/, 5: /ABONO/ }, k);
        for (let i = 8; i < v.length; i++) {
          const f = v[i] || [], cta = ctaLimpia(f[0]);
          if (!cta) continue;
          const monto = (x) => cent(x);
          (out[k + '|' + cta] = out[k + '|' + cta] || []).push({ fila: i + 1, fecha: f[1], d: typeof f[2] === 'string' ? f[2] : texto(f[2]), d2: '', c: monto(f[4]), a: monto(f[5]) });
        }
        return;
      }
      for (const c of usan) {
        const h = N.Xlsx.hoja(L, new RegExp('^\\s*' + escapar(c.estado.hoja) + '\\s*$', 'i'), { filas: Infinity, cols: 8 });
        if (!h) throw new Error('falta la hoja «' + c.estado.hoja + '»');
        const movs = (out[k + '|' + c.estado.hoja] = []), v = h.valores;
        if (a.formato === 'bb') {
          exigir(v, 8, { 4: /CARGO/, 5: /ABONO/ }, k + ' ' + c.estado.hoja);
          for (let i = 8; i < v.length; i++) { const f = v[i] || []; movs.push({ fila: i + 1, fecha: f[1], d: typeof f[2] === 'string' ? f[2] : '', d2: typeof f[3] === 'string' ? f[3] : '', c: num(f[4]), a: num(f[5]) }); }
        } else {
          for (let i = 7; i < v.length; i++) { const f = v[i] || []; if (typeof f[0] === 'number' && typeof f[1] === 'number' && typeof f[4] === 'string') movs.push({ fila: i + 1, fecha: f[1], d: f[4], d2: '', c: num(f[5]), a: num(f[6]) }); }
          if (!movs.length) throw new Error('la hoja «' + c.estado.hoja + '» no trae movimientos');
        }
      }
    });
  }
  return { porCuenta: out, faltan, rutas };
}

/** La copia más reciente de los libros (o la de una fecha). */
function copiaLibros(raiz, fecha) {
  const dias = fs.readdirSync(raiz).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(path.join(raiz, d, 'indice.json'))).sort();
  const dia = fecha || dias[dias.length - 1];
  if (!dias.includes(dia)) throw new Error('No hay copia de libros ' + (dia || '') + ' en ' + raiz + ': corre tools/bancos/bajar-libros.cjs');
  const ind = JSON.parse(fs.readFileSync(path.join(raiz, dia, 'indice.json'), 'utf8'));
  return { dia, libros: ind.libros, fallas: ind.fallas };
}

const COLS = { fecha: /^FECHA$/, lote: /^LOTE$/, concepto: /^CONCEPTO$/, a: /^INGRESOS$/, e: /^EGRESOS$/, ic: /^POLIZA IC$/, desc: /^DESCRIPCION$/, usd: /^IMPORTE USD$/, tc: /^TIPO DE CAMBIO$/ };
/** Renglones de la pestaña del mes de un libro. El mes lo da la PESTAÑA, no la fecha del renglón. */
/** Nota «Pendientes 123.45» que Administración deja junto a un depósito que no terminó de detallar (en centavos). */
function pendiente(N, celdas) {
  for (const c of celdas) { const m = /^\s*PENDIENTES?\s*:?\s*\$?\s*([\d,]+(?:\.\d+)?)\s*$/i.exec(typeof c === 'string' ? c : ''); if (m) return N.Bancos.cent(Number(m[1].replace(/,/g, ''))); }
  return 0;
}
function libro(N, archivo, mes) {
  const abr = MES[Number(mes.slice(5)) - 1];
  return conLector(archivo, (L) => {
    const h = N.Xlsx.hoja(L, new RegExp('^\\s*' + abr, 'i'), { filas: Infinity, cols: 40 }) || N.Xlsx.hoja(L, new RegExp(abr, 'i'), { filas: Infinity, cols: 40 });
    if (!h) return null;
    const v = h.valores, sin = (s) => texto(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toUpperCase();
    const hi = v.findIndex((f) => (f || []).some((x) => sin(x) === 'CONCEPTO'));
    if (hi < 0) throw new Error('la pestaña «' + h.nombre + '» no trae el encabezado CONCEPTO');
    const enc = v[hi].map(sin), idx = {};
    for (const [k, re] of Object.entries(COLS)) idx[k] = enc.findIndex((x) => re.test(x));
    const falta = ['concepto', 'a', 'desc'].filter((k) => idx[k] < 0);
    if (falta.length) throw new Error('la pestaña «' + h.nombre + '» no trae: ' + falta.join(', '));
    const out = [], g = (f, k) => (idx[k] < 0 ? '' : f[idx[k]] === undefined ? '' : f[idx[k]]);
    for (let i = hi + 1; i < v.length; i++) {
      const f = v[i] || [], a = g(f, 'a'), e = g(f, 'e'), usd = g(f, 'usd');
      if (typeof a !== 'number' && typeof e !== 'number' && !(typeof usd === 'number' && usd > 0)) continue;
      out.push({ fila: i + 1, fecha: g(f, 'fecha'), lote: texto(g(f, 'lote')), concepto: texto(g(f, 'concepto')), desc: texto(g(f, 'desc')),
        pendiente: pendiente(N, f), ic: texto(g(f, 'ic')).replace(/\D/g, ''), a: typeof a === 'number' ? N.Bancos.cent(a) : 0, e: typeof e === 'number' ? N.Bancos.cent(Math.abs(e)) : 0, usd: typeof usd === 'number' ? N.Bancos.cent(usd) : 0, tc: typeof g(f, 'tc') === 'number' ? g(f, 'tc') : 0 });
    }
    return { pestaña: h.nombre, renglones: out };
  });
}

// ── ERP y COMER ─────────────────────────────────────────────────────────────────────────
function dirErpComer(conf, mes) {
  if (conf[mes]) return conf[mes];
  const raiz = path.join(conf['*'], mes.slice(0, 4));
  const d = fs.existsSync(raiz) && fs.readdirSync(raiz).find((n) => n.startsWith(mes.slice(5)) && n.includes(CARPETA[Number(mes.slice(5)) - 1]));
  return d ? path.join(raiz, d) : null;
}
function tabla(N, archivo, hojas, campos) {
  return conLector(archivo, (L) => {
    let h = null;
    for (const p of hojas) if ((h = N.Xlsx.hoja(L, p, { filas: Infinity, cols: 60 }))) break;
    if (!h) return [];
    const enc = h.valores[0].map(texto), ix = Object.fromEntries(campos.map((c) => [c, enc.indexOf(c)]));
    return h.valores.slice(1).filter((f) => f && f.length).map((f) => Object.fromEntries(campos.map((c) => [c, ix[c] < 0 || f[ix[c]] === undefined ? '' : f[ix[c]]])));
  });
}
/** { polizas: 'RS|IC' → { monto, folios }, pagos: 'RS|folio' → [{ producto, tipo, monto, contrato }] } de un mes */
function erpComer(N, dir) {
  let orden = 0;
  const polizas = {}, pagos = {}, flex = new Set(), cent = N.Bancos.cent, reglas = N.Producto.compilar(null);
  if (!dir || !fs.existsSync(dir)) return null;
  for (const n of fs.readdirSync(dir)) {
    if (/^~\$/.test(n) || !/\.xlsx$/i.test(n)) continue;
    let m = /^\d+\.-\s*([A-Z]{3})\s+ERP/i.exec(n);
    if (m) {
      for (const f of tabla(N, path.join(dir, n), [/^Resultado$/i, /^Hoja1$/i], ['TipoPoliza', 'NumPoliza', 'Folio', 'Cargo', 'Cargo bruto'])) {
        if (texto(f.TipoPoliza) !== 'IC') continue;
        const k = m[1].toUpperCase() + '|' + Number(texto(f.NumPoliza).replace(/\D/g, '')), p = (polizas[k] = polizas[k] || { monto: 0, folios: [] });
        const monto = cent(f['Cargo bruto'] !== '' ? f['Cargo bruto'] : f.Cargo), folio = texto(f.Folio).replace(/\.0+$/, '').replace(/\D/g, '');
        if (monto > 0) p.monto += monto;
        if (folio && !p.folios.includes(folio)) p.folios.push(folio);
      }
      continue;
    }
    m = /^\d+\.\s*([A-Z]{3})\s+COMER/i.exec(n);
    if (!m || m[1].toUpperCase() === 'GPH') continue;
    const rs = m[1].toUpperCase();
    for (const f of tabla(N, path.join(dir, n), [/^Resultado$/i, /^Editado$/i], ['Folio', 'Contrato', 'NombreProyecto', 'DescripcionDocumento', 'DescripcionPlanPago', 'MontoTotalAplicadoDocumento', 'MontoPagoCapital', 'MontoPagoInteres', 'MontoPagoMoratorio', 'Obs CI 1', 'FechaDeposito', 'FechaDocumento'])) {
      const folio = texto(f.Folio).replace(/\.0+$/, '').replace(/\D/g, ''), monto = cent(f.MontoTotalAplicadoDocumento);
      if (!folio || !monto) continue;
      if (/\bFLEX\b/i.test(texto(f.NombreProyecto))) flex.add(claveLote(f.Contrato).split('-').slice(0, 2).join('-'));
      const producto = N.Producto.de(reglas, 'comer', { rs, contrato: f.Contrato, nombre_proyecto: f.NombreProyecto, desc_documento: f.DescripcionDocumento, desc_plan: f.DescripcionPlanPago });
      (pagos[rs + '|' + folio] = pagos[rs + '|' + folio] || []).push({ producto, tipo: texto(f['Obs CI 1']).toUpperCase(), monto, contrato: texto(f.Contrato).toUpperCase(),
        capital: cent(f.MontoPagoCapital), interes: cent(f.MontoPagoInteres), moratorio: cent(f.MontoPagoMoratorio),
        i: rs + '|' + folio + '|' + ++orden, rs, folio, k: claveLote(f.Contrato), fd: serie(f.FechaDeposito), fdoc: serie(f.FechaDocumento), doc: texto(f.DescripcionDocumento), plan: texto(f.DescripcionPlanPago) });
    }
  }
  return { polizas, pagos, flex: [...flex] };
}

/**
 * Liga de los renglones de una empresa con el COMER. Solo se confía en una póliza si la suma de sus renglones en el libro
 * es IGUAL a la del ERP. «STP MES ANTERIOR» trae la póliza del mes pasado: se busca ahí.
 */
function ligaComer(renglonesPorRs, actual, anterior) {
  const suma = {}, cual = (r) => (/^STP/i.test(r.concepto) ? anterior : actual), lote = (s) => s.toUpperCase().replace(/\s/g, '');
  const llave = (rs, r) => (r.ic ? (cual(r) === anterior ? 'ant|' : 'act|') + rs + '|' + Number(r.ic) : '');
  for (const [rs, filas] of Object.entries(renglonesPorRs)) for (const r of filas) if (r.a && r.ic) suma[llave(rs, r)] = (suma[llave(rs, r)] || 0) + r.a;
  const cuenta = { ligados: 0, exactos: 0 };
  return { cuenta, suma, llave, de: (rs) => (r) => {
    const M = cual(r);
    if (!M || !r.ic) return null;
    const p = M.polizas[rs + '|' + Number(r.ic)];
    if (!p || p.monto !== suma[llave(rs, r)]) return null;
    let filas = [].concat(...p.folios.map((f) => M.pagos[rs + '|' + f] || []));
    if (!filas.length) return null;
    const l = lote(r.lote), suyas = l ? filas.filter((f) => f.contrato.startsWith(l)) : [];
    if (suyas.length) filas = suyas;
    const exacto = filas.reduce((s, f) => s + f.monto, 0) === r.a;
    cuenta.ligados++; if (exacto) cuenta.exactos++;
    return { exacto, filas };
  } };
}

/**
 * Folios del COMER de GPH: [{ folio, cta, fecha, monto, ref, metodo, terminal, cliente, lotes, tipos }]. El tipo sale de la fecha
 * del documento contra el mes. La cuenta se busca en el catálogo; las de «cuenta de orden» quedan sin cuenta (entraron a otra empresa).
 */
function comerGph(N, dir, mes, cuentas) {
  const n = dir && fs.existsSync(dir) && fs.readdirSync(dir).find((x) => !/^~\$/.test(x) && /^\d+\.\s*GPH\s+COMER.*\.xlsx$/i.test(x));
  if (!n) return null;
  const f0 = path.join(dir, n), campos = ['Folio', 'Contrato', 'NombreCliente', 'CuentaBanco', 'FechaDocumento', 'FechaDeposito', 'MontoTotalAplicadoDocumento', 'MontoPagoCapital', 'MontoPagoInteres', 'MontoPagoMoratorio'];
  const filas = tabla(N, f0, [/^Hoja\s*1$/i], campos.concat('ReferenciaDeposito', 'NodoBClaveMetodoPago')), obs = tabla(N, f0, [/^Resultado$/i, /^Editado$/i], campos.concat('Obs CI 1'));
  if (!filas.length || filas.length !== obs.length) throw new Error(n + ': la hoja original y la clasificada no traen los mismos renglones');
  const cent = N.Bancos.cent, [a, m] = mes.split('-').map(Number), ini = Date.UTC(a, m - 1, 1) / 864e5 + 25569, fin = Date.UTC(a, m, 1) / 864e5 + 25569, out = new Map(), sinCuenta = {};
  filas.forEach((r, j) => {
    if (texto(r.Folio) !== texto(obs[j].Folio) || cent(r.MontoTotalAplicadoDocumento) !== cent(obs[j].MontoTotalAplicadoDocumento)) throw new Error(n + ': la fila ' + (j + 2) + ' no es la misma en las dos hojas');
    const folio = ctaLimpia(r.Folio), banco = ctaLimpia(r.CuentaBanco), monto = cent(r.MontoTotalAplicadoDocumento), doc = serie(r.FechaDocumento);
    if (!folio || !monto) return;
    let f = out.get(folio);
    if (!f) out.set(folio, (f = { folio, cta: cuentas[banco] || '', fecha: serie(r.FechaDeposito), monto: 0, ref: ctaLimpia(r.ReferenciaDeposito), metodo: ctaLimpia(r.NodoBClaveMetodoPago).padStart(2, '0'), cliente: texto(r.NombreCliente), lotes: [], tipos: [] }));
    f.terminal = f.metodo === '04' || f.metodo === '28';
    f.monto += monto;
    const l = texto(r.Contrato).replace(/\s/g, '').toUpperCase(); if (l && !f.lotes.includes(l)) f.lotes.push(l);
    f.tipos.push({ monto, tipoFinal: doc < ini ? 'MES VENCIDO' : doc < fin ? 'MES CORRIENTE' : 'MES ADELANTADO', capital: cent(r.MontoPagoCapital), interes: cent(r.MontoPagoInteres), moratorio: cent(r.MontoPagoMoratorio) });
    if (texto(obs[j]['Obs CI 1']).toUpperCase() === 'CUENTA DE ORDEN') { f.orden = true; f.cta = ''; } else if (!cuentas[banco]) sinCuenta[banco] = (sinCuenta[banco] || 0) + monto;
  });
  out.forEach((f) => { if (f.orden) f.cta = ''; });
  return { folios: [...out.values()], sinCuenta };
}

module.exports = { estados, comerGph,  copiaLibros, libro, erpComer, ligaComer, dirErpComer, mesAnterior };
