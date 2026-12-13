// SOLO LECTURA: lista BANCOS ADMINISTRACION/<razón>/2026 y las cuentas de los Encontrados de nov.
const path = require('path');
const { cliente } = require('C:/Users/Ciudad Maderas/reporteador/tools/job/google.cjs');
const G = cliente('lectura');
const RAIZ = process.env.BANCOS_FOLDER_ID || require('../job/config.json').apoyo_erp.bancos_folder_id; // id de BANCOS ADMINISTRACION (fuera del repo)
const FOLDER = 'application/vnd.google-apps.folder';
(async () => {
  const j = require('C:/Users/Ciudad Maderas/reporteador-datos/analisis/pagos_2026-11.json');
  const H = j.encabezado, c = (n) => H.indexOf(n);
  const enc = j.filas.filter((f) => f[c('Etiqueta')] === 'Encontrados');
  const cuentas = {};
  for (const f of enc) { const k = f[c('Empresa')] + '|' + f[c('Cta. Banco')]; cuentas[k] = cuentas[k] || { n: 0, m: 0 }; cuentas[k].n++; cuentas[k].m += +f[c('Cargo')] || 0; }
  console.log('Encontrados', enc.length, 'cuentas', Object.keys(cuentas).length);
  Object.entries(cuentas).sort((a, b) => b[1].m - a[1].m).forEach(([k, v]) => console.log('  ', k, v.n, v.m.toFixed(2)));
  const libros = [];
  for (const r of await G.hijos(RAIZ, 'id,name,mimeType')) {
    if (r.mimeType !== FOLDER) continue;
    for (const a of await G.hijos(r.id, 'id,name,mimeType')) {
      if (a.mimeType !== FOLDER || !/2026/.test(a.name)) continue;
      for (const l of await G.hijos(a.id, 'id,name,mimeType,modifiedTime,size,shortcutDetails')) libros.push({ razon: r.name, anio: a.name, ...l });
    }
  }
  require('fs').writeFileSync(path.join(__dirname, 'libros-2026.json'), JSON.stringify(libros, null, 1));
  console.log('libros 2026', libros.length);
  const tipos = {}; libros.forEach((l) => { tipos[l.mimeType] = (tipos[l.mimeType] || 0) + 1; }); console.log(tipos);
  libros.slice(0, 400).forEach((l) => console.log(' ', l.razon, '|', l.name, '|', l.mimeType.split('.').pop()));
})().catch((e) => { console.error(String(e)); process.exit(1); });
