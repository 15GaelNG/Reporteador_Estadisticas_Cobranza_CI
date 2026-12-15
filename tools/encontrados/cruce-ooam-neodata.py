"""¿Los "consumo de agua" sin contrato de OOAM son pagos de lote/casa? Cruce contra los depósitos de Neodata.

Por cada póliza: (1) ¿el lote tiene contratos en Neodata y de qué plan (lote / casa)? (2) ¿hay un depósito de ese
lote con fecha ±3 días y el mismo monto (montodep)? Si (2), el pago se aplicó a ese contrato: no es agua.
  python cruce-ooam-neodata.py <filas.jsonl> <ooam-sin-contrato-agua.csv> <salida.csv>
"""
import collections, datetime as dt, json, re, sys
import polars as pl

sys.stdout.reconfigure(encoding="utf-8")
dep, entrada, salida = sys.argv[1:4]


def llave(l):
    m = re.match(r"^([A-Z0-9]+)-([A-ZÑ]+?)[A-Z]?-0*(\d+)", re.sub(r"\s+", "-", str(l or "").upper()))
    return f"{m.group(1)}|{m.group(2)[:3]}|{m.group(3)}" if m else ""


por_lote = collections.defaultdict(list)
for l in open(dep, encoding="utf-8"):
    o = json.loads(l)
    k = llave(o.get("Contrato") or o.get("Vivienda"))
    if k:
        try: md = round(float(o.get("montodep") or 0), 2)
        except ValueError: md = 0
        por_lote[k].append((str(o.get("fechadep") or "")[:10], md, str(o.get("Descri") or "").upper(), str(o.get("Contrato") or ""), str(o.get("FolioDeposito") or "")))

t = pl.read_csv(entrada, infer_schema_length=0)
out, cuenta = [], collections.Counter()
for r in t.iter_rows(named=True):
    k = llave(r["lote_propuesto"])
    ds = por_lote.get(k, [])
    planes = sorted({("casa" if "CASA" in d[2] else "lote") for d in ds})
    try: f = dt.date.fromisoformat(str(r["fecha_banco"])[:10])
    except ValueError: f = None
    monto = round(float(r["monto"]), 2)
    empata = [d for d in ds if f and d[0] and abs((dt.date.fromisoformat(d[0]) - f).days) <= 3 and abs(d[1] - monto) < 0.01]
    if empata:
        veredicto = "pago de " + ("casa" if "CASA" in empata[0][2] else "lote") + " (Neodata lo aplicó: mismo monto y fecha)"
    elif ds:
        veredicto = "el lote tiene plan de " + "/".join(planes) + " en Neodata, sin depósito que empate"
    else:
        veredicto = "sin contratos del lote en los depósitos de Neodata (jun–dic)"
    cuenta[(r["lote_en_clientes_ooam"], veredicto.split(" (")[0].split(",")[0])] += 1
    out.append({**r, "planes_neodata": "/".join(planes), "deposito_empata": empata[0][4] if empata else "", "contrato_empata": empata[0][3] if empata else "", "veredicto": veredicto})
pl.DataFrame(out).write_csv(salida, include_bom=True)
for k, n in sorted(cuenta.items()): print(n, k)
