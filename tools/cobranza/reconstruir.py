"""Cobranza · foto de cartera a una fecha sin descarga, reconstruida hacia atrás (docs/logica-reporte-cobranza.md §6).

Se usa cuando falta la foto del cierre o la del día 1. Se parte de la foto real SIGUIENTE (S1) y se «deshace» lo que pasó entre
el corte y S1 con los pagos reales aplicados en esa ventana, lote por lote:

  PROX CONCEPTO y PLAN DE CRÉDITO (§6.6)  el documento de plan más antiguo que recibió pago en la ventana era el próximo concepto
                                           en el corte; su MontoDocumento es el PLAN. Sin pagos en la ventana: los de S1.
  MESES ADEUDO                             los de S1 − las mensualidades que vencieron en la ventana y siguen sin pagar
                                           + los documentos que ya debía en el corte y terminó de pagar en la ventana.
  MENSUALIDAD TOTAL                        la de S1 − esas mensualidades nuevas (a su PLAN; la que vence el día de S1 va en 0, §4.2)
                                           + lo abonado en la ventana a documentos que ya debía en el corte (con moratorio).
  ESTATUS y qué lotes había (§6.3, §6.4)   los de la foto más cercana después del corte (ref; si no hay, S1). Un lote que en ref
                                           está LIQUIDADO o ya no está y pagó entre el corte y ref estaba en VENTA (o CASA).

Es la regla §6.5.8 del documento («lotes nuevos: el adeudo se toma hacia atrás desde S1») aplicada a todos los lotes: para
noviembre de 2026 la foto real anterior (01/06) queda a cinco meses y la siguiente (02/12) a un mes.

Probado y descartado (validar.py, contra los meses con foto real): tomar también los ABONO como próximo concepto (la ideal
sube 8–14 %) y descontar el moratorio que se acumula en el mes (la vencida no mejora: unos meses baja el error y otros sube).

El corte es un instante: «al empezar el día `corte`». La cartera del cierre de octubre y la del 1 de noviembre son, para esto,
el mismo instante (inicio del 1-nov); la ventana de pagos es [corte, fin) por fecha de aplicación.
"""
import calendar
import datetime as dt
import glob
import json
import os

import polars as pl

from cartera import NO_IDEAL

DOC_PLAN = r'CREDITO|ENGAN|ENAGN|ENGACH|CONTADO|APARTADO'   # documentos del plan (los ABONO no son mensualidades)
VIVOS = ['CASA', 'VENTA', 'JURÍDICO']


def indice(cache):
    return json.load(open(os.path.join(cache, 'fotos', 'indice.json'), encoding='utf-8'))


def instante(idx, nombre):
    """La foto como instante: al empezar su día, o al empezar el siguiente si se tomó por la tarde."""
    i = idx[nombre]
    return dt.date.fromisoformat(i['fecha']) + dt.timedelta(days=1 if (i.get('hora') or 0) >= 12 else 0)


def foto_de(cache, nombre):
    return por_lote(pl.read_parquet(os.path.join(cache, 'fotos', nombre + '.parquet')))


def pagos_de(cache):
    """Todos los pagos de la caché (fotos.py), sin GPH: no entra al reporte."""
    ps = [pl.read_parquet(f) for f in sorted(glob.glob(os.path.join(cache, 'pagos', '*.parquet')))]
    return pl.concat(ps, how='vertical_relaxed').filter(pl.col('emp') != 'GPH')


def por_lote(f):
    """Una fila por lote (las fotos reales ya lo son; los _PROB de CI traen varias filas con PESO)."""
    return f.group_by('lote').agg(pl.col('emp').first(), pl.col('est').first(), pl.col('prox').first(), pl.col('plan').sum(),
                                  pl.col('mt').sum(), pl.col('meses').max(), pl.col('dia').max(), pl.col('desde').min())


def vencimientos(dia, desde, hasta):
    """Cuántas fechas de pago de un lote con ese DÍA CORTE caen en [desde, hasta] (el día se topa al largo del mes, §4.1)."""
    if not dia:
        return 0
    n, y, m = 0, desde.year, desde.month
    while dt.date(y, m, 1) <= hasta:
        d = dt.date(y, m, min(int(dia), calendar.monthrange(y, m)[1]))
        if desde <= d <= hasta:
            n += 1
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return n


