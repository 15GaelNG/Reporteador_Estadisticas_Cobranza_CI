const fs=require('fs'),path=require('path');const {nucleo}=require('../../../test/cargar.cjs');const Fu=require('../../job/fuentes.cjs');const N=nucleo();
const dir=process.argv[2];
const partes=fs.readdirSync(dir).filter(f=>Fu.reconocer(f)).map(f=>Fu.leer(path.join(dir,f),f,N));const t=Fu.juntar(partes);
console.log(Object.keys(t).map(k=>k+':'+(Array.isArray(t[k])?t[k].length:typeof t[k])).join(' '));
const c=t.comer||[];console.log('comer campos',Object.keys(c[0]||{}).join(','));
const dig=s=>String(s??'').replace(/\D/g,'').replace(/^0+/,'');
const C={};for(const r of c){const k=String(r.rs).toUpperCase()+'|'+dig(r.folio);(C[k]=C[k]||[]).push(r)}
const et={};let hit={};for(const f of t.hoja1){const e=String(f.etiqueta).trim();et[e]=(et[e]||0)+1;const k=String(f.rs).toUpperCase()+'|'+dig(f.folio);if(C[k])hit[e]=(hit[e]||0)+1}
console.log('etiquetas',et);console.log('con folio en COMER mismo mes',hit);
const casa=c.filter(r=>/CASA/i.test(r.desc_plan||''));console.log('COMER pagos plan CASA',casa.length,'proyectos',[...new Set(casa.map(r=>String(r.nombre_proyecto).replace(/[A-Z]+ ?[A-Z]+$/,'')))].slice(0,5).join(' | '));
console.log('desc_plan muestra',[...new Set(c.map(r=>r.desc_plan))].filter(x=>/CASA/i.test(x)).slice(0,15));
