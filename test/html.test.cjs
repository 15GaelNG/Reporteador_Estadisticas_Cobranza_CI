// Pruebas del front: que el navegador use el mismo núcleo que el servidor y que ningún .html
// tenga lo que Apps Script rompe al servirlo (// o /* dentro de un texto, scriptlets sueltos).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { generar, revisarHtml, DESTINO } = require('../tools/construir-nucleo.cjs');
const { resolver } = require('../tools/vista-previa.cjs');

const HTML = path.join(__dirname, '..', 'src', 'html');
const todos = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? todos(path.join(dir, e.name)) : [path.join(dir, e.name)]);

test('las pestañas solo se arman con el componente Pestanas (nunca otra copia a mano)', () => {
  const malos = todos(path.join(HTML, 'js')).filter((f) => !f.endsWith('componentes.html') && /role="tab"/.test(fs.readFileSync(f, 'utf8')));
  assert.deepStrictEqual(malos.map((f) => path.basename(f)), []);
});

test('sin librería de gráficas: los montos por algo van en TablaCifras (Dirección prefiere tablas)', () => {
  const index = fs.readFileSync(path.join(HTML, 'Index.html'), 'utf8');
  assert.ok(!/echarts/i.test(index), 'Index carga echarts');
  assert.ok(index.includes("include_('html/js/tabla-cifras')"));
});

test('nucleo.html está al día con src/core (correr npm run construir)', () => {
  assert.strictEqual(fs.readFileSync(DESTINO, 'utf8'), generar());
});

test('ningún .html tiene textos con // o /* ni scriptlets sueltos', () => {
  const problemas = todos(HTML).filter((f) => f.endsWith('.html')).flatMap((f) => revisarHtml(fs.readFileSync(f, 'utf8'), path.relative(HTML, f)));
  assert.deepStrictEqual(problemas, []);
});

test('todos los include() de Index existen y cada vista tiene su sección', () => {
  const pagina = resolver('html/Index');
  for (const v of ['resumen', 'cortes', 'carga', 'terrenos', 'sinid']) {
    assert.ok(pagina.includes('data-vista="' + v + '"'), 'falta la vista ' + v);
  }
  assert.ok(!pagina.includes('data-vista="producto"') && !pagina.includes('data-ir-vista="producto"'), '«Por producto» se quitó el 28-dic-2026');
  assert.ok(!/include\(/.test(pagina.replace(/function include_?/g, '')), 'quedó un include sin resolver');
});

test('los id que usa el JS existen en el HTML', () => {
  const pagina = resolver('html/Index');
  const usados = new Set([...pagina.matchAll(/\$\('([a-z0-9-]+)'\)|getElementById\('([a-z0-9-]+)'\)/g)].map((m) => m[1] || m[2]));
  const faltan = [...usados].filter((id) => !pagina.includes('id="' + id + '"'));
  assert.deepStrictEqual(faltan, []);
});

test('el JavaScript de cada .html compila (sintaxis)', () => {
  const vm = require('vm');
  const malos = [];
  for (const f of todos(HTML).filter((x) => x.endsWith('.html'))) {
    const texto = fs.readFileSync(f, 'utf8');
    for (const m of texto.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      try { new vm.Script(m[1].replace(/<\?!= [a-z]+ \?>/g, 'null'), { filename: path.relative(HTML, f) }); } catch (e) { malos.push(path.relative(HTML, f) + ': ' + e.message); }
    }
  }
  assert.deepStrictEqual(malos, []);
});

test('el código del servidor y del núcleo compila (sintaxis)', () => {
  const vm = require('vm');
  const malos = [];
  for (const dir of ['servidor', 'core']) {
    const base = path.join(__dirname, '..', 'src', dir);
    for (const n of fs.readdirSync(base).filter((x) => x.endsWith('.js'))) {
      try { new vm.Script(fs.readFileSync(path.join(base, n), 'utf8'), { filename: n }); } catch (e) { malos.push(dir + '/' + n + ': ' + e.message); }
    }
  }
  assert.deepStrictEqual(malos, []);
});
