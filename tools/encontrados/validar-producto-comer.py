"""¿El producto que el sistema le pone a cada pago del COMER es el correcto? (Casas vs Lotes, Flex, OOAM)

Fuentes independientes del texto que usan las reglas:
  · el PLAN de Neodata donde se aplicó (DescripcionPlanPago / DescripcionDocumento): "CASA", "FLEX", plan de lote
  · el ESTATUS del contrato en el catálogo de clientes de Neodata ("Casa", "Casa 1", "… Casa" = contrato de casa)
Las reglas del sistema (src/core/Producto.js, ámbito comer) se replican aquí tal cual para comparar.

  python validar-producto-comer.py <carpeta del mes> <catalogo-clientes.json>
"""
import collections
import glob
import json
import re
import sys

import polars as pl

sys.stdout.reconfigure(encoding="utf-8")
carpeta, catalogo = sys.argv[1], sys.argv[2]

c = json.load(open(catalogo, encoding="utf-8"))
ci = {n: k for k, n in enumerate(c["columnas"])}
estatus = {}
for f in c["filas"]:
    k = str(f[ci["Contrato"]] or f[ci["Vivienda"]] or "").strip().upper()
    if k:
        estatus[k] = str(f[ci["estatus"]] or "")


def regla(rs, obs, banco, texto, contrato):
    """Réplica de las reglas comer de Producto.js (por prioridad)."""
    if rs == "GPH": return "MANTENIMIENTO"
    if obs == "OOAM": return "OOAM"
    if "OOAM" in banco: return "OOAM"
    if "MEMORIAL" in texto or contrato.startswith("MM"): return "MEMORIAL"
    if "FLEX" in texto: return "MADERAS FLEX"
    if re.search(r"\bCASAS?\b", texto) or rs == "MPS": return "CASAS"
    return "LOTES"


def plan(desc_plan, desc_doc):
    t = f"{desc_plan} {desc_doc}".upper()
    if "CASA" in t: return "plan de casa"
    if "FLEX" in t: return "plan Flex"
    return "plan de lote"


tabla = collections.defaultdict(lambda: [0, 0.0])
ooam = collections.defaultdict(lambda: [0, 0.0])
for f in sorted(glob.glob(carpeta + "/*COMER_.xlsx")):
    rs = re.search(r"\d+\.\s*([A-Z]{3})", f.replace("\\", "/").split("/")[-1]).group(1)
    d = pl.read_excel(f, sheet_name="Editado", infer_schema_length=0)
    for r in d.iter_rows(named=True):
        obs = str(r["Obs CI 1"] or "").strip().upper()
        if not obs or obs in ("NO IDENTIFICADO", "POLIZA INVERSA", "CUENTA DE ORDEN"):
            continue
        contrato = str(r["Contrato"] or "").strip().upper()
        texto = " ".join(str(r[x] or "") for x in ("Contrato", "NombreProyecto", "DescripcionDocumento", "DescripcionPlanPago")).upper()
        p = regla(rs, obs, str(r["Banco"] or "").upper(), texto, contrato)
        pl_ = plan(r["DescripcionPlanPago"] or "", r["DescripcionDocumento"] or "")
        est = estatus.get(contrato, "")
        e = "contrato de casa" if re.search(r"\bCASA", est.upper()) else ("sin contrato en catálogo" if not est else "contrato de lote")
        m = float(r["MontoTotalAplicadoDocumento"] or 0)
        x = tabla[(p, pl_, e)]; x[0] += 1; x[1] += m
        if p == "OOAM":
            y = ooam[(obs, pl_, "contrato agua" if "-OAM" in str(r["NombreProyecto"] or "").upper() or "OOAM" in contrato else "contrato de lote/casa")]; y[0] += 1; y[1] += m

print("producto del sistema | plan de Neodata | estatus del contrato | pagos | monto")
for k, (n, m) in sorted(tabla.items(), key=lambda x: (x[0][0], -x[1][1])):
    print(f"  {k[0]:14} | {k[1]:12} | {k[2]:24} | {n:7,} | {m:16,.2f}")
print("\nOOAM del COMER (etiqueta | plan | tipo de contrato):")
for k, (n, m) in sorted(ooam.items(), key=lambda x: -x[1][1]):
    print(f"  {k[0]:6} | {k[1]:12} | {k[2]:22} | {n:6,} | {m:14,.2f}")
