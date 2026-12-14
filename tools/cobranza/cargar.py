"""Cobranza · arma los artefactos de la sección Cobranza (terrenos con 50%+ pagado y su puntualidad).

  uv run --no-project --with polars --with fastexcel python -I tools/cobranza/cargar.py

Lee config.json (junto a este archivo; no va al repo) y deja en config.salida:
  COB_INDICE.b64     tabla de terrenos por columnas + referencia de toda la cartera + metadatos
  COB_LOTE-NN.b64    por lote: mensualidades de la ventana (con las dos fechas) e historial de depósitos
  COB_DIF.b64        conciliación sistema de casas ↔ NeoData
La subida a Drive la hace tools/cobranza/cargar.cjs (con el mismo candado de escritura que el job de Ingresos).
"""
import datetime as dt
import glob
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import compa  # noqa: E402
import puntualidad as P  # noqa: E402
import terrenos as T  # noqa: E402
from empaque import empacar, pedazo  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))
PEDAZOS = 64
ESQUEMA = 1
VENTANA_MESES = 6


def log(*x):
    print(time.strftime("%H:%M:%S"), *x, flush=True)


def ultimo_depositos(carpeta: str) -> tuple[str, dt.date]:
    """La descarga más reciente de «Depósitos por lote» (carpetas AAAA-MM-DD con filas.jsonl)."""
    cands = sorted(d for d in glob.glob(os.path.join(carpeta, "????-??-??")) if os.path.exists(os.path.join(d, "filas.jsonl")))
    if not cands:
        raise FileNotFoundError(f"No hay descargas de depósitos en {carpeta}")
    d = cands[-1]
    return os.path.join(d, "filas.jsonl"), dt.date.fromisoformat(os.path.basename(d))


def fecha(v):
    return v.isoformat() if v else None


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    conf = json.load(open(os.path.join(AQUI, "config.json"), encoding="utf-8"))
    salida = conf["salida"]
    os.makedirs(salida, exist_ok=True)

    ruta_dep, corte = ultimo_depositos(conf["neo_depositos"])
    log("NeoData depósitos:", ruta_dep, "· corte", corte)
    abonos = P.leer_depositos(ruta_dep)
    rec = P.recibos(abonos, corte)
    punt = P.por_lote(rec, corte, VENTANA_MESES)
    log(f"puntualidad: {abonos.height:,} abonos · {rec.height:,} mensualidades · {punt.height:,} lotes")

    capas = T.leer_capas(conf["capas"])
    ti = T.leer_ti(conf["capas"]["reporte_ti"])
    corte_ti = dt.date.fromisoformat(conf["capas"]["reporte_ti_corte"])
    u = T.universo(capas, ti)
    filas = T.tabla(u, punt, corte_ti)
    log(f"terrenos: {u.height:,} en el universo · {len(filas):,} con 50% o más")

    c = compa.leer(conf["compa"]["local"])
    meta_compa = json.load(open(os.path.join(conf["compa"]["local"], "META.json"), encoding="utf-8"))
    desde = abonos["fdep"].drop_nulls().min()
    dif = compa.conciliar(c, abonos, desde, corte)
    log(f"sistema de casas: {c.height:,} depósitos · conciliación {desde} a {corte}")

    # ── índice (por columnas: menos peso y el navegador filtra más rápido) ──
    cols = list(filas[0].keys()) if filas else []
    indice = {
        "esquema": ESQUEMA,
        "meta": {
            "corte_neodata": corte.isoformat(), "corte_ti": corte_ti.isoformat(), "corte_compa": meta_compa.get("modificado"),
            "ventana_meses": VENTANA_MESES, "ventana_desde": P.inicio_ventana(corte, VENTANA_MESES).isoformat(),
            "pedazos": PEDAZOS, "grupos": P.GRUPOS, "rangos": T.RANGOS,
            "universo": u.height,
        },
        "cols": cols,
        "datos": {k: [f[k] for f in filas] for k in cols},
        "referencia": T.referencia(u),
    }

    # ── fichas por lote, en pedazos crc32(lote) % N ──
    lotes = {f["lote"] for f in filas}
    fic = P.ficha(rec, corte, VENTANA_MESES).filter(pl.col("lote").is_in(list(lotes)))
    hist = c.filter(pl.col("lote").is_in(list(lotes))).sort("lote", "fecha_dep", descending=[False, True])
    peds = [dict() for _ in range(PEDAZOS)]
    for lote, g in fic.group_by("lote"):
        lote = lote[0]
        peds[pedazo(lote, PEDAZOS)].setdefault(lote, {})["m"] = [
            [r["doc"], fecha(r["venc"]), r["monto_doc"], round(r["pagado"], 2), fecha(r["fecha_dep"]), fecha(r["fecha_apl"]),
             r["dias_dep"], r["dias_apl"], r["traspaso"], r["exigible"], r["pagada"], r["folios"]] for r in g.sort("venc", "doc").iter_rows(named=True)]
    for lote, g in hist.group_by("lote"):
        lote = lote[0]
        peds[pedazo(lote, PEDAZOS)].setdefault(lote, {})["d"] = [
            [fecha(r["fecha_dep"]), r["folio"], r["monto"], r["plan"], r["mensualidades"]] for r in g.iter_rows(named=True)]

    escritos = {}
    def escribir(nombre, obj):
        txt = empacar(obj)
        open(os.path.join(salida, nombre), "w", encoding="ascii", newline="").write(txt)
        escritos[nombre] = len(txt)
    escribir("COB_INDICE.b64", indice)
    for i, p in enumerate(peds):
        escribir(f"COB_LOTE-{i:02d}.b64", {"cols_m": ["doc", "venc", "monto", "pagado", "fecha_dep", "fecha_apl", "dias_dep", "dias_apl",
                                                       "traspaso", "exigible", "pagada", "folios"],
                                            "cols_d": ["fecha_dep", "folio", "monto", "plan", "mensualidades"], "lotes": p})
    escribir("COB_DIF.b64", dif)
    for n in os.listdir(salida):   # pedazos de una corrida con otro N
        if n.startswith("COB_") and n not in escritos:
            os.remove(os.path.join(salida, n))
    total = sum(escritos.values())
    log(f"listo: {len(escritos)} archivos · {total / 1e6:.1f} MB · índice {escritos['COB_INDICE.b64'] / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
