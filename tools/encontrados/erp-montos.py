"""Busca en Sheet1 de cada ERP las líneas cuyo Cargo o Abono esté en una lista de montos. argv: carpeta, montos.json [centavos], salida."""
import sys, json, os, re, openpyxl
carpeta, montos, salida = sys.argv[1], set(json.load(open(sys.argv[2]))), sys.argv[3]
out = []
for f in sorted(os.listdir(carpeta)):
    m = re.match(r'\d+\.-\s*([A-Z]{3})\s+ERP\.xlsx$', f)
    if not m: continue
    ws = openpyxl.load_workbook(os.path.join(carpeta, f), read_only=True, data_only=True)['Sheet1']; enc = None
    for r in ws.iter_rows(values_only=True):
        if enc is None:
            if r and 'NumPoliza' in [str(c) for c in r]: enc = [str(c) for c in r]
            continue
        d = dict(zip(enc, r))
        for k in ('Cargo', 'Abono'):
            v = d.get(k)
            if isinstance(v, (int, float)) and round(v * 100) in montos:
                out.append({'archivo': m.group(1), 'lado': k, **{a: (b if isinstance(b, (int, float)) or b is None else str(b)) for a, b in d.items()}}); break
json.dump(out, open(salida, 'w', encoding='utf-8'), ensure_ascii=False, default=str)
print('lineas', len(out))
