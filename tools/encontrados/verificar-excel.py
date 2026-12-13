"""Verifica el Excel de Encontrados contra los ERP originales (Hoja1). argv: carpeta_erp, excel."""
import sys, os, re, collections, openpyxl
carpeta, excel = sys.argv[1], sys.argv[2]
erp = collections.Counter(); erp_m = collections.Counter()
for f in sorted(os.listdir(carpeta)):
    m = re.match(r'\d+\.-\s*([A-Z]{3})\s+ERP\.xlsx$', f)
    if not m: continue
    ws = openpyxl.load_workbook(os.path.join(carpeta, f), read_only=True, data_only=True)['Hoja1']; enc = None
    for r in ws.iter_rows(values_only=True):
        if enc is None:
            if r and 'NumPoliza' in [str(c) for c in r]: enc = [str(c) for c in r]; idesc = [i for i, c in enumerate(enc) if c.startswith('Descripci') and 'Poliza' not in c and 'Cuenta' not in c]
            continue
        d = dict(zip(enc, r)); etq = str(r[idesc[0]]).strip() if idesc else ''
        if etq != 'Encontrados': continue
        k = (m.group(1), f"{d.get('TipoPoliza')} {d.get('NumPoliza')}", round((d.get('Cargo') or 0) - (d.get('Abono') or 0), 2))
        erp[k] += 1; erp_m[m.group(1)] += (d.get('Cargo') or 0) - (d.get('Abono') or 0)
wb = openpyxl.load_workbook(excel, read_only=True, data_only=True)
xl = collections.Counter(); prod = collections.Counter(); vacios = 0; sinprod = 0
for i, r in enumerate(wb['Detalle'].iter_rows(values_only=True)):
    if i == 0: enc = list(r); continue
    d = dict(zip(enc, r)); xl[(d['Empresa'], d['Póliza'], round(d['Monto'], 2))] += 1; prod[d['Producto']] += d['Monto']
    vacios += not (d['Comentario'] or '').strip(); sinprod += not d['Producto']
print('ERP Hoja1 Encontrados:', sum(erp.values()), 'pagos', round(sum(erp_m.values()), 2))
for k, v in sorted(erp_m.items()): print('   ', k, round(v, 2))
print('Excel Detalle:', sum(xl.values()), 'pagos', round(sum(prod.values()), 2))
print('en ERP y no en Excel:', sum((erp - xl).values()), '| en Excel y no en ERP:', sum((xl - erp).values()))
print('comentarios vacíos:', vacios, '| sin producto:', sinprod)
for k, v in prod.most_common(): print('   ', k, round(v, 2))
