/**
 * Producto de cada póliza del ERP (renglones 13–17: Encontrados, prediales, gastos, deslindes, no
 * especificados). Son las reglas que salieron de revisar a mano los 1,419 Encontrados de nov-2026
 * (docs/reglas-producto-erp.md las explica una por una).
 *
 * La póliza del ERP casi nunca dice el producto: trae la referencia bancaria, el folio del depósito,
 * el proyecto contable y a veces el contrato (con H aunque sea casa). Por eso se decide con la
 * EVIDENCIA de otras fuentes, que arma el job en la PC (tools/job/evidencia-erp.cjs):
 *
 *   ev = {
 *     libro:      { concepto, lote, obs, desc, via: 'poliza'|'folio'|'monto-fecha', donde }   libro de bancos de Admon
 *     neodata:    { contratos: [..], conceptos: [..] }      el depósito ya aplicado en Neodata (por folio)
 *     referencia: { ref, contratos: [{ contrato, estatus, cancelado }] }   catálogo de clientes por la "Ref:"
 *     casas:      { 'LOTE': 'en_proceso'|'finalizados'|'cancelados' }      CRM Casas, por lote
 *     traspaso:   { tipo: 'reubicacion'|'cliente-otra-cuenta', origen }    solo "INGRESOS TI OTRAS EMPRESAS"
 *     revision:   { producto, tipo, confianza, comentario }               decisión tomada a mano
 *   }
 *
 * Sin evidencia (ev = null) funciona igual que antes: reglas de texto de la pestaña REGLAS.
 * Este módulo NO lee archivos: solo decide. Devuelve { producto, tipo, regla, confianza, motivo, apoyan }.
 */
