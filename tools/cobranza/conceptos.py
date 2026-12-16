"""Ingresos · producto → concepto: reparte los renglones del ERP que no son conceptos (13 NO APLICADOS y
17 NO ESPECIFICADOS) en el concepto de cada pago (enganche, mes corriente, vencido, adelantado, abono…).

Solo meses que CUADRAN: el corte vivo existe y su calidad no tiene errores contra el reporte oficial.
Fuente del concepto: propuestas-unidas-AAAA-MM.csv (o, si aún no hay, propuestas-no-aplicados-AAAA-MM.csv).
Cada empresa × renglón × producto debe sumar igual que el corte del sistema; si no, la diferencia va como
"POR REVISAR" y queda anotada en meta.diferencias (nada se pierde ni se inventa).

Salida: COB_CONCEPTOS.b64 en config["salida"] (JSON por columnas → gzip → base64).
  uv run --no-project --with polars python -I tools/cobranza/conceptos.py
"""
import collections
import glob
import json
import os
import re
import sys

import polars as pl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from empaque import empacar  # noqa: E402

ESQUEMA = 1
RENGLON = {"Encontrados": "NO APLICADOS", "No Especificado": "NO ESPECIFICADOS", "No Encontrado": "NO ESPECIFICADOS"}
CONCEPTOS = {"NO APLICADOS", "ENGANCHE", "ABONO A CAPITAL", "MES CORRIENTE", "MES ADELANTADO", "MES VENCIDO", "PAGO DE CONTADO", "POR REVISAR"}
# conceptos de los pagos aplicados (renglones 1–7): base para estimar lo que no trae propuesta
APLICADOS = ("ENGANCHE", "ABONO A CAPITAL", "MES CORRIENTE", "MES ADELANTADO", "MES VENCIDO", "PAGO DE CONTADO", "CESIÓN DE DERECHOS")
# productos que ya no existen y a dónde va su dinero (las propuestas viejas todavía los nombran)
ANTES = {"LIVING MADERAS": "CASAS", "MADERAS FLEX": "LOTES"}
# capital, interes, moratorio: cómo se aplicó en el COMER (solo lo que viene del COMER; lo del ERP no está aplicado: 0)
COLS = ["mes", "rs", "renglon", "producto", "concepto", "subconcepto", "monto", "n", "capital", "interes", "moratorio"]
MESES = {"01": "Enero", "02": "Febrero", "03": "Marzo", "04": "Abril", "05": "Mayo", "06": "Junio", "07": "Julio",
         "08": "Agosto", "09": "Septiembre", "10": "Octubre", "11": "Noviembre", "12": "Diciembre"}
# Tipo de cobro de GPH (mantenimiento) según el plan del pago en el COMER (dato crudo; «Obs CI 2» lo repite a mano)
TIPOS_GPH = [(r"MANTENIMIENTO", "Mantenimiento"), (r"FONDO DE RESERVA", "Fondo de reserva"), (r"LIMPIEZA", "Limpieza de lote"),
             (r"GARANTIA", "Garantía de construcción"), (r"MULTA", "Multa"), (r"MEMBRES", "Membresías"), (r"\bTAG\b", "TAG")]


def tipo_gph(plan: str) -> str:
    p = (plan or "").upper()
    for patron, nombre in TIPOS_GPH:
        if re.search(patron, p):
            return nombre
    return "Otros"


def tipos_gph(copia_local: str, mes: str) -> list:
    """[mes, renglón (Obs CI 1), tipo, monto] de lo aplicado en el COMER de GPH (sin cuenta de orden)."""
    rutas = glob.glob(os.path.join(copia_local, mes[:4], mes[5:] + ". " + MESES[mes[5:]], "*GPH COMER*.xlsx"))
    if not rutas:
        return []
    c = pl.read_excel(rutas[0], sheet_name="Editado", infer_schema_length=0)
    acc = collections.defaultdict(float)
    for obs, plan, monto in zip(c["Obs CI 1"].to_list(), c["DescripcionPlanPago"].to_list(), c["MontoTotalAplicadoDocumento"].to_list()):
        ren = (obs or "").strip().upper()
        if not ren or ren in ("CUENTA DE ORDEN", "NO IDENTIFICADO"):
            continue
        try:
            acc[(ren, tipo_gph(plan))] += float(monto)
        except (TypeError, ValueError):
            pass
    return [[mes, ren, tipo, round(v, 2)] for (ren, tipo), v in sorted(acc.items())]


