/**
 * Permisos: qué puede ver y hacer cada persona (docs/permisos.md).
 *
 *   CATALOGO  los permisos que existen (id fijo). Las hojas solo dicen quién tiene cuál; un id que no está aquí no cuenta.
 *   ROLES     pestaña de CONFIG: rol | permiso | nota. Una fila por permiso.
 *   EXCEPCIONES pestaña de CONFIG: correo | permiso | valor (sí / no) | nota. Da o quita un permiso a una persona.
 *   admin     fijo en el código: todo y todas las empresas (un error en ROLES no deja fuera a quien lo arregla).
 *   invitado  fijo en el código: quien entra en modo abierto sin estar en la lista (Sesion.js › modo). Lo mismo que el rol
 *             banco de producción: solo «Desde el banco», todas las empresas. No lee ROLES (en modo abierto CONFIG puede
 *             no leerse) y no se puede dar a nadie en USUARIOS.
 *
 * Ante la duda, no: rol que no existe, pestaña ilegible o permiso desconocido → sin ese permiso.
 */
var Permisos = (function () {
  var CATALOGO = {
    'banco.ver': 'Ver «Desde el banco»',
    'banco.admon': 'Ver la cifra de Administración y las diferencias',
    'banco.depositos': 'Ver los depósitos de una cuenta',
    'conta.ic': 'Ver el cuadre de la IC con Contabilidad',
    'tablero.ver': 'Ver Tablero',
    'tablero.detalle': 'Ver los movimientos de una celda (lote, folio, contrato)',
    'cortes.ver': 'Ver los cortes y fotos',
    'cortes.foto': 'Congelar un mes (tomar foto)',
    'carga.ver': 'Ver el estado de la carga de archivos',
    'cobranza.analisis': 'Ver Cobranza del mes',
    'cobranza.cumplimiento': 'Ver Cumplimiento',
    'cobranza.ficha': 'Abrir la ficha de un lote',
    'cobranza.sinid': 'Ver Pagos sin identificar',
    'cobranza.personales': 'Ver nombre, nacimiento y edad del cliente',
    'cobranza.conciliacion': 'Ver la conciliación casas–NeoData',
    'macros.erp': 'Usar la Macro ERP',
    'macros.comer': 'Usar la Macro COMER',
    'usuarios.admin': 'Administrar usuarios y permisos',
  };

  /** Qué permiso pide cada llamada: basta uno de la lista; [] = cualquiera con sesión. Lo que no está aquí se niega. */
  var API = {
    apiInicio: [], apiCambiarClave: [],
    apiAdminDatos: ['usuarios.admin'], apiAdminGuardarUsuario: ['usuarios.admin'], apiAdminGuardarRol: ['usuarios.admin'], apiAdminBorrarRol: ['usuarios.admin'],
    apiAdminGuardarExcepciones: ['usuarios.admin'], apiAdminReiniciarClave: ['usuarios.admin'], apiAdminCerrarSesiones: ['usuarios.admin'],
    apiAdminModoEntrada: ['usuarios.admin'],
    apiCorte: ['tablero.ver', 'banco.ver'],
    apiConceptos: ['tablero.ver'],
    apiDetalle: ['tablero.detalle'],
    apiTomarFoto: ['cortes.foto'],
    apiBancos: ['banco.ver'],
    apiBancosDetalle: ['banco.depositos'],
    apiCuadreIc: ['conta.ic'],
    apiCobranzaMes: ['cobranza.analisis'],
    apiCobranza: ['cobranza.cumplimiento'],
    apiCobranzaPedazo: ['cobranza.ficha'],
    apiCobranzaSinId: ['cobranza.sinid'],
    apiCobranzaDif: ['cobranza.conciliacion'],
  };

  /** El módulo del menú y el permiso que lo abre. */
  var VISTAS = {
    bancos: 'banco.ver', cuadreic: 'conta.ic', resumen: 'tablero.ver', cortes: 'cortes.ver', carga: 'carga.ver',
    cobmes: 'cobranza.analisis', terrenos: 'cobranza.cumplimiento', sinid: 'cobranza.sinid', macro: 'macros.erp', macrocomer: 'macros.comer', usuarios: 'usuarios.admin',
  };
  /** Lo que ve el invitado (ver arriba). */
  var INVITADO = ['banco.ver', 'banco.admon', 'banco.depositos'];
  /** Roles que no viven en ROLES: no se crean ni se asignan desde la pantalla. */
  var FIJOS = { admin: true, invitado: true };
  var ORDEN_VISTAS = ['bancos', 'cuadreic', 'resumen', 'cortes', 'carga', 'cobmes', 'terrenos', 'sinid', 'macro', 'macrocomer', 'usuarios'];

  var limpio = function (x) { return String(x == null ? '' : x).trim().toLowerCase(); };
  var si = function (x) { return /^(s[ií]|1|true|verdadero|x)$/i.test(String(x == null ? '' : x).trim()); };

  function tabla(hoja) {
    return Cache.recordar('permisos:' + hoja + ':' + Math.floor(Date.now() / 6e5), function () {
      // si falla, truena (no se guarda un [] que dejaría a todos sin permisos 10 minutos)
      return Tablas.leer(Config.id('CONFIG_ID'), hoja);
    }, 600);
  }
  function olvidar() {
    var b = Math.floor(Date.now() / 6e5);
    ['ROLES', 'EXCEPCIONES'].forEach(function (h) { Cache.olvidar('permisos:' + h + ':' + b); });
  }

  /** «*» o la lista de empresas de la persona (vacía = ninguna). */
  function empresas(u) {
    var t = String(u.empresas == null ? '' : u.empresas).trim().toUpperCase();
    var lista = t ? t.split(/[\s,;]+/).filter(Boolean) : [];
    return lista.some(function (e) { return e === '*' || e === 'TODAS'; }) ? '*' : lista;
  }

  /** Lo que puede una persona (su fila de USUARIOS): { admin, permisos: {id: true}, empresas, vistas }. */
  function de(u) {
    var rol = limpio(u.rol), correo = limpio(u.correo), p = {};
    if (rol === 'admin') {
      Object.keys(CATALOGO).forEach(function (k) { p[k] = true; });
      return armar(true, p, '*');
    }
    if (rol === 'invitado') {
      INVITADO.forEach(function (k) { p[k] = true; });
      return armar(false, p, '*');
    }
    tabla('ROLES').forEach(function (r) { var k = String(r.permiso || '').trim(); if (limpio(r.rol) === rol && CATALOGO[k] && k !== 'usuarios.admin') p[k] = true; });
    tabla('EXCEPCIONES').forEach(function (r) {
      var k = String(r.permiso || '').trim();
      if (limpio(r.correo) !== correo || !CATALOGO[k] || k === 'usuarios.admin') return;
      if (si(r.valor)) p[k] = true; else delete p[k];
    });
    return armar(false, p, empresas(u));
  }
  function armar(admin, p, emp) {
    return { admin: admin, permisos: p, empresas: emp, vistas: ORDEN_VISTAS.filter(function (v) { return p[VISTAS[v]]; }) };
  }

  /** ¿Puede llamar esa función? */
  function llamada(acceso, nombre) {
    var req = API[nombre];
    if (!req) return false;
    return !req.length || req.some(function (k) { return acceso.permisos[k]; });
  }

  return { CATALOGO: CATALOGO, INVITADO: INVITADO, FIJOS: FIJOS, de: de, llamada: llamada, olvidar: olvidar };
})();
