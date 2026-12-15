"""Concepto de los pagos NO aplicados de Lotes y Casas (enganche / mes corriente / vencido / adelantado / abono).

Sin estado de cuenta descargado, se reconstruye el plan con los depósitos de Neodata (dl neo deposits, filas.jsonl):
cada renglón es un recibo aplicado de un contrato, con su número ("PLAN DE CREDITO 1- 30"), su vencimiento
(FechaPlan) y la fecha del depósito. Para un pago que entró al banco el día D a un contrato propuesto:
  · recibos del contrato depositados ANTES de D (sin contar el propio folio)
  · si el último recibo pagado es de ENGANCHE y no hay mensualidades → ENGANCHE
  · si hay mensualidades: la siguiente pendiente vence un mes después de la última pagada (v); con p = mes de D:
        v == p → MES CORRIENTE · v < p → MES VENCIDO · v > p → MES ADELANTADO
    (misma regla que usa Control Interno en el COMER: coincide 100% en jul y oct)
  · sin historial del contrato → POR REVISAR
Contratos de dueños anteriores llevan sufijo: "LOTE" = dueño actual, "LOTE-C1" el anterior más reciente, "LOTE-C2"…;
se busca el contrato exacto propuesto.
Validación: los pagos que Neodata SÍ aplicó después se predicen sin ver su folio y se comparan contra el concepto real
(la misma regla sobre los recibos de ese folio).

  python concepto-pendientes.py <filas.jsonl de depósitos> <propuestas-no-aplicados-AAAA-MM.csv> <salida.csv>
"""
import collections
import datetime as dt
import json
import re
import sys

import polars as pl

sys.stdout.reconfigure(encoding="utf-8")
depositos, propuestas, salida = sys.argv[1:4]


def fecha(x):
    try:
        return dt.date.fromisoformat(str(x)[:10])
    except ValueError:
        return None


def ym(d): return d.year * 12 + d.month - 1


def tipo_doc(concepto, descri):
    t = f"{concepto} {descri}".upper()
    if re.search(r"ENGANCHE|APARTADO", t): return "ENGANCHE"
    if re.search(r"ABONO|CAPITAL", t): return "ABONO"
    if "CONTADO" in t: return "CONTADO"
    return "MENSUALIDAD"


def num(concepto):
    m = re.search(r"-\s*(\d+)\s*$", str(concepto))
    return int(m.group(1)) if m else None


# recibos por contrato: (fecha depósito, vencimiento, tipo, número, folio, empresa)
plan = collections.defaultdict(list)
por_folio = collections.defaultdict(list)
for l in open(depositos, encoding="utf-8"):
    o = json.loads(l)
    c = str(o.get("Contrato") or o.get("Vivienda") or "").strip().upper()
    fd, fv = fecha(o.get("fechadep")), fecha(o.get("FechaPlan"))
    if not c or not fd:
        continue
    folio = re.sub(r"\D", "", str(o.get("FolioDeposito") or "")).lstrip("0")
    r = (fd, fv, tipo_doc(o.get("Concepto"), o.get("Descri")), num(o.get("Concepto")), folio, str(o.get("Empresa") or "").upper(), float(o.get("capital") or 0) + float(o.get("abocapital") or 0))
    plan[c].append(r)
    if folio:
        por_folio[(r[5], folio)].append((c, r))


def mas_un_mes(d):
    y, m = divmod(d.month, 12)
    return dt.date(d.year + y, m + 1, min(d.day, 28))


