"""Cobranza · fotos de la cartera de Cobranza («Cartera de clientes lotes») y las cifras del «Análisis de Cobranza» de CI.

Port fiel de docs/logica-reporte-cobranza.md §3 (ese documento no va al repo: trae cifras reales).

Lee la foto en cualquiera de sus formas y la deja con los mismos nombres:
  libro      hojas CONTRATADO / CONTRATADO 01-MM del libro mensual de CI (en los _PROB ya vienen multiplicadas por PESO)
  export     «Cartera clientes-D_M_AAAA, …xlsx», hoja «Hoja 1»
  api        descargas/gph/cartera/<fecha>/filas.jsonl (dl run gph/cartera): la misma pantalla con otros nombres
  ti         reporte de lotes de NeoData de TI (.parquet): sirve para el estatus y para saber qué lotes había; su
             PLAN DE CREDITO es lo que falta pagar del documento y su TOTAL MENS. VENCIDO no trae moratorio
Columnas: emp, lote, est, meses, desde, dia, mt, plan, prox, ult, apl, peso.

Pagos (hoja Editado del COMER, hojas NEO_* del anual de CI, pagos por cliente de NeoData) con los mismos nombres:
  emp, lote, doc, fdoc, fapl, mdoc, tot, cap, int, iva, mor, obs.
"""
import datetime as dt
import json
import re
import unicodedata

import polars as pl

EMPRESAS = ['CIB', 'FRO', 'IID', 'IPQ', 'MPS', 'PHC', 'VME']   # las del reporte; MULTI y GPH no entran (§3)
NO_IDEAL = r'ENGANCHE|ENAGNCHE|ENAGANCHE|ENGACHE|CONTADO|APARTADO'   # §3.2: variantes con errores de captura incluidas
EST_MAPA = {'CASA 1': 'CASA', 'JURÍDICO CASA': 'JURÍDICO', 'JURIDICO CASA': 'JURÍDICO', 'JURIDICO': 'JURÍDICO'}  # §4.7
EMP_MAPA = {'MUL': 'MULTI'}
TIPOS = {'MES CORRIENTE': 'corriente', 'MES VENCIDO': 'vencido', 'MES ADELANTADO': 'adelantado'}


def llano(s):
    """Nombre de columna sin acentos ni signos, en mayúsculas («PLAN DE CRÉDITO» → «PLAN DE CREDITO»)."""
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().upper()
    return re.sub(r'\s+', ' ', re.sub(r'[^A-Z0-9 ]', ' ', s)).strip()


COLS = {'EMPRESA': 'emp', 'LOTE': 'lote', 'ESTATUS': 'est', 'MESES ADEUDO': 'meses', 'ADEUDO DESDE': 'desde', 'DIA CORTE': 'dia',
        'MENSUALIDAD TOTAL': 'mt', 'TOTAL MENS VENCIDO': 'mt', 'PLAN DE CREDITO': 'plan', 'PROX CONCEPTO': 'prox',
        'ULTIMO PAGO': 'ult', 'APLICADO': 'apl', 'FECHA APLICACION ULTIMO PAGO': 'apl', 'PESO PROBABILIDAD': 'peso'}
NUM = ['meses', 'dia', 'mt', 'plan', 'peso']
FECHA = ['desde', 'ult', 'apl']


def numero(c):
    return (pl.col(c).cast(pl.String).str.strip_chars().str.replace_all(r'[,$\s]', '').replace('', None)
            .cast(pl.Float64, strict=False).fill_null(0.0))


def fecha(c):
    """Fecha de Excel en cualquiera de sus formas: fecha, texto dd/mm/aaaa o aaaa-mm-dd (con hora o sin ella), o número de serie."""
    s = pl.col(c).cast(pl.String).str.strip_chars()
    serie = s.cast(pl.Float64, strict=False)
    return pl.coalesce(
        s.str.slice(0, 10).str.to_date('%Y-%m-%d', strict=False),
        s.str.extract(r'^(\d{1,2}/\d{1,2}/\d{4})').str.to_date('%d/%m/%Y', strict=False),
        pl.when(serie.is_between(20000, 80000)).then(pl.lit(dt.date(1899, 12, 30)) + pl.duration(days=serie.cast(pl.Int64))),
    ).alias(c)


