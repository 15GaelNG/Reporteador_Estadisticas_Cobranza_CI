"""Exporta un mes ya trabajado a las tablas PLATA (JSON) que usan las pruebas y la vista previa.

Es el mismo formato que produce la ingesta en Apps Script (docs/esquema.md), así que las
pruebas validan el núcleo con datos reales sin tocar Google. No exporta nombres de clientes.

Uso (con uv):
  uv run --no-project --with pandas --with openpyxl python -I tools/exportar_fixtures.py \
      <carpeta_pickles_mes> <banco.pkl> <reporte_oficial.xlsx> <salida_prototipo.xlsx> <AAAA-MM> <carpeta_fixtures>

  carpeta_pickles_mes  pickles de COMER (Editado) y ERP (Hoja1) del mes
  banco.pkl            salida de extrae_banco.py (hoja Banco de cada COMER)
  reporte_oficial      "Reporte por observaciones <mes>.xlsx" (para validar)
  salida_prototipo     "<Mes> 2026 - ingresos por producto.xlsx" (resultado esperado por producto)
"""
import datetime as dt
import glob
import json
import math
import os
import pickle
import re
import sys

import openpyxl
import pandas as pd

sys.stdout.reconfigure(encoding="utf-8")
PKL, BANCO, OFICIAL, PROTO, MES, DESTINO = sys.argv[1:7]
OUT = os.path.join(DESTINO, MES)
os.makedirs(OUT, exist_ok=True)


def limpio(v):
    if v is None:
        return None
    if isinstance(v, float):
        return None if math.isnan(v) else round(v, 6)
    if isinstance(v, (pd.Timestamp, dt.datetime, dt.date)):
        return pd.Timestamp(v).strftime("%Y-%m-%d")
    if hasattr(v, "item"):
        return limpio(v.item())
    return v