def predecir(contrato, d, monto=0.0, sin_folio=None):
    """(concepto, vencimiento, regla, porqué) del pago que entró el día d al contrato, con lo pagado antes (sin su folio)."""
    hist = [r for r in plan.get(contrato, []) if r[0] < d and r[4] != sin_folio]
    if not hist:
        return "ENGANCHE", None, "R2", "el contrato no tiene ningún pago antes: venta nueva, el primer pago es enganche"
    mens = [r for r in hist if r[2] == "MENSUALIDAD" and r[1]]
    eng = [r for r in hist if r[2] == "ENGANCHE"]
    if eng and not mens:
        return "ENGANCHE", None, "R3", "el contrato solo trae recibos de enganche antes del depósito"
    if eng and max(e[1] or e[0] for e in eng) >= d - dt.timedelta(days=31):
        return "ENGANCHE", None, "R4", "tiene un recibo de enganche que vence en el último mes: sigue pagando enganche"
    ultimo = max(hist, key=lambda r: r[0])
    tipica = sorted(r[6] for r in mens[-6:])[len(mens[-6:]) // 2] if mens else 0
    if ultimo[2] == "ABONO" and tipica and monto >= 1.5 * tipica:
        return "ABONO A CAPITAL", None, "R5", f"su último pago fue abono a capital y el depósito ({monto:,.0f}) es mayor a 1.5 veces su mensualidad ({tipica:,.0f})"
    if not mens:
        return None, None, "R0", "el historial no trae mensualidades"
    ult = max(mens, key=lambda r: (r[1], r[3] or 0))
    v = mas_un_mes(ult[1])
    p = ym(d)
    c = "MES CORRIENTE" if ym(v) == p else "MES VENCIDO" if ym(v) < p else "MES ADELANTADO"
    return c, v, "R6", f"última mensualidad pagada {ult[3] or '?'} (vencía {ult[1]}); la siguiente vence {v}"


def real(empresa, folio):
    """Concepto real de un folio que Neodata aplicó: la regla sobre su recibo de mayor monto."""
    rs = por_folio.get((empresa, folio), [])
    if not rs:
        return None
    c, r = max(rs, key=lambda x: x[1][6])
    if r[2] == "ENGANCHE": return "ENGANCHE"
    if r[2] == "ABONO": return "ABONO A CAPITAL"
    if r[2] == "CONTADO": return "PAGO DE CONTADO"
    if not r[1]: return None
    v, p = ym(r[1]), ym(r[0])
    return "MES CORRIENTE" if v == p else "MES VENCIDO" if v < p else "MES ADELANTADO"


t = pl.read_csv(propuestas, infer_schema_length=0)
out, val, pares, ejemplos = [], collections.Counter(), collections.Counter(), []
por_regla = collections.defaultdict(lambda: [0, 0])
ACEPTADAS = set(sys.argv[4].split(',')) if len(sys.argv) > 4 else None   # reglas que pasaron la validación (≥80%)
conf = collections.Counter()
for r in t.iter_rows(named=True):
    if r["motor"] != "lotes-casas" or r["producto"] not in ("LOTES", "CASAS"):
        continue
    contrato = str(r["lote_propuesto"] or "").strip().upper()
    d = fecha(r["fecha_banco"])
    if not contrato or not d:
        out.append({"empresa": r["empresa"], "poliza": r["poliza"], "concepto": "POR REVISAR", "vencimiento": "", "confianza_concepto": "baja", "evidencia_concepto": "sin lote propuesto"})
        conf["sin lote"] += 1
        continue
    c, v, regla, porque = predecir(contrato, d, float(r["monto"]))
    # si Neodata ya aplicó este pago, su concepto real manda (y sirve para medir la predicción)
    if r.get("ya_en_neodata") == "sí":
        # el folio del depósito no viene en el CSV de propuestas: se busca el recibo del contrato con fecha de depósito = D
        reales = [x for x in plan.get(contrato, []) if x[0] == d]
        if reales:
            x = max(reales, key=lambda y: y[6])
            cr = real(x[5], x[4])
            cp, _, rp, _ = predecir(contrato, d, float(r["monto"]), sin_folio=x[4])
            if cr:
                val[("acierta" if cp == cr else "falla" if cp else "sin predicción", cr)] += 1
                por_regla[rp][0] += 1; por_regla[rp][1] += (cp == cr)
                pares[(cp or "—", cr)] += 1
                if cp != cr and len(ejemplos) < 12:
                    hist = sorted(plan.get(contrato, []), key=lambda y: y[0])
                    ejemplos.append((cp, cr, float(r["monto"]), [(str(h[0]), str(h[1]), h[2], h[3], round(h[6])) for h in hist if abs((h[0] - d).days) <= 45][:6]))
                c, porque = cr, f"Neodata ya lo aplicó (folio {x[4]})"
    if porque.startswith("Neodata ya"):
        nivel = "alta"
    elif c is None or (ACEPTADAS is not None and regla not in ACEPTADAS):
        porque = (porque + "; " if c else "") + f"regla {regla} sin validar (< 80%): por revisar"
        c, v, nivel = "POR REVISAR", None, "baja"
    else:
        nivel = "media"
    conf[c] += 1
    out.append({"empresa": r["empresa"], "poliza": r["poliza"], "concepto": c, "vencimiento": v.isoformat() if v else "", "confianza_concepto": nivel, "evidencia_concepto": porque})

pl.DataFrame(out).write_csv(salida, include_bom=True)
print("conceptos:", dict(conf))
ac = sum(n for (k, _), n in val.items() if k == "acierta"); fa = sum(n for (k, _), n in val.items() if k == "falla"); sp = sum(n for (k, _), n in val.items() if k == "sin predicción")
print(f"validación contra lo que Neodata aplicó: acierta {ac}, falla {fa}, sin predicción {sp}", f"→ {ac / max(1, ac + fa):.1%} de los que se pudieron predecir")
for k, (n, a) in sorted(por_regla.items()): print(f"   regla {k}: {a}/{n} = {a / n:.0%}")
