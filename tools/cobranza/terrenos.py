"""Terrenos con 50% o más pagado (posibles clientes de casa): mismo universo y columnas que la entrega en Excel
(pipi/casas_pendientes.py, parte B), más la puntualidad propia con depósito y con aplicación.

Fuentes (rutas en config.json › capas):
  reporte de lotes de NeoData (TI)  capital pagado/pendiente, estatus, cuotas, meses de adeudo, nacimiento, último pago
  Base Maestra CI                   plaza, desarrollo, condominio, tipo de lote, si tiene casa, entrega del lote
  megabase                          fecha de nacimiento (respaldo) y «listo para escriturar» (Predial)
  inventario CRM                    lote urbanizado
  GPH Postventa                     obra en el lote
"""
import datetime as dt

import polars as pl

from puntualidad import SIN

RANGOS = ["50% a 59.9%", "60% a 69.9%", "70% a 79.9%", "80% a 89.9%", "90% a 99.9%", "100% (liquidado)"]
EST_OK = ["VENTA", "LIQUIDADO", "JURÍDICO", "REESTRUCTURA"]
PLAZA = {"QUERETARO": "Querétaro", "YUCATAN": "Mérida (Yucatán)", "QUINTANA ROO": "Cancún (Quintana Roo)", "GUANAJUATO": "Guanajuato",
         "JALISCO": "Jalisco", "SAN LUIS POTOSI": "San Luis Potosí", "PUEBLA": "Puebla", "NUEVO LEON": "Nuevo León",
         "AGUASCALIENTES": "Aguascalientes", "POR VALIDAR": "Por validar"}
OBRA = {"BALDIO": "Baldío", "EN CONSTRUCCIÓN": "En construcción", "PERMISO HABITABILIDAD": "Permiso de habitabilidad"}
# columnas del reporte de TI que se usan (se valida que existan antes de calcular)
TI_COLS = ["NOMBRE", "EMPRESA", "LOTE", "ESTATUS", "CAPITAL PAGADO", "CAPITAL PENDIENTE", "CUOTAS PAGADAS", "MESES ADEUDO",
           "FECHA NACIMIENTO", "FECHA ULTIMO PAGO"]


def num(c):
    return pl.col(c).cast(pl.String).str.strip_chars().replace("", None).cast(pl.Float64, strict=False)


def rango(p: float) -> str:
    if p >= 0.9999:
        return RANGOS[-1]
    return RANGOS[min(4, int(p * 10) - 5)]


def edad(fn, ref: dt.date):
    if not fn:
        return None
    return ref.year - fn.year - ((ref.month, ref.day) < (fn.month, fn.day))


def leer_ti(ruta: str) -> pl.DataFrame:
    t = pl.read_parquet(ruta) if ruta.endswith(".parquet") else pl.read_excel(ruta, engine="calamine", infer_schema_length=0)
    falta = [c for c in TI_COLS if c not in t.columns]
    if falta:
        raise ValueError(f"El reporte de lotes de TI no trae {falta}: ¿cambió el formato?")
    t = t.with_columns(pl.col("ESTATUS").str.to_uppercase().str.replace("DONACION", "DONACIÓN"),
                       num("CAPITAL PAGADO").alias("t_pag"), num("CAPITAL PENDIENTE").alias("t_pend"))
    t = t.unique(["LOTE", "ESTATUS", "t_pag", "t_pend"], keep="first", maintain_order=True)   # MULTI y MUL repiten contratos
    fn = pl.col("FECHA NACIMIENTO").cast(pl.String).str.slice(0, 10).str.to_date(strict=False)
    fu = pl.col("FECHA ULTIMO PAGO").cast(pl.String).str.slice(0, 10).str.to_date(strict=False)
    prom = [c for c in t.columns if "PROM" in c and "RETR" in c]
    mx = [c for c in t.columns if c.startswith("MAX") and "RETR" in c]
    extra = ([num(prom[0]).max().alias("t_prom")] if prom else []) + ([num(mx[0]).max().alias("t_max")] if mx else [])
    return t.group_by("LOTE", maintain_order=True).agg(
        pl.col("ESTATUS").unique(maintain_order=True).str.join(" / ").alias("t_est"),
        pl.col("ESTATUS").str.contains("CASA").any().alias("t_casa"),
        pl.col("NOMBRE").first().alias("t_nombre"), pl.col("EMPRESA").unique(maintain_order=True).str.join(" / ").alias("t_emp"),
        pl.col("t_pag").sum(), pl.col("t_pend").sum(),
        num("CUOTAS PAGADAS").max().alias("t_cuotas_pag"), num("MESES ADEUDO").max().alias("t_meses_adeudo"),
        fn.max().alias("t_fn"), fu.max().alias("t_fult"), *extra)


