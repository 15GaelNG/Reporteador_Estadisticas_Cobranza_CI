/**
 * Capturas de la vista previa (Chrome sin ventana) para revisar diseño sin publicar:
 *   node tools/capturar.cjs [vista…] [--oscuro] [--ancho 1440]
 * Vistas: resumen, producto, cortes, carga, detalle, cob-resumen, cob-cumplimiento, cob-plazas, cob-clientes, cob-lotes, ficha, sinid. Salida: tools/salida/<vista>-<ancho>[-oscuro].png
 * Falla si la página tiene errores de JS o algo se sale de lo ancho.
 */
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const NAVEGADORES = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
const args = process.argv.slice(2);
const oscuro = args.includes('--oscuro');
const iAncho = args.indexOf('--ancho');
const ancho = iAncho >= 0 ? Number(args[iAncho + 1]) : 1440;
const iCorte = args.indexOf('--corte');
const CORTE = iCorte >= 0 ? args[iCorte + 1] : 'VIVO_2026-10';
const iProd = args.indexOf('--producto');
const PRODUCTO = iProd >= 0 ? args[iProd + 1] : null;
const vistas = args.filter((a, i) => !a.startsWith('--') && !['--ancho', '--corte', '--producto'].includes(args[i - 1]));
const PAGINA = 'file:///' + path.join(__dirname, 'salida', 'index.html').replace(/\\/g, '/');

(async () => {
  const exe = NAVEGADORES.find((n) => fs.existsSync(n));
  const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--allow-file-access-from-files'] });
  const errores = [];
  try {
    for (const v of (vistas.length ? vistas : ['resumen', 'producto', 'cortes', 'carga'])) {
      const page = await browser.newPage();
      page.on('pageerror', (e) => errores.push(v + ': ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') errores.push(v + ' (consola): ' + m.text()); });
      await page.setViewport({ width: ancho, height: Number(process.env.ALTO) || (ancho < 700 ? 844 : 900), deviceScaleFactor: 1 });   // ALTO: alto de la ventana
      await page.evaluateOnNewDocument((t) => localStorage.setItem('rep-tema', t), oscuro ? 'dark' : 'light');
      // cob-<pestaña>: Cobranza › Terrenos en esa pestaña; ficha: la ficha de un lote desde la pestaña Lotes
      const cob = v.startsWith('cob-') ? v.slice(4) : v === 'ficha' ? 'lotes' : null;
      const vista = v === 'detalle' ? 'producto' : cob ? 'terrenos' : v;
      if (cob) await page.evaluateOnNewDocument((p) => localStorage.setItem('cob-pestana', p), cob);
      const extra = (process.env.RS ? '&rs=' + process.env.RS : '') + (PRODUCTO ? '&producto=' + encodeURIComponent(PRODUCTO) : v === 'producto' || v === 'detalle' ? '&producto=CASAS&compara=VIVO_2026-07' : '');
      await page.goto(PAGINA + '#' + vista + '?corte=' + CORTE + extra, { waitUntil: 'networkidle0', timeout: 60000 });
      await new Promise((r) => setTimeout(r, 900));
      if (vista === 'terrenos') await page.waitForSelector('#cob-panel .t-panel', { timeout: 60000 });
      if (vista === 'sinid') await page.waitForSelector('#sid-panel .t-panel', { timeout: 60000 });
      if (v === 'ficha') {
        await page.click('#cob-panel .cob-tabla .cob-lote');
        await page.waitForSelector('#cob-ficha-mov h4', { timeout: 30000 });
      }
      if (v === 'detalle') {
        await page.click('#prod-tabla .celda-clic');
        await new Promise((r) => setTimeout(r, 700));
      }
      // CLIC="sel1;sel2": botones a picar antes de la captura (p. ej. abrir un (+) de la tabla)
      for (const sel of (process.env.CLIC || '').split(';').filter(Boolean)) { await page.click(sel); await new Promise((r) => setTimeout(r, 500)); }
      // MEDIR=1: cuánto se sale el contenido a lo alto (scroll vertical) y la tabla a lo ancho
      if (process.env.MEDIR) console.log(v, JSON.stringify(await page.evaluate(() => {
        const c = document.getElementById('contenido'), t = document.querySelector('.tabla-envoltura');
        return { sobraAlto: c.scrollHeight - c.clientHeight, tablaSobraAncho: t ? t.scrollWidth - t.clientWidth : null };
      })));
      const desborde = await page.evaluate(() => {
        const c = document.getElementById('contenido');
        return c.scrollWidth > c.clientWidth + 2 ? c.scrollWidth - c.clientWidth : 0;
      });
      if (desborde) errores.push(v + ': el contenido se sale ' + desborde + 'px a lo ancho');
      // el tablero son actos de pantalla completa: una captura por acto, a tamaño de ventana real
      const n = v === 'resumen' ? await page.evaluate(() => document.querySelectorAll('.tablero .acto').length) : 0;
      if (n) {
        for (let i = 0; i < n; i++) {
          await page.evaluate((k) => { const c = document.getElementById('contenido'); c.style.scrollBehavior = 'auto'; c.scrollTop = document.getElementById('acto-' + k).offsetTop; }, i);
          await new Promise((r) => setTimeout(r, 2200));
          const archivo = path.join(__dirname, 'salida', 'resumen-acto' + i + '-' + ancho + '.png');
          await page.screenshot({ path: archivo });
          console.log('ok ' + archivo);
        }
        await page.close();
        continue;
      }
      // captura completa: la ventana crece al alto del contenido (sin tocar el layout, así las gráficas se redibujan bien)
      if (v !== 'detalle') {
        const alto = await page.evaluate(() => document.getElementById('contenido').scrollHeight + document.querySelector('.superior').offsetHeight + (innerWidth <= 640 ? 80 : 0));
        await page.setViewport({ width: ancho, height: Math.min(alto, 12000), deviceScaleFactor: 1 });
      }
      await new Promise((r) => setTimeout(r, 1200));
      const archivo = path.join(__dirname, 'salida', v + '-' + ancho + (oscuro ? '-oscuro' : '') + '.png');
      await page.screenshot({ path: archivo });
      console.log('ok ' + archivo);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  if (errores.length) { console.error('PROBLEMAS:\n' + errores.join('\n')); process.exit(1); }
})();
