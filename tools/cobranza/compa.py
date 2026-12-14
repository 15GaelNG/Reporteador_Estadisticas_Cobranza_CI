"""Depósitos del sistema de casas (carpeta del compañero, copia local) y su conciliación contra NeoData.

De sus archivos se usan SOLO datos crudos (su lógica de negocio no se comparte y no se usa):
  pagos-NNN.b64 › cli › {cliente: [[fecha_deposito, _, folio, contrato, monto, _, _, _, plan, mensualidades, _], …]}
  lotes-NN.b64  › {cliente: [[lote, …], …]}   (para ubicar el lote cuando el pago no trae contrato)
Comprobado el 14 dic 2026: la fecha es la de DEPÓSITO (9,392 de 9,392 pagos cruzados por folio + contrato con NeoData).
"""
import glob
import os
import re

import polars as pl

from empaque import desempacar

MONTO_RARO = 1e8
I_FECHA, I_FOLIO, I_CONTRATO, I_MONTO, I_PLAN, I_MENS = 0, 2, 3, 4, 8, 9
llave = lambda s: re.sub(r"[^A-Z0-9]", "", str(s or "").upper())


def leer(carpeta: str) -> pl.DataFrame:
    """Un renglón por depósito: lote, contrato, fecha de depósito, folio, monto, plan, mensualidades que cubre."""
    pagos = sorted(glob.glob(os.path.join(carpeta, "pagos-*.b64")))
    if not pagos:
        raise FileNotFoundError(f"No hay pagos-*.b64 en {carpeta}: corre tools/cobranza/bajar-compa.cjs")
    lotes_cli = {}
    for f in glob.glob(os.path.join(carpeta, "lotes-*.b64")):
        for cli, ls in desempacar(open(f, "rb").read()).items():
            lotes_cli[cli] = [x[0] for x in ls if x and x[0]]
    filas = []
    for f in pagos:
        d = desempacar(open(f, "rb").read())
        for cli, rs in d["cli"].items():
            unico = lotes_cli.get(cli, [])
            unico = unico[0] if len(unico) == 1 else None
            for r in rs:
                if len(r) <= I_MENS:
                    raise ValueError(f"{os.path.basename(f)}: un pago trae {len(r)} datos (se esperaban 11): ¿cambió el formato?")
                filas.append((cli, r[I_CONTRATO] or unico, r[I_CONTRATO] or None, r[I_FECHA], str(r[I_FOLIO] or "").lstrip("0"),
                              float(r[I_MONTO] or 0), r[I_PLAN], r[I_MENS]))
    S = pl.String
    esquema = {"cliente": S, "lote": S, "contrato": S, "fecha_dep": S, "folio": S, "monto": pl.Float64, "plan": S, "mensualidades": S}
    filas = [tuple(None if v is None else (v if k == "monto" else str(v)) for k, v in zip(esquema, f)) for f in filas]
    return (pl.DataFrame(filas, schema=esquema, orient="row")
            .with_columns(pl.col("fecha_dep").str.to_date("%Y-%m-%d", strict=False), pl.col("lote").str.to_uppercase()))


def conciliar(c: pl.DataFrame, abonos: pl.DataFrame, desde, hasta) -> dict:
    """Depósitos de ambos lados en [desde, hasta] por mes: cuántos y cuánto, cuántos cruzan por folio + contrato.
    Mantenimiento (GPH) no está en NeoData «Depósitos por lote»: va aparte."""
    neo = (abonos.filter(pl.col("fdep").is_between(desde, hasta))
           .group_by("folio", "contrato").agg(pl.col("fdep").max(), pl.col("monto_dep").first(), pl.col("lote").first())
           .with_columns(pl.col("contrato").map_elements(llave, return_dtype=pl.String).alias("k")))
    cc = (c.filter(pl.col("fecha_dep").is_between(desde, hasta))
          .with_columns(pl.col("plan").fill_null("").str.contains("MANTEN").alias("mant"),
                        pl.col("contrato").map_elements(llave, return_dtype=pl.String).alias("k")))
    mant = cc.filter(pl.col("mant"))
    cc = cc.filter(~pl.col("mant")).sort("folio", "k", "fecha_dep", "monto").unique(["folio", "k"], keep="first", maintain_order=True)
    j = cc.join(neo, on=["folio", "k"], how="full", coalesce=True, suffix="_neo").sort("folio", "k", nulls_last=True)
    # un depósito de más de $100 M es error de captura (dic 2026: un enganche de $165,990 M en ambos lados): fuera de las sumas
    raro = (pl.col("monto").fill_null(0) > MONTO_RARO) | (pl.col("monto_dep").fill_null(0) > MONTO_RARO)
    raros = j.filter(raro)
    j = j.filter(~raro)
    mes = pl.coalesce("fecha_dep", "fdep").dt.strftime("%Y-%m")
    j = j.with_columns(mes.alias("mes"), pl.col("monto").is_not_null().alias("en_compa"), pl.col("monto_dep").is_not_null().alias("en_neo"),
                       (pl.col("fecha_dep") == pl.col("fdep")).alias("misma_fecha"))
    por_mes = (j.group_by("mes").agg(
        pl.col("en_compa").sum().alias("compa"), pl.col("en_neo").sum().alias("neo"),
        (pl.col("en_compa") & pl.col("en_neo")).sum().alias("cruzan"),
        (pl.col("en_compa") & pl.col("en_neo") & pl.col("misma_fecha")).sum().alias("misma_fecha"),
        pl.col("monto").sum().round(2).alias("monto_compa"), pl.col("monto_dep").sum().round(2).alias("monto_neo"))
        .sort("mes"))
    solo = lambda lado: j.filter(pl.col(lado) & ~pl.col("en_neo" if lado == "en_compa" else "en_compa"))
    ej = lambda df: [[str(r["mes"]), r["folio"], r["lote"] or r.get("lote_neo"), float(r["monto"] or r["monto_dep"] or 0)]
                     for r in df.head(200).iter_rows(named=True)]
    return {
        "desde": str(desde), "hasta": str(hasta),
        "por_mes": [list(r) for r in por_mes.iter_rows()],
        "columnas": por_mes.columns,
        "solo_compa": ej(solo("en_compa")), "solo_neo": ej(solo("en_neo")),
        "montos_raros": [[str(r["fecha_dep"] or r["fdep"]), r["folio"], r["lote"] or r.get("lote_neo"), r["monto"], r["monto_dep"]]
                         for r in raros.iter_rows(named=True)],
        "mantenimiento": {"n": mant.height, "monto": round(float(mant["monto"].sum() or 0), 2)},
    }