def normalizar(d):
    """De columnas con cualquier nombre a las de la foto; estatus y empresa con el catálogo nuevo ya mapeado (§4.7)."""
    ren, vistos = {}, set()
    for c in d.columns:
        k = COLS.get(llano(c))
        if k and k not in vistos:
            ren[c] = k
            vistos.add(k)
    d = d.select([pl.col(c).alias(k) for c, k in ren.items()])
    for k in ['emp', 'lote', 'est', 'prox'] + NUM + FECHA:
        if k not in d.columns:
            d = d.with_columns((pl.lit(1.0) if k == 'peso' else pl.lit(None)).alias(k))
    d = d.with_columns(
        pl.col('emp').cast(pl.String).str.strip_chars().str.to_uppercase().replace(EMP_MAPA),
        pl.col('lote').cast(pl.String).str.strip_chars().str.to_uppercase(),
        pl.col('est').cast(pl.String).str.strip_chars().str.to_uppercase().replace(EST_MAPA).fill_null(''),
        pl.col('prox').cast(pl.String).str.strip_chars().str.to_uppercase().fill_null(''),
        *[numero(k) if k != 'peso' else numero(k).replace(0.0, None).fill_null(1.0) for k in NUM],
        *[fecha(k) for k in FECHA])
    return d.select('emp', 'lote', 'est', 'meses', 'desde', 'dia', 'mt', 'plan', 'prox', 'ult', 'apl', 'peso')


def leer_excel(ruta, hoja):
    return pl.read_excel(ruta, sheet_name=hoja, engine='calamine', infer_schema_length=0)


def hoja_libro(ruta, cual):
    """cual = 'cierre' (hoja CONTRATADO) o 'dia1' (hoja CONTRATADO 01-MM)."""
    import fastexcel
    hojas = fastexcel.read_excel(ruta).sheet_names
    if cual == 'cierre':
        h = next(h for h in hojas if llano(h) == 'CONTRATADO')
    else:
        h = next(h for h in hojas if re.match(r'^CONTRATADO 0?1 ?\d{1,2}$', llano(h)))
    return h


def foto_libro(ruta, cual):
    return normalizar(leer_excel(ruta, hoja_libro(ruta, cual)))


def foto_export(ruta):
    return normalizar(leer_excel(ruta, 'Hoja 1'))


def foto_api(ruta_jsonl):
    """Cartera de la API de GPH. Equivalencias medidas contra las fotos de CI: PLAN DE CRÉDITO = monto_documento,
    DÍA CORTE = fechaplan, MENSUALIDAD TOTAL = mensualidadTotal, ADEUDO DESDE = fechaMensualidad, EMPRESA = baseneodata."""
    campos = {'baseneodata': 'EMPRESA', 'vivienda': 'LOTE', 'statusTerreno': 'ESTATUS', 'mesesadeudo': 'MESES ADEUDO',
              'fechaMensualidad': 'ADEUDO DESDE', 'fechaplan': 'DIA CORTE', 'mensualidadTotal': 'MENSUALIDAD TOTAL',
              'monto_documento': 'PLAN DE CREDITO', 'prox_concepto': 'PROX CONCEPTO', 'fultpago': 'ULTIMO PAGO', 'fpgAplicado': 'APLICADO'}
    filas = []
    with open(ruta_jsonl, encoding='utf-8') as f:
        for l in f:
            if l.strip():
                r = json.loads(l)
                filas.append(tuple(None if r.get(k) is None else str(r.get(k)) for k in campos))
    return normalizar(pl.DataFrame(filas, schema=list(campos.values()), orient='row'))


def foto_ti(ruta):
    return normalizar(pl.read_parquet(ruta) if str(ruta).endswith('.parquet') else leer_excel(ruta, 0))


# ---------- cifras del reporte (§3) ----------
def ideal(f):
    """§3.2 Σ PLAN DE CRÉDITO: CASA y VENTA, las 7 empresas, PROX CONCEPTO con algo y sin enganche/contado/apartado. → {emp: {CASA, VENTA}}"""
    x = f.filter(pl.col('emp').is_in(EMPRESAS) & pl.col('est').is_in(['CASA', 'VENTA']) & (pl.col('prox') != '')
                 & ~pl.col('prox').str.contains(NO_IDEAL))
    return _tabla(x, 'plan', ['CASA', 'VENTA'])


def vencida(f):
    """§3.1 Σ MENSUALIDAD TOTAL: CASA, JURÍDICO y VENTA con MESES ADEUDO distinto de 0. → {emp: {CASA, JURÍDICO, VENTA}}"""
    x = f.filter(pl.col('emp').is_in(EMPRESAS) & pl.col('est').is_in(['CASA', 'JURÍDICO', 'VENTA']) & (pl.col('meses') != 0))
    return _tabla(x, 'mt', ['CASA', 'JURÍDICO', 'VENTA'])


