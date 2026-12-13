/**
 * Xlsx: leer los valores que Excel dejó guardados, directo del zip, sin convertir a Google Sheets
 * (la conversión recalcula y rompe las fórmulas con vínculos a otros libros: saldo de banco,
 * cruce/excedente y la hoja TOTAL del oficial). Se prueba con los Excel REALES de cada mes
 * (copia local de "01. Estadisticas"); si no están en esta máquina, las pruebas se saltan.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { nucleo, tabla, mesesDisponibles, RAIZ } = require('./cargar.cjs');

const { Xlsx, Extrae } = nucleo();
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const CARPETA = process.env.ESTADISTICAS_DIR || path.join(RAIZ, '..', 'Drive', '01. Estadisticas');
const MESES = { '01': 'Enero', '02': 'Febrero', '03': 'Marzo', '04': 'Abril', '05': 'Mayo', '06': 'Junio', '07': 'Julio', '08': 'Agosto', '09': 'Septiembre', '10': 'Octubre', '11': 'Noviembre', '12': 'Diciembre' };

function carpetaMes(mes) {
  const [a, m] = mes.split('-');
  return path.join(CARPETA, a, m + '. ' + MESES[m]);
}

/** Lector local: lee pedazos del archivo (como las peticiones Range a Drive) y descomprime con zlib. */
function lectorLocal(archivo) {
  const fd = fs.openSync(archivo, 'r');
  const tamano = fs.fstatSync(fd).size;
  let pedidos = 0, bytes = 0;
  return {
    tamano,
    leer(desde, hasta) { const b = Buffer.alloc(hasta - desde); fs.readSync(fd, b, 0, b.length, desde); pedidos++; bytes += b.length; return b; },
    inflar(datos, e) { return e.metodo === 0 ? Buffer.from(datos).toString('utf8') : zlib.inflateRawSync(Buffer.from(datos)).toString('utf8'); },
    cerrar() { fs.closeSync(fd); },
    uso: () => ({ pedidos, bytes, tamano }),
  };
}

test('envolverGzip: datos deflate de un zip se descomprimen como gzip (lo que hace Utilities.ungzip)', () => {
  const texto = 'Reporte de Estadísticas · ñ € ' + 'x'.repeat(5000);
  const crudo = zlib.deflateRawSync(Buffer.from(texto, 'utf8'));
  const crc = zlib.crc32 ? zlib.crc32(Buffer.from(texto, 'utf8')) : null;
  if (crc === null) return; // Node sin zlib.crc32: no se puede armar el CRC aquí
  const gz = Xlsx.envolverGzip(Array.from(crudo), crc, Buffer.byteLength(texto, 'utf8'));
  assert.ok(gz.every((b) => b >= -128 && b <= 127), 'bytes con signo');
  assert.equal(zlib.gunzipSync(Buffer.from(gz.map((b) => b & 255))).toString('utf8'), texto);
});

test('columna: letras → índice', () => {
  assert.equal(Xlsx.columna('A1'), 0);
  assert.equal(Xlsx.columna('S250'), 18);
  assert.equal(Xlsx.columna('AA3'), 26);
});

