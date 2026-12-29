/**
 * Motor de bancos: cuánto entró y de qué producto es, sin partir del ERP.
 *
 *   MONTO     sale del estado de cuenta: abonos − lo que Administración marca como «no es ingreso» (traspasos del
 *             grupo, mesa de dinero, plazo) − devoluciones de venta. Sus claves son las mismas de sus plantillas.
 *   PRODUCTO  sale de las hojas (libros) de Administración: cada depósito ya viene partido por LOTE y CONCEPTO.
 *             El COMER corrige casa/lote y da el tipo de pago cuando la póliza IC lleva a un folio aplicado.
 *
 * Invariante: en cada cuenta, la suma de las partes es EXACTA al ingreso. Lo que no se puede explicar no se reparte
 * ni se esconde: queda como «SIN PRODUCTO» con su motivo.
 *
 * Puro: no lee archivos ni sabe de cuentas reales. Las claves, cuentas y excepciones llegan de un catálogo que vive
 * fuera del repositorio. Todo el dinero va en centavos enteros.
 *
 *   mov     = { fila, fecha, a: abono, c: cargo, d: descripción, d2: segundo texto (Banregio y BBVA) }
 *   renglon = { fila, fecha, a: ingreso, e: egreso, concepto, lote, desc, ic, usd }
 *   parte   = { producto, tipo, concepto, via, monto, n }
 */