def reconstruir(s1, pagos, corte, fin, dia_s1, ref=None, ref_fecha=None, foto=None):
    """s1: foto siguiente (por_lote); pagos: todos los disponibles (cartera.normalizar_pagos); corte: fecha (inicio del día);
    fin: primer día que ya no entra en la ventana (el día siguiente a S1 si S1 se tomó por la tarde, el mismo día si fue temprano);
    dia_s1: fecha de S1; ref / ref_fecha: foto cercana después del corte para estatus, empresa y qué lotes había (opcional);
    foto: día de la foto que se quiere reproducir, si es anterior al corte (una descarga por la tarde: el corte es el día siguiente).
    La mensualidad que vence ese día cuenta en MESES pero va en 0 en MENSUALIDAD TOTAL (§4.2).
    Devuelve la foto en el corte, por lote, con emp, est, prox, plan, mt, meses, dia y de dónde salió cada lote (origen)."""
    plan_docs = pagos.filter(pl.col('doc').str.contains(DOC_PLAN) & ~pl.col('doc').str.contains('ABONO'))
    ven = plan_docs.filter((pl.col('fapl') >= corte) & (pl.col('fapl') < fin))
    # próximo concepto en el corte = documento más antiguo que recibió pago en la ventana; uno que vence más de dos meses después
    # de la ventana es un pago adelantado (abono a las últimas mensualidades), no dice cuál era el próximo concepto
    prim = ven.filter(pl.col('fdoc') < fin + dt.timedelta(days=62)).sort('fdoc', 'doc').group_by('lote').agg(pl.col('doc').first().alias('doc0'), pl.col('mdoc').first().alias('mdoc0'),
                                                        pl.col('fdoc').first().alias('fprox'))
    # documentos que ya debía en el corte (vencidos antes) y que terminó de pagar en la ventana: lo pagado de ellos en la ventana
    llave = ['lote', 'doc', 'fdoc']
    total_doc = plan_docs.filter(pl.col('fapl') < fin).group_by(llave).agg(
        pl.col('mdoc').max(), (pl.col('cap') + pl.col('int') + pl.col('iva')).sum().alias('pagado'))
    viejos = ven.filter(pl.col('fdoc') < corte).group_by(llave).agg(pl.col('tot').sum().alias('abono'))
    viejos = viejos.join(total_doc, on=llave, how='left').with_columns(((pl.col('mdoc') - pl.col('pagado')) <= 1).alias('saldado'))
    venc_pag = viejos.group_by('lote').agg(pl.col('saldado').sum().alias('n_v'), pl.col('abono').sum().alias('s_v'))
    # mensualidades que vencieron en la ventana (por día de corte): cuentan en MESES de S1; en MENSUALIDAD TOTAL, la del día de S1 va en 0
    ultimo = fin - dt.timedelta(days=1)
    n_mes = {d: vencimientos(d, corte, min(ultimo, dia_s1)) for d in range(0, 32)}
    n_mt = {d: vencimientos(d, corte, min(ultimo, dia_s1 - dt.timedelta(days=1))) for d in range(0, 32)}
    n_hoy = {d: vencimientos(d, foto, corte - dt.timedelta(days=1)) if foto and foto < corte else 0 for d in range(0, 32)}
    # la que vence el día de la foto ya pagada antes del corte no se debía
    hoy_pagada = (plan_docs.filter((pl.col('fapl') < corte) & (pl.col('fdoc') >= foto) & (pl.col('fdoc') < corte)).select('lote').unique()
                  .with_columns(pl.lit(True).alias('hoy_pagada')) if foto and foto < corte else pl.DataFrame({'lote': [], 'hoy_pagada': []}, schema={'lote': pl.String, 'hoy_pagada': pl.Boolean}))
    f = (s1.join(prim, on='lote', how='left').join(venc_pag, on='lote', how='left').join(hoy_pagada, on='lote', how='left')
         .with_columns(pl.col('n_v').fill_null(0), pl.col('s_v').fill_null(0.0),
                       pl.col('dia').fill_null(0).cast(pl.Int64).replace_strict(n_mes, default=0).alias('n_mes'),
                       pl.col('dia').fill_null(0).cast(pl.Int64).replace_strict(n_mt, default=0).alias('n_mt'),
                       pl.col('dia').fill_null(0).cast(pl.Int64).replace_strict(n_hoy, default=0).alias('n_hoy')))
    pago = pl.col('doc0').is_not_null()
    nuevos = pl.min_horizontal(pl.col('meses'), pl.col('n_mes'))
    nuevos_mt = pl.min_horizontal(pl.col('meses'), pl.col('n_mt'))
    f = f.with_columns(
        pl.when(pago).then('doc0').otherwise('prox').alias('prox'),
        pl.when(pago).then('mdoc0').otherwise('plan').alias('plan'),
        (pl.max_horizontal(pl.col('meses') - nuevos, pl.lit(0.0)) + pl.col('n_v')).alias('meses'),
        (pl.max_horizontal(pl.col('mt') - nuevos_mt * pl.col('plan'), pl.lit(0.0)) + pl.col('s_v')).alias('mt'),
        pl.col('plan').alias('plan_s1'),
        pl.lit('S1').alias('origen'))
    # la que vence el día de la foto: en MESES sí, en MENSUALIDAD TOTAL en 0 (§4.2)
    hoy = pl.when(pl.col('hoy_pagada').fill_null(False)).then(0).otherwise(pl.min_horizontal(pl.col('meses'), pl.col('n_hoy')))
    f = f.with_columns(pl.max_horizontal(pl.col('mt') - hoy * pl.col('plan_s1'), pl.lit(0.0)).alias('mt'))
    # estatus del corte: el de ref (o S1); lo que en ref ya estaba liquidado o fuera y pagó antes de ref, seguía vivo en el corte
    base = f.select('lote', 'emp', 'est', 'prox', 'plan', 'mt', 'meses', 'dia', 'fprox', 'origen')
    if ref is not None:
        r = ref.select('lote', pl.col('emp').alias('emp_r'), pl.col('est').alias('est_r'))
        # la empresa también de ref: la API registra las casas con la empresa del terreno, CI y TI con MPS
        dentro = base.join(r, on='lote', how='inner').with_columns(pl.coalesce('emp_r', 'emp').alias('emp'), pl.col('est_r').alias('est')).drop('emp_r', 'est_r')
        # lotes que estaban en ref y ya no en S1: con lo de ref y, si pagaron en la ventana, el documento pagado
        fuera = (ref.join(base.select('lote'), on='lote', how='anti').join(prim, on='lote', how='left')
                 .with_columns(pl.when(pl.col('doc0').is_not_null()).then('doc0').otherwise('prox').alias('prox'),
                               pl.when(pl.col('doc0').is_not_null()).then('mdoc0').otherwise('plan').alias('plan'),
                               pl.lit('ref (no está en S1)').alias('origen'))
                 .select(base.columns))
        base = pl.concat([dentro, fuera], how='vertical_relaxed')
        hasta = ref_fecha
    else:
        hasta = dia_s1
    pago_antes = plan_docs.filter((pl.col('fapl') >= corte) & (pl.col('fapl') < hasta)).group_by('lote').agg(
        pl.col('doc').str.contains('CASA').any().alias('casa'))
    base = base.join(pago_antes, on='lote', how='left').with_columns(
        pl.when(pl.col('est').is_in(['LIQUIDADO', 'LIQUIDADO CASA']) & pl.col('casa').is_not_null())
        .then(pl.when(pl.col('casa') | (pl.col('est') == 'LIQUIDADO CASA')).then(pl.lit('CASA')).otherwise(pl.lit('VENTA')))
        .otherwise('est').alias('est')).drop('casa')
    return base


def contribucion(f):
    """Lo que aporta cada lote a las cifras del reporte (mismos filtros que cartera.ideal / cartera.vencida)."""
    return f.with_columns(
        pl.when(pl.col('est').is_in(['CASA', 'VENTA']) & (pl.col('prox') != '') & ~pl.col('prox').str.contains(NO_IDEAL)).then('plan').otherwise(0.0).alias('ideal'),
        pl.when(pl.col('est').is_in(VIVOS) & (pl.col('meses') != 0)).then('mt').otherwise(0.0).alias('venc'),
        pl.when(pl.col('est').is_in(['CASA', 'VENTA']) & (pl.col('meses') != 0)).then('mt').otherwise(0.0).alias('venc_sj'))
