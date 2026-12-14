"""Reglas de puntualidad con datos inventados:  uv run --no-project --with polars --with pytest python -I -m pytest tools/cobranza"""
import datetime as dt
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import puntualidad as P  # noqa: E402
from empaque import desempacar, empacar, pedazo  # noqa: E402

CORTE = dt.date(2026, 12, 13)


def abonos(filas):
    """filas: (contrato, doc, plan, monto_doc, venc, fapl, fdep, folio, capital, interes)."""
    cols = ["Contrato", "Concepto", "Descri", "montoplan", "FechaPlan", "FechaAplicacion", "fechadep", "FolioDeposito", "capital", "montoord"]
    d = pl.DataFrame([dict(zip(cols, map(lambda x: None if x is None else str(x), f))) for f in filas])
    d = d.with_columns(pl.col("Contrato").alias("Vivienda"), pl.lit("XX").alias("Empresa"), pl.lit("0").alias("abocapital"), pl.lit("0").alias("montodep"))
    return P.normalizar(d)


def test_pago_en_dos_abonos_usa_el_deposito_mas_tardio():
    a = abonos([
        ("L1", "PLAN 1-10", "PLAN DE CREDITO 1", 1000, "2026-10-05", "2026-10-03", "2026-10-01", "1", 500, 0),
        ("L1", "PLAN 1-10", "PLAN DE CREDITO 1", 1000, "2026-10-05", "2026-10-20", "2026-10-09", "2", 500, 0),
    ])
    r = P.recibos(a, CORTE).row(0, named=True)
    assert r["fecha_dep"] == dt.date(2026, 10, 9) and r["dias_dep"] == 4
    assert r["fecha_apl"] == dt.date(2026, 10, 20) and r["dias_apl"] == 15


def test_switch_cambia_el_grupo():
    a = abonos([("L1", "PLAN 2-10", "PLAN DE CREDITO 1", 1000, "2026-11-05", "2026-11-12", "2026-11-04", "3", 1000, 0)])
    g = P.por_lote(P.recibos(a, CORTE), CORTE).row(0, named=True)
    assert g["grupo_dep"] == P.PUNTUAL and g["grupo_apl"] == P.A15


def test_sin_saldo_en_cero_no_cuenta_como_pagada():
    a = abonos([("L1", "PLAN 3-10", "PLAN DE CREDITO 1", 1000, "2026-11-05", "2026-11-06", "2026-11-06", "4", 400, 0)])
    r = P.recibos(a, CORTE).row(0, named=True)
    assert not r["pagada"] and r["fecha_dep"] is None
    assert P.por_lote(P.recibos(a, CORTE), CORTE).height == 0


def test_traspaso_y_ventana_fuera():
    filas = [("L2", f"PLAN {i}-30", "PLAN DE CREDITO 1", 100, f"2026-{(i % 4) + 1:02d}-05", "2026-09-30", "2026-09-30", "9", 100, 0) for i in range(12)]
    filas.append(("L2", "PLAN 13-30", "PLAN DE CREDITO 1", 100, "2026-05-05", "2026-05-01", "2026-05-01", "8", 100, 0))   # antes de la ventana
    r = P.recibos(abonos(filas), CORTE)
    assert r.filter(pl.col("traspaso")).height == 12
    assert P.por_lote(r, CORTE).height == 0


def test_grupo_redondea_como_excel():
    assert P.grupo(0.4) == P.PUNTUAL and P.grupo(0.5) == P.A15 and P.grupo(15.4) == P.A15 and P.grupo(15.5) == P.A30
    assert P.grupo(30.4) == P.A30 and P.grupo(30.5) == P.AMAS
    assert P.grupo(-3) == P.PUNTUAL and P.grupo(None) == P.SIN


def test_empaque_ida_y_vuelta_y_pedazo_estable():
    obj = {"a": [1, "ñ", None]}
    assert desempacar(empacar(obj)) == obj and empacar(obj) == empacar(obj)
    assert pedazo("XXXQRO-PRUE-001", 64) == pedazo("XXXQRO-PRUE-001", 64) < 64
