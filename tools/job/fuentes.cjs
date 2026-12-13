/**
 * Fuentes: qué Excel sabe leer el job y qué tablas saca de cada uno.
 *
 * Cada fuente es un complemento con la misma forma:
 *   { tipo, reconoce(nombreArchivo) → { rs } | null, extraer(lector, { rs, N }) → { tabla: filas[] } }
 * Las tablas de todas las fuentes de un mes se juntan (concat por nombre) y eso es lo que recibe
 * el núcleo (Clasifica / Calidad / Detalle). Para agregar una fuente nueva (p. ej. egresos del
 * ERP o la balanza de Contabilidad) basta con añadir un objeto a FUENTES: el resto no cambia.
 */
const zlib = require('zlib');
const fs = require('fs');

/** Lector de un xlsx local para src/core/Xlsx.js: pedazos del archivo + inflate. */
function lectorLocal(archivo) {
  const fd = fs.openSync(archivo, 'r');
  const tamano = fs.fstatSync(fd).size;
  return {
    tamano,
    leer(desde, hasta) { const b = Buffer.alloc(hasta - desde); fs.readSync(fd, b, 0, b.length, desde); return b; },
    inflar(datos, e) { return e.metodo === 0 ? Buffer.from(datos).toString('utf8') : zlib.inflateRawSync(Buffer.from(datos)).toString('utf8'); },
    cerrar() { fs.closeSync(fd); },
  };
}

function hoja(N, lector, prueba, opciones, requerida) {
  const h = N.Xlsx.hoja(lector, prueba, opciones);
  if (!h && requerida) throw new Error('no trae la hoja ' + requerida);
  return h ? h.valores : null;
}

const FUENTES = [
  {
    tipo: 'comer',
    reconoce: (n) => { const m = /^\d+\.\s*([A-Z]{3})\s+COMER/i.exec(n); return m ? { rs: m[1].toUpperCase() } : null; },
    extraer(lector, { rs, N }) {
      const out = { comer: N.Extrae.comer(hoja(N, lector, /^Editado$/i, { filas: Infinity, cols: 30 }, 'Editado'), rs) };
      const banco = hoja(N, lector, /^Banco$/i, { filas: 400, cols: 19 });
      if (banco) {
        const b = N.Extrae.banco(banco, rs);
        Object.assign(out, { bancoCuentas: b.cuentas, bancoCruce: b.cruce, bancoResumen: [b.resumen] });
      }
      return out;
    },
  },
  {
    tipo: 'erp',
    reconoce: (n) => { const m = /^\d+\.-\s*([A-Z]{3})\s+ERP/i.exec(n); return m ? { rs: m[1].toUpperCase() } : null; },
    extraer(lector, { rs, N }) {
      return { hoja1: N.Extrae.hoja1(hoja(N, lector, /^Hoja ?1$/i, { filas: Infinity, cols: 60 }, 'Hoja1'), rs) };
    },
  },
  {
    tipo: 'oficial',
    reconoce: (n) => (/reporte por observaciones/i.test(n) ? { rs: '' } : null),
    extraer(lector, { N }) {
      const v = hoja(N, lector, /^TOTAL(?!.*FEBRERO)/i, { filas: 60, cols: 7 }, 'TOTAL <MES>');
      const filas = N.Extrae.oficial(v);
      if (filas.length < 20) throw new Error('la hoja TOTAL dio solo ' + filas.length + ' renglones (se esperan 24)');
      return { oficial: filas };
    },
  },
];

const TABLAS = ['comer', 'hoja1', 'bancoCuentas', 'bancoCruce', 'bancoResumen', 'oficial'];

function reconocer(nombre) {
  if (/^~\$/.test(nombre) || !/\.xlsx$/i.test(nombre)) return null;
  for (const f of FUENTES) { const r = f.reconoce(nombre); if (r) return Object.assign({ fuente: f }, r); }
  return null;
}

/** Lee un archivo con su fuente. Devuelve { tablas, filas } o lanza un error con el nombre. */
function leer(archivo, nombre, N) {
  const r = reconocer(nombre);
  if (!r) return null;
  const lector = lectorLocal(archivo);
  try {
    const tablas = r.fuente.extraer(lector, { rs: r.rs, N });
    const filas = Object.values(tablas).reduce((s, t) => s + t.length, 0);
    return { tipo: r.fuente.tipo, rs: r.rs, tablas, filas };
  } catch (e) {
    throw new Error(nombre + ': ' + e.message);
  } finally { lector.cerrar(); }
}

function juntar(partes) {
  const t = {};
  TABLAS.forEach((k) => { t[k] = []; });
  for (const p of partes) for (const [k, filas] of Object.entries(p.tablas)) (t[k] = t[k] || []).push(...filas);
  return t;
}

module.exports = { FUENTES, TABLAS, reconocer, leer, juntar, lectorLocal };
