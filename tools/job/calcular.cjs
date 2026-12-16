/**
 * Artefactos que lee el tablero, calculados con el MISMO núcleo (src/core) que usan las pruebas.
 * Lógica pura: recibe las tablas de un mes y la configuración, no toca Drive.
 *
 *   vivo     lo que hoy devuelve apiCorte (corte + hechos compactos + calidad + banco + oficial)
 *   detalle  movimientos por celda (rs|producto|renglón, con TODAS/TODOS), los N más grandes
 *   serie    neto por empresa × producto (para la evolución entre meses)
 *
 * ESQUEMA sube cuando cambia la forma de un artefacto: el tablero lo revisa y avisa si no lo conoce.
 */
const ESQUEMA = 2;
const COLUMNAS = ['rs', 'producto', 'renglon', 'moratorio', 'capital', 'iva', 'interes', 'monto', 'n'];
const TOP_DETALLE = 200;

/** Reglas, etiquetas y ajustes desde las pestañas crudas de CONFIG (mismo criterio que Modelo.leerConfig). */
function configDe(N, crudo, mes) {
  const objetos = (valores) => {
    if (!valores || !valores.length) return [];
    const enc = valores[0].map((h) => String(h).trim());
    return valores.slice(1).filter((f) => f.some((v) => v !== '' && v != null)).map((f) => Object.fromEntries(enc.map((h, j) => [h, f[j] === undefined ? '' : f[j]])));
  };
  const no = (v) => v === false || /^(NO|FALSE)$/i.test(String(v));
  const reglas = objetos(crudo.REGLAS).map((r) => ({ ambito: r.ambito, prioridad: r.prioridad, producto: r.producto, rs: r.rs, campos: r.campos, regex: r.regex, activa: !no(r.activa) }));
  const etiquetas = objetos(crudo.ETIQUETAS);
  return {
    reglas: reglas.length ? reglas : N.Producto.SEMILLA,
    etiquetas: etiquetas.length ? etiquetas : N.Clasifica.ETIQUETAS_SEMILLA,
    ajustes: objetos(crudo.AJUSTES).filter((a) => String(a.mes) === mes),
    productos: objetos(crudo.PRODUCTOS),
  };
}

/** Renglones 13 y 17 del ERP sumados por empresa, producto y etiqueta de Contabilidad (Encontrados, OOAM, Seguros…). */
const ETIQUETA_DE = { MEMORIAL: 'Memorial', OOAM: 'OOAM', SEGUROS: 'Seguros' };
function erpPorEtiqueta(N, t, cfg) {
  const acc = new Map();
  N.Clasifica.recorrer(t, cfg, {
    sumar(rs, producto, renglon, c, n, f, fuente) {
      if (fuente !== 'hoja1' || (renglon !== 'NO APLICADOS' && renglon !== 'NO ESPECIFICADOS')) return;
      // «No Especificado» que el sistema ya sabe de quién es (Memorial, OOAM, Seguros): va con la etiqueta de su producto
      const et = String(f.etiqueta || '').trim();
      const k = rs + '|' + producto + '|' + (renglon === 'NO ESPECIFICADOS' && ETIQUETA_DE[producto] ? ETIQUETA_DE[producto] : et);
      acc.set(k, (acc.get(k) || 0) + (Number(c.monto) || 0));
    },
    sinEtiqueta() {},
  });
  return Array.from(acc, ([k, m]) => k.split('|').concat([N.Renglones.redondear(m)]));
}

