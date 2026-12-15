/**
 * ¿Cabe la vista en una pantalla? Mide el scroll vertical real (documento y cualquier elemento con scroll) en
 * ventanas reales: la pantalla menos la barra del navegador, Windows al 125% y con el aviso de Google Apps Script.
 *   node tools/medir-pantalla.cjs            (Tablero: Todos, Lotes y Memorial)
 *   PRODS=TODOS,CASAS FOTO=1 OUT=carpeta node tools/medir-pantalla.cjs
 * Necesita la vista previa (npm run vista-previa).
 */
const path=require('path');const puppeteer=require('puppeteer-core');
const PAG='file:///'+path.join(__dirname,'salida','index.html').replace(/\\/g,'/');
const w=(ms)=>new Promise(r=>setTimeout(r,ms));
const VENT=[['monitor 1920x1080',1920,950],['tu pantalla 1920 al 125%',1536,700],['laptop 125% 1536x864',1536,735],['1440x900',1440,770],['laptop 1366x768',1366,640],['1366 con aviso de Google',1366,600],['1536 con aviso de Google',1536,695]];
(async()=>{const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--allow-file-access-from-files']});
for (const pr of (process.env.PRODS||'TODOS,LOTES,MEMORIAL').split(',')) for (const [n,W,H] of VENT){
const p=await b.newPage();await p.setViewport({width:W,height:H});
await p.goto(PAG+'#resumen?corte=VIVO_2026-10&producto='+pr,{waitUntil:'networkidle0',timeout:60000});await w(2200);
const r=await p.evaluate(()=>{const out=[];const d=document.scrollingElement;if(d.scrollHeight>d.clientHeight+1)out.push('documento +'+(d.scrollHeight-d.clientHeight));
document.querySelectorAll('*').forEach(e=>{const cs=getComputedStyle(e);if(/(auto|scroll)/.test(cs.overflowY)&&e.scrollHeight>e.clientHeight+1&&e.clientHeight>0)out.push((e.id||e.className).toString().slice(0,30)+' +'+(e.scrollHeight-e.clientHeight));});return out;});
if(process.env.FOTO)await p.screenshot({path:process.env.OUT+'/sc-'+W+'-'+pr+'.png'});
console.log(pr.padEnd(9),n.padEnd(22),r.length?'SCROLL '+r.join(', '):'cabe');await p.close();}
await b.close();})();
