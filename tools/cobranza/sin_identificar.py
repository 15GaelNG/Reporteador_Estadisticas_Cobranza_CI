"""Cobranza › Sin identificar: empaca las propuestas de a quién aplicar cada pago no aplicado / no especificado.

Entrada: propuestas-unidas-AAAA-MM.csv (tools/encontrados/unir-propuestas.py: motor de Lotes/Casas + motor de
Memorial/OOAM + traspasos + revisión a mano), una por mes, en la carpeta config["propuestas"].
Agrega el nombre del cliente del lote propuesto desde el reporte de lotes de TI (el mismo de Terrenos).
Salida: COB_SINID.b64 en config["salida"] (JSON por columnas → gzip → base64; mismo empaque que Terrenos).

  uv run --no-project --with polars --with fastexcel python -I tools/cobranza/sin_identificar.py
"""
import glob
import json
import os
import re
import sys

import polars as pl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from empaque import empacar  # noqa: E402
from terrenos import leer_ti  # noqa: E402

ESQUEMA = 1
# columnas que viajan a la página (en este orden); las demás del CSV se quedan fuera
# columnas de Hoja1 del ERP que se muestran tal cual (antes de la propuesta)
ERP_COLS = {"Fecha": "erp_fecha", "TipoPoliza": "erp_tipo", "NumPoliza": "erp_num", "Cta. Banco": "erp_cta_banco", "Cuenta": "erp_cuenta",
            "Proyecto": "erp_proyecto", "DescripcionPoliza": "erp_desc", "Folio": "erp_folio", "Referencia": "erp_referencia", "Cargo": "erp_cargo"}
COLS = list(ERP_COLS.values()) + ["mes", "empresa", "poliza", "fecha_banco", "monto", "etiqueta_erp", "motor", "producto", "concepto",
        "lote_propuesto", "id_venta", "cliente", "fuentes_lote", "acuerdo_lote", "confianza", "regla", "traspaso",
        "ya_en_neodata", "fecha_aplicacion", "subconcepto", "vencimiento", "evidencia"]


def llave_lote(lote) -> str:
    """Misma llave que tools/job/evidencia-erp.cjs (llaveLote): desarrollo | 3 letras del condominio | número."""
    m = re.match(r"^([A-Z0-9]+)-([A-ZÑ]+?)[A-Z]?-0*(\d+)", re.sub(r"\s+", "-", str(lote or "").upper()))
    return f"{m.group(1)}|{m.group(2)[:3]}|{m.group(3)}" if m else ""


def leer_erp(carpeta: str) -> dict:
    """Renglones de Hoja1 de los ERP de un mes, por llave empresa|póliza|centavos (la misma de ProductoErp.llave)."""
    out = {}
    for ruta in sorted(glob.glob(os.path.join(carpeta, "*ERP*.xlsx"))):
        m = re.search(r"([A-Z]{3}) ERP", os.path.basename(ruta))
        if not m:
            continue
        h = pl.read_excel(ruta, sheet_name="Hoja1", infer_schema_length=0)
        h = h.rename({c: "Descripción" for c in h.columns if c.startswith("Descripci") and len(c) <= 12})
        falta = [c for c in ERP_COLS if c not in h.columns]
        if falta:
            raise ValueError(f"{os.path.basename(ruta)}: Hoja1 no trae {falta}")
        for r in h.iter_rows(named=True):
            try:
                cent = round(float(r["Cargo"] or 0) * 100)
            except ValueError:
                continue
            k = f"{m.group(1)}|{re.sub(r'\D', '', str(r['NumPoliza'] or ''))}|{cent}"
            out.setdefault(k, {v: (str(r[c]).strip() if r[c] is not None else "") for c, v in ERP_COLS.items()})
    return out