function mes(N, mesId, tablas, config, meta) {
  const t = Object.assign({}, tablas, { ajustes: config.ajustes });
  const cfg = N.Clasifica.preparar(config);
  const { hechos, sinEtiqueta } = N.Clasifica.mes(t, cfg);
  const calidad = N.Calidad.revisar({ hechos, sinEtiqueta, oficial: t.oficial, bancoResumen: t.bancoResumen, bancoCuentas: t.bancoCuentas });
  const neto = N.Agrega.tabla(hechos).totales.neto;
  const bancos = N.Renglones.redondear(t.bancoResumen.reduce((s, b) => s + (Number(b.banco) || 0), 0));
  const corte = { id: 'VIVO_' + mesId, mes: mesId, tipo: 'vivo', fecha: meta.fecha, por: 'sistema', nota: '', neto, bancos, archivos: meta.archivos };

  const vivo = {
    esquema: ESQUEMA, corte, columnas: COLUMNAS,
    hechos: hechos.map((h) => COLUMNAS.map((c) => h[c])),
    calidad: calidad.map((c) => Object.assign({ id_corte: corte.id }, c)),
    banco: t.bancoResumen.map((b) => Object.assign({ mes: mesId }, b)),
    oficial: t.oficial.map((o) => Object.assign({ mes: mesId }, o)),
    // ingresos del ERP sin aplicar (13 y 17) por la etiqueta que les puso Contabilidad: [rs, producto, etiqueta, monto]
    erpEtiquetas: erpPorEtiqueta(N, t, cfg),
  };

  // Detalle: todos los movimientos, agrupados por celda; se guardan los TOP más grandes de cada una
  const grupos = {};
  const movs = N.Detalle.movimientos(t, cfg, {});
  const extras = extrasDe(N, movs);
  for (const m of movs) {
    for (const rs of [m.rs, 'TODAS']) for (const p of [m.producto, 'TODOS']) {
      const k = rs + '|' + p + '|' + m.renglon;
      (grupos[k] = grupos[k] || []).push(m);
    }
  }
  const detalle = { esquema: ESQUEMA, mes: mesId, top: TOP_DETALLE, grupos: {} };
  for (const [k, filas] of Object.entries(grupos)) {
    filas.sort((a, b) => Math.abs(b.monto) - Math.abs(a.monto));
    detalle.grupos[k] = { total: filas.length, suma: N.Renglones.redondear(filas.reduce((s, f) => s + f.monto, 0)), filas: filas.slice(0, TOP_DETALLE) };
  }

  const acc = {};
  for (const h of hechos) {
    const r = N.Renglones.de(h.renglon);
    if (!r || !r.signo) continue;
    const k = h.rs + '|' + h.producto;
    acc[k] = (acc[k] || 0) + r.signo * h.monto;
  }
  const serie = { mes: mesId, filas: Object.entries(acc).map(([k, v]) => k.split('|').concat([N.Renglones.redondear(v)])) };

  vivo.extras = extras;
  const errores = calidad.filter((c) => c.nivel === 'error');
  return { vivo, detalle, serie, resumen: { mes: mesId, neto, bancos, hechos: hechos.length, errores: errores.length, sinEtiqueta: sinEtiqueta.length } };
}

/**
 * Indicadores extra del corte (cada uno por empresa y TODAS). Para agregar uno nuevo basta con
 * otra entrada en INDICADORES: el tablero los lee de vivo.extras[nombre][rs].
 * "Cobranza real" = renglones 1–12 sin el 11 (traspaso interno: es dinero que se mueve entre
 * cuentas propias, no un pago de cliente).
 */
const INDICADORES = {
  // Avance: cobranza real por día de aplicación → curva acumulada del mes
  avance: {
    nuevo: () => ({}),
    sumar: (acc, m) => { if (m.fecha) acc[m.fecha] = (acc[m.fecha] || 0) + m.monto; },
    cerrar: (N, acc) => Object.keys(acc).sort().map((d) => [d, N.Renglones.redondear(acc[d])]),
  },
  // Concentración: cuánto pesan los 10 contratos que más pagaron (sin nombres: solo montos)
  concentracion: {
    nuevo: () => ({}),
    sumar: (acc, m) => { const c = String(m.referencia || '').split(' · ')[1] || m.referencia; if (c) acc[c] = (acc[c] || 0) + m.monto; },
    cerrar: (N, acc) => {
      const v = Object.values(acc).sort((a, b) => b - a);
      const total = v.reduce((s, x) => s + x, 0);
      return { contratos: v.length, total: N.Renglones.redondear(total), top10: N.Renglones.redondear(v.slice(0, 10).reduce((s, x) => s + x, 0)), mayor: N.Renglones.redondear(v[0] || 0) };
    },
  },
  // (capital / interés / moratorio / IVA no van aquí: ya vienen en los hechos por renglón)
};

function extrasDe(N, movs) {
  const real = (m) => { const r = N.Renglones.de(m.renglon); return m.fuente === 'comer' && r && r.n >= 1 && r.n <= 12 && r.n !== 11; };
  const acc = {};
  for (const m of movs) {
    if (!real(m)) continue;
    for (const rs of [m.rs, 'TODAS']) for (const [k, ind] of Object.entries(INDICADORES)) {
      const a = (acc[k] = acc[k] || {});
      if (!a[rs]) a[rs] = ind.nuevo();
      ind.sumar(a[rs], m);
    }
  }
  const out = {};
  for (const [k, ind] of Object.entries(INDICADORES)) out[k] = Object.fromEntries(Object.entries(acc[k] || {}).map(([rs, a]) => [rs, ind.cerrar(N, a)]));
  return out;
}

/** INICIO: lo único que el tablero necesita para arrancar (catálogos, meses, serie, estado del job). */
function inicio(N, meses, config, estado) {
  return {
    esquema: ESQUEMA,
    generado: estado.generado,
    renglones: N.Renglones.LISTA, bloques: N.Renglones.BLOQUES,
    productos: config.productos && config.productos.length ? config.productos : N.Producto.PRODUCTOS,
    cortes: meses.map((m) => m.vivo.corte).map(({ archivos, ...c }) => c),
    serie: meses.map((m) => m.serie).sort((a, b) => a.mes.localeCompare(b.mes)),
    huellas: estado.huellas,
    errores: estado.errores,
  };
}

module.exports = { ESQUEMA, COLUMNAS, configDe, mes, inicio };
