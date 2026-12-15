"""Extrae los renglones de la pestaña de noviembre de cada libro (copias locales) a un JSON."""
import sys, json, re, openpyxl, datetime, collections
idx = json.load(open(sys.argv[1], encoding='utf-8'))
salida = sys.argv[2]
mes_re = re.compile(sys.argv[3] if len(sys.argv) > 3 else r'NOV', re.I)
filas = []; hdr_todas = collections.Counter()
def txt(v):
    if v is None: return ''
    if isinstance(v, (datetime.datetime, datetime.date)): return v.strftime('%Y-%m-%d')
    return str(v).strip()
for h in idx['hechos']:
    wb = openpyxl.load_workbook(h['archivo'], read_only=True, data_only=True)
    hojas = [s for s in wb.sheetnames if mes_re.search(s)]
    if not hojas: continue
    ws = wb[hojas[0]]
    enc = None
    for i, r in enumerate(ws.iter_rows(values_only=True)):
        if enc is None:
            t = [txt(c).upper() for c in r]
            if 'CONCEPTO' in t:
                # algunos libros traen la primera columna sin nombre o como "F": es el ID del renglón
                if t and t[0] in ('', 'F') and 'ID' not in t: t[0] = 'ID'
                enc = t; hdr_todas[' | '.join(x for x in t if x)] += 1
            continue
        d = {enc[j]: r[j] for j in range(min(len(enc), len(r))) if enc[j]}
        ing = d.get('INGRESOS'); egr = d.get('EGRESOS')
        if not isinstance(ing, (int, float)) and not isinstance(egr, (int, float)): continue
        filas.append({'razon': h['razon'], 'libro': h['nombre'], 'fila': i + 1, 'pestaña': hojas[0],
                      **{k: (txt(v) if not isinstance(v, (int, float)) else v) for k, v in d.items()}})
json.dump({'filas': filas}, open(salida, 'w', encoding='utf-8'), ensure_ascii=False)
print('renglones', len(filas))
for k, v in hdr_todas.most_common(): print(v, k)
