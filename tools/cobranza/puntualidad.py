"""Puntualidad por lote con la FECHA DE DEPÓSITO o la FECHA DE APLICACIÓN (las dos se calculan; la pantalla elige).

Fuente: NeoData «Depósitos por lote» (un renglón por abono aplicado a una mensualidad), que trae el vencimiento de
la mensualidad (FechaPlan), la fecha de depósito (fechadep) y la de aplicación (FechaAplicacion).

Regla (la misma del reporte de cumplimiento de casas, pipi/metricas_edocta.py):
  · una mensualidad cuenta como PAGADA cuando su saldo llega a cero (tolerancia $0.01);
  · su fecha de pago es la del abono que la dejó en cero: con aplicación, su fecha de aplicación; con depósito,
    el depósito más tardío de los abonos que la pagaron (hasta ése, incluido);
  · retraso = fecha de pago − vencimiento (negativo = pagó antes);
  · no cuentan: abonos a capital (no son exigibles), mensualidades en cero y las pagadas por TRASPASO
    (un mismo folio que liquida 12+ mensualidades vencidas hace más de 30 días: es dinero movido de otro contrato);
  · por lote: promedio y máximo de días de las mensualidades PAGADAS que vencieron en la ventana (6 meses al corte);
  · grupo (semáforo del reporte de cumplimiento de pago): round(promedio) ≤ 0 puntual · 1–15 · 16–30 · > 30 días.

Límite conocido: los depósitos bajados empiezan el 1 jun 2026. Una mensualidad de la ventana pagada (adelantada) antes
de esa fecha no aparece; y las que nunca se han pagado tampoco (no hay abono), por eso «meses de adeudo» viene de TI.
"""
import datetime as dt

import polars as pl

TOL = 0.01
TRASPASO_MIN = 12
# Semáforo del reporte de cumplimiento de pago (pipi/cumplimiento_pago.py --partir-15, dic 2026)
PUNTUAL, A15, A30, AMAS, SIN = "Puntual", "1 a 15 días", "16 a 30 días", "Más de 30 días", "Sin mensualidades pagadas"
GRUPOS = [PUNTUAL, A15, A30, AMAS, SIN]
LIM_15, MES_DIAS = 15, 30
COLUMNAS = ["Empresa", "Contrato", "Vivienda", "Descri", "Concepto", "montoplan", "FechaPlan", "FechaAplicacion",
            "FolioDeposito", "fechadep", "capital", "montoord", "abocapital", "montodep"]


def leer_depositos(ruta: str) -> pl.DataFrame:
    """filas.jsonl del Downloader → abonos normalizados, en el orden en que NeoData los aplicó."""
    d = pl.read_ndjson(ruta, schema={c: pl.String for c in COLUMNAS}, ignore_errors=True)
    falta = [c for c in COLUMNAS if d[c].null_count() == d.height]
    if falta:
        raise ValueError(f"Los depósitos de NeoData no traen {falta}: ¿cambió el formato de la descarga?")
    return normalizar(d)


def normalizar(d: pl.DataFrame) -> pl.DataFrame:
    num = lambda c: pl.col(c).cast(pl.Float64, strict=False).fill_null(0)
    fecha = lambda c: pl.col(c).str.slice(0, 10).str.to_date("%Y-%m-%d", strict=False)
    return (d.with_row_index("i").select(
        "i",
        pl.col("Empresa").str.strip_chars().alias("empresa"),
        pl.col("Vivienda").str.strip_chars().str.to_uppercase().alias("lote"),
        pl.col("Contrato").str.strip_chars().alias("contrato"),
        pl.col("Descri").str.strip_chars().str.to_uppercase().alias("plan"),
        pl.col("Concepto").str.strip_chars().alias("doc"),
        num("montoplan").alias("monto_doc"),
        fecha("FechaPlan").alias("venc"), fecha("FechaAplicacion").alias("fapl"), fecha("fechadep").alias("fdep"),
        pl.col("FolioDeposito").str.strip_chars().str.strip_chars_start("0").alias("folio"),
        num("capital").alias("a_cap"), num("montoord").alias("a_int"), num("abocapital").alias("a_abo"),
        num("montodep").alias("monto_dep"))
        .filter(pl.col("lote").is_not_null() & pl.col("doc").is_not_null()))


def familia(plan: pl.Expr) -> pl.Expr:
    return (pl.when(plan.str.contains(r"^(ENGANCHE|ANTICIPO|APARTADO)")).then(pl.lit("ENGANCHE"))
            .when(plan.str.contains(r"^(ABONO|APORTACION)")).then(pl.lit("ABONO"))
            .when(plan.str.contains(r"CREDITO|PLAN DE PAGOS|PLAN DE TRABAJO|^CRED")).then(pl.lit("CREDITO"))
            .when(plan.str.contains(r"^(CONTADO|LIQUIDA|PAGO TOTAL|ULTIMO PAGO|CESION)")).then(pl.lit("CONTADO"))
            .otherwise(pl.lit("OTRO")))


