/**
 * Productos y reglas para decidir el producto de cada movimiento.
 *
 * Las reglas son DATOS, no código: viven en la pestaña REGLAS del libro CONFIG (Control
 * Interno las puede editar) y aquí solo está el motor y la semilla que se copia la primera
 * vez. Cada regla:
 *   { ambito, prioridad, producto, rs?, campos?, regex?, nota }
 *   ambito   comer | erp | cuenta | conta   (qué tipo de movimiento evalúa)
 *   rs       si viene, la regla solo aplica a esa razón social
 *   campos   campos del movimiento que se juntan (en mayúsculas) para probar la regex
 *   regex    expresión regular (sin diagonales); sin regex, basta con que cuadre el rs
 * Gana la regla de MENOR prioridad que se cumpla; si ninguna, el producto por omisión del ámbito.
 *
 * La semilla reproduce el prototipo ingresos_por_producto.py, que cuadró al centavo jul/oct 2026.
 */
var Producto = (function () {
  var PRODUCTOS = [
    { clave: 'LOTES', nombre: 'Lotes', color: 'producto-lotes' },
    { clave: 'CASAS', nombre: 'Casas', color: 'producto-casas' },
    { clave: 'MADERAS FLEX', nombre: 'Maderas Flex', color: 'producto-flex' },
    { clave: 'OOAM', nombre: 'OOAM', color: 'producto-ooam' },
    { clave: 'MEMORIAL', nombre: 'Memorial', color: 'producto-memorial' },
    { clave: 'SEGUROS', nombre: 'Seguros', color: 'producto-seguros' },
    { clave: 'MANTENIMIENTO', nombre: 'Mantenimiento (GPH)', color: 'producto-mantenimiento' },
    { clave: 'LIVING MADERAS', nombre: 'Living Maderas', color: 'producto-pendiente' },
    { clave: 'POR CLASIFICAR', nombre: 'Por clasificar', color: 'producto-pendiente' },
  ];

  var POR_OMISION = { comer: 'LOTES', erp: 'LOTES', cuenta: 'LOTES', conta: 'POR CLASIFICAR' };

  var TEXTO_COMER = ['contrato', 'nombre_proyecto', 'desc_documento', 'desc_plan'];
  var TEXTO_ERP = ['proyecto', 'desc_poliza'];

  var SEMILLA = [
    { ambito: 'comer', prioridad: 10, producto: 'MANTENIMIENTO', rs: 'GPH', nota: 'GPH es la empresa de mantenimiento' },
    // 14-dic-2026: la etiqueta o la cuenta OOAM ya no deciden el producto. En el COMER esos pagos son de contratos de
    // lote o casa (validado con octubre: 365 de 365); solo un contrato o proyecto de agua es OOAM.
    { ambito: 'comer', prioridad: 19, producto: 'OOAM', campos: ['contrato', 'nombre_proyecto'], regex: 'OOAM|-OAM\\b|OAM-', nota: 'Contrato o proyecto de agua' },
    { ambito: 'comer', prioridad: 30, producto: 'MEMORIAL', campos: TEXTO_COMER, regex: 'MEMORIAL' },
    { ambito: 'comer', prioridad: 31, producto: 'MEMORIAL', campos: ['contrato'], regex: '^MM', nota: 'Contratos MM…' },
    { ambito: 'comer', prioridad: 40, producto: 'MADERAS FLEX', campos: TEXTO_COMER, regex: 'FLEX' },
    { ambito: 'comer', prioridad: 50, producto: 'CASAS', campos: TEXTO_COMER, regex: '\\bCASAS?\\b' },
    { ambito: 'comer', prioridad: 51, producto: 'CASAS', rs: 'MPS', nota: 'MPS vende casas' },

    { ambito: 'erp', prioridad: 10, producto: 'MEMORIAL', campos: TEXTO_ERP, regex: 'MMCQRO|MEMORIAL', nota: 'Karen: Memorial dice MMCQRO' },
    { ambito: 'erp', prioridad: 20, producto: 'OOAM', campos: TEXTO_ERP, regex: 'OOAM|TOMA DE AGUA' },
    { ambito: 'erp', prioridad: 30, producto: 'SEGUROS', campos: TEXTO_ERP, regex: 'PROTECCI[OÓ]N MADERAS|\\bSEGUROS?\\b' },
    { ambito: 'erp', prioridad: 31, producto: 'SEGUROS', campos: TEXTO_ERP, regex: '\\b[A-Z]{3,6}-[A-Z0-9]{2,3}S-\\d{2,4}\\b', nota: 'Lote con S al final del 2º segmento (AAAJAL-QUIS-015)' },
    { ambito: 'erp', prioridad: 40, producto: 'CASAS', campos: TEXTO_ERP, regex: '\\bCASAS?\\b' },

    { ambito: 'cuenta', prioridad: 10, producto: 'MANTENIMIENTO', rs: 'GPH' },
    { ambito: 'cuenta', prioridad: 20, producto: 'OOAM', campos: ['nombre'], regex: 'OOAM|ORG OP' },
    { ambito: 'cuenta', prioridad: 30, producto: 'MEMORIAL', campos: ['nombre'], regex: 'MEMORIAL|4248' },
    { ambito: 'cuenta', prioridad: 40, producto: 'SEGUROS', campos: ['nombre'], regex: 'SEGURO' },
    { ambito: 'cuenta', prioridad: 50, producto: 'CASAS', rs: 'MPS' },

    { ambito: 'conta', prioridad: 10, producto: 'MANTENIMIENTO', rs: 'GPH', nota: 'Todo lo de GPH es mantenimiento' },
    { ambito: 'conta', prioridad: 20, producto: 'CASAS', rs: 'MPS', nota: 'Todo lo de MPS es casas' },
  ];

  /** Prepara las reglas una vez (regex compilada, orden por prioridad) para clasificar muchas filas. */
  function compilar(reglas) {
    var porAmbito = {};
    (reglas || SEMILLA).slice()
      .filter(function (r) { return r && r.ambito && r.producto && r.activa !== false; })
      .sort(function (a, b) { return (Number(a.prioridad) || 0) - (Number(b.prioridad) || 0); })
      .forEach(function (r) {
        var c = {
          ambito: String(r.ambito).trim().toLowerCase(),
          producto: String(r.producto).trim().toUpperCase(),
          rs: r.rs ? String(r.rs).trim().toUpperCase() : '',
          campos: listaCampos(r.campos),
          re: r.regex ? new RegExp(r.regex, 'i') : null,
        };
        (porAmbito[c.ambito] = porAmbito[c.ambito] || []).push(c);
      });
    return porAmbito;
  }

  function listaCampos(c) {
    if (!c) return [];
    if (Array.isArray(c)) return c;
    return String(c).split(/[,;|]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  /** Producto de un movimiento `fila` (objeto con los campos de su tabla plata) en un ámbito. */
  function de(compiladas, ambito, fila) {
    return regla(compiladas, ambito, fila) || POR_OMISION[ambito] || 'POR CLASIFICAR';
  }

  /** Producto de la primera regla que se cumpla, o '' si ninguna (sin el producto por omisión). */
  function regla(compiladas, ambito, fila) {
    var lista = compiladas[ambito] || [];
    var rs = String(fila.rs || '').toUpperCase();
    for (var i = 0; i < lista.length; i++) {
      var r = lista[i];
      if (r.rs && r.rs !== rs) continue;
      if (r.re) {
        var texto = r.campos.map(function (k) { return fila[k] == null ? '' : String(fila[k]); }).join(' ').toUpperCase();
        if (!r.re.test(texto)) continue;
      }
      return r.producto;
    }
    return '';
  }

  function info(clave) {
    for (var i = 0; i < PRODUCTOS.length; i++) if (PRODUCTOS[i].clave === clave) return PRODUCTOS[i];
    return { clave: clave, nombre: clave, color: 'producto-pendiente' };
  }

  return { PRODUCTOS: PRODUCTOS, SEMILLA: SEMILLA, POR_OMISION: POR_OMISION, compilar: compilar, de: de, regla: regla, info: info };
})();