def guardar(nombre, cols, filas):
    filas = [[limpio(x) for x in f] for f in filas]
    with open(os.path.join(OUT, nombre + ".json"), "w", encoding="utf-8") as fh:
        json.dump({"cols": cols, "rows": filas}, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{MES} {nombre:13s} {len(filas):>7} filas")


# ---------------------------------------------------------------- comer (hoja Editado)
COMER = {"Folio": "folio", "Contrato": "contrato", "Banco": "banco", "CuentaBanco": "cuenta_banco",
         "NombreProyecto": "nombre_proyecto", "DescripcionDocumento": "desc_documento",
         "DescripcionPlanPago": "desc_plan", "Obs CI 1": "obs_ci1", "FechaAplicacion": "fecha_aplicacion",
         "MontoPagoMoratorio": "moratorio", "MontoPagoCapital": "capital", "MontoPagoIvaDocumento": "iva",
         "MontoPagoInteres": "interes", "MontoTotalAplicadoDocumento": "total"}
filas = []
for f in sorted(glob.glob(os.path.join(PKL, "*COMER___Editado.pkl"))):
    rs = re.search(r"\d+\.\s*([A-Z]{3})", os.path.basename(f)).group(1)
    d = pd.read_pickle(f)
    for r in d[list(COMER)].itertuples(index=False):
        filas.append([rs] + list(r))
guardar("comer", ["rs"] + list(COMER.values()), filas)

# ---------------------------------------------------------------- hoja1 (cruce ERP vs Comer, sin las OK)
filas = []
for f in sorted(glob.glob(os.path.join(PKL, "*ERP__Hoja1.pkl"))):
    rs = re.search(r"\d+\.-\s*([A-Z]{3})", os.path.basename(f)).group(1)
    h = pd.read_pickle(f)
    col = next(c for c in h.columns if re.fullmatch(r"descripci.n", str(c).strip(), re.I))
    h = h[h[col].astype(str).str.strip() != "OK"]
    for r in h[["Cta. Banco", "TipoPoliza", "NumPoliza", "Fecha", "Proyecto", "DescripcionPoliza", col, "Cargo", "Folio"]].itertuples(index=False):
        r = list(r)
        r[6] = str(r[6]).strip()
        filas.append([rs] + r)
guardar("hoja1", ["rs", "cuenta", "tipo", "num_poliza", "fecha", "proyecto", "desc_poliza", "etiqueta", "cargo", "folio"], filas)

# ---------------------------------------------------------------- hoja Banco: cuentas, cruce y resumen por empresa
B = pickle.load(open(BANCO, "rb"))
cuentas, cruce, resumen = [], [], []
ETIQ = {"IC": "ic", "CONTA (+)": "conta_mas", "CONTA (-)": "conta_menos", "INVERSAS (-)": "inversas", "T INTERNOS (-)": "t_internos"}
num = lambda v: float(v) if isinstance(v, (int, float)) else 0.0
for rs, b in B.items():
    for c in b["cuentas"]:
        cuentas.append([rs, str(c["BANCO"]).strip(), num(c.get("$")), num(c.get("PÓLIZA IC")), num(c.get("TOTAL")), num(c.get("DIFERENCIA"))])
    for x in b["cruce"]:
        cruce.append([rs, x["cuenta"], x["nombre"], num(x["excedente"])])
    valores = list(b["total"].values())
    fila = {"rs": rs, "banco": num(b["total"].get("$"))}
    for i, etiqueta in enumerate(b["etiquetas"] or []):
        if isinstance(etiqueta, str) and etiqueta.strip() in ETIQ and i < len(valores):
            fila[ETIQ[etiqueta.strip()]] = num(valores[i])
    resumen.append([fila.get(k, 0.0) if k != "rs" else rs for k in ["rs", "banco", "ic", "conta_mas", "conta_menos", "inversas", "t_internos"]])
guardar("bancoCuentas", ["rs", "cuenta", "banco", "ic", "total", "diferencia"], cuentas)
guardar("bancoCruce", ["rs", "cuenta", "nombre", "excedente"], cruce)
guardar("bancoResumen", ["rs", "banco", "ic", "conta_mas", "conta_menos", "inversas", "t_internos"], resumen)

# ---------------------------------------------------------------- oficial (hoja TOTAL <MES>, columna G)
wb = openpyxl.load_workbook(OFICIAL, data_only=True, read_only=True)
hoja = next(n for n in wb.sheetnames if n.upper().startswith("TOTAL") and "FEBRERO" not in n.upper())
oficial, seccion = {}, "COBRANZA"
for row in wb[hoja].iter_rows(min_row=1, max_row=60, max_col=7, values_only=True):
    a, b, g = row[0], row[1], row[6]
    if isinstance(a, str) and a.strip() in ("ERP", "GPH", "($ - )"):
        seccion = a.strip()
    if isinstance(b, str) and isinstance(g, (int, float)) and b.strip() and b.strip() != "TOTAL":
        nombre = re.sub(r"^GPH\s+", "", b.strip()).upper()
        nombre = {"MODIFICACION DE PAGOS": "MODIFICACIÓN DE PAGOS", "CESION DE DERECHOS": "CESIÓN DE DERECHOS"}.get(nombre, nombre)
        if seccion == "ERP" and nombre == "OOAM":
            nombre = "OOAM2"
        oficial[nombre] = oficial.get(nombre, 0.0) + float(g)
guardar("oficial", ["renglon", "monto"], [[k, round(v, 2)] for k, v in oficial.items()])

# ---------------------------------------------------------------- esperado por producto (prototipo validado)
t = pd.read_excel(PROTO, sheet_name="24 RENGLONES x PRODUCTO", index_col=0)
t = t[t.index.astype(str).str.match(r"^\d+\. ")]
filas = []
for idx, r in t.iterrows():
    n, renglon = str(idx).split(". ", 1)
    if int(n) in (18, 19, 20, 22, 23, 24):
        continue  # en el prototipo iban con el total oficial, sin producto ni razón social
    for prod, v in r.items():
        if prod.startswith("TOTAL") or prod == "DIFERENCIA" or prod.startswith("POR CLASIFICAR") or abs(v) < 0.005:
            continue
        filas.append([int(n), renglon, "MANTENIMIENTO" if prod.startswith("MANTENIMIENTO") else prod, round(float(v), 2)])
guardar("esperado", ["n", "renglon", "producto", "monto"], filas)