var ProductoErp = (function () {
  var REGLAS = {
    R1: 'Revisión a mano',
    R2: 'Memorial',
    R3: 'Concepto de Administración que nombra el producto',
    R4: 'Lote de mantenimiento (letra M)',
    R5: 'Casa o lote: gana la mayoría de las fuentes',
    R6: 'Letra del lote',
    R7: 'Concepto de Administración de lotes',
    R8: 'Reglas de texto (pestaña REGLAS)',
    R9: 'Sin evidencia',
  };
  var POR_LETRA = { H: 'LOTES', C: 'LOTES', O: 'OOAM', S: 'SEGUROS', M: 'MANTENIMIENTO' };
  // Conceptos del libro de Admon que dicen el producto (R3). El orden importa.
  var CONCEPTO_PRODUCTO = [
    [/PROTECCI[OÓ]N MADERAS|SEGURO/, 'SEGUROS'],
    [/TOMA|CONSUMO|MEDIDOR|RECONEXI[OÓ]N|PIPA|FACTIBILIDAD|OOAM/, 'OOAM'],
    [/FLEX/, 'MADERAS FLEX'],
    [/LIVING/, 'LIVING MADERAS'],
  ];
  var CONCEPTO_LOTES = /INGRESOS LOTES|PREDIAL|EXCEDENTE|CESI[OÓ]N|DESLINDE|GASTOS ADMIN|STP MES ANTERIOR/;
  // "CASA" en singular: en las observaciones de Admon también aparecen nombres de clientes y "Casas" es apellido.
  var CONCEPTO_CASA = /CASA/;
  var OBS_CASA = /\bCASA\b|ENG-CASA|^\s*CASAS\s*$/;

  function texto(v) { return v === undefined || v === null ? '' : String(v).trim(); }
  function mayus(v) { return texto(v).toUpperCase(); }
  function centavos(v) { return Math.round(Number(v) * 100); }

  /** Llave de una póliza: empresa | número de póliza | monto en centavos (así la usan evidencia y revisión). */
  function llave(f) { return mayus(f.rs) + '|' + texto(f.num_poliza).replace(/\D/g, '') + '|' + centavos(f.cargo); }

  /** Letra del tipo de lote: AAAJAL-TRCH-013 → H · HHHSLP-NUEO-009 → O · JJJROO-DOCM-012 → M */
  function letra(lote) { var m = /^[A-Z0-9]+-[A-Z0-9Ñ]*?([A-Z])-\d/.exec(mayus(lote)); return m ? m[1] : ''; }
  /** Mismo lote sin importar la letra: AAAJAL-CATH-014 y AAAJAL-CATO-014 → CMLJAL|AMA|133 */
  function llaveLote(lote) {
    var m = /^([A-Z0-9]+)-([A-ZÑ]+?)[A-Z]?-0*(\d+)/.exec(mayus(lote).replace(/\s+/g, '-'));
    return m ? m[1] + '|' + m[2].slice(0, 3) + '|' + m[3] : '';
  }
  function esMemorial(x) { return /MMCQRO|MEMORIAL/.test(mayus(x)); }

  /** Lote que mejor representa el pago, en orden de confianza (R6). */
  function loteDe(f, ev) {
    var vigentes = ev && ev.referencia ? ev.referencia.contratos.filter(function (c) { return !c.cancelado; }) : [];
    // Lote y agua comparten referencia: si hay contrato H y O con la misma, el pago es del lote (H).
    var deRef = vigentes.filter(function (c) { return letra(c.contrato) !== 'O'; })[0] || vigentes[0];
    var lista = [
      ev && ev.neodata && ev.neodata.contratos[0] ? { lote: ev.neodata.contratos[0], fuente: 'neodata' } : null,
      ev && ev.libro && letra(ev.libro.lote) && !esMemorial(ev.libro.lote) ? { lote: ev.libro.lote, fuente: 'libro' } : null,
      deRef ? { lote: deRef.contrato, fuente: 'referencia' } : null,
      contratoEnPoliza(f) ? { lote: contratoEnPoliza(f), fuente: 'poliza' } : null,
    ];
    for (var i = 0; i < lista.length; i++) if (lista[i]) return lista[i];
    return null;
  }
  function contratoEnPoliza(f) { var m = /CONTRATO\s+([A-Z0-9]+-[A-Z0-9Ñ]+-\d+)/.exec(mayus(f.desc_poliza)); return m ? m[1] : ''; }

  function estadoCasas(ev, lote) {
    if (!ev || !ev.casas || !lote) return '';
    var k = llaveLote(lote);
    var estado = '';
    for (var l in ev.casas) if (llaveLote(l) === k && (ev.casas[l] !== 'cancelados' || !estado)) estado = ev.casas[l];
    return estado;
  }

  function decidir(f, ev, reglasTexto) {
    var e = ev || {};
    var lib = e.libro || null;
    var concepto = lib ? mayus(lib.concepto) : '';
    var r = function (regla, producto, apoyan, motivo) { return { producto: producto, regla: regla, apoyan: apoyan, motivo: motivo }; };
    var d = (function () {
      // R1 · lo que se decidió a mano con evidencia gana siempre
      if (e.revision) return r('R1', e.revision.producto, ['revision'], e.revision.comentario || '');

      // R2 · Memorial: el proyecto contable termina en -MEM, la póliza dice MMCQRO, o Admon lo marcó Memorial
      var memorial = [];
      if (/-MEM$/.test(mayus(f.proyecto))) memorial.push('proyecto');
      if (esMemorial(f.desc_poliza)) memorial.push('poliza');
      if (lib && (esMemorial(concepto) || esMemorial(lib.lote))) memorial.push('libro');
      if (memorial.length) return r('R2', 'MEMORIAL', memorial, 'Memorial por ' + memorial.join(' + '));

      // R3 · el concepto de Admon nombra un producto que no es lote ni casa
      for (var i = 0; i < CONCEPTO_PRODUCTO.length; i++) {
        if (CONCEPTO_PRODUCTO[i][0].test(concepto)) return r('R3', CONCEPTO_PRODUCTO[i][1], ['libro'], 'Admon: ' + lib.concepto);
      }

      var lt = loteDe(f, e);
      // R4 · lote de mantenimiento (M): p. ej. pagos que Admon pasa a GPH
      if (lt && letra(lt.lote) === 'M') return r('R4', 'MANTENIMIENTO', [lt.fuente], 'Lote ' + lt.lote + ' (M = mantenimiento)');

      // R5 · casa o lote: cada fuente vota una vez; gana la mayoría, y en empate manda Admon
      var casa = [], lotev = [];
      // Sistema de casas: el CRM Casas manda (en proceso o finalizada = casa viva; cancelada = no); si el lote
      // no está en el CRM, cuenta el estatus del catálogo de Neodata ("Casa", "Apartado Casa").
      var vigentes = e.referencia ? e.referencia.contratos.filter(function (c) { return !c.cancelado; }) : [];
      var crm = estadoCasas(e, lt && lt.lote);
      var sistemaCasa = crm ? crm !== 'cancelados' : vigentes.some(function (c) { return /CASA/i.test(c.estatus); });
      if (lib) {
        // Vota lo que escribe Admon (CONCEPTO u OBSERVACIÓN); el texto del banco lo escribe el cliente y no vota.
        // Una observación "CASA" junto a un concepto de LOTES solo cuenta si el sistema de casas la confirma.
        var lotesAdmon = CONCEPTO_LOTES.test(concepto);
        if (CONCEPTO_CASA.test(concepto) || (OBS_CASA.test(mayus(lib.obs)) && (!lotesAdmon || sistemaCasa))) casa.push('libro');
        else if (lotesAdmon) lotev.push('libro');
      }
      if (e.neodata && e.neodata.conceptos.length) {
        if (e.neodata.conceptos.some(function (c) { return /\bCASA\b/.test(mayus(c)); })) casa.push('neodata'); else lotev.push('neodata');
      }
      if (sistemaCasa) casa.push('casas');
      if (mayus(f.rs) === 'MPS') return r('R5', 'CASAS', ['empresa'], 'MPS solo vende casas');
      var conCasaDirecta = casa.indexOf('libro') >= 0 || casa.indexOf('neodata') >= 0;
      if (conCasaDirecta && (casa.length > lotev.length || (casa.length === lotev.length && casa.indexOf('libro') >= 0))) {
        return r('R5', 'CASAS', casa, 'Casa: ' + casa.join(' + ') + (lotev.length ? ' contra lote: ' + lotev.join(' + ') : ''));
      }

      // R6 · la letra del lote decide (H/C lote, O agua, S seguro)
      if (lt && POR_LETRA[letra(lt.lote)]) {
        var apoyan = [lt.fuente].concat(lotev.filter(function (x) { return x !== lt.fuente; }));
        if (e.referencia && lt.fuente !== 'referencia' && vigentes.some(function (c) { return llaveLote(c.contrato) === llaveLote(lt.lote); })) apoyan.push('referencia');
        return r('R6', POR_LETRA[letra(lt.lote)], apoyan, 'Lote ' + lt.lote + ' (' + letra(lt.lote) + ')');
      }

      // R7 · Admon lo marcó como ingreso de lotes aunque no capturó lote
      if (CONCEPTO_LOTES.test(concepto)) return r('R7', 'LOTES', ['libro'], 'Admon: ' + lib.concepto);

      // R8 · reglas de texto de siempre (pestaña REGLAS, ámbito erp)
      var p = reglasTexto ? Producto.regla(reglasTexto, 'erp', f) : '';
      if (p) return r('R8', p, ['texto'], 'Texto de la póliza');
      // R9 · sin evidencia de ninguna fuente: si el job no trajo fuentes, el producto por omisión de
      // siempre (así se comportaba antes); si las trajo y ninguna lo reconoce, queda por clasificar.
      if (!ev && reglasTexto) return r('R9', Producto.POR_OMISION.erp || 'POR CLASIFICAR', [], 'Sin fuentes de apoyo: producto por omisión del ERP');
      return r('R9', 'POR CLASIFICAR', [], 'Ninguna fuente dice de quién es');
    })();

    // Tipo de movimiento (no cambia el renglón: sirve para no contar dos veces lo que ya había entrado)
    var tipo = 'Pago de cliente';
    if (/SALIDAS TI/.test(concepto)) tipo = 'Pago que Admon pasa a otra empresa';
    else if (/TI OTRAS EMPRESAS/.test(concepto)) tipo = e.traspaso && e.traspaso.tipo === 'reubicacion' ? 'Reubicación (no es dinero nuevo)' : 'Pago recibido en otra cuenta del grupo';
    if (e.revision && e.revision.tipo) tipo = e.revision.tipo;

    // Confianza: cuántas fuentes independientes respaldan la decisión
    var fuerte = lib && (lib.via === 'poliza' || lib.via === 'folio') && d.apoyan.indexOf('libro') >= 0;
    var n = d.apoyan.length;
    d.confianza = e.revision ? (e.revision.confianza || 'media') : n >= 3 || (fuerte && n >= 2) ? 'alta' : n >= 2 || fuerte ? 'media' : 'baja';
    if (d.producto === 'POR CLASIFICAR') d.confianza = 'baja';
    d.tipo = tipo;
    d.nombre = REGLAS[d.regla];
    return d;
  }

  return { REGLAS: REGLAS, decidir: decidir, llave: llave, letra: letra, llaveLote: llaveLote };
})();
