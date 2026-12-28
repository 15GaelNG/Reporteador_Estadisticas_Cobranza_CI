"""Cobranza · arma COB_MES.b64 («Cobranza del mes»): el «Análisis de Cobranza» de CI, un mes por renglón.

De dónde sale la cartera (cobranza ideal, cartera vencida, mensualidad por día) de cada mes:
  real        libro mensual de CI armado con las descargas del cierre y del día 1 (lo que dicen sus tablas)
  ci          libro _PROB de CI: CI reconstruyó la cartera porque no hubo descargas (lo que dicen sus tablas); si hay
              neo/validacion.json › ci, lleva comparaNeo: su vencida contra el rebobinado de Neodata en los mismos lotes
  estimado    no hay libro ni descargas: la cartera se reconstruye aquí hacia atrás (reconstruir.py) desde una foto
              posterior, con el estatus de una foto cercana al corte; lleva el rango de error medido por validar.py
  neodata     como estimado, pero los lotes con estado de cuenta de Neodata salen de rebobinarlo (neodata.py: cada documento
              con lo abonado antes del corte); el resto, hacia atrás. Config: analisis.estimados[mes].neodata = fecha de la foto
              (la de neodata.py); lleva el error medido contra las fotos reales (neo/validacion.json)
Lo cobrado (mes corriente, vencido, adelantado y CD + TI) se calcula siempre con los pagos del mes (cartera.cobrado):
es exacto. Donde el libro de CI dice otra cosa, se avisa en las notas del mes (no se corrige: port fiel).
Los meses que CI publicó solo en totales (config analisis.publicados) van únicamente al anual.

Lee config.json → analisis (cache, libros, estimados, publicados) y salida. Necesita la caché de fotos.py y validacion.json.
  analisis.py
"""
import datetime as dt
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import cartera as C  # noqa: E402
import empaque  # noqa: E402
import libros as L  # noqa: E402
import neodata as ND  # noqa: E402
import reconstruir as R  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))
GRANDE = 1e6   # una mensualidad de más de esto se avisa en la nota del mes estimado


def pesos(x):
    return ('−' if x < 0 else '') + '${:,.2f}'.format(abs(x))


def millones(x):
    return '${:,.1f} M'.format(x / 1e6)


def total(t):
    return sum(sum(v.values()) for v in t.values())


def difs(libro, mio, nombre, que):
    """Nota cuando una tabla del libro no coincide (más de $1) con lo calculado, por empresa."""
    if not libro:
        return []
    d = [(e, sum(libro[e].values()) if isinstance(libro[e], dict) else libro[e], sum(mio[e].values()) if isinstance(mio[e], dict) else mio[e])
         for e in C.EMPRESAS if e in libro and e in mio]
    d = [(e, a, b) for e, a, b in d if abs(a - b) > 1]
    if not d:
        return []
    return [nombre + ': el libro trae ' + ', '.join(f'{e} {pesos(a)}' for e, a, b in d) + '; ' + que + ' da ' +
            ', '.join(f'{e} {pesos(b)}' for e, a, b in d) + '. Las demás empresas cuadran al centavo.']


def pagos_del_mes(cache, mes):
    """Pagos con Obs CI 1 del mes: la hoja Editado; si no hay, las hojas NEO_* del anual de CI."""
    for fuente in ('editado', 'neo'):
        ruta = os.path.join(cache, 'pagos', f'{fuente}_{mes}.parquet')
        if os.path.exists(ruta):
            p = pl.read_parquet(ruta)
            if (p['obs'] != '').any():
                return p, fuente
    return None, None


