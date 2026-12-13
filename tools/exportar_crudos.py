"""Vuelca valores CRUDOS de los Excel de un mes (como los vería la API de Sheets) para probar
src/core/Extrae.js en Node contra los archivos reales.

  - hoja Banco de cada COMER (A1:S250)  → test/fixtures/<mes>/crudo_banco_<RS>.json
  - hoja TOTAL del reporte oficial (A1:G60) → crudo_oficial.json
  - primeras filas de Editado (COMER) y Hoja1 (ERP) de una empresa → crudo_editado.json / crudo_hoja1.json

Uso: uv run --no-project --with openpyxl python -I tools/exportar_crudos.py <carpeta_mes_drive> <AAAA-MM> <carpeta_fixtures>
"""
import datetime as dt
import glob
import json
import os
import re
import sys

import openpyxl

sys.stdout.reconfigure(encoding="utf-8")
CARPETA, MES, DESTINO = sys.argv[1:4]
OUT = os.path.join(DESTINO, MES)
os.makedirs(OUT, exist_ok=True)


def crudo(v):
    if v is None:
        return ""
    if isinstance(v, (dt.datetime, dt.date)):
        return v.strftime("%d/%m/%Y")
    return v


def volcar(ws, filas, columnas):
    return [[crudo(x) for x in r] for r in ws.iter_rows(min_row=1, max_row=filas, max_col=columnas, values_only=True)]


def guardar(nombre, valores):
    with open(os.path.join(OUT, nombre + ".json"), "w", encoding="utf-8") as fh:
        json.dump(valores, fh, ensure_ascii=False, separators=(",", ":"))
    print(MES, nombre, len(valores))


for f in sorted(glob.glob(os.path.join(CARPETA, "*COMER_*.xlsx"))):
    rs = re.search(r"\d+\.\s*([A-Z]{3})", os.path.basename(f)).group(1)
    wb = openpyxl.load_workbook(f, read_only=True, data_only=True)
    guardar(f"crudo_banco_{rs}", volcar(wb["Banco"], 250, 19))
    if rs == "FRO":
        guardar("crudo_editado", volcar(wb["Editado"], 300, 40))

ofi = next(iter(glob.glob(os.path.join(CARPETA, "Reporte por observaciones*.xlsx"))))
wb = openpyxl.load_workbook(ofi, read_only=True, data_only=True)
hoja = next(n for n in wb.sheetnames if n.upper().startswith("TOTAL") and "FEBRERO" not in n.upper())
guardar("crudo_oficial", volcar(wb[hoja], 60, 7))

erp = next(iter(glob.glob(os.path.join(CARPETA, "*FRO ERP.xlsx"))))
wb = openpyxl.load_workbook(erp, read_only=True, data_only=True)
guardar("crudo_hoja1", volcar(wb["Hoja1"], 3000, 45))
