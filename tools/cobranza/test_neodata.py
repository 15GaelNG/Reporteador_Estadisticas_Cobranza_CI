"""Rebobinar estados de cuenta de Neodata, con datos inventados:  uv run --no-project --with polars --with pytest python -I -m pytest tools/cobranza"""
import datetime as dt
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import neodata as ND  # noqa: E402

d = dt.date


def docs(filas):
    """filas: (lote, doc, concepto, monto, vencimiento)."""
    return pl.DataFrame([(lo, 'C1', 1, doc, con, m, 0.0, m, v) for lo, doc, con, m, v in filas], schema=ND.ESQ_D, orient='row')


def abonos(filas):
    """filas: (lote, doc, fecha de aplicación, capital, interés)."""
    return pl.DataFrame([(lo, 'C1', 1, doc, f, c, i) for lo, doc, f, c, i in filas], schema=ND.ESQ_A, orient='row')


PLAN = [('L1', 1, 'PLAN DE CREDITO 1', 1000.0, d(2026, 9, 15)), ('L1', 2, 'PLAN DE CREDITO 2', 1000.0, d(2026, 10, 15)),
        ('L1', 3, 'PLAN DE CREDITO 3', 1000.0, d(2026, 10, 31)), ('L1', 4, 'PLAN DE CREDITO 4', 1000.0, d(2026, 11, 15))]


def una(D, A, dia, ph):
    return ND.a_fecha(D, A, dia, ph).row(0, named=True)


def test_lo_pagado_despues_del_corte_no_cuenta():
    # el doc 1 se pagó en noviembre: al cierre de octubre se debía
    r = una(docs(PLAN), abonos([('L1', 1, d(2026, 11, 3), 1000.0, 0.0)]), d(2026, 10, 31), d(2026, 11, 1))
    assert r['meses'] == 3                      # docs 1, 2 y el que vence el día de la foto
    assert r['ci'] == 2000.0                    # el del día de la foto no entra al monto
    assert r['prox'] == 'PLAN DE CREDITO 1' and r['plan'] == 1000.0


def test_lo_pagado_antes_del_corte_si_cuenta():
    r = una(docs(PLAN), abonos([('L1', 1, d(2026, 9, 20), 1000.0, 0.0), ('L1', 2, d(2026, 10, 31), 600.0, 0.0)]), d(2026, 10, 31), d(2026, 11, 1))
    assert r['meses'] == 2                      # doc 2 (con saldo) y el del día de la foto
    assert r['ci'] == 400.0                     # lo que faltaba del doc 2
    assert r['prox'] == 'PLAN DE CREDITO 2'


def test_moratorio_cinco_por_ciento_mensual_simple():
    r = una(docs(PLAN[:1]), abonos([]), d(2026, 10, 15), d(2026, 10, 16))
    assert abs(r['mt'] - (1000.0 + 1000.0 * 0.05 / 30 * 30)) < 1e-6   # 30 días de atraso


def test_al_corriente_y_saldo_menor_a_un_peso():
    r = una(docs(PLAN[:1]), abonos([('L1', 1, d(2026, 9, 1), 999.5, 0.0)]), d(2026, 10, 31), d(2026, 11, 1))
    assert r['meses'] == 0 and r['mt'] == 0.0 and r['prox'] == '' and r['plan'] == 0.0


def test_aplicar_solo_cambia_los_lotes_con_estado_de_cuenta():
    rec = pl.DataFrame({'lote': ['L1', 'L2'], 'emp': ['XX', 'XX'], 'est': ['VENTA', 'VENTA'], 'prox': ['A', 'B'], 'plan': [1.0, 2.0],
                        'mt': [10.0, 20.0], 'meses': [1.0, 2.0], 'dia': [15, 15]})
    neo = ND.a_fecha(docs(PLAN), abonos([]), d(2026, 10, 31), d(2026, 11, 1))
    x = ND.aplicar(rec, neo).sort('lote')
    assert x['edo'].to_list() == [True, False]
    assert x.filter(pl.col('lote') == 'L2').row(0, named=True)['mt'] == 20.0
    assert x.filter(pl.col('lote') == 'L1').row(0, named=True)['meses'] == 3


def test_abono_cuenta_en_la_vencida_pero_no_es_proximo_concepto():
    D = docs([('L1', 1, 'ABONO CAPITAL', 500.0, d(2026, 10, 1)), ('L1', 2, 'PLAN DE CREDITO 2', 1000.0, d(2026, 10, 15))])
    r = una(D, abonos([]), d(2026, 10, 31), d(2026, 10, 31))
    assert r['meses'] == 2 and r['ci'] == 1500.0
    assert r['prox'] == 'PLAN DE CREDITO 2' and r['plan'] == 1000.0


def test_mes_vencida_del_cierre_ideal_del_dia_1():
    # pago aplicado el día del cierre: la foto del cierre todavía no lo ve; la del día 1 sí
    A = abonos([('L1', 1, d(2026, 10, 31), 1000.0, 0.0)])
    r = ND.mes(docs(PLAN), A, d(2026, 10, 31)).row(0, named=True)
    assert r['meses'] == 3 and r['ci'] == 2000.0          # docs 1 y 2 en el monto; el del día 31 solo en MESES
    assert r['prox'] == 'PLAN DE CREDITO 2'                 # el día 1 el doc 1 ya está pagado


def test_plan_creado_despues_del_corte_no_se_rebobina():
    planes = pl.DataFrame({'lote': ['L1'] * 3 + ['L2'], 'plan': [1, 2, 3, 900]})
    # planes vecinos: la primera aplicación de cada uno; el 900 «se creó» en diciembre
    prim = pl.DataFrame({'plan': list(range(1, 1001)), 'a0': [d(2026, 1, 1) + dt.timedelta(days=i // 2) for i in range(1000)]})
    cr = ND.creados(planes, prim).sort('lote')
    neo = pl.DataFrame({'lote': ['L1', 'L2']}).join(cr, on='lote')
    assert ND.rebobinables(neo, d(2026, 10, 31))['lote'].to_list() == ['L1']
