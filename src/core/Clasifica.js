/**
 * Convierte las tablas "plata" de un mes en HECHOS: montos por
 * (razón social, producto, renglón) con sus componentes (moratorio, capital, IVA, interés, monto).
 *
 * Tablas plata que entiende (cada fila es un objeto; ver docs/esquema.md):
 *   comer        un pago aplicado de Neodata Comer (hoja Editado)
 *   hoja1        una póliza IC del cruce ERP vs Comer (hoja Hoja1), sin las "OK"
 *   bancoCruce   una cuenta del cruce ERP–Neodata de la hoja Banco (trae EXCEDENTE)
 *   bancoResumen los totales por empresa de la hoja Banco: CONTA (+), CONTA (-), INVERSAS (-), T INTERNOS (-)
 *   ajustes      capturas manuales (OOAM2, INVEX u otras correcciones), con producto ya decidido
 *
 * Las etiquetas (Obs CI 1 de Comer y Descripción de Hoja1) se traducen a renglones con la
 * pestaña ETIQUETAS de CONFIG; lo que no esté ahí no se pierde: se cuenta en `sinEtiqueta`
 * para que Calidad lo avise (así se detectó "No Encontrado" en IPQ de octubre).
 */
var Clasifica = (function () {
  var ETIQUETAS_SEMILLA = [
    { fuente: 'hoja1', etiqueta: 'Encontrados', renglon: 'NO APLICADOS' },
    { fuente: 'hoja1', etiqueta: 'Predial', renglon: 'PREDIALES' },
    { fuente: 'hoja1', etiqueta: 'Gastos Admon', renglon: 'GASTOS ADMON' },
    { fuente: 'hoja1', etiqueta: 'Deslinde', renglon: 'DESLINDES' },
    { fuente: 'hoja1', etiqueta: 'No Especificado', renglon: 'NO ESPECIFICADOS' },
    { fuente: 'hoja1', etiqueta: 'No Encontrado', renglon: 'NO ESPECIFICADOS', nota: 'variante vista en IPQ oct-26' },
    { fuente: 'hoja1', etiqueta: 'Seguros', renglon: 'NO APLICADOS', nota: 'póliza manual de Protección Maderas; no pasa por Comer' },
    { fuente: 'hoja1', etiqueta: 'Memorial', renglon: 'NO APLICADOS', nota: 'nov-2026: el ERP ya etiqueta Memorial' },
    { fuente: 'hoja1', etiqueta: 'OOAM', renglon: 'NO APLICADOS', nota: 'nov-2026: cobros en cuentas de OOAM' },
    { fuente: 'hoja1', etiqueta: 'Intereses de inversion *', renglon: 'IGNORAR', nota: 'inversiones: van por Contabilidad' },
    { fuente: 'hoja1', etiqueta: 'OK', renglon: 'IGNORAR', nota: 'ya está aplicado en Comer' },
    { fuente: 'hoja1', etiqueta: 'Poliza Inversa', renglon: 'IGNORAR', nota: 'viene en cero' },
    { fuente: 'comer', etiqueta: 'NO IDENTIFICADO', renglon: 'IGNORAR', nota: 'no entra al reporte' },
    { fuente: 'comer', etiqueta: '.', renglon: 'IGNORAR', nota: 'nov-2026: cuentas de EUA con fecha 01/nov; igual que NO IDENTIFICADO' },
    { fuente: 'comer', etiqueta: 'POLIZA INVERSA', renglon: 'IGNORAR', nota: 'no entra al reporte' },
  ];

  // Columnas de totales de la hoja Banco → renglón
  var RESUMEN_BANCO = {
    conta_mas: 'CONTABILIDAD (+)',
    conta_menos: 'CONTABILIDAD (-)',
    inversas: 'INVERSAS',
    t_internos: 'TRASPASOS INTERNOS',
  };

  /** Mapa fuente → (etiqueta normalizada → renglón | 'IGNORAR'). Las de Comer que ya son renglones no necesitan fila. */
  function mapaEtiquetas(lista) {
    var m = { comer: {}, hoja1: {} };
    (lista || ETIQUETAS_SEMILLA).forEach(function (e) {
      if (!e || !e.fuente || !e.etiqueta) return;
      var f = String(e.fuente).trim().toLowerCase();
      (m[f] = m[f] || {})[clave(e.etiqueta)] = String(e.renglon || 'IGNORAR').trim().toUpperCase();
    });
    return m;
  }

  function clave(etiqueta) { return Renglones.normalizar(etiqueta); }

  /** Acumulador de hechos; `sumar` agrega una fila, `lista` entrega los hechos ya redondeados. */
  function acumulador() {
    var mapa = {}, sinEtiqueta = {};
    return {
      sumar: function (rs, producto, renglon, c, n) {
        var k = rs + '|' + producto + '|' + renglon;
        var h = mapa[k] || (mapa[k] = { rs: rs, producto: producto, renglon: renglon, moratorio: 0, capital: 0, iva: 0, interes: 0, monto: 0, n: 0 });
        h.moratorio += num(c.moratorio); h.capital += num(c.capital); h.iva += num(c.iva); h.interes += num(c.interes);
        h.monto += num(c.monto); h.n += (n == null ? 1 : n);
      },
      sinEtiqueta: function (fuente, rs, etiqueta, monto) {
        var k = fuente + '|' + rs + '|' + etiqueta;
        var s = sinEtiqueta[k] || (sinEtiqueta[k] = { fuente: fuente, rs: rs, etiqueta: etiqueta, monto: 0, n: 0 });
        s.monto += num(monto); s.n += 1;
      },
      lista: function () {
        return Object.keys(mapa).map(function (k) {
          var h = mapa[k];
          Renglones.COMPONENTES.forEach(function (c) { h[c] = Renglones.redondear(h[c]); });
          return h;
        });
      },
      pendientes: function () {
        return Object.keys(sinEtiqueta).map(function (k) { sinEtiqueta[k].monto = Renglones.redondear(sinEtiqueta[k].monto); return sinEtiqueta[k]; });
      },
    };
  }

  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(String(v == null ? '' : v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function renglonDe(mapa, fuente, etiqueta) {
    var k = clave(etiqueta);
    var m = (mapa[fuente] || {})[k];
    if (m) return m;
    if (fuente === 'comer' && Renglones.de(k)) return k;
    return null;
  }

  /** Pagos de Comer → renglones 1–12 y 21. */
  function comer(filas, cfg, acc) {
    filas.forEach(function (f) {
      var etiqueta = clave(f.obs_ci1);
      var r = renglonDe(cfg.etiquetas, 'comer', etiqueta);
      if (!r) { acc.sinEtiqueta('comer', f.rs, etiqueta || '(vacía)', f.total); return; }
      if (r === 'IGNORAR') return;
      var fila = Object.assign({}, f, { obs_ci1: etiqueta });
      acc.sumar(f.rs, Producto.de(cfg.reglas, 'comer', fila), r, {
        moratorio: f.moratorio, capital: f.capital, iva: f.iva, interes: f.interes, monto: f.total,
      }, 1, f, 'comer');
    });
  }

  /**
   * Pólizas IC del cruce (Hoja1) → renglones 13–17. Solo cuenta el cargo.
   * El producto lo decide ProductoErp con la evidencia del mes (libros de Admon, Neodata, catálogo,
   * CRM Casas, revisión a mano) si el job la armó; sin evidencia, con las reglas de texto.
   */
  var SIN_PRODUCTO = { PREDIALES: true, 'GASTOS ADMON': true, DESLINDES: true };
  function hoja1(filas, cfg, acc, evidencia) {
    filas.forEach(function (f) {
      var r = renglonDe(cfg.etiquetas, 'hoja1', f.etiqueta);
      if (!r) { acc.sinEtiqueta('hoja1', f.rs, String(f.etiqueta || '(vacía)').trim(), f.cargo); return; }
      if (r === 'IGNORAR') return;
      // prediales, gastos admon y deslindes no son de ningún producto (Ayrton, 15-dic-2026): cada uno es su propia línea
      if (SIN_PRODUCTO[r]) { acc.sumar(f.rs, 'SIN PRODUCTO', r, { monto: f.cargo }, 1, f, 'hoja1'); return; }
      var d = ProductoErp.decidir(f, evidencia ? evidencia[ProductoErp.llave(f)] : null, cfg.reglas);
      acc.sumar(f.rs, d.producto, r, { monto: f.cargo }, 1, Object.assign({ decision: d }, f), 'hoja1');
    });
  }

  /** Excedente por cuenta bancaria (hoja Banco, columna EXCEDENTE) → renglón 8. */
  function bancoCruce(filas, cfg, acc) {
    filas.forEach(function (f) {
      var v = num(f.excedente);
      if (Math.abs(v) < 0.005) return;
      acc.sumar(f.rs, Producto.de(cfg.reglas, 'cuenta', f), 'DINERO EXCEDENTE', { monto: v }, 1, f, 'bancoCruce');
    });
  }

  /** Totales de Contabilidad por empresa → renglones 18, 22, 23 y 24. */
  function bancoResumen(filas, cfg, acc) {
    filas.forEach(function (f) {
      var producto = Producto.de(cfg.reglas, 'conta', f);
      Object.keys(RESUMEN_BANCO).forEach(function (col) {
        var v = num(f[col]);
        if (Math.abs(v) < 0.005) return;
        acc.sumar(f.rs, producto, RESUMEN_BANCO[col], { monto: v }, 1, f, 'bancoResumen');
      });
    });
  }

  /** Capturas manuales: ya traen renglón y producto. */
  function ajustes(filas, cfg, acc) {
    filas.forEach(function (f) {
      var r = Renglones.normalizar(f.renglon);
      if (!Renglones.de(r)) { acc.sinEtiqueta('ajuste', f.rs, r, f.monto); return; }
      acc.sumar(String(f.rs || 'TODAS').toUpperCase(), String(f.producto || 'POR CLASIFICAR').toUpperCase(), r, { monto: f.monto }, 1, f, 'ajuste');
    });
  }

  /**
   * Todo un mes (o solo una parte: cada tabla es opcional, así se puede procesar una razón
   * social por ejecución y luego juntar con Agrega.juntar).
   * cfg = { reglas: [...] (crudas o compiladas), etiquetas: [...] }
   */
  function mes(tablas, config) {
    var acc = acumulador();
    recorrer(tablas, config, acc);
    return { hechos: acc.lista(), sinEtiqueta: acc.pendientes() };
  }

  /**
   * Recorre cada movimiento del mes y le avisa a `acc`:
   *   acc.sumar(rs, producto, renglon, componentes, n, filaOriginal, fuente)
   *   acc.sinEtiqueta(fuente, rs, etiqueta, monto)
   * Es el ÚNICO lugar que decide renglón y producto: la tabla (mes) y el detalle (Detalle)
   * lo usan los dos, así nunca pueden dar cifras distintas.
   */
  function recorrer(tablas, config, acc) {
    var cfg = preparar(config);
    comer(tablas.comer || [], cfg, acc);
    hoja1(tablas.hoja1 || [], cfg, acc, tablas.evidenciaErp || null);
    bancoCruce(tablas.bancoCruce || [], cfg, acc);
    bancoResumen(tablas.bancoResumen || [], cfg, acc);
    ajustes(tablas.ajustes || [], cfg, acc);
  }

  function preparar(config) {
    var c = config || {};
    if (c.listo) return c;
    return {
      listo: true,
      reglas: c.reglasCompiladas || Producto.compilar(c.reglas),
      etiquetas: c.mapaEtiquetas || mapaEtiquetas(c.etiquetas),
    };
  }

  return { ETIQUETAS_SEMILLA: ETIQUETAS_SEMILLA, RESUMEN_BANCO: RESUMEN_BANCO, mes: mes, recorrer: recorrer, acumulador: acumulador, preparar: preparar, mapaEtiquetas: mapaEtiquetas, num: num };
})();
