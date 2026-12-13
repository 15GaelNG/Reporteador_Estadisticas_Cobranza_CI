/**
 * Job local (tools/job): las fuentes reconocen los archivos y calcular.mes da las cifras
 * validadas al centavo, con la calidad limpia contra el oficial. Si existe la copia local de
 * los Excel (ESTADISTICAS_DIR), también lee los archivos reales de principio a fin.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { nucleo, tablasDelMes, mesesDisponibles, RAIZ } = require('./cargar.cjs');
const Fuentes = require('../tools/job/fuentes.cjs');
const Calcular = require('../tools/job/calcular.cjs');

const N = nucleo();
const NETOS = { '2026-07': 551963227.96, '2026-10': 448140369.79 };
const centavos = (v) => Math.round(Number(v) * 100);
const configVacia = Calcular.configDe(N, {}, '');

test('fuentes: reconoce los nombres de Neodata y descarta lo demás', () => {
  assert.equal(Fuentes.reconocer('01. CIB COMER_.xlsx').fuente.tipo, 'comer');
  assert.equal(Fuentes.reconocer('01.- CIB ERP.xlsx').fuente.tipo, 'erp');
  assert.equal(Fuentes.reconocer('01.- CIB ERP.xlsx').rs, 'CIB');
  assert.equal(Fuentes.reconocer('Reporte por observaciones julio - copia.xlsx').fuente.tipo, 'oficial');
  assert.equal(Fuentes.reconocer('~$01. CIB COMER_.xlsx'), null);
  assert.equal(Fuentes.reconocer('Conceptos pólizas octubre 2026'), null);
  assert.equal(Fuentes.reconocer('01. CIB COMER_.pdf'), null);
});

for (const mes of mesesDisponibles()) {
  test(`${mes}: calcular.mes con la plata validada → neto al centavo y sin VS_OFICIAL`, () => {
    const t = tablasDelMes(mes);
    const r = Calcular.mes(N, mes, t, configVacia, { fecha: '2026-12-13T00:00:00Z', archivos: [] });
    if (NETOS[mes]) assert.equal(centavos(r.resumen.neto), centavos(NETOS[mes]));
    assert.deepEqual([...r.vivo.calidad].filter((c) => c.regla === 'VS_OFICIAL' && c.nivel === 'error').map((c) => c.detalle), []);
    assert.equal(r.vivo.esquema, Calcular.ESQUEMA);
    assert.equal(r.vivo.hechos[0].length, Calcular.COLUMNAS.length);
    // el detalle de cada celda suma lo mismo que la celda
    const celda = r.vivo.hechos.find((h) => h[2] === '1. MES CORRIENTE' || h[2] === 1) || r.vivo.hechos[0];
    const g = r.detalle.grupos[celda[0] + '|' + celda[1] + '|' + celda[2]];
    assert.ok(g, 'hay detalle para la celda');
    assert.equal(centavos(g.suma), centavos(celda[7]));
  });
}

const DIR = process.env.ESTADISTICAS_DIR;
const MESES = { '07': 'Julio', '10': 'Octubre' };
for (const mes of Object.keys(NETOS)) {
  const carpeta = DIR && path.join(DIR, mes.slice(0, 4), mes.slice(5) + '. ' + MESES[mes.slice(5)]);
  test(`${mes}: de los Excel reales al neto, sin pasar por fixtures`, { skip: !(carpeta && fs.existsSync(carpeta)) && 'sin ESTADISTICAS_DIR' }, () => {
    const partes = fs.readdirSync(carpeta).filter((n) => Fuentes.reconocer(n)).map((n) => Fuentes.leer(path.join(carpeta, n), n, N));
    const r = Calcular.mes(N, mes, Fuentes.juntar(partes), configVacia, { fecha: '', archivos: [] });
    assert.equal(centavos(r.resumen.neto), centavos(NETOS[mes]));
    assert.equal(r.resumen.errores, 0);
  });
}