var Bancos = (function () {
  function cent(v) {
    if (typeof v === 'number') return Math.round(v * 100);
    var s = String(v === undefined || v === null ? '' : v).replace(/[$,\s]/g, '');
    return s && !isNaN(Number(s)) ? Math.round(Number(s) * 100) : 0;
  }
  function plano(s) {
    return String(s === undefined || s === null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  }
  function soloLetras(s) { return plano(s).replace(/[^A-Z0-9]/g, ''); }
  function suma(lista, f) { var t = 0; for (var i = 0; i < lista.length; i++) t += f(lista[i]); return t; }

  // ── Claves de Administración ──────────────────────────────────────────────────────────
  /** El criterio de CONTAR.SI("*clave*") de Excel: comodines * ? y escape ~; no distingue mayúsculas. */
  function patron(clave) {
    var out = '', s = String(clave);
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '~' && /[*?~]/.test(s.charAt(i + 1))) { out += '\\' + s.charAt(++i); continue; }
      out += ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]' : ch.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
    }
    return new RegExp(out, 'i');
  }

  /** reglas: [{ clave, lado: 'abono'|'cargo', categoria, texto?: 'C'|'D', ultima? }] */
  function compilar(reglas) {
    return (reglas || []).filter(function (r) { return r.clave; }).map(function (r) {
      return { re: patron(r.clave), lado: r.lado, categoria: r.categoria, texto: r.texto || 'C', largo: r.ultima ? -1 : String(r.clave).length };
    });
  }

  /** La clave que aplica a un lado del movimiento (la más larga: la CLABE contiene al número de cuenta). */
  function claveDe(mov, reglas, lado) {
    var mejor = null;
    for (var i = 0; i < reglas.length; i++) {
      var r = reglas[i], t = r.texto === 'D' ? mov.d2 : mov.d;
      if (r.lado === lado && t && (!mejor || r.largo > mejor.largo) && r.re.test(t)) mejor = r;
    }
    return mejor;
  }

  /**
   * Ingreso de una cuenta según su estado de cuenta.
   * excepciones: [{ fila, lado, monto (pesos), categoria }] lo que Administración capturó a mano.
   */
  function ingresoEstado(movs, reglas, excepciones) {
    var exc = {}, quitado = {}, quitados = [], devoluciones = [], abonos = 0, resta = 0, usadas = 0;
    (excepciones || []).forEach(function (e) { exc[e.fila + '|' + e.lado] = e; });
    movs.forEach(function (m) {
      abonos += m.a;
      ['abono', 'cargo'].forEach(function (lado) {
        var base = lado === 'abono' ? m.a : m.c;
        var e = exc[m.fila + '|' + lado], r = null, monto = base;
        if (e) { r = e; monto = cent(e.monto); usadas++; } else if (base) r = claveDe(m, reglas, lado);
        if (!r || !monto) return;
        quitado[r.categoria] = (quitado[r.categoria] || 0) + monto;
        resta += monto;
        (lado === 'abono' ? quitados : devoluciones).push({ mov: m, monto: monto, categoria: r.categoria });
      });
    });
    return { abonos: abonos, quitado: quitado, ingreso: abonos - resta, quitados: quitados, devoluciones: devoluciones,
      excepcionesSinUso: (excepciones || []).length - usadas };
  }

  // ── Libro de Administración ───────────────────────────────────────────────────────────
  /** Un renglón es real si trae fecha, lote o concepto; los demás son acumulados y saldos de la hoja. */
  function esReal(r) {
    if (/^(SALDO|DIFER)/.test(plano(r.fecha))) return false;
    return plano(r.fecha) !== '' || plano(r.lote) !== '' || plano(r.concepto) !== '';
  }
  var NO_INGRESO = { 'CONTABILIDAD': 'contabilidad', 'INGRESOS TI OTRAS EMPRESAS': 'traspaso_grupo' };

  /** ¿Quién manda el dinero es una empresa del grupo? (solo el nombre del ordenante, no cualquier mención) */
  function mandaElGrupo(desc, grupo) {
    var d = plano(desc);
    if (new RegExp('(ORDENANTE:? ?\\|? ?|^TRANSFER |ZELLE PAYMENT FROM )[^|"]*(' + grupo.nombres + ')').test(d)) return true;
    var cta = /CUENTA ORDENANTE: (\d+)/.exec(d), de = /DE LA CUENTA (\d+)/.exec(d), n = grupo.cuentas || [];
    return (!!cta && n.some(function (x) { return x.length >= 8 && cta[1].indexOf(x) >= 0; }))
      || (!!de && n.some(function (x) { return x.indexOf(de[1].replace(/^0+/, '')) === 0; }));
  }

  /** Qué es un ingreso del libro en una cuenta que no tiene estado de cuenta. '' = es ingreso. */
  function claseLibro(r, regla, grupo) {
    var t = String(r.desc || ''), d = plano(t), c = plano(r.concepto);
    if (regla === 'bajio') {
      if (c === 'TERMINALES') return 'comision_terminal';
      // frases del banco, tal cual las escribe: en mayúsculas pueden ser el concepto que tecleó un cliente
      if (/Mesa de Dinero/.test(t)) return 'mesa_dinero';
      if (/de su \d+ Plazo|cuenta \| Plazo/.test(t)) return 'plazo';
      if (/Disposici/.test(t)) return 'credito';
      if (/operacion cambios/.test(t)) return 'cambio_divisas';
      if (/Devoluci/.test(t) && /SPEI/.test(t)) return 'devolucion_spei';
      if (/BANCO INVEX/.test(t)) return 'traspaso_grupo';
      if (/SOLICITUD/.test(d)) return 'traspaso_grupo';
      if (/Cobro Inmediato/.test(t)) return 'cobro_inmediato';
      return mandaElGrupo(r.desc, grupo) ? 'traspaso_grupo' : '';
    }
    if (NO_INGRESO[c]) return NO_INGRESO[c];
    if ((c === '' || c === 'NO IDENTIFICADOS') && mandaElGrupo(r.desc, grupo)) return 'traspaso_grupo';
    return '';
  }

  /** Renovaciones de crédito: de cada disposición se resta el pago del mismo día que la liquida; cuenta la diferencia. */
  function creditoNeto(renglones, creditos) {
    var usados = {}, neto = 0;
    creditos.forEach(function (x) {
      neto += x.a;
      var pagos = renglones.filter(function (r) { return String(r.fecha) === String(x.fecha) && !usados[r.fila] && r.e >= 1e8 && /PAGO PARCIAL CR/.test(plano(r.desc)); });
      var cuales = subconjunto(pagos, x.a) || (pagos.length ? [pagos.slice().sort(function (a, b) { return b.e - a.e; })[0]] : []);
      cuales.forEach(function (r) { usados[r.fila] = true; neto -= r.e; });
    });
    return neto;
  }
  /** El subconjunto más chico de `lista` cuyos egresos suman exacto `meta` (a lo más 12 renglones). */
  function subconjunto(lista, meta) {
    var n = Math.min(lista.length, 12), mejor = null;
    for (var m = 1; m < Math.pow(2, n); m++) {
      var s = 0, sel = [];
      for (var i = 0; i < n; i++) if (m & (1 << i)) { s += lista[i].e; sel.push(lista[i]); }
      if (s === meta && (!mejor || sel.length < mejor.length)) mejor = sel;
    }
    return mejor;
  }

  /**
   * Dinero que salió y regresó: no es ingreso. El mismo monto salió antes (31 días) Y además
   *   · regresa de la misma CLABE a la que se mandó, o
   *   · es un cheque propio («cheque a nuestro cargo») que se vuelve a depositar a los 5 días o menos.
   * El monto igual solo no basta. Con póliza IC es pago de un cliente: se queda. Cada salida explica un solo regreso.
   */
  function regresos(renglones) {
    var usados = {}, out = {};
    var clabe = function (r) { var m = /\d{18}/.exec(String(r.desc || '')); return m ? m[0] : ''; };
    renglones.forEach(function (r) {
      var c = plano(r.concepto);
      if (!r.a || r.ic || (c && c !== 'CONTABILIDAD') || typeof r.fecha !== 'number') return;
      var cheque = /CHEQUE A N\S* CARGO/.test(plano(r.desc)), k = clabe(r);
      var s = renglones.filter(function (q) {
        if (q.e !== r.a || usados[q.fila] || typeof q.fecha !== 'number') return false;
        var d = Math.floor(r.fecha) - Math.floor(q.fecha);
        return d >= 0 && d <= 31 && ((k && clabe(q) === k) || (cheque && d <= 5));
      })[0];
      if (s) { usados[s.fila] = true; out[r.fila] = true; }
    });
    return out;
  }

  /**
   * Pesos que le faltan a un libro en dólares. Cambia r.a y deja r.corregido:
   *   · depósito con dólares y sin pesos (y que no es de Contabilidad): dólares × tipo de cambio del día más cercano;
   *   · depósito partido en dos renglones que repiten los mismos dólares y tipo de cambio: si los pesos no suman
   *     dólares × tipo de cambio, la diferencia va al último renglón.
   */
  function completarPesos(renglones) {
    var out = [], conTc = renglones.filter(function (r) { return r.tc > 0 && typeof r.fecha === 'number'; });
    var poner = function (r, a, porque) { out.push({ fila: r.fila, antes: r.a, ahora: a, porque: porque }); r.a = a; r.corregido = true; };
    renglones.forEach(function (r, i) {
      if (!r.usd || r.e || plano(r.concepto) === 'CONTABILIDAD') return;
      if (!r.a) {
        if (typeof r.fecha !== 'number') return;
        var t = conTc.slice().sort(function (x, y) { return Math.abs(x.fecha - r.fecha) - Math.abs(y.fecha - r.fecha) || Math.abs(x.fila - r.fila) - Math.abs(y.fila - r.fila); })[0];
        if (t && Math.abs(t.fecha - r.fecha) <= 5) poner(r, Math.round(r.usd * t.tc), 'sin pesos');
        return;
      }
      var p = renglones[i - 1];
      if (!p || !p.a || !r.tc || p.usd !== r.usd || p.tc !== r.tc || p.fecha !== r.fecha || !r.desc || p.desc !== r.desc) return;
      var dif = Math.round(r.usd * r.tc) - p.a - r.a;
      if (Math.abs(dif) > 100 && dif < r.usd * r.tc / 2 && r.a + dif > 0 && p.a < Math.round(r.usd * r.tc)) poner(r, r.a + dif, 'partido en dos');
    });
    return out;
  }

  function ingresoLibro(renglones, regla, grupo) {
    var quitado = {}, quedan = [], creditos = [], abonos = 0, vuelve = regresos(renglones);
    renglones.forEach(function (r) {
      if (!r.a) return;
      abonos += r.a;
      var k = claseLibro(r, regla, grupo) || (vuelve[r.fila] ? 'regreso' : '');
      if (!k) { quedan.push(r); return; }
      if (k === 'credito') creditos.push(r);
      quitado[k] = (quitado[k] || 0) + r.a;
    });
    var neto = creditoNeto(renglones, creditos);
    if (creditos.length) quitado.credito -= neto;
    return { abonos: abonos, quitado: quitado, credito: neto, ingreso: suma(quedan, function (r) { return r.a; }) + neto, renglones: quedan };
  }

  // ── Del depósito al renglón ───────────────────────────────────────────────────────────
  function recibo(d) { var m = /(?:Recibo\s*#|Autorizaci[oó]n:)\s*(\d{6,})/.exec(String(d || '')); return m ? m[1] : ''; }
  function rastreo(d) { var m = /rastreo\s*:?\s*([A-Za-z0-9-]{8,})/i.exec(String(d || '')); return m ? m[1].toUpperCase() : ''; }

  /** Qué tanto se parecen un movimiento y un renglón del mismo monto (0 = nada en común). */
  function parecido(m, r) {
    var q = recibo(m.d), k = rastreo(m.d);
    if (q && recibo(r.desc) === q) return 6;
    if (k && rastreo(r.desc) === k) return 5;
    var a = soloLetras(m.d), b = soloLetras(m.d2), d = soloLetras(r.desc);
    if (a.length >= 25 && d && (d === a || d.indexOf(a.slice(0, 60)) === 0)) return 4;
    if (b.length >= 6 && d.indexOf(b) >= 0) return 3;
    var refs = (String(m.d2 || '').match(/\d{7,}/g) || []);
    for (var i = 0; i < refs.length; i++) if (d.indexOf(refs[i]) >= 0) return 3;
    if (b.length >= 10 && d.indexOf(b.slice(0, 10)) >= 0) return 2;
    return 0;
  }
  function dias(m, r) { return typeof r.fecha === 'number' && typeof m.fecha === 'number' ? Math.abs(Math.floor(r.fecha) - Math.floor(m.fecha)) : 9; }

  /**
   * Busca en el libro los renglones de los movimientos que NO cuentan (o de las devoluciones). Basta con eso: lo que
   * queda en el libro es el ingreso, ya partido por concepto. Del empate más firme al más débil.
   * campo: 'a' (ingresos del libro) o 'e' (egresos)
   */
  function ubicar(quitados, renglones, campo) {
    var usados = {}, porMonto = {}, casos = quitados.slice(), pares = [];
    renglones.forEach(function (r) { if (r[campo]) (porMonto[r[campo]] = porMonto[r[campo]] || []).push(r); });
    function tomar(q, lista) { lista.forEach(function (r) { usados[r.fila] = true; }); pares.push({ quitado: q, renglones: lista }); }
    function libres(lista) { return (lista || []).filter(function (r) { return !usados[r.fila]; }); }
    function pasada(minParecido, maxDias) {
      casos = casos.filter(function (q) {
        var c = libres(porMonto[q.monto]).map(function (r) { return { r: r, p: parecido(q.mov, r), d: dias(q.mov, r), no: NO_INGRESO[plano(r.concepto)] ? 0 : 1 }; })
          .filter(function (x) { return x.p >= minParecido && x.d <= maxDias; })
          .sort(function (x, y) { return y.p - x.p || x.no - y.no || x.d - y.d || x.r.fila - y.r.fila; });
        if (!c.length) return true;
        tomar(q, [c[0].r]);
        return false;
      });
    }
    pasada(3, 999); pasada(2, 5);
    // depósito partido en varios renglones con el mismo recibo, rastreo o descripción
    casos = casos.filter(function (q) {
      var c = libres(renglones).filter(function (r) { return r[campo] && parecido(q.mov, r) >= 3; });
      if (c.length < 2 || suma(c, function (r) { return r[campo]; }) !== q.monto) return true;
      tomar(q, c);
      return false;
    });
    // depósito partido: el primer renglón trae la descripción y los de abajo (o arriba) siguen sin ella; suma exacta
    var orden = renglones.slice().sort(function (a, b) { return a.fila - b.fila; });
    function corrida(q, ancla) {
      for (var i = 0; i < orden.length; i++) {
        if (usados[orden[i].fila] || !ancla(orden[i])) continue;   // el ancla puede venir en 0, con el desglose abajo
        for (var desde = i; desde >= Math.max(0, i - 12); desde--) {
          if (usados[orden[desde].fila]) break;
          for (var s = 0, j = desde; j < orden.length && j < desde + 80 && !usados[orden[j].fila]; j++) {
            s += orden[j][campo];
            if (s > q.monto) break;
            if (s === q.monto && j >= i && j > desde) return orden.slice(desde, j + 1).filter(function (r) { return r[campo]; });
          }
        }
      }
      return null;
    }
    casos = casos.filter(function (q) {
      var c = corrida(q, function (r) { return parecido(q.mov, r) >= 3; });
      if (c) tomar(q, c);
      return !c;
    });
    pasada(0, 1); pasada(0, 5);
    casos = casos.filter(function (q) {
      var c = corrida(q, function (r) { return dias(q.mov, r) <= 1 && !!NO_INGRESO[plano(r.concepto)]; });
      if (c) tomar(q, c);
      return !c;
    });
    return { pares: pares, usados: usados, sinRenglon: casos };
  }

  // ── Producto ──────────────────────────────────────────────────────────────────────────
  var SIN = 'SIN PRODUCTO', NOVENTA = 'NO ES VENTA';
  var AGUA = /^(TOMA|CONSUMO|FACTIBILIDAD|MEDIDOR|RECONEXION|PIPA|INGRESOS OOAM|OOAM$|CONTRATO$|GASTOS ADMINISTRATIVOS POR PAGO EXT|SANCION|INSPECCION|CONSTANCIA FACT|CARTA DE|REMOCION|ANTENA|HISTORIAL|INFRAESTRUCTURA|REVISION|ENGANCHE DE TOMA|MORATORIOS ADH|CAMBIO NOMBRE|SERVICIOS DE TRAM|CESION DE DERECHO$)/;
  // [regex sobre el concepto sin acentos, producto, motivo si no hay producto]. Gana la primera.
  var CONCEPTOS = [
    [/^CONTABILIDAD$|OPERACION DE MESA/, SIN, 'Contabilidad'],
    [/^(INGRESOS?|SALIDAS?) TI |^INGRESOS OTRAS EMPRESAS/, SIN, 'Pago de otra empresa del grupo'],
    [/^NO IDENTIFICADO/, SIN, 'No identificado por Administración'],
    [/^STP/, SIN, 'STP del mes anterior'],
    [/DEVOLUCION|CHEQUE DEVUELTO|ERRONEO|NEGOCIOS AFILIADOS|^TERMINALES/, SIN, 'Devolución o depósito erróneo'],
    [/MEMORIAL/, 'MEMORIAL'], [/PROTECCION MADERAS|^SEGUROS/, 'SEGUROS'], [/\bCASAS?\b/, 'CASAS'],
    [/PREDIAL/, 'PREDIALES'], [/^GASTOS POR CESION|^GASTOS ADMINISTRATIVOS$/, 'GASTOS ADMON'], [/DESLINDE/, 'DESLINDES'],
    [AGUA, 'OOAM'],
    // Flex y Living son una modalidad del plan, no un producto (15-dic-2026); sin COMER que diga casa, van con Lotes
    [/^INGRESOS LOTES|FLEX|^LIVING|EXCEDENTE|^MORATORIOS$|PAGOS JURIDICO/, 'LOTES'],
  ];
  var POR_LIBRO = [[/OOAM/, 'OOAM'], [/SEGUROS/, 'SEGUROS'], [/MEMORIAL/, 'MEMORIAL'], [/PREDIAL/, 'PREDIALES']];
  var POR_LETRA = { H: 'LOTES', C: 'LOTES', O: 'OOAM', S: 'SEGUROS', M: 'MANTENIMIENTO' };
  function letra(lote) { var m = /^\s*[A-Z0-9]+\s?-\s?[A-Z0-9Ñ]*?([A-Z])\s?-\s?\d/.exec(String(lote || '').toUpperCase()); return m ? m[1] : ''; }

  /** El lote, solo si tiene forma de lote: en esa columna a veces escriben nombres o notas. */
  function loteLimpio(lote) { var m = /^\s*([A-Z0-9]{2,6}\s?-\s?[A-Z0-9Ñ]{2,6}\s?-\s?\d{1,6}[A-Z]?)/.exec(String(lote || '').toUpperCase()); return m ? m[1].replace(/\s/g, '') : ''; }

  /** Producto de un renglón solo con lo que escribió Administración: { producto, via, motivo } */
  function productoDe(r, ctx) {
    var c = plano(r.concepto), rs = ctx.rs, libro = plano(ctx.libro), i;
    if (rs === 'GPH') return { producto: 'MANTENIMIENTO', via: 'empresa' };
    var propio = null;
    for (i = 0; i < POR_LIBRO.length && !propio; i++) if (POR_LIBRO[i][0].test(libro)) propio = POR_LIBRO[i][1];
    if (/^(CESION DE DERECHO|GASTOS ADMINISTRATIVOS|MORATORIOS)$/.test(c) && propio === 'OOAM') return { producto: 'OOAM', via: 'concepto' };
    var sin = null;
    for (i = 0; i < CONCEPTOS.length; i++) {
      if (!CONCEPTOS[i][0].test(c)) continue;
      if (CONCEPTOS[i][1] !== SIN) return { producto: CONCEPTOS[i][1], via: 'concepto' };
      sin = CONCEPTOS[i][2];
      break;
    }
    if (/MMCQRO|MEMORIAL/.test(plano(r.lote))) return { producto: 'MEMORIAL', via: 'lote' };
    if (sin !== 'Contabilidad' && sin !== 'Devolución o depósito erróneo' && POR_LETRA[letra(r.lote)]) return { producto: POR_LETRA[letra(r.lote)], via: 'lote' };
    if (rs === 'MPS' && sin !== 'Contabilidad') return { producto: 'CASAS', via: 'empresa' };
    if (!sin && propio) return { producto: propio, via: 'cuenta' };
    return { producto: SIN, via: 'sin', motivo: sin || (c ? 'Concepto sin regla' : 'Sin concepto') };
  }

  /**
   * Reparte los renglones en partes { producto, tipo, concepto, via, monto }.
   * comer(renglon) → null | { exacto, filas: [{ producto, tipo, monto, k? }] }   (lo arma quien llama: póliza IC → folio → COMER)
   *   exacto: los pagos aplicados suman lo mismo que el renglón, así que se parte peso por peso.
   *   k: el contrato del pago (sin sufijo). Si el COMER decide el producto, también decide el lote de la parte (`contrato`):
   *   Administración a veces lo escribe con el nombre del condominio o sin guiones. Sin un solo contrato, queda el del libro.
   */
  function partir(r, ctx, comer) {
    var base = productoDe(r, ctx), k = comer ? comer(r) : null;
    // texto libre fuera del catálogo: no se publica (podría ser el nombre de un cliente)
    var concepto = base.motivo === 'Concepto sin regla' ? '(otro texto)' : plano(r.concepto) || '(sin concepto)';
    var p = function (producto, tipo, via, monto) { return { producto: producto, tipo: tipo, concepto: concepto, via: via, monto: monto, motivo: producto === SIN ? base.motivo || '' : '' }; };
    // El COMER decide entre lote y casa, y pone producto a lo que Administración dejó sin producto
    var manda = base.producto === 'LOTES' || base.producto === 'CASAS' || (base.producto === SIN && base.motivo !== 'Contabilidad');
    if (!k || !k.filas.length) return [p(base.producto, '', base.via, r.a)];
    // capital, interés y moratorio solo si el COMER explica exacto el depósito; si no, quedan sin desglose
    if (k.exacto) return k.filas.map(function (f) {
      var x = p(manda ? f.producto : base.producto, f.tipo, manda ? 'comer' : base.via, f.monto);
      PARTES.forEach(function (q) { x[q] = f[q] || 0; });
      if (manda && f.k) x.contrato = f.k;
      return x;
    });
    var prod = k.filas[0].producto, tipo = k.filas[0].tipo, uno = k.filas[0].k || '';
    k.filas.forEach(function (f) { if (f.producto !== prod) prod = ''; if (f.tipo !== tipo) tipo = ''; if ((f.k || '') !== uno) uno = ''; });
    var x = p(manda && prod ? prod : base.producto, tipo, manda && prod ? 'comer' : base.via, r.a);
    if (manda && prod && uno) x.contrato = uno;
    return [x];
  }

  // ── Una cuenta completa ───────────────────────────────────────────────────────────────
  /**
   * cuenta = { id, nombre, rs, libro: 'nombre del libro', regla }
   * datos  = { movs?, reglas? (compiladas), excepciones?, renglones?, comer?, grupo?, cifra? }
   * → { abonos, quitado, ingreso, nivel, partes: [...], filas: [renglón con su producto], avisos }
   */
  function cuenta(cta, datos) {
    var ctx = { rs: cta.rs, libro: cta.libro || '' }, avisos = [], partes = [], filas = [], res, quedan = null;
    var agregar = function (producto, concepto, monto, motivo, tipo, via) { if (monto) partes.push({ producto: producto, tipo: tipo || '', concepto: concepto, via: via || 'sin', monto: monto, motivo: motivo || '', n: 1 }); };
    var R = datos.renglones ? datos.renglones.filter(function (r) { return r.incluir || esReal(r); }) : null;
    if (datos.movs) {
      res = ingresoEstado(datos.movs, datos.reglas || [], datos.excepciones);
      if (res.excepcionesSinUso) avisos.push('Hay excepciones del catálogo que ya no encuentran su renglón en el estado de cuenta');
      res.devoluciones.forEach(function (d) { res.dev = (res.dev || 0) - d.monto; });
      if (R) {
        var u = ubicar(res.quitados, R, 'a');
        quedan = R.filter(function (r) { return r.a && !u.usados[r.fila]; });
        // el libro a veces arrastra depósitos del último día del mes pasado: salen solo si explican exacto la diferencia
        var viejos = quedan.filter(function (r) { return typeof r.fecha === 'number' && datos.inicioMes && r.fecha < datos.inicioMes; });
        var sobra = suma(quedan, function (r) { return r.a; }) - (res.ingreso - (res.dev || 0));
        if (sobra > 0 && suma(viejos, function (r) { return r.a; }) === sobra) {
          quedan = quedan.filter(function (r) { return viejos.indexOf(r) < 0; });
          avisos.push('El libro trae ' + viejos.length + ' depósitos del mes anterior; no se cuentan');
        }
        // un traspaso que el libro repartió en pagos: son los mismos pesos, salen juntos
        u.sinRenglon = u.sinRenglon.filter(function (q) {
          var t = desglosado(quedan, q.monto);
          if (!t) return true;
          quedan = quedan.filter(function (r) { return t.indexOf(r) < 0; });
          avisos.push('Un traspaso entre cuentas propias viene repartido en ' + t.length + ' renglones del libro (' + t[0].fila + ' a ' + t[t.length - 1].fila + '); no se cuentan');
          return false;
        });
        if (u.sinRenglon.length) avisos.push(u.sinRenglon.length + ' movimientos que no son ingreso no aparecen en el libro');
      }
    } else if (R) {
      res = ingresoLibro(R, cta.regla, datos.grupo || { nombres: '$^' });
      quedan = res.renglones;
      agregar(NOVENTA, 'Crédito bancario neto', res.credito);
    } else if (datos.cifra !== undefined) {
      res = { abonos: datos.cifra, quitado: {}, ingreso: datos.cifra };
    } else return null;

    if (quedan) {
      quedan.forEach(function (r) {
        var ps = cta.regla === 'bajio' && plano(r.concepto) === 'CONTABILIDAD' && /FIDEICOMISO/.test(plano(r.desc))
          ? [{ producto: NOVENTA, tipo: '', concepto: 'Cancelación de fideicomiso', via: 'concepto', monto: r.a, motivo: '' }]
          : partir(r, ctx, datos.comer);
        ps = conTipo(ps, r, datos.tipos && datos.tipos[r.fila]);
        if (datos.casaDe) ps.forEach(function (p) { casaOLote(p, r, datos.casaDe); });
        ps.forEach(function (p) { p.n = 1; p.esquema = p.producto === 'LOTES' && datos.esquema ? datos.esquema(r) : ''; partes.push(p); filas.push({ respaldo: p.respaldo, esquema: p.esquema, fila: r.fila, fecha: r.fecha, lote: p.contrato || loteLimpio(r.lote), concepto: p.concepto, producto: p.producto, tipo: p.tipo, via: p.via, monto: p.monto }); });
      });
    } else if (cta.rs === 'GPH') {
      // sin libro: el COMER de GPH dice el tipo de lo que se pudo ligar; nunca más que lo que entró al banco
      var entro = res.ingreso - (res.dev || 0), dicho = datos.bloques || [];
      if (suma(dicho, function (b) { return b.monto; }) > entro) { dicho = []; avisos.push('El COMER de GPH trae más de lo que entró al banco: no se usa'); }
      dicho.forEach(function (b) { partes.push({ producto: 'MANTENIMIENTO', tipo: b.tipo, concepto: 'Mantenimiento', via: 'empresa', monto: b.monto, motivo: '', n: b.n || 1, respaldo: b.respaldo, capital: b.capital, interes: b.interes, moratorio: b.moratorio }); entro -= b.monto; });
      agregar('MANTENIMIENTO', 'Mantenimiento', entro, '', '', 'empresa');
    }
    agregar(cta.rs === 'GPH' ? 'MANTENIMIENTO' : 'DEVOLUCIONES', 'Devoluciones de venta', res.dev || 0, '', '', 'banco');
    var sinPesos = (R || []).filter(function (r) { return r.usd && !r.a && !r.e; }).length;
    if (sinPesos) avisos.push(sinPesos + (sinPesos === 1 ? ' depósito' : ' depósitos') + ' en dólares sin su importe en pesos en el libro');
    var resto = res.ingreso - suma(partes, function (p) { return p.monto; });
    // el libro ya avisa qué le falta detallar («Pendientes 800»): es un pago sin identificar, no un descuadre
    var pend = resto > 0 && quedan ? R.filter(function (r) { return r.pendiente; }) : [];
    if (pend.length && suma(pend, function (r) { return r.pendiente; }) === resto) {
      pend.forEach(function (r) {
        agregar(SIN, 'Pendiente de detallar', r.pendiente, 'Pendiente de detallar', '', 'concepto');
        filas.push({ respaldo: '', esquema: '', fila: r.fila, fecha: r.fecha, lote: '', concepto: 'Pendiente de detallar', producto: SIN, tipo: '', via: 'concepto', monto: r.pendiente });
      });
      avisos.push('Administración anotó que le falta detallar parte de un depósito (renglón ' + pend.map(function (r) { return r.fila; }).join(', ') + ')');
      resto = 0;
    }
    if (resto) {
      agregar(SIN, 'Diferencia entre el banco y el libro', resto, quedan ? 'Diferencia entre el banco y el libro' : 'Solo se conoce el total');
      if (quedan) avisos.push('El banco y el libro difieren');
    }
    return { abonos: res.abonos, quitado: res.quitado, ingreso: res.ingreso, resto: quedan ? resto : 0,
      nivel: datos.movs && (R || cta.rs === 'GPH') ? 'estado' : datos.movs ? 'estado-solo' : R ? 'libro' : 'cifra',
      partes: juntar(partes), filas: filas, avisos: avisos };
  }

  /** Renglones seguidos y sin fecha que suman exacto el monto; null si no hay o si hay más de una forma. */
  function desglosado(filas, monto) {
    var L = filas.filter(function (r) { return !r.fecha; }).sort(function (a, b) { return a.fila - b.fila; }), hallado = null, veces = 0;
    for (var i = 0; i < L.length; i++) for (var j = i, s = 0; j < L.length && (j === i || L[j].fila === L[j - 1].fila + 1); j++) {
      s += L[j].a;
      if (s === monto && j > i) { hallado = L.slice(i, j + 1); veces++; }
      if (s >= monto) break;
    }
    return veces === 1 ? hallado : null;
  }

  // Lo que el propio libro ya dice; lo demás de OOAM (toma, consumo…) no dice de qué mes es
  var DICE = { 'TOMA - ENGANCHE': 'ENGANCHE', 'MORATORIOS': 'MES VENCIDO', 'GASTOS ADMINISTRATIVOS POR PAGO EXTEMPORANEO': 'MES VENCIDO' };
  /** Pone el tipo de pago que encontró tools/bancos/tipos.cjs. Si sus partes no suman exacto el renglón, no se usa. */
  function conTipo(ps, r, t) {
    ps.forEach(function (p) { if (p.tipo) p.respaldo = 'comer'; });
    var p = ps[0];
    if (ps.length !== 1 || p.tipo || p.producto === SIN || p.producto === NOVENTA) return ps;
    if (t && suma(t.partes, function (x) { return x.monto; }) === p.monto) return t.partes.map(function (x) {
      var casa = x.producto && (p.producto === 'LOTES' || p.producto === 'CASAS') && (x.producto === 'LOTES' || x.producto === 'CASAS');
      return { producto: casa ? x.producto : p.producto, tipo: x.tipo, concepto: p.concepto, via: casa ? 'comer' : p.via, monto: x.monto, motivo: '', respaldo: t.respaldo, capital: x.capital || 0, interes: x.interes || 0, moratorio: x.moratorio || 0, contrato: p.contrato };
    });
    if (p.producto === 'OOAM' && DICE[plano(p.concepto)]) { p.tipo = DICE[plano(p.concepto)]; p.respaldo = 'libro'; }
    return ps;
  }

  /**
   * Casa o lote, cuando el depósito no liga con un pago del COMER: si todos los pagos del COMER de ese lote en el mes son de
   * casa (o todos de lote), manda el COMER; si no hay o están mezclados, queda lo que dijo Administración (decisión del 28-dic-2026).
   * casaDe(renglon, lote) → 'CASAS' | 'LOTES' | ''
   */
  function casaOLote(p, r, casaDe) {
    if ((p.producto !== 'LOTES' && p.producto !== 'CASAS') || p.via === 'comer') return;
    var q = casaDe(r, p.contrato || loteLimpio(r.lote));
    if (q && q !== p.producto) { p.producto = q; p.via = 'comer-lote'; }
  }

  var PARTES = ['capital', 'interes', 'moratorio'];

  function juntar(partes) {
    var m = {}, out = [];
    partes.forEach(function (p) {
      var k = [p.producto, p.tipo, p.concepto, p.via, p.motivo, p.respaldo, p.esquema].join('|');
      if (!m[k]) { m[k] = { producto: p.producto, tipo: p.tipo, concepto: p.concepto, via: p.via, motivo: p.motivo || '', respaldo: p.respaldo || '', esquema: p.esquema || '', monto: 0, n: 0, capital: 0, interes: 0, moratorio: 0 }; out.push(m[k]); }
      m[k].monto += p.monto; m[k].n += p.n || 1;
      PARTES.forEach(function (q) { m[k][q] += p[q] || 0; });
    });
    return out.filter(function (p) { return p.monto; }).sort(function (a, b) { return b.monto - a.monto; });
  }

  return { SIN: SIN, NOVENTA: NOVENTA, cent: cent, patron: patron, compilar: compilar, ingresoEstado: ingresoEstado, ingresoLibro: ingresoLibro, regresos: regresos, completarPesos: completarPesos,
    esReal: esReal, ubicar: ubicar, productoDe: productoDe, partir: partir, cuenta: cuenta, letra: letra };
})();
