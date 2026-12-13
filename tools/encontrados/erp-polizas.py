"""Busca en Sheet1 (todas las líneas de póliza) del ERP las pólizas pedidas: argv[1]=carpeta ERP, argv[2]=json {empresa:[num,...]}, argv[3]=salida."""
import sys, json, os, re, openpyxl
carpeta, pedidas, salida = sys.argv[1], json.load(open(sys.argv[2], encoding='utf-8')), sys.argv[3]
out = []
for f in os.listdir(carpeta):
    m = re.match(r'\d+\.-\s*([A-Z]{3})\s+ERP\.xlsx$', f)
    if not m or m.group(1) not in pedidas: continue
    emp = m.group(1); quiero = set(str(x) for x in pedidas[emp])
    wb = openpyxl.load_workbook(os.path.join(carpeta, f), read_only=True, data_only=True)
    ws = wb['Sheet1']; enc = None
    for r in ws.iter_rows(values_only=True):
        if enc is None:
            if r and 'NumPoliza' in [str(c) for c in r]: enc = [str(c) for c in r]
            continue
        d = dict(zip(enc, r))
        if str(d.get('NumPoliza')) in quiero and str(d.get('TipoPoliza')) == 'IC':
            out.append({'empresa': emp, **{k: (v if isinstance(v, (int, float)) or v is None else str(v)) for k, v in d.items()}})
json.dump(out, open(salida, 'w', encoding='utf-8'), ensure_ascii=False, default=str)
print('lineas', len(out))
