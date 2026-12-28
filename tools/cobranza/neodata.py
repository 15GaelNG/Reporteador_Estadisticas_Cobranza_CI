"""Cobranza · cartera a una fecha rebobinando los estados de cuenta de Neodata (`dl neo statements`).

Cada estado de cuenta trae el plan completo (documento, vencimiento, monto) y cada abono con su fecha de aplicación. La cartera de un
lote en un día sale de ahí, documento por documento, con los abonos aplicados ANTES de ese día (la foto de Cobranza refleja lo
aplicado hasta el día anterior, aunque se baje por la tarde: medido contra las fotos reales):
  MESES ADEUDO          documentos con saldo que vencen el día de la foto o antes (el del día de la foto cuenta, §4.2)
  MENSUALIDAD TOTAL     el saldo de los que vencieron antes del día de la foto, más el moratorio: 5 % mensual simple sobre
                        saldo × días de atraso
  PROX CONCEPTO / PLAN  el documento con saldo que vence primero y su monto, sin contar ABONO ni ANTICIPO (con ellos la ideal
                        sale 2–5 % arriba de las fotos reales; sin ellos, ±1 %)
Para un mes: la vencida sale de la foto del cierre (el último día del mes anterior) y la ideal de la del día 1.
Un lote con un plan creado después del corte no se puede rebobinar (el plan de entonces ya no está: reestructuras): la fecha de
creación de cada plan es la mediana de la primera aplicación de los planes vecinos (IdPlanPago es consecutivo); esos lotes no
se cambian.
El estatus y la empresa no vienen en el estado de cuenta: los pone la reconstrucción del mismo corte (reconstruir.py), y solo se
cambian los lotes que tienen estado de cuenta (`aplicar`).

  neodata.py <carpeta respuestas de dl neo statements> AAAA-MM-DD [AAAA-MM-DD ...]
      por cada fecha (el cierre de un mes): vencida del cierre e ideal del día siguiente → analisis.cache/neo/<AAAA-MM-DD>.parquet
  neodata.py <carpeta respuestas> --validar
      además rebobina a cada foto real de la caché (fotos/indice.json) y mide el error contra ella → analisis.cache/neo/validacion.json
      (rango: las fotos de hasta CERCA días antes de la descarga, que es donde cae el mes que se rebobina; rangoTodas: todas)
      y compara igual las reconstrucciones de CI (libros _PROB) → validacion.json › ci (no cuentan para el rango)

Los archivos de entrada son descargas: se leen como datos, nunca se ejecutan. Lee por grupos de lotes para gastar poca memoria.
"""
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import cartera as C  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))
DOC_PLAN = r'CREDITO|ENGAN|ENAGN|ENGACH|CONTADO|APARTADO|ABONO|ANTICIPO'
NO_PROX = r'ABONO|ANTICIPO'   # cuentan en la vencida, pero no son el próximo concepto
TASA = 0.05 / 30          # moratorio: 5 % mensual simple, por día
TOL = 1.0                 # un documento con menos de un peso de saldo está pagado
GRUPO = 600               # lotes por grupo al leer
REALES = ('libro CI', 'descarga de Cobranza', 'API de Cobranza')   # fotos reales para medir el error
CERCA = 120               # días antes de la descarga: fotos que cuentan para el rango de error
COMPARAR = ('libro CI _PROB',)   # reconstrucciones de CI: se comparan contra el rebobinado, no miden su error
VIVOS = ['CASA', 'VENTA', 'JURÍDICO']


def _fecha(s):
    return dt.date.fromisoformat(s[:10]) if s else None


def _num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


ESQ_D = {'lote': pl.String, 'contrato': pl.String, 'plan': pl.Int64, 'doc': pl.Int64, 'concepto': pl.String,
         'capital': pl.Float64, 'interes': pl.Float64, 'monto': pl.Float64, 'venc': pl.Date}
ESQ_A = {'lote': pl.String, 'contrato': pl.String, 'plan': pl.Int64, 'doc': pl.Int64, 'aplic': pl.Date, 'a_cap': pl.Float64, 'a_int': pl.Float64}