def main():
    raiz = os.path.dirname(os.path.abspath(__file__))
    conf = json.load(open(os.path.join(raiz, "config.json"), encoding="utf-8"))
    carpeta = conf.get("propuestas")
    if not carpeta or not os.path.isdir(carpeta):
        sys.exit('Falta "propuestas" en tools/cobranza/config.json (carpeta con propuestas-unidas-AAAA-MM.csv)')
    archivos = sorted(glob.glob(os.path.join(carpeta, "propuestas-unidas-????-??.csv")))
    if not archivos:
        sys.exit("No hay propuestas-unidas-AAAA-MM.csv en " + carpeta + ": corre tools/encontrados/unir-propuestas.py")

    partes = []
    for a in archivos:
        mes = re.search(r"(\d{4}-\d{2})\.csv$", a).group(1)
        partes.append(pl.read_csv(a, infer_schema_length=0).with_columns(pl.lit(mes).alias("mes")))
    t = pl.concat(partes, how="diagonal")

    # renglón de Hoja1 tal cual, por llave empresa|póliza|centavos
    erp, sin_erp = {}, 0
    for mes in t["mes"].unique().to_list():
        d = (conf.get("erp") or {}).get(mes)
        if not d or not os.path.isdir(d):
            sys.exit(f'Falta la carpeta del ERP de {mes} en tools/cobranza/config.json › "erp"')
        for k, x in leer_erp(d).items():
            erp[mes + "|" + k] = x
    # respaldo por empresa+póliza cuando el monto no empata por redondeo (p. ej. .285); solo si la póliza es única
    por_pol = {}
    for k, x in erp.items():
        kp = k.rsplit("|", 1)[0]
        por_pol[kp] = None if kp in por_pol else x

    def renglon(r):
        kp = f"{r['mes']}|{r['empresa']}|{re.sub(r'\D', '', str(r['poliza']))}"
        return erp.get(kp + f"|{round(float(r['monto']) * 100)}") or por_pol.get(kp)
    filas = []
    for r in t.iter_rows(named=True):
        x = renglon(r)
        if x is None:
            sin_erp += 1
            x = {v: "" for v in ERP_COLS.values()}
        filas.append({**r, **x})
    t = pl.DataFrame(filas, schema={**{c: pl.Utf8 for c in t.columns}, **{v: pl.Utf8 for v in ERP_COLS.values()}})
    if sin_erp:
        print(f"ojo: {sin_erp} propuestas sin su renglón de Hoja1")

    # cliente del lote propuesto (Lotes/Casas/OOAM); Memorial se identifica por su venta, no por lote de NeoData
    ti = leer_ti(conf["capas"]["reporte_ti"]).select("LOTE", "t_nombre")
    nombres = {}
    for lote, nombre in ti.iter_rows():
        k = llave_lote(lote)
        if k and nombre and k not in nombres:
            nombres[k] = str(nombre).strip()
    t = t.with_columns(pl.col("lote_propuesto").map_elements(lambda x: nombres.get(llave_lote(x), ""), return_dtype=pl.Utf8).alias("cliente"))
    t = t.with_columns(pl.when(pl.col("motor") == "memorial").then(pl.lit("")).otherwise(pl.col("cliente")).alias("cliente"))

    num = pl.col("monto").cast(pl.Float64)
    t = t.with_columns(num.alias("monto")).sort("mes", "empresa", "poliza")
    for c in COLS:
        if c not in t.columns:
            t = t.with_columns(pl.lit(None, pl.Utf8).alias(c))
    meses = sorted(t["mes"].unique().to_list())
    resumen = {m: {"pagos": int(t.filter(pl.col("mes") == m).height), "monto": round(float(t.filter(pl.col("mes") == m)["monto"].sum()), 2)} for m in meses}
    datos = {c: t[c].to_list() for c in COLS}
    obj = {"esquema": ESQUEMA, "meta": {"meses": meses, "resumen": resumen,
                                        "fuentes": "ERP (Hoja1) · libros de bancos de Admon · NeoData (depósitos y catálogo) · CRM Casas · GPH Memorial · reporte de lotes de TI"},
           "cols": COLS, "datos": datos}
    destino = os.path.join(conf["salida"], "COB_SINID.b64")
    txt = empacar(obj)
    with open(destino, "w", encoding="ascii") as f:
        f.write(txt)
    con_cliente = t.filter(pl.col("cliente") != "").height
    print(f"renglones ERP ligados: {t.height - sin_erp} de {t.height}")
    print(f"COB_SINID.b64: {t.height} pagos en {meses} · {len(txt) / 1024:,.0f} KB · con cliente {con_cliente} · {resumen}")


if __name__ == "__main__":
    main()