def de_libro(cache, idx, ruta):
    mes, prob = L.mes_de(os.path.basename(ruta)), '_PROB' in ruta.upper()
    r = L.resumen(ruta)
    p, fuente = pagos_del_mes(cache, mes)
    if p is None:
        print(f'{mes}: sin pagos con Obs CI 1 en la caché; se omite')
        return None
    cob, cdti = C.cobrado(p)
    notas = []
    # la cartera: lo que dicen las tablas del libro; si no coinciden con sus propias hojas CONTRATADO, se avisa
    for cual, fn, nombre, clave in (('dia1', C.ideal, 'Cobranza ideal', 'ideal'), ('cierre', C.vencida, 'Cartera vencida', 'vencida')):
        f = os.path.join(cache, 'fotos', f'{mes}_{cual}.parquet')
        if os.path.exists(f) and r[clave]:
            notas += difs(r[clave], fn(pl.read_parquet(f)), nombre, 'su hoja ' + ('CONTRATADO 01' if cual == 'dia1' else 'CONTRATADO'))
    origen = 'la hoja Editado del COMER' if fuente == 'editado' else 'el COMER del anual de CI'
    if r['cobrado']:
        for t, nombre in (('corriente', 'Mes corriente'), ('vencido', 'Mes vencido'), ('adelantado', 'Mes adelantado')):
            if r['cobrado'].get(t):
                notas += difs({e: v['total'] for e, v in r['cobrado'][t].items()}, {e: cob[e][t]['total'] for e in C.EMPRESAS},
                              nombre, origen)
    if not r['cdti'] or not any(r['cdti'].values()):
        notas.append('CD + TI: el libro de este mes no lo trae; aquí va con la misma regla que los demás meses.')
    else:
        notas += difs(r['cdti'], cdti, 'CD + TI', origen)
    fotos = {k: idx.get(f'{mes}_{k}', {}).get('fecha') for k in ('cierre', 'dia1')}
    return {'mes': mes, 'empresas': C.EMPRESAS, 'estado': 'ci' if prob else 'real',
            'ideal': r['ideal'], 'vencida': r['vencida'], 'diaCorte': r['diaCorte'] or {}, 'cobrado': cob, 'cdti': cdti,
            'fotos': fotos, 'notas': notas, 'comparaNeo': compara_neo(cache, mes) if prob else None}


def compara_neo(cache, mes):
    """La cartera del cierre que reconstruyó CI contra el rebobinado de los estados de cuenta (neodata.py --validar), en los
    mismos lotes: [rebobinado, CI] de la vencida sin jurídico y de la total. No cambia las cifras del mes (port fiel): va a una nota."""
    vf = os.path.join(cache, 'neo', 'validacion.json')
    val = json.load(open(vf, encoding='utf-8')) if os.path.exists(vf) else {}
    x = (val.get('ci') or {}).get(f'{mes}_cierre')
    if not x or 'montos' not in x:
        return None
    # el error del rebobinado en la foto real más cercana: si la diferencia con CI es mucho mayor, la reconstrucción se quedó corta
    f0 = dt.date.fromisoformat(x['fecha'])
    reales = [p for p in val.get('pruebas') or [] if p.get('sinJur') is not None]
    cerca = min(reales, key=lambda p: abs((dt.date.fromisoformat(p['fecha']) - f0).days)) if reales else None
    return {'fecha': x['fecha'], 'lotes': x['lotes'], 'cubre': x['cubre'], 'sinJur': x['montos']['sinJur'], 'vencida': x['montos']['vencida'],
            'errorCercano': {'fecha': cerca['fecha'], 'sinJur': cerca['sinJur']} if cerca else None}


def estimado(cache, idx, pagos, mes, e, rango, n_pruebas):
    corte = dt.date.fromisoformat(e['corte'])
    base, est = e['base'], e['estatus']
    # la foto que se reproduce es la del cierre (último día del mes anterior, al terminar el día); la del día 1 es el mismo instante
    rec = R.reconstruir(R.foto_de(cache, base), pagos, corte, R.instante(idx, base), dt.date.fromisoformat(idx[base]['fecha']),
                        R.foto_de(cache, est), dt.date.fromisoformat(idx[est]['fecha']), corte - dt.timedelta(days=1))
    neo = None
    if e.get('neodata'):
        rec = ND.aplicar(rec, ND.de_cache(cache, e['neodata']))
        x = R.contribucion(rec).filter(pl.col('emp').is_in(C.EMPRESAS))
        con = x.filter('edo')
        ind = json.load(open(os.path.join(cache, 'neo', 'indice.json'), encoding='utf-8')).get(e['neodata'], {})
        vf = os.path.join(cache, 'neo', 'validacion.json')
        val = json.load(open(vf, encoding='utf-8')) if os.path.exists(vf) else None
        neo = {'fecha': e['neodata'], 'descarga': ind.get('descarga'), 'lotes': con.height,
               'parteSinJur': float(con['venc_sj'].sum() / max(x['venc_sj'].sum(), 1)), 'parteIdeal': float(con['ideal'].sum() / max(x['ideal'].sum(), 1)),
               'sinEdo': x.filter(~pl.col('edo') & (pl.col('venc_sj') > 0)).height,
               'planNuevo': ind.get('planNuevo', 0), 'rango': val['rango'] if val else None, 'pruebas': val.get('pruebasCerca', 0) if val else 0,
               'cerca': val.get('cerca') if val else None}
    p, fuente = pagos_del_mes(cache, mes)
    cob, cdti = C.cobrado(p)
    ideal, venc = C.ideal(rec), C.vencida(rec)
    cierre = corte - dt.timedelta(days=1)
    fb, fe = dt.date.fromisoformat(idx[base]['fecha']), dt.date.fromisoformat(idx[est]['fecha'])
    notas = []   # la explicación del estimado la arma la pantalla con m.estimado
    # mensualidades de más de un millón (casas con un solo documento grande): cuentan en la ideal como en el libro, pero se avisa
    x = R.contribucion(rec).filter(pl.col('emp').is_in(C.EMPRESAS) & (pl.col('ideal') > GRANDE))
    grandes = x.group_by('emp').agg(pl.len(), pl.col('ideal').sum()).sort('ideal', descending=True)
    if grandes.height:
        partes = [f'{emp} {millones(v)} ({n} lote{"s" if n > 1 else ""})' for emp, n, v in grandes.rows()]
        notas.append('Cobranza ideal: trae próximos documentos de más de ' + millones(GRANDE).replace('.0 M', ' M') + ' (' + ', '.join(partes) +
                     f'): casas o refinanciamientos con un solo documento. Así los cuenta la regla del libro; sin ellos la ideal sería '
                     f'{millones(total(ideal) - grandes["ideal"].sum())}.')
    return {'mes': mes, 'empresas': C.EMPRESAS, 'estado': 'neodata' if neo else 'estimado', 'neodata': neo,
            'ideal': ideal, 'vencida': venc, 'diaCorte': C.x_dia(rec), 'cobrado': cob, 'cdti': cdti,
            'fotos': {'cierre': cierre.isoformat(), 'dia1': corte.isoformat()},
            'estimado': {'base': fb.isoformat(), 'baseOrigen': idx[base]['origen'], 'estatus': fe.isoformat(), 'estatusOrigen': idx[est]['origen'],
                         'rango': rango, 'pruebas': n_pruebas},
            'notas': notas}