for (const mes of mesesDisponibles()) {
  const dir = carpetaMes(mes);
  const hay = fs.existsSync(dir);

  test(`${mes}: hoja Banco leída del xlsx = lo validado (saldo de banco, conta, cruce)`, { skip: !hay && 'sin copia local de ' + dir }, () => {
    const resumen = Object.fromEntries(tabla(mes, 'bancoResumen').map((r) => [r.rs, r]));
    const cruce = tabla(mes, 'bancoCruce');
    const cuentas = tabla(mes, 'bancoCuentas');
    for (const rs of Object.keys(resumen)) {
      const archivo = fs.readdirSync(dir).find((n) => new RegExp('^\\d+\\.\\s*' + rs + '\\s+COMER', 'i').test(n) && n.endsWith('.xlsx'));
      assert.ok(archivo, 'falta el COMER de ' + rs);
      const l = lectorLocal(path.join(dir, archivo));
      try {
        const h = Xlsx.hoja(l, /^Banco$/i, { filas: 400, cols: 19 });
        assert.ok(h, rs + ': sin hoja Banco');
        const b = Extrae.banco(h.valores, rs);
        for (const k of ['banco', 'ic', 'conta_mas', 'conta_menos', 'inversas', 't_internos']) {
          assert.equal(centavos(b.resumen[k]), centavos(resumen[rs][k]), `${rs} ${k}`);
        }
        assert.equal(b.cuentas.length, cuentas.filter((c) => c.rs === rs).length, rs + ' cuentas');
        const esperadas = cruce.filter((c) => c.rs === rs);
        assert.equal(b.cruce.length, esperadas.length, rs + ' filas del cruce');
        assert.equal(centavos(b.cruce.reduce((s, c) => s + c.excedente, 0)), centavos(esperadas.reduce((s, c) => s + c.excedente, 0)), rs + ' excedente');
        // solo se pidió una fracción del archivo (no los 20 MB)
        const u = l.uso();
        assert.ok(u.bytes < u.tamano, `${rs}: leyó ${u.bytes} de ${u.tamano} bytes`);
      } finally { l.cerrar(); }
    }
  });

  test(`${mes}: hoja TOTAL del oficial leída del xlsx → 24 renglones iguales`, { skip: !hay && 'sin copia local' }, () => {
    const archivo = fs.readdirSync(dir).find((n) => /reporte por observaciones/i.test(n) && !n.startsWith('~$'));
    const l = lectorLocal(path.join(dir, archivo));
    try {
      const h = Xlsx.hoja(l, /^TOTAL(?!.*FEBRERO)/i, { filas: 60, cols: 7 });
      const leido = Extrae.oficial(h.valores);
      const esperado = Object.fromEntries(tabla(mes, 'oficial').map((o) => [o.renglon, o.monto]));
      assert.equal(leido.length, Object.keys(esperado).length, 'renglones');
      for (const o of leido) assert.equal(centavos(o.monto), centavos(esperado[o.renglon]), o.renglon);
    } finally { l.cerrar(); }
  });

  // Editado y Hoja1 también del xlsx: convertir a Google Sheets un COMER de 40 mil filas tardaba hasta 1 min
  for (const [tipo, re, hojaRe, cols] of [['comer', 'COMER', /^Editado$/i, 30], ['hoja1', 'ERP', /^Hoja ?1$/i, 60]]) {
    test(`${mes}: hoja ${tipo === 'comer' ? 'Editado' : 'Hoja1'} leída del xlsx = plata validada`, { skip: !hay && 'sin copia local' }, () => {
      const esperado = tabla(mes, tipo);
      const rss = [...new Set(esperado.map((r) => r.rs))];
      for (const rs of rss) {
        const archivo = fs.readdirSync(dir).find((n) => new RegExp('^\\d+\\.-?\\s*' + rs + '\\s+' + re, 'i').test(n) && n.endsWith('.xlsx'));
        assert.ok(archivo, 'falta el ' + re + ' de ' + rs);
        const l = lectorLocal(path.join(dir, archivo));
        try {
          const h = Xlsx.hoja(l, hojaRe, { filas: Infinity, cols });
          const filas = tipo === 'comer' ? Extrae.comer(h.valores, rs) : Extrae.hoja1(h.valores, rs);
          const esp = esperado.filter((r) => r.rs === rs);
          const campo = tipo === 'comer' ? 'total' : 'cargo';
          assert.equal(filas.length, esp.length, rs + ' filas');
          assert.equal(centavos(filas.reduce((s, r) => s + r[campo], 0)), centavos(esp.reduce((s, r) => s + r[campo], 0)), rs + ' ' + campo);
          const fecha = tipo === 'comer' ? 'fecha_aplicacion' : 'fecha';
          assert.deepEqual([...filas].map((r) => r[fecha]).sort(), esp.map((r) => r[fecha]).sort(), rs + ' fechas'); // [...]: el arreglo viene del sandbox (otro prototipo)
          const clave = tipo === 'comer' ? 'obs_ci1' : 'etiqueta';
          const por = (xs) => { const o = {}; xs.forEach((r) => { o[r[clave]] = (o[r[clave]] || 0) + centavos(r[campo]); }); return o; };
          assert.deepEqual(por(filas), por(esp), rs + ' por ' + clave);
        } finally { l.cerrar(); }
      }
    });
  }
}
