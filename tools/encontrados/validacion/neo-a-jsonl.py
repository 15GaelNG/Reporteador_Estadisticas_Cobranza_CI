"""Depósitos de Neodata (xlsx del Downloader) → filas.jsonl, solo columnas sin datos personales."""
import sys, json, openpyxl, datetime
src, dst = sys.argv[1], sys.argv[2]
KEEP = ['Empresa', 'desarrollo', 'proyecto', 'Contrato', 'Vivienda', 'Descri', 'Concepto', 'FolioDeposito', 'fechadep',
        'FechaAplicacion', 'montodep', 'capital', 'montoord', 'abocapital', 'excedente', 'CuentaBanco', 'Banco', 'tipopagomens']
wb = openpyxl.load_workbook(src, read_only=True)
n = 0
with open(dst, 'w', encoding='utf-8') as out:
    for ws in wb.worksheets:
        it = ws.iter_rows(values_only=True)
        h = [str(x) if x is not None else '' for x in next(it)]
        idx = {k: h.index(k) for k in KEEP if k in h}
        for r in it:
            d = {}
            for k, i in idx.items():
                v = r[i] if i < len(r) else None
                if isinstance(v, (datetime.datetime, datetime.date)): v = v.strftime('%Y-%m-%d')
                d[k] = v
            out.write(json.dumps(d, ensure_ascii=False) + '\n'); n += 1
print('filas', n, 'columnas', list(idx))
