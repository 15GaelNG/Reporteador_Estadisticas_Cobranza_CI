/**
 * Pruebas del núcleo con meses reales (golden): lo que calcula el sistema debe dar, renglón por
 * renglón, lo mismo que el Reporte por observaciones oficial, y por producto lo mismo que el
 * prototipo validado (ingresos_por_producto.py).
 *
 *   node --test test/
 *
 * Los datos viven en test/fixtures/<AAAA-MM> (no van al repo: los genera tools/exportar_fixtures.py).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { nucleo, tablasDelMes, mesesDisponibles } = require('./cargar.cjs');

const { Renglones, Producto, Clasifica, Agrega, Calidad } = nucleo();
const centavos = (v) => Math.round(v * 100);

const TOTALES_OFICIALES = { '2026-07': 551963227.96, '2026-10': 448140369.79 };

test('los 24 renglones están completos y en orden', () => {
  assert.equal(Renglones.LISTA.length, 24);
  Renglones.LISTA.forEach((r, i) => assert.equal(r.n, i + 1));
  const restas = Renglones.LISTA.filter((r) => r.signo < 0).map((r) => r.n);
  assert.equal(restas.join(), '22,23,24');
  assert.equal(Renglones.de('CUENTA DE ORDEN').signo, 0);
});

test('normalizar acepta las variantes sin acento de Neodata', () => {
  assert.equal(Renglones.normalizar(' modificacion de pagos '), 'MODIFICACIÓN DE PAGOS');
  assert.equal(Renglones.normalizar('CESION DE DERECHOS'), 'CESIÓN DE DERECHOS');
});

test('reglas de producto: casos conocidos', () => {
  const r = Producto.compilar();
  assert.equal(Producto.de(r, 'comer', { rs: 'GPH', obs_ci1: 'MES CORRIENTE' }), 'MANTENIMIENTO');
  // 14-dic-2026: la etiqueta OOAM del COMER ya no decide; un pago de lote en cuenta OOAM es del lote
  assert.equal(Producto.de(r, 'comer', { rs: 'FRO', obs_ci1: 'OOAM', banco: 'BANREGIO OOAM', contrato: 'XXXQRO-PRUE-001', desc_plan: 'PLAN DE CREDITO 1' }), 'LOTES');
  assert.equal(Producto.de(r, 'comer', { rs: 'FRO', obs_ci1: 'OOAM', contrato: 'XXXQRO-PRUE-001', desc_plan: 'PLAN DE CREDITO CASA 1' }), 'CASAS');
  assert.equal(Producto.de(r, 'comer', { rs: 'FRO', nombre_proyecto: 'XXXQRO-TOMAS-OAM' }), 'OOAM');
  assert.equal(Producto.de(r, 'comer', { rs: 'CIB', contrato: 'MM-0012' }), 'MEMORIAL');
  assert.equal(Producto.de(r, 'comer', { rs: 'IPQ', desc_plan: 'PLAN MADERAS FLEX 60' }), 'LOTES', 'Flex ya no es producto: es modalidad del plan');
  assert.equal(Producto.de(r, 'comer', { rs: 'IPQ', desc_plan: 'FLEX CASA 120' }), 'CASAS');
  assert.equal(Producto.de(r, 'comer', { rs: 'MPS' }), 'CASAS');
  assert.equal(Producto.de(r, 'comer', { rs: 'CIB', nombre_proyecto: 'CASCADAS' }), 'LOTES', 'CASCADAS no es CASA');
  assert.equal(Producto.de(r, 'erp', { rs: 'FRO', desc_poliza: 'DEPOSITO MMCQRO 123' }), 'MEMORIAL');
  assert.equal(Producto.de(r, 'erp', { rs: 'FRO', desc_poliza: 'PAGO AAAJAL-QUIS-015' }), 'SEGUROS');
  assert.equal(Producto.de(r, 'erp', { rs: 'FRO', desc_poliza: 'PAGO AAAJAL-QUIH-015' }), 'LOTES');
  assert.equal(Producto.de(r, 'cuenta', { rs: 'FRO', nombre: 'FRO Org Op (3058)' }), 'OOAM');
  assert.equal(Producto.de(r, 'conta', { rs: 'CIB' }), 'POR CLASIFICAR');
  assert.equal(Producto.de(r, 'conta', { rs: 'GPH' }), 'MANTENIMIENTO');
});

test('una etiqueta nueva no se pierde: se reporta en Calidad', () => {
  const { hechos, sinEtiqueta } = Clasifica.mes({
    hoja1: [{ rs: 'IPQ', etiqueta: 'Otra Cosa', cargo: 100 }, { rs: 'IPQ', etiqueta: 'Predial', cargo: 50 }],
  });
  assert.equal(hechos.length, 1);
  assert.equal(sinEtiqueta[0].monto, 100);
  const h = Calidad.revisar({ hechos, sinEtiqueta });
  assert.equal(h[0].regla, 'SIN_ETIQUETA');
});

test('comparar dos cortes da el cambio renglón por renglón', () => {
  const a = [{ rs: 'FRO', producto: 'LOTES', renglon: 'ENGANCHE', monto: 10 }];
  const b = [{ rs: 'FRO', producto: 'LOTES', renglon: 'ENGANCHE', monto: 15 }, { rs: 'FRO', producto: 'LOTES', renglon: 'INVERSAS', monto: 2 }];
  const c = Agrega.comparar(a, b);
  assert.equal(c.filas[0].cambio, 5);
  assert.equal(c.totales.cambioNeto, 3);
});

for (const mes of mesesDisponibles()) {
  test(`${mes}: cada renglón cuadra con el reporte oficial al centavo`, () => {
    const t = tablasDelMes(mes);
    const { hechos, sinEtiqueta } = Clasifica.mes(t);
    assert.equal(sinEtiqueta.length, 0, 'etiquetas sin renglón: ' + JSON.stringify(sinEtiqueta));
    const tabla = Agrega.tabla(hechos);
    const oficial = Object.fromEntries(t.oficial.map((o) => [o.renglon, o.monto]));
    for (const f of tabla.filas) {
      assert.equal(centavos(f.monto), centavos(oficial[f.clave] || 0), `${f.n}. ${f.clave}`);
    }
    if (TOTALES_OFICIALES[mes]) assert.equal(centavos(tabla.totales.neto), centavos(TOTALES_OFICIALES[mes]), 'total neto');
  });

  // 14-dic-2026 (regla comer 19): los pagos del COMER con etiqueta o cuenta OOAM son de contratos de lote o casa, así
  // que ese dinero pasa de OOAM a Lotes/Casas. Todo lo demás debe dar EXACTO lo del prototipo, y entre Lotes, Casas y
  // OOAM la suma de cada renglón tampoco cambia: solo se movió de producto.
  // 15-dic-2026: Maderas Flex dejó de ser producto (es modalidad del plan); su dinero cae en Lotes o Casas.
  const MOVIDOS = ['LOTES', 'CASAS', 'OOAM', 'MADERAS FLEX'];
  test(`${mes}: por producto da lo mismo que el prototipo validado`, () => {
    const t = tablasDelMes(mes);
    const { hechos } = Clasifica.mes(t);
    const esperadoMov = {}, vistos = new Set();
    const propios = {};   // 15-dic-2026: prediales, gastos admon y deslindes (14–16) ya no llevan producto
    for (const e of t.esperado) {
      if ([14, 15, 16].includes(e.n)) {
        if (!vistos.has(e.n + '|' + e.producto)) propios[e.n] = (propios[e.n] || 0) + e.monto;
        vistos.add(e.n + '|' + e.producto);
        continue;
      }
      if (MOVIDOS.includes(e.producto)) {
        if (!vistos.has(e.n + '|' + e.producto)) esperadoMov[e.n] = (esperadoMov[e.n] || 0) + e.monto;   // el esperado repite algunos renglones (21)
        vistos.add(e.n + '|' + e.producto);
        continue;
      }
      const v = Agrega.tabla(hechos, { producto: e.producto }).filas[e.n - 1].monto;
      assert.equal(centavos(v), centavos(e.monto), `${e.n}. ${e.renglon} · ${e.producto}`);
    }
    for (const [n, monto] of Object.entries(esperadoMov)) {
      const v = MOVIDOS.reduce((sum, p) => sum + Agrega.tabla(hechos, { producto: p }).filas[n - 1].monto, 0);
      assert.equal(centavos(v), centavos(monto), `${n}. Lotes + Casas + OOAM (+ Flex)`);
    }
    for (const [n, monto] of Object.entries(propios)) {
      assert.equal(centavos(Agrega.tabla(hechos, { producto: 'SIN PRODUCTO' }).filas[n - 1].monto), centavos(monto), `${n}. sin producto`);
    }
  });

  test(`${mes}: la suma de productos y la de empresas da el total`, () => {
    const { hechos } = Clasifica.mes(tablasDelMes(mes));
    const total = Agrega.tabla(hechos).totales.neto;
    const sumaProd = Agrega.porDimension(hechos, 'producto').reduce((s, p) => s + p.neto, 0);
    const sumaRs = Agrega.porDimension(hechos, 'rs').reduce((s, p) => s + p.neto, 0);
    assert.equal(centavos(sumaProd), centavos(total));
    assert.equal(centavos(sumaRs), centavos(total));
  });

  test(`${mes}: calidad sin errores contra lo oficial`, () => {
    const t = tablasDelMes(mes);
    const { hechos, sinEtiqueta } = Clasifica.mes(t);
    const h = Calidad.revisar({ hechos, sinEtiqueta, oficial: t.oficial, bancoResumen: t.bancoResumen, bancoCuentas: t.bancoCuentas });
    const errores = h.filter((x) => x.nivel === 'error');
    assert.equal(errores.length, 0, JSON.stringify(errores));
  });
}

const { Detalle } = nucleo();
for (const mes of mesesDisponibles()) {
  test(`${mes}: el detalle de una celda suma exactamente la celda`, () => {
    const t = tablasDelMes(mes);
    const { hechos } = Clasifica.mes(t);
    const casos = [
      { producto: 'MEMORIAL', renglon: 'NO APLICADOS' },
      { producto: 'CASAS', renglon: 'ENGANCHE', rs: 'FRO' },
      { renglon: 'DINERO EXCEDENTE' },
      { producto: 'POR CLASIFICAR', renglon: 'CONTABILIDAD (+)' },
    ];
    for (const c of casos) {
      const celda = Agrega.tabla(hechos, c).filas.find((f) => f.clave === c.renglon).monto;
      const suma = Detalle.movimientos(t, null, c).reduce((s, m) => s + m.monto, 0);
      assert.equal(centavos(suma), centavos(celda), JSON.stringify(c));
    }
  });
}

// El detalle en Google lee solo la tabla de cada renglón (Detalle.tablasDe) y solo la empresa
// pedida: debe dar EXACTAMENTE los mismos movimientos que leyendo el mes completo.
for (const mes of mesesDisponibles()) {
  test(`${mes}: detalle leyendo solo la tabla del renglón = detalle con el mes completo`, () => {
    const N2 = nucleo();
    const t = tablasDelMes(mes);
    const cfg = N2.Clasifica.preparar({});
    for (const r of N2.Renglones.LISTA) {
      for (const rs of ['TODAS', 'FRO', 'GPH']) {
        const solo = { comer: [], hoja1: [], bancoCuentas: [], bancoCruce: [], bancoResumen: [], ajustes: t.ajustes || [] };
        for (const k of N2.Detalle.tablasDe(r.clave)) solo[k] = t[k].filter((f) => rs === 'TODAS' || f.rs === rs);
        const filtro = { renglon: r.clave, rs, producto: 'TODOS' };
        const a = N2.Detalle.movimientos(t, cfg, filtro);
        const b = N2.Detalle.movimientos(solo, cfg, filtro);
        assert.equal(b.length, a.length, `${r.n} ${rs}: número de movimientos`);
        assert.equal(Math.round(b.reduce((s, x) => s + x.monto, 0) * 100), Math.round(a.reduce((s, x) => s + x.monto, 0) * 100), `${r.n} ${rs}: suma`);
      }
    }
  });
}