def grupos(carpeta):
    """Documentos y abonos de los estados de cuenta, por grupos de lotes. Los archivos son <lote>_<contrato>.json.
    Rinde (D, A, ilegibles del grupo)."""
    por_lote = {}
    for x in sorted(os.listdir(carpeta)):
        if x.endswith('.json'):
            por_lote.setdefault(x[:-5].rpartition('_')[0], []).append(x)
    lotes = sorted(por_lote)
    for i in range(0, len(lotes), GRUPO):
        docs, abonos, malos = {}, [], 0
        for lote in lotes[i:i + GRUPO]:
            for x in por_lote[lote]:
                contrato = x[:-5].rpartition('_')[2]
                try:
                    j = json.load(open(os.path.join(carpeta, x), encoding='utf-8'))
                except (OSError, ValueError):
                    malos += 1
                    continue
                for r in j.get('planes') or []:
                    k = (lote, contrato, r['IdPlanPagoDet'])
                    if k not in docs:
                        docs[k] = (lote, contrato, int(r['IdPlanPago']), int(r['IdPlanPagoDet']), (r.get('Concepto') or '').strip(),
                                   _num(r.get('Capital')), _num(r.get('Intereses')), _num(r.get('MontoDocumento')), _fecha(r.get('Vencimiento')))
                    if r.get('FechaAplicacion'):
                        abonos.append((lote, contrato, int(r['IdPlanPago']), int(r['IdPlanPagoDet']), _fecha(r['FechaAplicacion']),
                                       (_num(r.get('MontoBase')) or 0) + (_num(r.get('MontoAbonoCapital')) or 0), _num(r.get('MontoInteres'))))
        yield pl.DataFrame(list(docs.values()), schema=ESQ_D, orient='row'), pl.DataFrame(abonos, schema=ESQ_A, orient='row'), malos


def a_fecha(D, A, dia, pagos_hasta):
    """Cartera por lote en la foto del día `dia` con los abonos aplicados antes de `pagos_hasta` (el día siguiente si la foto es
    del cierre de ese día). Columnas: lote, meses, mt, prox, plan, ci (saldo vencido sin moratorio)."""
    k = ['lote', 'contrato', 'plan', 'doc']
    pag = A.filter(pl.col('aplic') < pagos_hasta).group_by(k).agg(pl.col('a_cap').fill_null(0).sum().alias('pcap'), pl.col('a_int').fill_null(0).sum().alias('pint'))
    x = (D.filter(pl.col('concepto').str.contains(DOC_PLAN)).join(pag, on=k, how='left')
         .with_columns(pl.col('pcap').fill_null(0), pl.col('pint').fill_null(0))
         .with_columns((pl.col('monto') - pl.col('pcap') - pl.col('pint')).clip(0).alias('saldo'), (pl.lit(dia) - pl.col('venc')).dt.total_days().alias('dias')))
    abierto = x.filter(pl.col('saldo') > TOL)
    ven = abierto.filter(pl.col('venc') <= dia)
    g = ven.group_by('lote').agg(pl.len().alias('meses'))
    gm = ven.filter(pl.col('venc') < dia).group_by('lote').agg(pl.col('saldo').sum().alias('ci'), (pl.col('saldo') * pl.col('dias')).sum().alias('sxd'))
    prox = abierto.filter(~pl.col('concepto').str.contains(NO_PROX)).sort('venc', 'doc').group_by('lote').agg(pl.col('concepto').first().alias('prox'), pl.col('monto').first().alias('plan'))
    return (x.select('lote').unique().join(g, on='lote', how='left').join(gm, on='lote', how='left').join(prox, on='lote', how='left')
            .with_columns(pl.col('meses').fill_null(0).cast(pl.Float64), pl.col('ci').fill_null(0.0), pl.col('sxd').fill_null(0.0),
                          pl.col('prox').fill_null(''), pl.col('plan').fill_null(0.0))
            .with_columns((pl.col('ci') + TASA * pl.col('sxd')).alias('mt')).drop('sxd'))


def mes(D, A, cierre):
    """La foto de un mes: MESES y MENSUALIDAD TOTAL del cierre (`cierre`, pagos antes de ese día); PROX CONCEPTO y PLAN del día 1."""
    dia1 = cierre + dt.timedelta(days=1)
    return a_fecha(D, A, cierre, cierre).select('lote', 'meses', 'mt', 'ci').join(a_fecha(D, A, dia1, dia1).select('lote', 'prox', 'plan'), on='lote', how='full', coalesce=True) \
        .with_columns(pl.col('meses').fill_null(0.0), pl.col('mt').fill_null(0.0), pl.col('ci').fill_null(0.0), pl.col('prox').fill_null(''), pl.col('plan').fill_null(0.0))


