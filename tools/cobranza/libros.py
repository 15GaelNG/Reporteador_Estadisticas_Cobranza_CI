"""Cobranza · cifras de los libros mensuales «Análisis Cobranza <Mes> 2026» de CI, tal como quedaron en sus hojas.

Lee los valores ya calculados (las tablas dinámicas guardan su resultado en las celdas), sin tocar el libro:
  Cobranza Ideal       empresa × CASA / VENTA
  Cartera Vencida      empresa × CASA / JURÍDICO / VENTA (primera tabla dinámica, la que incluye Jurídico)
  Mes Corriente / Mes Vencido / Mes Adelantado   empresa × moratorio, capital, IVA, interés, total
  Cobranza Ideal v.s. Real   columna COBRANZA CD + TI
  Mensualidad x Día    día de corte × empresa
"""
import re

from cartera import EMPRESAS, llano


def _filas(ws, max_col=40):
    return [list(r) for r in ws.iter_rows(min_row=1, max_row=min(ws.max_row or 200, 200), max_col=max_col, values_only=True)]


def _num(v):
    return round(float(v), 2) if isinstance(v, (int, float)) else 0.0


def _pivote(filas, columnas):
    """Tabla dinámica empresa × estatus: busca el renglón «Etiquetas de fila» y lee hasta «Total general»."""
    for i, r in enumerate(filas):
        j = next((k for k, v in enumerate(r) if isinstance(v, str) and llano(v) == 'ETIQUETAS DE FILA'), None)
        if j is None:
            continue
        cab = [llano(v) if isinstance(v, str) else '' for v in r]
        idx = {c: cab.index(llano(c)) for c in columnas if llano(c) in cab}
        out = {e: {c: 0.0 for c in columnas} for e in EMPRESAS}
        for r2 in filas[i + 1:]:
            e = str(r2[j] or '').strip().upper()
            if e.startswith('TOTAL'):
                break
            if e in out:
                for c, k in idx.items():
                    out[e][c] = _num(r2[k])
        return out
    return None


def _tipo(filas):
    for i, r in enumerate(filas):
        cab = [llano(v) if isinstance(v, str) else '' for v in r]
        if 'EMPRESA' in cab and 'MONTO TOTAL' in cab:
            j = cab.index('EMPRESA')
            col = {'moratorio': cab.index('MORATORIO'), 'capital': cab.index('CAPITAL'), 'iva': cab.index('IVA'),
                   'interes': next(k for k, c in enumerate(cab) if c.startswith('INTERES')), 'total': cab.index('MONTO TOTAL')}
            out = {e: {k: 0.0 for k in col} for e in EMPRESAS}
            for r2 in filas[i + 1:i + 12]:
                e = str(r2[j] or '').strip().upper()
                if e.startswith('TOTAL'):
                    break
                if e in out:
                    out[e] = {k: _num(r2[c]) for k, c in col.items()}
            return out
    return None


def _cdti(filas):
    for i, r in enumerate(filas):
        cab = [llano(v) if isinstance(v, str) else '' for v in r]
        if 'COBRANZA CD TI' in cab:
            j, k = cab.index('EMPRESA'), cab.index('COBRANZA CD TI')
            out = {e: 0.0 for e in EMPRESAS}
            for r2 in filas[i + 1:i + 12]:
                e = str(r2[j] or '').strip().upper()
                if e.startswith('TOTAL'):
                    break
                if e in out:
                    out[e] = _num(r2[k])
            return out
    return None


def _xdia(filas):
    for i, r in enumerate(filas):
        j = next((k for k, v in enumerate(r) if isinstance(v, str) and llano(v) in ('ETIQUETAS DE FILA', 'DIA DE CORTE', 'DIA CORTE')), None)
        cab = [str(v).strip().upper() if v is not None else '' for v in r]
        if j is None or not any(e in cab for e in EMPRESAS):
            continue
        idx = {e: cab.index(e) for e in EMPRESAS if e in cab}
        out = {}
        for r2 in filas[i + 1:]:
            d = r2[j]
            if isinstance(d, str) and d.strip().upper().startswith('TOTAL'):
                break
            if isinstance(d, (int, float)):
                out[str(int(d))] = {e: _num(r2[k]) for e, k in idx.items()}
        return out
    return None


def resumen(ruta):
    """Cifras del libro de un mes. Las hojas que no estén quedan en None."""
    import openpyxl
    wb = openpyxl.load_workbook(ruta, read_only=True, data_only=True)
    hoja = {llano(h): h for h in wb.sheetnames}
    f = lambda n: _filas(wb[hoja[llano(n)]]) if llano(n) in hoja else None
    r = {'ideal': _pivote(f('Cobranza Ideal') or [], ['CASA', 'VENTA']),
         'vencida': _pivote(f('Cartera Vencida') or [], ['CASA', 'JURÍDICO', 'VENTA']),
         'cobrado': {t: _tipo(f(n) or []) for t, n in [('corriente', 'Mes Corriente'), ('vencido', 'Mes Vencido'), ('adelantado', 'Mes Adelantado')]},
         'cdti': _cdti(f('Cobranza Ideal v.s. Real') or []),
         'diaCorte': _xdia(f('Mensualidad x Día') or [])}
    wb.close()
    return r


MESES = {'ENERO': 1, 'FEBRERO': 2, 'MARZO': 3, 'ABRIL': 4, 'MAYO': 5, 'JUNIO': 6, 'JULIO': 7, 'AGOSTO': 8, 'SEPTIEMBRE': 9,
         'OCTUBRE': 10, 'NOVIEMBRE': 11, 'DICIEMBRE': 12}


def mes_de(nombre):
    """«06. Análisis Cobranza Junio 2026.xlsx» → '2026-06'; los _PROB son reconstruidos por CI."""
    m = re.search(r'COBRANZA\s+([A-Z]+)\s+(\d{4})', llano(nombre))
    return f'{m.group(2)}-{MESES[m.group(1)]:02d}' if m and m.group(1) in MESES else None
