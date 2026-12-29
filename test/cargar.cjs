/**
 * Carga el núcleo (src/core) en un contexto compartido, igual que Apps Script junta todos los
 * .js del proyecto en un solo espacio global, y lee las tablas plata de test/fixtures.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const ORDEN_CORE = ['Renglones', 'Producto', 'ProductoErp', 'Clasifica', 'Agrega', 'Calidad', 'Extrae', 'Detalle', 'Xlsx', 'Macro', 'XlsxSalida', 'MacroComer', 'Ligas', 'Bancos', 'CuadreIc'];

function nucleo() {
  const ctx = vm.createContext({ console });
  for (const n of ORDEN_CORE) {
    const archivo = path.join(RAIZ, 'src', 'core', n + '.js');
    vm.runInContext(fs.readFileSync(archivo, 'utf8'), ctx, { filename: archivo });
  }
  vm.runInContext('this.__n = { ' + ORDEN_CORE.join(', ') + ' };', ctx);
  return ctx.__n;
}

function tabla(mes, nombre) {
  const archivo = path.join(RAIZ, 'test', 'fixtures', mes, nombre + '.json');
  const { cols, rows } = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  return rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

function mesesDisponibles() {
  const dir = path.join(RAIZ, 'test', 'fixtures');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}$/.test(d) && fs.existsSync(path.join(dir, d, 'comer.json'))).sort();
}

function tablasDelMes(mes) {
  return {
    comer: tabla(mes, 'comer'),
    hoja1: tabla(mes, 'hoja1'),
    bancoCruce: tabla(mes, 'bancoCruce'),
    bancoResumen: tabla(mes, 'bancoResumen'),
    bancoCuentas: tabla(mes, 'bancoCuentas'),
    oficial: tabla(mes, 'oficial'),
    esperado: tabla(mes, 'esperado'),
  };
}

module.exports = { nucleo, tabla, tablasDelMes, mesesDisponibles, ORDEN_CORE, RAIZ };