def main():
    conf = json.load(open(os.path.join(AQUI, 'config.json'), encoding='utf-8'))
    A = conf['analisis']
    cache = A['cache']
    idx = R.indice(cache)
    meses = {}
    for ruta in sorted(glob.glob(os.path.join(A['libros'], '0*', '*Cobranza*.xlsx'))):
        if '~$' in ruta or 'Original antes' in ruta:
            continue
        m = de_libro(cache, idx, ruta)
        if m:
            meses[m['mes']] = m
    if A.get('estimados'):
        v = json.load(open(os.path.join(cache, 'validacion.json'), encoding='utf-8'))
        pagos = R.pagos_de(cache)
        for mes, e in A['estimados'].items():
            meses[mes] = estimado(cache, idx, pagos, mes, e, v['rango'], len([p for p in v['pruebas'] if p['cifra'] == 'ideal']))
    publicados = {}
    if A.get('publicados') and os.path.exists(A['publicados']):
        publicados = {k: v for k, v in json.load(open(A['publicados'], encoding='utf-8')).items() if k not in meses}
    lista = [meses[k] for k in sorted(meses)]
    for m in lista:
        for t in ('ideal', 'vencida', 'diaCorte'):
            m[t] = json.loads(json.dumps(m[t]), parse_float=lambda s: round(float(s), 2))
        cob = sum(m['cobrado'][e]['corriente']['total'] for e in C.EMPRESAS)
        print(f"{m['mes']} {m['estado']:9s} ideal {total(m['ideal']) / 1e6:7.2f} M · vencida {total(m['vencida']) / 1e6:7.2f} M · "
              f"corriente {cob / 1e6:7.2f} M ({100 * cob / total(m['ideal']):.1f} %) · notas {len(m['notas'])}")
    estados = {'real': 'descargas del cierre y del día 1', 'ci': 'cartera reconstruida por CI', 'estimado': 'cartera estimada aquí',
               'neodata': 'cartera rebobinada con los estados de cuenta de Neodata'}
    fuentes = ('Cartera: libros de Análisis de Cobranza de CI (' + ', '.join(f'{v}: ' + ', '.join(m['mes'] for m in lista if m['estado'] == k)
                                                                            for k, v in estados.items() if any(m['estado'] == k for m in lista)) +
               '). Lo cobrado: COMER (hoja Editado y anual de CI).')
    out = {'esquema': 1, 'meta': {'meses': [m['mes'] for m in lista], 'fuentes': fuentes, 'publicados': publicados,
                                  'generado': dt.date.today().isoformat()}, 'meses': lista}
    txt = empaque.empacar(out)
    open(os.path.join(conf['salida'], 'COB_MES.b64'), 'w', encoding='ascii', newline='').write(txt)
    print(f'COB_MES.b64: {len(lista)} meses + {len(publicados)} publicados · {len(txt) / 1e3:.0f} KB')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
