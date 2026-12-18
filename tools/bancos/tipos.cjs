/**
 * Tipo de pago (mes corriente, vencido, enganche…) de los depósitos que la póliza IC no pudo ligar. Solo reglas con un pago
 * real detrás; nada inferido ni repartido. Cada pago del COMER se usa una sola vez y nunca uno que ya ligó la póliza.
 *   lotes()  Lotes y Casas: lote + monto + fecha contra el COMER
 *   gph()    Mantenimiento: depósito del estado de cuenta contra los folios del COMER de GPH
 * Regresan { cuenta|fila: { respaldo, regla, partes: [{ tipo, monto, capital, interes, moratorio, producto? }] } }; gph() además
 * { bloques: { cuenta: [...] } }, porque en las terminales el banco junta muchas ventas y el tipo sale por cuenta y día.
 * respaldo: comer (pago por pago) · bloque (cuenta y día, suma exacta) · aprox (bloque casi exacto). Montos en centavos.
 */
const DINERO = ['capital', 'interes', 'moratorio'];
const suma = (L, f) => L.reduce((s, x) => s + f(x), 0);
const plano = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const entero = (f) => (typeof f === 'number' ? Math.floor(f) : null);
const claveLote = (s) => { const x = String(s || '').replace(/\s/g, '').toUpperCase(), m = /^[A-Z0-9]+-[A-ZÑ0-9]+-[A-Z]?\d+[A-Z]?/.exec(x); return m ? m[0] : x; };
function agrupar(L, llave) { const g = new Map(); L.forEach((x) => { const k = llave(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }); return g; }
function* combinaciones(L, n, i = 0) { if (!n) { yield []; return; } for (let j = i; j <= L.length - n; j++) for (const r of combinaciones(L, n - 1, j + 1)) yield [L[j], ...r]; }
const mesDe = (serie) => { const d = new Date((serie - 25569) * 864e5); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

/** Etiquetas del COMER que dicen por dónde entró el pago, no qué se pagó: el tipo sale del plan y la fecha del documento. */
const NO_DICE = new Set(['TRASPASO INTERNO', 'OOAM', 'IDENTIFICADO DEL MES', 'MODIFICACIÓN DE PAGOS', 'CUENTA DE ORDEN', '']);
function tipoDe(c) {
  if (!NO_DICE.has(c.tipo)) return c.tipo;
  const t = plano(c.doc + ' ' + c.plan);
  if (/CESI/.test(t)) return 'CESIÓN DE DERECHOS';
  if (/ENGANCHE|APARTADO/.test(t)) return 'ENGANCHE';
  if (/CAPITAL|ANTICIP/.test(t)) return 'ABONO A CAPITAL';
  if (/CONTADO/.test(t)) return 'PAGO DE CONTADO';
  if (!c.fdoc || !c.fd) return '';
  const a = mesDe(c.fdoc), b = mesDe(c.fd);
  return a === b ? 'MES CORRIENTE' : a < b ? 'MES VENCIDO' : 'MES ADELANTADO';
}
/** Reparte `monto` entre los pagos, en proporción, sin perder centavos. */
function repartir(pagos, monto) {
  const total = suma(pagos, (c) => c.monto), g = new Map();
  let va = 0, acum = 0;
  pagos.forEach((c) => {
    acum += c.monto;
    const hasta = Math.round((monto * acum) / total), m = hasta - va; va = hasta;
    const k = (c.tipoFinal || tipoDe(c)) + '|' + (c.producto || ''), x = g.get(k) || { tipo: c.tipoFinal || tipoDe(c), producto: c.producto || '', monto: 0, capital: 0, interes: 0, moratorio: 0 };
    x.monto += m; DINERO.forEach((q) => { x[q] += Math.round(((c[q] || 0) * monto) / total); }); g.set(k, x);
  });
  return [...g.values()].filter((x) => x.monto);
}

/**
 * Lotes y Casas. deps: [{ id, rs, lote, fecha, monto, poliza? }] sin tipo. pagos: filas del COMER libres, con
 * { i, mes: 'act'|'ant', rs, folio, k, monto, tipo, fd, fdoc, doc, plan }. polizas: llave → { monto, pagos, renglones: [{ id, monto }] }.
 */
function lotes(deps, pagos, polizas) {
  const out = {}, usado = new Set(), D = deps.map((d) => ({ ...d, k: claveLote(d.lote), d: entero(d.fecha) }));
  const pon = (d, cs, regla) => { out[d.id] = { respaldo: 'comer', regla, partes: repartir(cs, d.monto) }; d.listo = true; cs.forEach((c) => usado.add(c.i)); };
  // 0. Un renglón ajeno repite la póliza y descuadra su suma: sin él, la suma es la del ERP
  const libres = new Set(pagos.map((c) => c.i));
  for (const [llave, ds] of agrupar(D.filter((d) => d.poliza), (d) => d.poliza)) {
    const p = polizas && polizas[llave]; if (!p) continue;
    let sel = null;
    for (let n = 1; n <= Math.min(p.renglones.length, 6) && !sel; n++) {
      const c = []; for (const s of combinaciones(p.renglones.slice(0, 10), n)) if (suma(s, (r) => r.monto) === p.monto) c.push(s);
      if (c.length > 1) break;
      if (c.length) sel = c[0];
    }
    if (!sel) continue;
    ds.filter((d) => d.k && sel.some((r) => r.id === d.id)).forEach((d) => {
      const z = p.pagos.filter((c) => c.k === d.k && libres.has(c.i));
      if (z.length && suma(z, (c) => c.monto) === d.monto && !z.some((c) => usado.has(c.i))) pon(d, z, '0 póliza repetida, sin el renglón ajeno');
    });
  }
  // Unidad de liga: un folio de un lote
  const U = [...agrupar(pagos.filter((c) => c.folio && c.monto && !usado.has(c.i)), (c) => [c.mes, c.rs, c.k, c.folio].join('|')).values()]
    .map((cs) => ({ mes: cs[0].mes, rs: cs[0].rs, k: cs[0].k, monto: suma(cs, (c) => c.monto), fd: cs[0].fd, cs }));
  const porLM = agrupar(U, (u) => u.k + '|' + u.monto), porL = agrupar(U, (u) => u.k);
  const dif = (d, u) => (u.fd && d.d ? Math.abs(u.fd - d.d) : 99);
  const liga = (d, us, regla) => { us.forEach((u) => { u.usada = true; }); pon(d, us.flatMap((u) => u.cs), regla); };
  const pasa = (regla, cond) => D.forEach((d) => {
    if (d.listo || !d.k) return;
    const c = (porLM.get(d.k + '|' + d.monto) || []).filter((u) => !u.usada && cond(d, u)).sort((x, y) => (x.rs !== d.rs) - (y.rs !== d.rs) || Math.abs((x.fd || 0) - (d.d || 0)) - Math.abs((y.fd || 0) - (d.d || 0)));
    if (c.length) liga(d, [c[0]], regla);
  });
  pasa('A lote, monto y día', (d, u) => u.rs === d.rs && u.mes === 'act' && dif(d, u) === 0);
  pasa('B lote y monto, 1 a 3 días', (d, u) => u.rs === d.rs && u.mes === 'act' && dif(d, u) <= 3);
  D.forEach((d) => {
    if (d.listo || !d.k || !d.d) return;
    const c = (porL.get(d.k) || []).filter((u) => !u.usada && u.mes === 'act' && dif(d, u) <= 3 && u.rs === d.rs).slice(0, 12);
    for (let n = 2; n <= 4; n++) for (const s of combinaciones(c, n)) if (suma(s, (u) => u.monto) === d.monto) { liga(d, s, 'C un depósito, varios folios'); return; }
  });
  for (const [k, ds] of agrupar(D.filter((d) => !d.listo && d.k && d.d), (d) => d.k)) for (const u of porL.get(k) || []) {
    if (u.usada || u.mes !== 'act' || u.rs !== ds[0].rs) continue;
    const ls = ds.filter((d) => !d.listo && dif(d, u) <= 3).slice(0, 12);
    sale: for (let n = 2; n <= 5; n++) for (const s of combinaciones(ls, n)) if (suma(s, (d) => d.monto) === u.monto) { s.forEach((d) => liga(d, [u], 'D varios depósitos, un folio')); break sale; }
  }
  pasa('E lote y monto en otra empresa, hasta 10 días', (d, u) => u.rs !== d.rs && u.mes === 'act' && dif(d, u) <= 10);
  pasa('F lote y monto en el mes', (d, u) => u.mes === 'act');
  pasa('G lote y monto en el COMER del mes anterior', (d, u) => u.mes === 'ant' && dif(d, u) <= 3);
  return out;
}

const TERMINAL = /Negocios Afiliados|VENTAS T|IVA C/i;
/**
 * Mantenimiento. deps: [{ id, cuenta, fecha, monto, d, d2 }] de las cuentas con estado; conLibro: [{ id, lote, monto }] los que
 * cayeron en cuentas de otras empresas. folios: [{ folio, cta, fecha, monto, ref, terminal, cliente, lotes: [], tipos: [pagos] }].
 */
function gph(deps, folios, conLibro) {
  const D = deps.map((d, i) => { const s = plano(d.d + ' ' + d.d2); return { ...d, i, f: entero(d.fecha), s, refs: [...new Set(s.match(/(?<!\d)\d{9}(?!\d)/g) || [])], term: TERMINAL.test(String(d.d)) }; });
  const libre = new Map(folios.filter((f) => f.cta).map((f) => [f.folio, f])), out = {}, bloques = {};
  const esta = (f) => libre.has(f.folio), tot = (L) => suma(L, (f) => f.monto), pagosDe = (fs) => fs.flatMap((f) => f.tipos);
  const pend = (t) => D.filter((d) => !d.listo && d.term === t);
  const idx = (llave, cond) => agrupar([...libre.values()].filter(cond || (() => true)), llave);
  const tomar = (d, fs, regla, respaldo) => { fs.forEach((f) => libre.delete(f.folio)); d.listo = true; out[d.id] = { respaldo: respaldo || 'comer', regla, partes: repartir(pagosDe(fs), d.monto) }; };
  const bloque = (cta, ds, fs, regla, respaldo) => {
    fs.forEach((f) => libre.delete(f.folio)); ds.forEach((d) => { d.listo = true; });
    // en un bloque aproximado solo se clasifica lo que respaldan los folios; lo que falta queda sin tipo
    (bloques[cta] = bloques[cta] || []).push({ regla, respaldo, banco: suma(ds, (d) => d.monto), partes: repartir(pagosDe(fs), Math.min(tot(fs), suma(ds, (d) => d.monto))) });
  };
  const noTerm = (f) => !f.terminal, K = (...x) => x.join('|');
  // A1–A3: la referencia de 9 dígitos del depósito
  let I = idx((f) => K(f.cta, f.fecha, f.monto, f.ref));
  for (const d of pend(false)) for (const r of d.refs) { const L = (I.get(K(d.cuenta, d.f, d.monto, r)) || []).filter(esta); if (L.length) { tomar(d, [L[0]], 'A1 referencia, monto y día'); break; } }
  I = idx((f) => K(f.cta, f.fecha, f.ref));
  for (const d of pend(false)) for (const r of d.refs) { const L = (I.get(K(d.cuenta, d.f, r)) || []).filter(esta); if (L.length && tot(L) === d.monto) { tomar(d, L, 'A2 referencia, varios folios'); break; } }
  I = idx((f) => K(f.cta, f.monto, f.ref));
  for (const d of pend(false)) for (const r of d.refs) {
    const L = (I.get(K(d.cuenta, d.monto, r)) || []).filter((f) => esta(f) && Math.abs(f.fecha - d.f) <= 7).sort((a, b) => Math.abs(a.fecha - d.f) - Math.abs(b.fecha - d.f));
    if (L.length) { tomar(d, [L[0]], 'A3 referencia y monto, hasta 7 días'); break; }
  }
  // A4–A6: cuenta, día y monto. En los empates el grupo es exacto aunque no se sepa cuál es cuál
  const unSolo = (fs) => { const t = new Set(fs.flatMap((f) => f.tipos.map((c) => c.tipoFinal))); return t.size === 1; };
  for (const [regla, cond] of [['A4 cuenta, día y monto, único', (ds, fs) => ds.length === 1 && fs.length === 1], ['A5 empate del mismo tipo', (ds, fs) => unSolo(fs)], ['A6 empate, grupo exacto', (ds, fs) => ds.length === fs.length]]) {
    I = idx((f) => K(f.cta, f.fecha, f.monto), noTerm);
    for (const [k, ds] of agrupar(pend(false), (d) => K(d.cuenta, d.f, d.monto))) { const fs = I.get(k) || []; if (fs.length && cond(ds, fs)) ds.slice(0, fs.length).forEach((d, i) => tomar(d, [fs[i]], regla)); }
  }
  const nombres = (f) => [...new Set(plano(f.cliente).split(/\s+/).filter((w) => w.length > 3))];
  I = idx((f) => K(f.cta, f.monto));
  for (const d of pend(false)) {
    const pal = new Set(d.s.split(/[^A-Z0-9Ñ]+/)), L = (I.get(K(d.cuenta, d.monto)) || []).filter((f) => esta(f) && Math.abs(f.fecha - d.f) <= 7 && nombres(f).filter((w) => pal.has(w)).length >= 2);
    if (L.length === 1) tomar(d, L, 'A7 nombre y monto, hasta 7 días');
  }
  const P = agrupar([...idx((f) => K(f.cta, f.fecha, f.cliente), noTerm).values()].filter((L) => L.length > 1), (L) => K(L[0].cta, L[0].fecha, tot(L)));
  for (const d of pend(false)) { const L = (P.get(K(d.cuenta, d.f, d.monto)) || []).filter((l) => l.every(esta)); if (L.length === 1) tomar(d, L[0], 'A8 varios folios del cliente'); }

  // Terminales: las ventas de un día se depositan al siguiente; en fin de semana o festivo el banco junta días
  const term = (f) => f.terminal, dia = (d) => K(d.cuenta, d.f);
  I = idx((f) => K(f.cta, f.fecha + 1), term);
  for (const [k, ds] of agrupar(pend(true), dia)) { const fs = I.get(k) || []; if (fs.length && tot(fs) === suma(ds, (d) => d.monto)) bloque(ds[0].cuenta, ds, fs, 'T1 ventas del día anterior', 'bloque'); }
  for (const met of ['04', '28']) {
    I = idx((f) => K(f.cta, f.fecha + 1), (f) => f.metodo === met);
    for (const [k, ds] of agrupar(pend(true), dia)) { const fs = I.get(k) || [], m = ds.filter((d) => d.monto === tot(fs)); if (fs.length && m.length === 1) bloque(m[0].cuenta, m, fs, 'T2 un método de pago', 'bloque'); }
  }
  const porCta = idx((f) => f.cta, term);
  const ventanas = (tol, regla, respaldo, max) => {
    for (const cta of new Set(pend(true).map((d) => d.cuenta))) for (let n = 1; n <= max; n++) {
      const ds = pend(true).filter((d) => d.cuenta === cta);
      for (const a of [...new Set(ds.map((d) => d.f))].sort((x, y) => x - y)) {
        const W = ds.filter((d) => d.f >= a && d.f < a + n && !d.listo);
        if (!W.some((d) => d.f === a)) continue;
        const b = suma(W, (d) => d.monto);
        busca: for (const ini of [a - 1, a - 2, a - 3, a]) for (let m = 1; m <= max; m++) {
          const fs = (porCta.get(cta) || []).filter((f) => esta(f) && f.fecha >= ini && f.fecha < ini + m), x = tot(fs);
          if (x && Math.abs(b - x) <= tol * b && (tol === 0 || b >= x)) { bloque(cta, W, fs, regla, respaldo); break busca; }
        }
      }
    }
  };
  ventanas(0, 'T3 ventana exacta de 1 a 4 días', 'bloque', 4);
  I = idx((f) => K(f.cta, f.fecha + 1), term);
  for (const [k, ds] of agrupar(pend(true), dia)) {
    const fs = I.get(k) || [], e = tot(fs) - suma(ds, (d) => d.monto), q = e > 0 && fs.find((f) => f.monto === e);
    if (q) bloque(ds[0].cuenta, ds, fs.filter((f) => f !== q), 'T4 sobra un folio', 'aprox');
  }
  ventanas(0.05, 'T5 al COMER le falta hasta 5 %', 'aprox', 3);

  // Lo que cayó en cuentas de otras empresas: lote y monto contra los folios que sobran
  const porLote = new Map(), usado = new Set();
  folios.filter((f) => !f.cta || esta(f)).forEach((f) => f.lotes.forEach((l) => { if (!porLote.has(l)) porLote.set(l, []); porLote.get(l).push(f); }));
  for (const d of conLibro || []) {
    const l = String(d.lote || '').replace(/\s/g, '').toUpperCase(), k = l && [...porLote.keys()].find((x) => l.startsWith(x));
    const L = k ? porLote.get(k).filter((f) => !usado.has(f.folio)) : [], uno = L.find((f) => f.monto === d.monto), cerca = uno || L.find((f) => Math.abs(f.monto - d.monto) <= 200);
    const fs = cerca ? [cerca] : L.length && tot(L) === d.monto ? L : null;
    if (fs) { fs.forEach((f) => { usado.add(f.folio); libre.delete(f.folio); }); out[d.id] = { respaldo: uno || fs.length > 1 ? 'comer' : 'aprox', regla: uno || fs.length > 1 ? 'L lote y monto' : 'L lote y monto, hasta 2 pesos', partes: repartir(pagosDe(fs), d.monto) }; }
  }
  // Cuentas donde lo que falta en el banco es exactamente lo que sobra en el COMER
  for (const [cta, ds] of agrupar(D.filter((d) => !d.listo), (d) => d.cuenta)) {
    const fs = [...libre.values()].filter((f) => f.cta === cta);
    if (fs.length && !(bloques[cta] || []).some((b) => b.banco !== suma(b.partes, (p) => p.monto)) && tot(fs) === suma(ds, (d) => d.monto)) bloque(cta, ds, fs, 'R resto exacto de la cuenta', 'bloque');
  }
  return { filas: out, bloques };
}

module.exports = { lotes, gph, tipoDe, repartir, claveLote };