def creados(planes, primeras):
    """Fecha de creación estimada del plan más nuevo de cada lote. planes: (lote, plan); primeras: (plan, a0 = primera aplicación).
    IdPlanPago es consecutivo: la mediana de la primera aplicación de los 101 planes vecinos."""
    p = pl.concat([planes.select('plan'), primeras.select('plan')]).unique().join(primeras.group_by('plan').agg(pl.col('a0').min()), on='plan', how='left').sort('plan')
    p = p.with_columns(pl.from_epoch(pl.col('a0').cast(pl.Int64).rolling_median(window_size=101, center=True, min_samples=11).cast(pl.Int64), time_unit='d').alias('creado'))
    return planes.unique().join(p.select('plan', 'creado'), on='plan', how='left').group_by('lote').agg(pl.col('creado').max().alias('plan_creado'))


def rebobinar(carpeta, instantes, meses=()):
    """instantes: {nombre: dia} (foto de ese día, pagos antes de ese día); meses: [cierre] (vencida del cierre, ideal del día 1).
    → ({nombre o 'AAAA-MM-DD': DataFrame por lote con plan_creado}, archivos ilegibles)."""
    partes, malos, planes, primeras = {n: [] for n in list(instantes) + [f.isoformat() for f in meses]}, 0, [], []
    for D, A, m in grupos(carpeta):
        malos += m
        planes.append(D.select('lote', 'plan').unique())
        primeras.append(A.group_by('plan').agg(pl.col('aplic').min().alias('a0')))
        for n, dia in instantes.items():
            partes[n].append(a_fecha(D, A, dia, dia))
        for f in meses:
            partes[f.isoformat()].append(mes(D, A, f))
    cr = creados(pl.concat(planes), pl.concat(primeras)) if planes else None
    return {n: pl.concat(p, how='vertical_relaxed').join(cr, on='lote', how='left') if p else pl.DataFrame() for n, p in partes.items()}, malos


def rebobinables(neo, dia):
    """Los lotes cuyo plan más nuevo ya existía ese día."""
    return neo.filter(pl.col('plan_creado').fill_null(dt.date(1900, 1, 1)) <= pl.lit(dia))


def aplicar(rec, neo):
    """La reconstrucción del corte con los lotes que tienen estado de cuenta cambiados por lo rebobinado (MESES, MENSUALIDAD
    TOTAL, PROX CONCEPTO y PLAN); estatus, empresa y día de corte se quedan. Agrega `edo` (True si el lote salió del estado de cuenta)."""
    n = neo.select('lote', pl.col('meses').alias('meses_n'), pl.col('mt').alias('mt_n'), pl.col('prox').alias('prox_n'), pl.col('plan').alias('plan_n'))
    x = rec.join(n, on='lote', how='left').with_columns(pl.col('meses_n').is_not_null().alias('edo'))
    return x.with_columns(*[pl.when('edo').then(c + '_n').otherwise(c).alias(c) for c in ('meses', 'mt', 'prox', 'plan')]).drop('meses_n', 'mt_n', 'prox_n', 'plan_n')


def cache():
    c = json.load(open(os.path.join(AQUI, 'config.json'), encoding='utf-8'))['analisis']['cache']
    os.makedirs(os.path.join(c, 'neo'), exist_ok=True)
    return c


def de_cache(c, fecha):
    return pl.read_parquet(os.path.join(c, 'neo', fecha + '.parquet'))