def x_dia(f):
    """§3.3 Σ PLAN DE CRÉDITO por DÍA CORTE × empresa, sin filtro de estatus ni de concepto. → {dia: {emp: monto}}"""
    x = f.filter(pl.col('emp').is_in(EMPRESAS)).group_by('dia', 'emp').agg(pl.col('plan').sum())
    out = {}
    for d, e, v in x.rows():
        out.setdefault(str(int(d)), {k: 0.0 for k in EMPRESAS})[e] = round(v, 2)
    return dict(sorted(out.items(), key=lambda kv: int(kv[0])))


def _tabla(x, col, estatus):
    t = {e: {s: 0.0 for s in estatus} for e in EMPRESAS}
    for e, s, v in x.group_by('emp', 'est').agg(pl.col(col).sum()).rows():
        t[e][s] = round(v, 2)
    return t


# ---------- pagos ----------
def normalizar_pagos(d, emp=None):
    """Editado / NEO_* / pagos de NeoData → emp, lote, doc, fdoc, fapl, mdoc, tot, cap, int, iva, mor, obs."""
    c = {llano(k): k for k in d.columns}
    g = lambda *ks: next((pl.col(c[llano(k)]) for k in ks if llano(k) in c), pl.lit(None))
    e = pl.lit(emp) if emp else g('EMPRESA', 'empresa')
    x = d.select(e.cast(pl.String).str.to_uppercase().alias('emp'), g('Vivienda').cast(pl.String).str.strip_chars().str.to_uppercase().alias('lote'),
                 g('DescripcionDocumento').cast(pl.String).fill_null('').str.strip_chars().str.to_uppercase().alias('doc'),
                 g('FechaDocumento').alias('fdoc'), g('FechaAplicacion').alias('fapl'),
                 g('MontoDocumento').alias('mdoc'), g('MontoTotalAplicadoDocumento').alias('tot'), g('MontoPagoCapital').alias('cap'),
                 g('MontoPagoInteres').alias('int'), g('MontoPagoIvaDocumento').alias('iva'), g('MontoPagoMoratorio').alias('mor'),
                 g('Obs CI 1').cast(pl.String).fill_null('').str.strip_chars().str.to_uppercase().alias('obs'))
    return x.with_columns(*[numero(k) for k in ['mdoc', 'tot', 'cap', 'int', 'iva', 'mor']], fecha('fdoc'), fecha('fapl'))


def editado(ruta):
    """Hoja Editado de un «0N. EMP COMER_.xlsx» (la empresa sale del nombre del archivo)."""
    m = re.search(r'\b([A-Z]{3})\s+COMER', str(ruta).replace('\\', '/').split('/')[-1].upper())
    return normalizar_pagos(leer_excel(ruta, 'Editado'), m.group(1) if m else None)


def cobrado(p):
    """§3.4 Mes corriente / vencido / adelantado por empresa (moratorio, capital, IVA, interés, total) y §3.5 CD + TI."""
    out = {e: {t: {'moratorio': 0.0, 'capital': 0.0, 'iva': 0.0, 'interes': 0.0, 'total': 0.0} for t in TIPOS.values()} for e in EMPRESAS}
    x = p.filter(pl.col('emp').is_in(EMPRESAS) & pl.col('obs').is_in(list(TIPOS))).group_by('emp', 'obs').agg(
        pl.col('mor').sum(), pl.col('cap').sum(), pl.col('iva').sum(), pl.col('int').sum(), pl.col('tot').sum())
    for e, o, mor, cap, iva, inte, tot in x.rows():
        out[e][TIPOS[o]] = {'moratorio': round(mor, 2), 'capital': round(cap, 2), 'iva': round(iva, 2), 'interes': round(inte, 2), 'total': round(tot, 2)}
    cd = p.filter(pl.col('emp').is_in(EMPRESAS) & pl.col('doc').str.contains('CREDITO') & (
        pl.col('obs').is_in(['CESIÓN DE DERECHOS']) | (pl.col('obs').is_in(['TRASPASO INTERNO']) & (pl.col('emp') != 'IID'))))
    cdti = {e: 0.0 for e in EMPRESAS}
    for e, v in cd.group_by('emp').agg(pl.col('tot').sum()).rows():
        cdti[e] = round(v, 2)
    return out, cdti
