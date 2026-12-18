/**
 * El navegador usa el MISMO núcleo que el servidor (Renglones, Producto, Agrega): este script
 * lo copia de src/core a src/html/js/nucleo.html. Correr después de cambiar src/core
 * (npm run construir); test/html.test.cjs falla si quedó desactualizado.
 *
 * Revisa además los dos bugs de Apps Script con archivos .html (ver README, "Cuidado con Apps Script"):
 * un "//" o "/*" dentro de un texto, y los símbolos de scriptlet.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PARA_NAVEGADOR = ['Renglones', 'Producto', 'Agrega', 'Xlsx', 'Extrae', 'Macro', 'XlsxSalida', 'MacroComer', 'Ligas'];
const DESTINO = path.join(RAIZ, 'src', 'html', 'js', 'nucleo.html');

function generar() {
  const partes = PARA_NAVEGADOR.map((n) => {
    const codigo = fs.readFileSync(path.join(RAIZ, 'src', 'core', n + '.js'), 'utf8');
    return '// ---- src/core/' + n + '.js (copia generada: no editar aquí) ----\n' + codigo.trim();
  });
  return '<script>\n// GENERADO por tools/construir-nucleo.cjs desde src/core: editar allá y correr npm run construir.\n' + partes.join('\n\n') + '\n</script>\n';
}

/** Problemas que Apps Script causaría en un .html (devuelve lista de textos). */
function revisarHtml(texto, nombre) {
  const problemas = [];
  let enScript = false; // el bug solo afecta al JS dentro de <script> (no a href/src del HTML)
  texto.split("\n").forEach((linea, i) => {
    if (/<script(?![^>]*\bsrc=)[^>]*>/.test(linea)) enScript = true;
    if (/<\/script>/.test(linea) && !/<script[^>]*\bsrc=/.test(linea)) { enScript = false; return; }
    const sinComentario = linea.replace(/^\s*\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/^\s*\/\*\*.*$/, '');
    // textos entre comillas que contengan // o /*
    const textos = sinComentario.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || [];
    if (enScript) textos.forEach((t) => {
      if (t.includes('//') || t.includes('/*')) problemas.push(nombre + ':' + (i + 1) + ' texto con // o /* → ' + t.slice(0, 60));
    });
    if (/<\?(?!!=|=)/.test(linea.replace(/<\?!= include\('[^']+'\); \?>/g, '')) || (/\?>/.test(linea) && !/<\?!?=/.test(linea))) {
      problemas.push(nombre + ':' + (i + 1) + ' símbolo de scriptlet suelto');
    }
  });
  return problemas;
}

if (require.main === module) {
  const html = generar();
  const problemas = revisarHtml(html, 'nucleo.html');
  if (problemas.length) { console.error(problemas.join('\n')); process.exit(1); }
  fs.writeFileSync(DESTINO, html, 'utf8');
  console.log('nucleo.html listo (' + PARA_NAVEGADOR.join(', ') + ')');
}

module.exports = { generar, revisarHtml, DESTINO };