def leer_capas(c: dict) -> pl.DataFrame:
    bm = pl.read_parquet(c["base_maestra"])
    ent = [x for x in bm.columns if x.startswith("ENTREGADO")][0]
    bm = bm.rename({ent: "ENTREGADO"})
    es_casa = pl.col("ESTATUS COBRANZA").str.contains("CASA") | pl.col("ESTATUS COMERCIAL NEODATA").str.contains("Casa")
    bm = bm.with_columns(es_casa.any().over("LOTE CLAVE COMPLETA").alias("es_casa")).sort(pl.col("EMPRESA") == "MPS", maintain_order=True)
    no_vacio = lambda x: pl.col(x).filter(pl.col(x).str.strip_chars() != "").first()
    g = bm.group_by("LOTE CLAVE COMPLETA", maintain_order=True).agg(
        pl.col("es_casa").first(),
        *[no_vacio(x).alias(x) for x in ["DESARROLLO CLAVE", "DESARROLLO NOMBRE", "CONDOMINIO NOMBRE", "ESTADO", "TIPO", "ENTREGADO"]],
    ).rename({"LOTE CLAVE COMPLETA": "LOTE"})
    mb = pl.read_parquet(c["megabase"]).select("LOTE", pl.col("FECHA DE NACIMIENTO").alias("fn"), pl.col("LISTO PARA ESCRITURAR").alias("lpe"))
    inv = (pl.read_parquet(c["inventario_crm"]).filter(~pl.col("hoja").str.starts_with("CMF"))
           .group_by("lote").agg(pl.col("urb_crm").first()).rename({"lote": "LOTE"}))
    pv = pl.read_parquet(c["postventa"]).select("LOTE", "desc_cons")
    d = g.join(mb, on="LOTE", how="left").join(inv, on="LOTE", how="left").join(pv, on="LOTE", how="left")
    return d.filter(~pl.col("DESARROLLO CLAVE").fill_null("").str.starts_with("CMF"))   # CMF* = Flex: lotes virtuales


def universo(capas: pl.DataFrame, ti: pl.DataFrame) -> pl.DataFrame:
    """Terrenos habitacionales sin contrato de casa, con estatus Venta/Liquidado/Jurídico/Reestructura y capital en NeoData."""
    base = capas.join(ti, on="LOTE", how="inner")
    u = base.filter(~pl.col("es_casa") & ~pl.col("t_casa") & (pl.col("TIPO") != "COMERCIAL")
                    & pl.col("t_est").is_in(EST_OK) & (pl.col("t_pag") + pl.col("t_pend") > 0))
    return u.with_columns((pl.col("t_pag") / (pl.col("t_pag") + pl.col("t_pend"))).alias("pct"))


def referencia(u: pl.DataFrame) -> list:
    """Todos los terrenos del universo (también < 50%), de 10 en 10: [rango, lotes, precio, saldo]."""
    k = pl.when(pl.col("pct") >= 0.9999).then(10).otherwise((pl.col("pct") * 10).floor().clip(0, 9)).cast(pl.Int64)
    g = (u.with_columns(k.alias("k")).group_by("k")
         .agg(pl.len().alias("n"), (pl.col("t_pag") + pl.col("t_pend")).sum().alias("p"), pl.col("t_pend").sum().alias("s")).sort("k"))
    nom = lambda k: "100% (liquidado)" if k == 10 else f"{k * 10}% a {k * 10 + 9}.9%"
    return [[nom(k), n, round(p, 2), round(s, 2)] for k, n, p, s in g.iter_rows()]


def tabla(u: pl.DataFrame, punt: pl.DataFrame, corte_ti: dt.date) -> list[dict]:
    """Una fila por terreno con 50%+ pagado (columnas del Excel + puntualidad con las dos fechas)."""
    hoy = u.filter(pl.col("pct") >= 0.5)
    otros = hoy.filter(pl.col("t_nombre").is_not_null()).group_by("t_nombre").len()
    hoy = (hoy.join(otros, on="t_nombre", how="left").join(punt.rename({"lote": "LOTE"}), on="LOTE", how="left")
           .sort("ESTADO", "DESARROLLO CLAVE", "LOTE"))
    filas = []
    for r in hoy.iter_rows(named=True):
        fn = r["t_fn"] or r["fn"]
        if isinstance(fn, str):
            try:
                fn = dt.date.fromisoformat(fn[:10])
            except ValueError:
                fn = None
        lpe = r["lpe"]
        filas.append({
            "plaza": PLAZA.get(r["ESTADO"], r["ESTADO"]), "desarrollo": r["DESARROLLO NOMBRE"], "condominio": r["CONDOMINIO NOMBRE"],
            "lote": r["LOTE"], "cliente": r["t_nombre"], "empresa": r["t_emp"],
            "nacimiento": fn.isoformat() if fn else None, "edad": edad(fn, corte_ti),
            "estatus": (r["t_est"] or "").capitalize().replace("Juridico", "Jurídico"),
            "precio": round(r["t_pag"] + r["t_pend"], 2), "pagado": round(r["t_pag"], 2), "saldo": round(r["t_pend"], 2),
            "pct": round(r["pct"], 4), "rango": rango(r["pct"]),
            "mens_pagadas": r["t_cuotas_pag"], "meses_adeudo": r["t_meses_adeudo"],
            "ultimo_pago": r["t_fult"].isoformat() if r["t_fult"] else None,
            "entregado": r["ENTREGADO"], "obra": OBRA.get(r["desc_cons"], r["desc_cons"]), "urbanizado": r["urb_crm"],
            "escriturar": "SÍ" if str(lpe).strip().upper() in ("SI", "SÍ") else lpe,
            "otros_lotes": (r["len"] or 1) - 1,
            "n_mens": r["n_mens"] or 0, "prom_dep": r["prom_dep"], "max_dep": r["max_dep"], "grupo_dep": r["grupo_dep"] or SIN,
            "prom_apl": r["prom_apl"], "max_apl": r["max_apl"], "grupo_apl": r["grupo_apl"] or SIN,
            "ti_prom": r.get("t_prom"), "ti_max": r.get("t_max"),
        })
    return filas
