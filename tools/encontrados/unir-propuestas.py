"""Une la tabla de propuestas de pagos no aplicados / no especificados de un mes.

  Lotes/Casas ......... propuestas-no-aplicados-AAAA-MM.csv (tools/encontrados/propuestas.cjs)
  Memorial/OOAM ....... propuestas-memorial-ooam-AAAA-MM.csv (motor de la sesión Memorial/OOAM; gana en sus filas)
  Traspasos (opcional)  comparacion-ti-lotes-casas-memorial-ooam-AAAA-MM.csv (separación TI de Lotes/Casas)
  Correcciones a mano . revision-propuestas.json (ganan sobre todo)

Uso: python unir-propuestas.py AAAA-MM <carpeta analisis>
Salida: <carpeta>/propuestas-unidas-AAAA-MM.csv (UTF-8 con BOM). Llave: empresa + póliza (solo dígitos).
"""
import json, os, re, sys
import polars as pl

sys.stdout.reconfigure(encoding='utf-8')
mes, carpeta = sys.argv[1], sys.argv[2]
aqui = os.path.dirname(os.path.abspath(__file__))
leer = lambda n: pl.read_csv(os.path.join(carpeta, n), infer_schema_length=0)
llave = lambda e, p: e + '|' + re.sub(r'\D', '', str(p))

a = leer(f'propuestas-no-aplicados-{mes}.csv')
b = leer(f'propuestas-memorial-ooam-{mes}.csv')
# el otro motor puede traer columnas nuevas al final (subconcepto, vencimiento): se agregan vacías a las mías
for c in b.columns:
    if c not in a.columns: a = a.with_columns(pl.lit(None, pl.Utf8).alias(c))
falta = [c for c in a.columns if c not in b.columns]
if falta:
    sys.exit(f'al CSV de Memorial/OOAM le faltan columnas: {falta}')
b = b.select(a.columns)
kb = {llave(r['empresa'], r['poliza']) for r in b.iter_rows(named=True)}
if len(kb) != b.height:
    sys.exit('llaves repetidas en el CSV de Memorial/OOAM')

filas = {llave(r['empresa'], r['poliza']): r for r in a.iter_rows(named=True)}
sin_mia = 0
for r in b.iter_rows(named=True):
    k = llave(r['empresa'], r['poliza'])
    if k not in filas: sin_mia += 1
    else:  # conservo mi acuerdo_lote si el otro motor no lo trae
        r['acuerdo_lote'] = r['acuerdo_lote'] or filas[k]['acuerdo_lote']
    filas[k] = r

ti_n = 0
ti = f'comparacion-ti-lotes-casas-memorial-ooam-{mes}.csv'
if os.path.exists(os.path.join(carpeta, ti)):
    for x in leer(ti).iter_rows(named=True):
        r = filas.get(llave(x['empresa'], x['poliza']))
        if r is None or r['motor'] != 'lotes-casas': continue
        r['traspaso'] = x['traspaso']
        r['evidencia'] = (r['evidencia'] or '') + ' | Traspaso: ' + x['traspaso'] + ' (' + (x['confianza'] or '') + ') — ' + (x['evidencia'] or '')
        ti_n += 1

# concepto de los no aplicados de Lotes/Casas (concepto-pendientes.py: Neodata aplicado o reglas validadas ≥80%)
con_n = 0
cp = f'concepto-pendientes-{mes}.csv'
if os.path.exists(os.path.join(carpeta, cp)):
    for x in leer(cp).iter_rows(named=True):
        r = filas.get(llave(x['empresa'], x['poliza']))
        if r is None or r['motor'] != 'lotes-casas': continue
        r['concepto'] = x['concepto']
        if 'vencimiento' in r: r['vencimiento'] = x['vencimiento'] or r.get('vencimiento')
        r['evidencia'] = (r['evidencia'] or '') + ' | Concepto (' + (x['confianza_concepto'] or '') + '): ' + (x['evidencia_concepto'] or '')
        con_n += 1

pistas = {}
comp = f'comparacion-lotes-memorial-ooam-{mes}.csv'
if os.path.exists(os.path.join(carpeta, comp)):
    for x in leer(comp).iter_rows(named=True):
        p = str(x['k']).replace(' ', '|').split('|')
        if len(p) >= 2 and x.get('lote_propuesto_el'):
            pistas[llave(p[0], p[1])] = (x['lote_propuesto_el'], x.get('origen_lote') or '')

man_n = 0
for c in json.load(open(os.path.join(aqui, 'revision-propuestas.json'), encoding='utf-8')).get(mes, []):
    k = llave(c['empresa'], c['poliza']); r = filas.get(k)
    if r is None:
        print('ojo: corrección sin renglón', k); continue
    for campo, v in c.items():
        if campo in r and campo not in ('empresa', 'poliza'): r[campo] = v
    if c.get('lote_de') == 'comparacion' and k in pistas:
        r['lote_propuesto'], origen = pistas[k]
        r['fuentes_lote'] = origen; r['fuentes_coinciden'] = '1'; r['acuerdo_lote'] = 'una sola fuente (' + origen + ')'
    man_n += 1

# "TRASPASO INTERNO" no es producto: un traspaso de Memorial sin resolver es Memorial con concepto POR REVISAR
for r in filas.values():
    if r['producto'] == 'TRASPASO INTERNO':
        r['producto'] = 'MEMORIAL' if r['motor'] == 'memorial' else 'POR CLASIFICAR'
        r['concepto'] = 'POR REVISAR'; r['traspaso'] = r['traspaso'] or 'revisar'
u = pl.DataFrame(list(filas.values()), schema={c: pl.Utf8 for c in a.columns}).sort('empresa', 'poliza')
u.write_csv(os.path.join(carpeta, f'propuestas-unidas-{mes}.csv'), include_bom=True)
m = u.with_columns(pl.col('monto').cast(pl.Float64))
print(f'{mes}: {u.height} filas, ${m["monto"].sum():,.2f} | Memorial/OOAM sin fila mía: {sin_mia} | TI aplicados: {ti_n} | correcciones: {man_n} | conceptos Lotes/Casas: {con_n}')
print('  motor', m.group_by('motor').len().sort('motor').rows())
print('  confianza', m.group_by('confianza').len().sort('len', descending=True).rows())
print('  traspaso', m.group_by('traspaso').agg(pl.len(), pl.col('monto').sum().round(2)).rows())
print('  por clasificar', m.filter(pl.col('producto') == 'POR CLASIFICAR').select('empresa', 'poliza', 'monto').rows())
print('  con lote/idVenta', m.filter((pl.col('lote_propuesto').fill_null('') != '') | (pl.col('id_venta').fill_null('') != '')).height,
      '| con concepto', m.filter(pl.col('concepto').fill_null('') != '').height)