def reparto(base: dict, rs: str, producto: str) -> list:
    """[(concepto, fracción)] de los pagos aplicados: empresa y producto → producto → todo el mes."""
    for filtro in (lambda r, p: r == rs and p == producto, lambda r, p: p == producto, lambda r, p: True):
        acc = collections.defaultdict(float)
        for (r, p, c), m in base.items():
            if filtro(r, p) and m > 0:
                acc[c] += m
        t = sum(acc.values())
        if t > 0:
            return [(c, m / t) for c, m in acc.items()]
    return [("POR REVISAR", 1.0)]


def cuadra(vivo: dict) -> bool:
    return not any(c.get("regla") == "VS_OFICIAL" and c.get("nivel") == "error" for c in vivo.get("calidad", []))


def main():
    raiz = os.path.dirname(os.path.abspath(__file__))
    conf = json.load(open(os.path.join(raiz, "config.json"), encoding="utf-8"))
    cortes, carpeta = conf["cortes_locales"], conf["propuestas"]
    filas, meses, diferencias, fuente, repartidos, tipos = [], [], [], {}, {}, []
    job = json.load(open(os.path.join(raiz, "..", "job", "config.json"), encoding="utf-8"))
    for ruta in sorted(glob.glob(os.path.join(cortes, "VIVO_????-??.json"))):
        mes = re.search(r"(\d{4}-\d{2})", ruta).group(1)
        vivo = json.load(open(ruta, encoding="utf-8"))
        # con reporte oficial, solo si cuadra; sin él (nov-2026 en adelante ya no se hace), con lo que haya
        if vivo.get("oficial") and not cuadra(vivo):
            continue
        arch = next((a for a in (f"propuestas-unidas-{mes}.csv", f"propuestas-no-aplicados-{mes}.csv") if os.path.exists(os.path.join(carpeta, a))), None)
        if not arch:
            continue
        i = {c: k for k, c in enumerate(vivo["columnas"])}
        # traspaso interno (+) e identificado del mes: concepto por la regla de mes sobre el COMER (concepto-comer.cjs)
        comer = os.path.join(carpeta, f"concepto-comer-{mes}.json")
        ren_comer = ("TRASPASO INTERNO", "IDENTIFICADO DEL MES", "OOAM", "MODIFICACIÓN DE PAGOS") if os.path.exists(comer) else ()
        sistema = collections.defaultdict(float)
        for h in vivo["hechos"]:
            if h[i["renglon"]] in ("NO APLICADOS", "NO ESPECIFICADOS") + ren_comer:
                sistema[(h[i["rs"]], h[i["renglon"]], h[i["producto"]])] += h[i["monto"]]
        base = collections.defaultdict(float)
        for h in vivo["hechos"]:
            if h[i["renglon"]] in APLICADOS:
                base[(h[i["rs"]], h[i["producto"]], h[i["renglon"]])] += h[i["monto"]]
        p = pl.read_csv(os.path.join(carpeta, arch), infer_schema_length=0)
        agg = collections.defaultdict(lambda: [0.0, 0, 0.0, 0.0, 0.0])
        prop = collections.defaultdict(float)
        for r in p.iter_rows(named=True):
            ren = RENGLON.get(r["etiqueta_erp"])
            if not ren:
                continue
            producto = r["producto"] if r["producto"] != "TRASPASO INTERNO" else "MEMORIAL"
            producto = ANTES.get(producto, producto)
            concepto = (r.get("concepto") or "").strip().upper()
            concepto = concepto if concepto in CONCEPTOS else "POR REVISAR"
            sub = (r.get("subconcepto") or "").strip()
            m = float(r["monto"])
            # lo no especificado (17) no lleva concepto: es su propia fila «No aplicados», repartida por producto
            # tampoco lo que no tiene producto (aunque traiga referencia): no se reparte en conceptos, va a esa fila
            if ren == "NO ESPECIFICADOS" or producto == "POR CLASIFICAR":
                concepto = "NO APLICADOS"
            # sin concepto en la propuesta: el más probable (reparto de los aplicados), marcado «estimado»
            for c, f in (reparto(base, r["empresa"], producto) if concepto == "POR REVISAR" else [(concepto, 1.0)]):
                # el tipo (jardín, mausoleo…) se conserva; solo el concepto es el estimado
                a = agg[(r["empresa"], ren, producto, c, sub or ("estimado" if concepto == "POR REVISAR" else ""))]
                a[0] += m * f; a[1] += 1 if c == concepto or concepto != "POR REVISAR" else 0
            prop[(r["empresa"], ren, producto)] += m
        # Seguros: la póliza «Seguros» de Contabilidad no está en las propuestas; su concepto sale de concepto-seguros.py
        # (libro de Admon: observación; sin ella, mensualidad del mes)
        seg = os.path.join(carpeta, f"concepto-seguros-{mes}.csv")
        if os.path.exists(seg):
            for r in pl.read_csv(seg, infer_schema_length=0).iter_rows(named=True):
                c = r["concepto"] if r["concepto"] in CONCEPTOS else "POR REVISAR"
                a = agg[(r["empresa"], "NO APLICADOS", "SEGUROS", c, "")]
                a[0] += float(r["monto"]); a[1] += 1
                prop[(r["empresa"], "NO APLICADOS", "SEGUROS")] += float(r["monto"])
        # OOAM: los cobros que Contabilidad etiqueta «OOAM» en el ERP; tipo de la descripción de la póliza (nombres del
        # reporte de OOAM) y concepto natural de cada tipo (concepto-ooam.py)
        oo = os.path.join(carpeta, f"concepto-ooam-{mes}.csv")
        if os.path.exists(oo):
            for r in pl.read_csv(oo, infer_schema_length=0).iter_rows(named=True):
                c = r["concepto"] if r["concepto"] in CONCEPTOS else "POR REVISAR"
                a = agg[(r["empresa"], "NO APLICADOS", "OOAM", c, r["tipo"])]
                a[0] += float(r["monto"]); a[1] += int(r["n"])
                prop[(r["empresa"], "NO APLICADOS", "OOAM")] += float(r["monto"])
        if ren_comer:
            SUB = {"TRASPASO INTERNO": "Vino por traspaso interno", "IDENTIFICADO DEL MES": "Identificado del mes",
                   "OOAM": "Pagado en cuenta de OOAM", "MODIFICACIÓN DE PAGOS": "Modificación de pagos"}
            for r in json.load(open(comer, encoding="utf-8"))["reparto"]:
                c0 = r["concepto"] if r["concepto"] in CONCEPTOS and r["concepto"] != "POR REVISAR" else None
                for c, f in ([(c0, 1.0)] if c0 else reparto(base, r["rs"], r["producto"])):
                    a = agg[(r["rs"], r["renglon"], r["producto"], c, SUB[r["renglon"]])]
                    a[0] += r["monto"] * f; a[1] += 0
                    a[2] += r.get("capital", 0) * f; a[3] += r.get("interes", 0) * f; a[4] += r.get("moratorio", 0) * f
                prop[(r["rs"], r["renglon"], r["producto"])] += r["monto"]
        for k in set(sistema) | set(prop):
            d = round(sistema.get(k, 0) - prop.get(k, 0), 2)
            if abs(d) >= 0.01:
                diferencias.append({"mes": mes, "rs": k[0], "renglon": k[1], "producto": k[2], "sistema": round(sistema.get(k, 0), 2), "propuestas": round(prop.get(k, 0), 2)})
                if d > 0:
                    # lo que el sistema tiene y las propuestas no (Ayrton, 15-dic: nada se queda «Por revisar»): se
                    # reparte como se reparten los pagos aplicados de esa empresa y producto en el mes; si no hay, los
                    # del producto; si tampoco, los de todo el mes. Va marcado «estimado».
                    for c, f in ([("NO APLICADOS", 1.0)] if k[1] == "NO ESPECIFICADOS" or k[2] == "POR CLASIFICAR" else reparto(base, k[0], k[2])):
                        a = agg[(k[0], k[1], k[2], c, "estimado")]
                        a[0] += d * f; a[1] += 0
        for (rs, ren, producto, concepto, sub), (m, n, cap, inte, mor) in sorted(agg.items()):
            filas.append([mes, rs, ren, producto, concepto, sub, round(m, 2), n, round(cap, 2), round(inte, 2), round(mor, 2)])
        meses.append(mes); fuente[mes] = arch + (" + concepto-comer" if ren_comer else "")
        repartidos[mes] = ["NO APLICADOS", "NO ESPECIFICADOS"] + list(ren_comer)
        tipos += tipos_gph(job["copia_local"], mes)
    obj = {"esquema": ESQUEMA, "meta": {"meses": meses, "fuente": fuente, "diferencias": diferencias, "repartidos": repartidos,
                                       "tiposGph": tipos},
           "cols": COLS, "datos": {c: [f[k] for f in filas] for k, c in enumerate(COLS)}}
    txt = empacar(obj)
    with open(os.path.join(conf["salida"], "COB_CONCEPTOS.b64"), "w", encoding="ascii") as f:
        f.write(txt)
    print(f"COB_CONCEPTOS.b64: meses {meses} · {len(filas)} renglones · {len(txt) / 1024:,.0f} KB · fuentes {fuente}")
    print(f"diferencias contra el sistema: {len(diferencias)}")
    for d in diferencias[:20]:
        print("  ", d)


if __name__ == "__main__":
    main()
