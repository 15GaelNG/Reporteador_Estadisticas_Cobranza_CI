// Calcula los renglones del ERP (13–17) de un mes con el MISMO motor del tablero (src/core),
// a partir de los archivos "NN.- XXX ERP.xlsx" de una carpeta local. No sube nada.
//   node tools/encontrados/renglones-erp.cjs "<carpeta con los ERP del mes>"
const fs = require('fs');
const path = require('path');
const { nucleo } = require('../../test/cargar.cjs');
const Fuentes = require('../job/fuentes.cjs');
const N = nucleo();
const dir = process.argv[2];
const partes = [];
for (const f of fs.readdirSync(dir)) {
  if (!Fuentes.reconocer(f) || !/ERP/i.test(f)) continue;
  partes.push(Fuentes.leer(path.join(dir, f), f, N));
}
const tablas = Object.assign(Fuentes.juntar(partes), { comer: [], bancoCruce: [], bancoResumen: [], bancoCuentas: [], oficial: [] });
const cfg = N.Clasifica.preparar({});
const { hechos } = N.Clasifica.mes(tablas, cfg);
const t = N.Agrega.tabla(hechos);
const fmt = (n) => n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
console.log('Archivos ERP leídos:', partes.length);
t.filas.filter((f) => f.n >= 13 && f.n <= 17).forEach((f) => console.log(String(f.n).padStart(2), f.nombre.padEnd(18), fmt(f.monto).padStart(16)));
console.log('\nRenglón 13 por empresa:');
N.Agrega.porDimension(hechos.filter((h) => h.renglon === 'NO APLICADOS'), 'rs').forEach((r) => console.log('  ' + r.clave, fmt(r.bruto).padStart(16)));
