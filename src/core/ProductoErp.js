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
 *     referencia: { ref, contratos: [{ contrato, estatus, cancelado, proyecto }] }   catálogo por la "Ref:"
 *     lote:       { contratos: [{ contrato, estatus, cancelado, proyecto }] }          catálogo: todos los contratos del lote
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
    R5: 'Casa o lote: manda la referencia pagada',
    R6: 'Letra del lote',
    R7: 'Concepto de Administración de lotes',
    R8: 'Reglas de texto (pestaña REGLAS)',
    R9: 'Sin evidencia',
  };
  var ETIQUETA_PRODUCTO = { SEGUROS: 'SEGUROS', MEMORIAL: 'MEMORIAL', OOAM: 'OOAM' };
  var POR_LETRA = { H: 'LOTES', C: 'LOTES', O: 'OOAM', S: 'SEGUROS', M: 'MANTENIMIENTO' };
  // Conceptos del libro de Admon que dicen el producto (R3). El orden importa.
  var CONCEPTO_PRODUCTO = [
    [/PROTECCI[OÓ]N MADERAS|SEGURO/, 'SEGUROS'],
    [/TOMA|CONSUMO|MEDIDOR|RECONEXI[OÓ]N|PIPA|FACTIBILIDAD|OOAM/, 'OOAM'],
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
  /** Contrato de casa en el catálogo de Neodata: estatus "Casa…" (no "Apartado Casa", que es el lote con la
   *  casa apartada y sigue pagando lote) o proyecto de casas (-CAS-, -CAL, CASAS). Validado: 95–100% casa. */
  function esContratoCasa(c) {
    return (/CASA/.test(mayus(c.estatus)) && !/APARTADO/.test(mayus(c.estatus))) || /-CAS-|-CAL$|CASAS/.test(mayus(c.proyecto));
  }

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
      // Desde nov-2026 la etiqueta del ERP ya nombra el producto: «Seguros» (póliza manual de Protección Maderas),
      // «Memorial» y «OOAM» (cobros en las cuentas de OOAM)
      if (ETIQUETA_PRODUCTO[mayus(f.etiqueta)]) return r('R3', ETIQUETA_PRODUCTO[mayus(f.etiqueta)], ['etiqueta'], 'Etiqueta del ERP: ' + texto(f.etiqueta));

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

      // R5 · ¿casa o lote? Validado contra 212 mil pagos aplicados en Neodata (jul–nov 2026,
      // docs/validacion-casas-lotes.md). Lo que decide es la REFERENCIA con que pagó el cliente: cada
      // contrato (lote y casa) tiene la suya. La palabra "CASA" de Admon sola no basta (con la casa
      // cancelada o pagando con la referencia del lote, casi nunca es casa) y "en proceso" en el CRM
      // tampoco: mientras se construye la casa, el cliente sigue pagando su plan de lote.
      if (mayus(f.rs) === 'MPS') return r('R5', 'CASAS', ['empresa'], 'MPS solo vende casas');
      if (e.neodata && e.neodata.conceptos.length && e.neodata.conceptos.some(function (c) { return /\bCASA\b/.test(mayus(c)); })) {
        return r('R5', 'CASAS', ['neodata'], 'Neodata lo aplicó a un plan de casa');
      }
      var vigentes = e.referencia ? e.referencia.contratos.filter(function (c) { return !c.cancelado; }) : [];
      var casaRef = vigentes.filter(esContratoCasa), loteRef = vigentes.filter(function (c) { return !esContratoCasa(c); });
      var crm = estadoCasas(e, lt && lt.lote);
      var admonCasa = !!lib && (CONCEPTO_CASA.test(concepto) || OBS_CASA.test(mayus(lib.obs)));
      var loteConCasa = casaRef.length > 0 || (e.lote ? e.lote.contratos : []).some(function (c) { return !c.cancelado && esContratoCasa(c); });
      var neoLote = e.neodata && e.neodata.conceptos.length;
      if (!neoLote) {
        if (casaRef.length && !loteRef.length) {
          return r('R5', 'CASAS', ['referencia'].concat(admonCasa ? ['libro'] : [], crm === 'finalizados' ? ['casas'] : []),
            'La referencia pagada es del contrato de casa ' + casaRef[0].contrato + ' (' + (casaRef[0].estatus || casaRef[0].proyecto) + ')');
        }
        if (casaRef.length && loteRef.length && (crm === 'finalizados' || admonCasa)) {
          return r('R5', 'CASAS', ['referencia'].concat(admonCasa ? ['libro'] : [], crm === 'finalizados' ? ['casas'] : []),
            'Lote y casa comparten la referencia; ' + (crm === 'finalizados' ? 'la casa está terminada en el CRM' : 'Admon lo marcó casa'));
        }
        // Enganche de una casa que todavía no tiene contrato en Neodata: la referencia suele ser la misma del
        // lote, así que aquí manda lo que escribe Admon (concepto de casas + "ENGANCHE/APARTADO CASA") con la
        // casa en proceso en el CRM. Validado: 25 de 26 pagos así terminaron aplicados a un plan de casa.
        if (CONCEPTO_CASA.test(concepto) && crm === 'en_proceso' && /ENGANCHE CASA|ENG-CASA|APARTADO CASA/.test(mayus(lib.obs))) {
          return r('R5', 'CASAS', ['libro', 'casas'], 'Enganche de casa: Admon lo marcó casa y "' + (/APARTADO/.test(mayus(lib.obs)) ? 'APARTADO' : 'ENGANCHE') + ' CASA", y la casa está en proceso en el CRM');
        }
        // El lote ya estaba pagado al 100% (CRM Casas) y Neodata no le aplicó nada después de este pago:
        // al lote ya no se le debe nada, así que si Admon lo marcó casa, es de la casa.
        if (e.liquidado && admonCasa) {
          return r('R5', 'CASAS', ['libro', 'casas', 'neodata'], 'El lote ya estaba liquidado (' + e.liquidado.pagado + '% pagado; última aplicación al lote ' + e.liquidado.ultimaAplicacionLote + ', antes del pago) y Admon lo marcó casa');
        }
        if (!loteRef.length && admonCasa && (loteConCasa || crm === 'finalizados')) {
          return r('R5', 'CASAS', ['libro'].concat(loteConCasa ? ['catalogo'] : [], crm === 'finalizados' ? ['casas'] : []),
            'Admon lo marcó casa y el lote tiene ' + (loteConCasa ? 'contrato de casa vigente' : 'la casa terminada en el CRM'));
        }
      }
      var lotev = [];
      if (neoLote) lotev.push('neodata');
      if (loteRef.length) lotev.push('referencia');
      if (lib && CONCEPTO_LOTES.test(concepto)) lotev.push('libro');

      // R6 · la letra del lote decide (H/C lote, O agua, S seguro)
      if (lt && POR_LETRA[letra(lt.lote)]) {
        var apoyan = [lt.fuente].concat(lotev.filter(function (x) { return x !== lt.fuente; }));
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
    // Admon escribió "casa" pero la regla decidió otra cosa: se queda, pero con confianza baja para revisarlo.
    if (!e.revision && d.producto !== 'CASAS' && lib && (CONCEPTO_CASA.test(concepto) || OBS_CASA.test(mayus(lib.obs)))) {
      d.confianza = 'baja'; d.motivo += ' · Admon lo marcó casa: confirmar';
    }
    d.tipo = tipo;
    d.nombre = REGLAS[d.regla];
    return d;
  }

  return { REGLAS: REGLAS, decidir: decidir, llave: llave, letra: letra, llaveLote: llaveLote, esContratoCasa: esContratoCasa };
})();