def medir(c, idx, nombre, neo):
    """Error del rebobinado contra una foto real, en los lotes que tienen estado de cuenta y con el estatus de la foto real."""
    import reconstruir as R
    P = R.foto_de(c, nombre).filter(pl.col('emp').is_in(C.EMPRESAS))
    neo = rebobinables(neo, dt.date.fromisoformat(idx[nombre]['fecha']))
    x = P.join(neo.select('lote', pl.col('meses').alias('meses_n'), pl.col('mt').alias('mt_n'), pl.col('prox').alias('prox_n'), pl.col('plan').alias('plan_n')), on='lote', how='inner')
    cv, ok = pl.col('est').is_in(['CASA', 'VENTA']), lambda p: (pl.col(p).fill_null('') != '') & ~pl.col(p).fill_null('').str.contains(C.NO_IDEAL)
    s = lambda f, col: float(x.filter(f)[col].sum())
    err = lambda a, b: (a - b) / b if b else None
    cvx = x.filter(cv)
    return {'foto': nombre, 'fecha': idx[nombre]['fecha'], 'origen': idx[nombre]['origen'], 'lotes': x.height,
            'cubre': s(cv & (pl.col('meses') != 0), 'mt') / max(float(P.filter(cv & (pl.col('meses') != 0))['mt'].sum()), 1),
            'sinJur': err(s(cv & (pl.col('meses_n') != 0), 'mt_n'), s(cv & (pl.col('meses') != 0), 'mt')),
            'vencida': err(s(pl.col('est').is_in(VIVOS) & (pl.col('meses_n') != 0), 'mt_n'), s(pl.col('est').is_in(VIVOS) & (pl.col('meses') != 0), 'mt')),
            'ideal': err(s(cv & ok('prox_n'), 'plan_n'), s(cv & ok('prox'), 'plan')),
            'mesesIguales': cvx.filter(pl.col('meses') == pl.col('meses_n')).height / max(cvx.height, 1),
            'montos': {'sinJur': [s(cv & (pl.col('meses_n') != 0), 'mt_n'), s(cv & (pl.col('meses') != 0), 'mt')],
                       'vencida': [s(pl.col('est').is_in(VIVOS) & (pl.col('meses_n') != 0), 'mt_n'), s(pl.col('est').is_in(VIVOS) & (pl.col('meses') != 0), 'mt')]}}


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__)
        sys.exit(2)
    carpeta, validar = a[0], '--validar' in a
    fechas = [x for x in a[1:] if not x.startswith('--')]
    c = cache()
    instantes, idx = {}, {}
    if validar:
        import reconstruir as R
        idx = R.indice(c)
        for n, i in idx.items():
            if i['origen'] in REALES:
                instantes['real:' + n] = dt.date.fromisoformat(i['fecha'])
            elif i['origen'] in COMPARAR:
                instantes['ci:' + n] = dt.date.fromisoformat(i['fecha'])
    res, malos = rebobinar(carpeta, instantes, [dt.date.fromisoformat(f) for f in fechas])
    ind_f = os.path.join(c, 'neo', 'indice.json')
    ind = json.load(open(ind_f, encoding='utf-8')) if os.path.exists(ind_f) else {}
    descarga = os.path.basename(os.path.dirname(os.path.normpath(carpeta)))
    for f in fechas:
        ok = rebobinables(res[f], dt.date.fromisoformat(f))
        ok.write_parquet(os.path.join(c, 'neo', f + '.parquet'))
        ind[f] = {'descarga': descarga, 'lotes': ok.height, 'planNuevo': res[f].height - ok.height, 'ilegibles': malos, 'generado': dt.date.today().isoformat()}
        print(f'{f}: {ok.height} lotes con estado de cuenta; {res[f].height - ok.height} con un plan creado después (se quedan hacia atrás); ilegibles {malos}')
    json.dump(ind, open(ind_f, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    if validar:
        pruebas = [medir(c, idx, n[5:], res[n]) for n in sorted((n for n in res if n.startswith('real:')), key=lambda n: idx[n[5:]]['fecha'])]
        try:
            hasta = dt.date.fromisoformat(descarga)
        except ValueError:
            hasta = dt.date.today()
        cerca = [p for p in pruebas if (hasta - dt.date.fromisoformat(p['fecha'])).days <= CERCA]
        rango_de = lambda L: {k: [min(p[k] for p in L if p[k] is not None), max(p[k] for p in L if p[k] is not None)] for k in ('sinJur', 'vencida', 'ideal')} if L else None
        for p in pruebas:
            p['cerca'] = p in cerca
        ci = {n[3:]: medir(c, idx, n[3:], res[n]) for n in res if n.startswith('ci:')}
        json.dump({'descarga': descarga, 'generado': dt.date.today().isoformat(), 'cerca': CERCA, 'pruebas': pruebas, 'rango': rango_de(cerca), 'pruebasCerca': len(cerca), 'rangoTodas': rango_de(pruebas),
                   'ci': ci},
                  open(os.path.join(c, 'neo', 'validacion.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        for p in pruebas + sorted(ci.values(), key=lambda p: p['fecha']):
            print(f"  {p['foto']:16s} {p['fecha']} lotes {p['lotes']:6d} cubre {p['cubre']:6.1%} · sin jurídico {p['sinJur']:+7.2%} · vencida {p['vencida']:+7.2%} · "
                  f"ideal {p['ideal']:+7.2%} · meses iguales {p['mesesIguales']:.1%}")


if __name__ == '__main__':
    main()
