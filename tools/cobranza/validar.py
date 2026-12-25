"""Cobranza · ¿qué tanto se equivoca reconstruir.py? Prueba contra los meses que sí tienen foto real.

Cada foto real de CI se reconstruye desde la foto real siguiente, con los pagos de en medio, y se compara con la real:
  Cobranza ideal         la foto del día 1, desde la del día 1 del mes siguiente
  Cartera vencida        la foto del cierre, desde la del cierre del mes siguiente (total y sin jurídico)
El estatus sale de la foto real más cercana después del corte (para noviembre de 2026 ese papel lo hace el reporte de TI).
Error = (reconstruido − real) ÷ real, en el total de las 7 empresas.

Deja analisis.cache/validacion.json: cada prueba y el rango (error mínimo y máximo) de cada cifra.
  validar.py
"""
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import cartera as C  # noqa: E402
import reconstruir as R  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))


def suma(x, col):
    return x.filter(pl.col('emp').is_in(C.EMPRESAS))[col].sum()


def main():
    cache = json.load(open(os.path.join(AQUI, 'config.json'), encoding='utf-8'))['analisis']['cache']
    idx = R.indice(cache)
    reales = sorted((n for n, i in idx.items() if i['origen'] == 'libro CI'), key=lambda n: R.instante(idx, n))
    pagos = R.pagos_de(cache)
    pruebas = []
    for cual, cifras in (('dia1', [('ideal', 'ideal')]), ('cierre', [('vencida', 'venc'), ('sinJur', 'venc_sj')])):
        serie = [n for n in reales if n.endswith('_' + cual)]
        for t, s1 in zip(serie, serie[1:]):
            corte, fin = R.instante(idx, t), R.instante(idx, s1)
            if not 20 <= (fin - corte).days <= 40:
                continue   # solo meses seguidos
            if cual == 'cierre' and pagos['fapl'].min() > corte - dt.timedelta(days=25):
                continue   # la vencida necesita los pagos de antes del corte (para saber qué ya estaba pagado)
            cerca = [n for n in reales if corte <= R.instante(idx, n) < fin and n not in (t, s1)]
            ref = cerca[0] if cerca else None
            rec = R.reconstruir(R.foto_de(cache, s1), pagos, corte, fin, dt.date.fromisoformat(idx[s1]['fecha']),
                                R.foto_de(cache, ref) if ref else None, dt.date.fromisoformat(idx[ref]['fecha']) if ref else None,
                                dt.date.fromisoformat(idx[t]['fecha']))
            a, b = R.contribucion(R.foto_de(cache, t)), R.contribucion(rec)
            for nombre, col in cifras:
                real, est = suma(a, col), suma(b, col)
                pruebas.append({'cifra': nombre, 'corte': corte.isoformat(), 'base': idx[s1]['fecha'], 'estatus': idx[ref]['fecha'] if ref else None,
                                'real': round(real, 2), 'estimado': round(est, 2), 'error': round((est - real) / real, 4)})
                print(f"{nombre:8s} corte {corte}  desde {idx[s1]['fecha']}  real {real / 1e6:8.2f} M  estimado {est / 1e6:8.2f} M  error {100 * (est - real) / real:+5.1f} %")
    rango = {}
    for p in pruebas:
        r = rango.setdefault(p['cifra'], [p['error'], p['error']])
        r[0], r[1] = min(r[0], p['error']), max(r[1], p['error'])
    json.dump({'fecha': dt.date.today().isoformat(), 'pruebas': pruebas, 'rango': rango},
              open(os.path.join(cache, 'validacion.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('rango del error:', {k: f'{100 * a:+.1f} % a {100 * b:+.1f} %' for k, (a, b) in rango.items()})


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
