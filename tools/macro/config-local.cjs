/** Datos internos que no van en el repositorio (es público): se leen de reporteador-datos/config si existen. */
const fs = require('fs');
const path = require('path');
const DIR = process.env.REPORTEADOR_DATOS || path.join(__dirname, '..', '..', '..', 'reporteador-datos');

/** Cuentas de bancos de EUA para MacroComer (corrección «cuentaseua»). [] si no hay archivo. */
function cuentasEua() {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, 'config', 'cuentas-eua.json'), 'utf8')).cuentas || []; } catch (e) { return []; }
}

/** Empresas del grupo para Ligas (préstamos entre empresas): [{ rs, patron }]. [] si no hay archivo. */
function empresasGrupo() {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, 'config', 'empresas-grupo.json'), 'utf8')).empresas || []; } catch (e) { return []; }
}

module.exports = { cuentasEua, empresasGrupo };