def recibos(a: pl.DataFrame, corte: dt.date) -> pl.DataFrame:
    """Una fila por mensualidad (contrato, doc) con su fecha de pago por depósito y por aplicación."""
    llave = ["contrato", "doc"]
    a = a.sort(*llave, "fapl", "i")
    tarde = ((pl.col("fapl") - pl.col("venc")).dt.total_days() > 30) & pl.col("folio").is_not_null()
    tr = (a.filter(tarde).group_by("contrato", "folio", "fapl").agg(pl.col("doc").n_unique().alias("_n"))
          .filter(pl.col("_n") >= TRASPASO_MIN).select("contrato", "folio", "fapl", pl.lit(True).alias("_traspaso")))
    a = (a.join(tr, on=["contrato", "folio", "fapl"], how="left").sort(*llave, "fapl", "i")
         .with_columns(
             (pl.col("monto_doc").first().over(llave)
              - (pl.col("a_cap") + pl.col("a_int")).cum_sum().over(llave)).alias("saldo_tras"),
             pl.coalesce("fdep", "fapl").cum_max().over(llave).alias("_fdep_acum")))
    cero = pl.col("saldo_tras") <= TOL
    r = a.group_by(llave).agg(
        pl.col("lote").first(), pl.col("empresa").first(), pl.col("plan").first(),
        pl.col("monto_doc").first(), pl.col("venc").first(),
        (pl.col("a_cap") + pl.col("a_int")).sum().alias("pagado"),
        pl.col("_traspaso").fill_null(False).any().alias("traspaso"),
        pl.col("fapl").filter(cero).first().alias("fecha_apl"),
        pl.col("_fdep_acum").filter(cero).first().alias("fecha_dep"),
        pl.col("folio").unique().sort().str.join(", ").alias("folios"),
    )
    return (r.with_columns(familia(pl.col("plan")).alias("familia"), pl.col("plan").str.contains("CASA").alias("casa"),
                           pl.col("fecha_apl").is_not_null().alias("pagada"))
            .with_columns(
                ((pl.col("venc") <= corte) & (pl.col("monto_doc") > TOL) & (pl.col("familia") != "ABONO")
                 & ~pl.col("traspaso")).alias("exigible"),
                (pl.col("fecha_dep") - pl.col("venc")).dt.total_days().alias("dias_dep"),
                (pl.col("fecha_apl") - pl.col("venc")).dt.total_days().alias("dias_apl")))


def inicio_ventana(corte: dt.date, meses: int) -> dt.date:
    m = corte.year * 12 + corte.month - 1 - meses
    dia = min(corte.day, 28)
    return dt.date(m // 12, m % 12 + 1, dia)


def grupo(prom) -> str:
    if prom is None:
        return SIN
    r = int(prom + 0.5) if prom >= 0 else -int(-prom + 0.5)   # redondeo como Excel (0.5 → 1)
    return PUNTUAL if r <= 0 else A15 if r <= LIM_15 else A30 if r <= MES_DIAS else AMAS


def por_lote(r: pl.DataFrame, corte: dt.date, meses: int = 6) -> pl.DataFrame:
    """Promedio, máximo y grupo por lote con cada fecha, sobre las mensualidades pagadas que vencieron en la ventana."""
    ini = inicio_ventana(corte, meses)
    v = r.filter(pl.col("exigible") & pl.col("pagada") & ~pl.col("casa") & (pl.col("venc") > ini))
    g = v.group_by("lote").agg(
        pl.len().alias("n_mens"),
        pl.col("dias_dep").mean().round(1).alias("prom_dep"), pl.col("dias_dep").max().alias("max_dep"),
        pl.col("dias_apl").mean().round(1).alias("prom_apl"), pl.col("dias_apl").max().alias("max_apl"))
    return g.with_columns(pl.col("prom_dep").map_elements(grupo, return_dtype=pl.String).alias("grupo_dep"),
                          pl.col("prom_apl").map_elements(grupo, return_dtype=pl.String).alias("grupo_apl"))


def ficha(r: pl.DataFrame, corte: dt.date, meses: int = 6) -> pl.DataFrame:
    """Mensualidades de la ventana por lote (lo que muestra la ficha), pagadas o no."""
    ini = inicio_ventana(corte, meses)
    return (r.filter(~pl.col("casa") & (pl.col("venc") > ini) & (pl.col("venc") <= corte) & (pl.col("familia") != "ABONO"))
            .sort("lote", "venc", "doc")
            .select("lote", "doc", "venc", "monto_doc", "pagado", "fecha_dep", "fecha_apl", "dias_dep", "dias_apl",
                    "traspaso", "exigible", "pagada", "folios"))
