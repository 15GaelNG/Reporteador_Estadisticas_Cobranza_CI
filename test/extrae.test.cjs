/**
 * Extrae (bronce → plata) contra los Excel reales: la lectura de la hoja Banco, del reporte
 * oficial y de las hojas Editado / Hoja1 debe dar lo mismo que las tablas plata validadas.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { nucleo, tabla, mesesDisponibles, RAIZ } = require('./cargar.cjs');

const { Extrae } = nucleo();
const centavos = (v) => Math.round(v * 100);
const crudo = (mes, n) => {
  const f = path.join(RAIZ, 'test', 'fixtures', mes, n + '.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
};

test('tipo de archivo por nombre', () => {
  assert.equal(Extrae.tipoDeArchivo('01. CIB COMER_.xlsx').tipo, 'comer');
  assert.equal(Extrae.tipoDeArchivo('03. GPH COMER_A.xlsx').rs, 'GPH');
  assert.equal(Extrae.tipoDeArchivo('05.- IPQ ERP.xlsx').rs, 'IPQ');
  assert.equal(Extrae.tipoDeArchivo('Reporte por observaciones julio - copia.xlsx').tipo, 'oficial');
  assert.equal(Extrae.tipoDeArchivo('~$03. GPH COMER_.xlsx'), null);
});

for (const mes of mesesDisponibles()) {
  test(`${mes}: hoja Banco → resumen por empresa igual a lo validado`, () => {
    const esperado = Object.fromEntries(tabla(mes, 'bancoResumen').map((r) => [r.rs, r]));
    for (const rs of Object.keys(esperado)) {
      const v = crudo(mes, 'crudo_banco_' + rs);
      assert.ok(v, 'falta crudo_banco_' + rs);
      const { resumen, cuentas } = Extrae.banco(v, rs);
      for (const k of ['banco', 'conta_mas', 'conta_menos', 'inversas', 't_internos']) {
        assert.equal(centavos(resumen[k]), centavos(esperado[rs][k]), `${rs} ${k}`);
      }
      const nCuentas = tabla(mes, 'bancoCuentas').filter((c) => c.rs === rs).length;
      assert.equal(cuentas.length, nCuentas, `${rs} número de cuentas`);
    }
  });

  test(`${mes}: hoja Banco → excedente por empresa`, () => {
    const porRs = {};
    tabla(mes, 'bancoCruce').forEach((c) => { porRs[c.rs] = (porRs[c.rs] || 0) + c.excedente; });
    for (const rs of Object.keys(porRs)) {
      const suma = Extrae.banco(crudo(mes, 'crudo_banco_' + rs), rs).cruce.reduce((s, c) => s + c.excedente, 0);
      assert.equal(centavos(suma), centavos(porRs[rs]), rs);
    }
  });

  test(`${mes}: reporte oficial → 24 renglones`, () => {
    const esperado = Object.fromEntries(tabla(mes, 'oficial').map((o) => [o.renglon, o.monto]));
    const leido = Extrae.oficial(crudo(mes, 'crudo_oficial'));
    for (const o of leido) assert.equal(centavos(o.monto), centavos(esperado[o.renglon]), o.renglon);
    assert.equal(leido.length, Object.keys(esperado).length);
  });

  test(`${mes}: Editado y Hoja1 → mismas filas que la plata`, () => {
    const ed = crudo(mes, 'crudo_editado');
    const filas = Extrae.comer(ed, 'FRO');
    const plata = tabla(mes, 'comer').filter((r) => r.rs === 'FRO').slice(0, filas.length);
    filas.forEach((f, i) => {
      assert.equal(f.obs_ci1, String(plata[i].obs_ci1).trim(), 'obs fila ' + i);
      assert.equal(centavos(f.total), centavos(plata[i].total), 'total fila ' + i);
    });
    const h1 = Extrae.hoja1(crudo(mes, 'crudo_hoja1'), 'FRO');
    assert.ok(h1.length > 0 && h1.every((f) => f.etiqueta !== 'OK'));
  });
}
