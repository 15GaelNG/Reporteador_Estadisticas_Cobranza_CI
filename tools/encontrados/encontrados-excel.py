"""Excel de los Encontrados: un renglón por pago con su producto, tipo de movimiento y el comentario de por qué.
argv: entrada.json (encontrados-con-comentario.json), salida.xlsx"""
import sys, json, collections
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
R = json.load(open(sys.argv[1], encoding='utf-8')); out = sys.argv[2]
MARINO = PatternFill('solid', fgColor='06263A'); BLANCO = Font(color='FFFFFF', bold=True)
MON = '#,##0.00;-#,##0.00'
wb = Workbook()

def encabezado(ws, fila):
    for c in ws[fila]:
        c.fill = MARINO; c.font = BLANCO; c.alignment = Alignment(wrap_text=True, vertical='center')

# ---------- Resumen ----------
ws = wb.active; ws.title = 'Resumen'
ws.append(['Encontrados de noviembre 2026 · a qué producto pertenece cada peso']); ws['A1'].font = Font(bold=True, size=14, color='06263A')
ws.append(['Encontrados = depósitos que el ERP registró en pólizas IC pero que no estaban aplicados en Neodata (Comer) al corte.'])
ws.append(['Se cruzaron con: libros de bancos de Administración (oct–dic), depósitos de Neodata (nov–dic), catálogo de clientes de Neodata (referencia bancaria) y CRM Casas. Solo lectura; descargas del 12/12/2026.'])
ws.append([])
ws.append(['Producto', 'Pago de cliente', 'Reubicación (no es dinero nuevo)', 'Otros', 'Total', 'Pagos']); encabezado(ws, ws.max_row)
prods = collections.OrderedDict()
for r in R:
    p = prods.setdefault(r['producto_final'], [0.0, 0.0, 0.0, 0])
    i = 1 if r['tipo'].startswith('Reubicación') else 0 if r['tipo'].startswith('Pago de cliente') else 2
    p[i] += r['monto']; p[3] += 1
for k, v in sorted(prods.items(), key=lambda x: -sum(x[1][:3])):
    ws.append([k, round(v[0], 2), round(v[1], 2), round(v[2], 2), round(sum(v[:3]), 2), v[3]])
tot = [sum(v[i] for v in prods.values()) for i in range(4)]
ws.append(['TOTAL', round(tot[0], 2), round(tot[1], 2), round(tot[2], 2), round(sum(tot[:3]), 2), int(tot[3])])
for c in ws[ws.max_row]: c.font = Font(bold=True)
for row in ws.iter_rows(min_row=6, max_row=ws.max_row, min_col=2, max_col=5):
    for c in row: c.number_format = MON
ws.append([])
ws.append(['Cómo leerlo']); ws.cell(ws.max_row, 1).font = Font(bold=True, color='06263A')
for t in [
    '• Producto: a quién pertenece el dinero. Es lo que se pidió ubicar.',
    '• Tipo: «Pago de cliente» es dinero nuevo. «Recibido en otra cuenta del grupo»: el cliente depositó en una cuenta de otra empresa y Administración se lo pasó a la que le toca (sigue siendo dinero nuevo). «Reubicación»: dinero que el cliente ya había pagado por otro lote y se movió a este; tiene producto, pero no es dinero nuevo para el grupo.',
    '• Confianza: alta = 3 o más fuentes, o el libro de Administración por número de póliza más otra fuente. Media = dos fuentes, o fuentes que no coinciden y se decidió a mano (el comentario explica). Baja = una sola fuente.',
    '• «Revisado a mano» al inicio del comentario: casos que se revisaron uno por uno y se corrigieron o confirmaron con evidencia del libro, Neodata o el CRM.',
    '• Comentario: por qué se decidió así y qué otras fuentes lo confirman. Cada pago trae el libro y la fila de Administración donde está.',
    '• Núm. fuentes: cuántas fuentes independientes respaldan el producto (libro Admon, Neodata, póliza ERP, referencia bancaria, CRM Casas).',
]:
    ws.append([t])
ws.append([])
ws.append(['Respaldo', 'Pagos', 'Monto']); encabezado(ws, ws.max_row)
b = collections.Counter(); bm = collections.Counter()
for r in R:
    k = '3 o más fuentes' if r.get('n', 0) >= 3 else f"{r.get('n', 0)} fuente(s)"; b[k] += 1; bm[k] += r['monto']
for k in ['3 o más fuentes', '2 fuente(s)', '1 fuente(s)', '0 fuente(s)']:
    if b[k]: ws.append([k, b[k], round(bm[k], 2)]); ws.cell(ws.max_row, 3).number_format = MON
ws.append([])
ws.append(['Confianza', 'Pagos', 'Monto']); encabezado(ws, ws.max_row)
for k in ['alta', 'media', 'baja']:
    xs = [r for r in R if r.get('confianza') == k]
    ws.append([k, len(xs), round(sum(r['monto'] for r in xs), 2)]); ws.cell(ws.max_row, 3).number_format = MON
ws.column_dimensions['A'].width = 34
for col in 'BCDE': ws.column_dimensions[col].width = 18
ws.column_dimensions['F'].width = 9

# ---------- Detalle ----------
enc = ['Empresa', 'Cuenta', 'Fecha', 'Póliza', 'Folio depósito', 'Monto', 'Producto', 'Tipo', 'Confianza', 'Comentario', 'Núm. fuentes', 'Fuentes',
       'Libro Admon', 'Pestaña', 'Fila', 'Concepto Admon', 'Lote Admon', 'Observaciones Admon',
       'Contrato Neodata', 'Aplicación Neodata', 'Monto Neodata', 'Referencia', 'Contrato por referencia', 'Contrato en póliza', 'Proceso en CRM Casas']
anch = [8, 14, 11, 10, 11, 13, 14, 24, 10, 90, 8, 30, 30, 9, 6, 28, 20, 28, 20, 13, 13, 13, 22, 20, 18]
def fila(r):
    return [r['empresa'], r['cuenta'], r['fecha'], r['poliza'], r['folio'], r['monto'], r['producto_final'], r['tipo'], r.get('confianza', ''), r['comentario'], r.get('n', 0), ' + '.join(r.get('fuentes', [])),
            r['libro'], (r['libro_mes'] or '').upper(), r['libro_fila'], r['libro_concepto'], r['libro_lote'], r['libro_obs'],
            r['neo_contrato'], r['neo_aplicacion'], r['neo_monto'], r.get('ref', ''), r.get('ref_contrato', ''), r['contrato_erp'], r.get('crm_casas', '')]
def hoja(nombre, filas):
    w = wb.create_sheet(nombre); w.append(enc); encabezado(w, 1)
    for r in filas: w.append(fila(r))
    for i, a in enumerate(anch, 1): w.column_dimensions[get_column_letter(i)].width = a
    for c in list(w['F'])[1:] + list(w['U'])[1:]: c.number_format = MON
    for c in list(w['J'])[1:]: c.alignment = Alignment(wrap_text=True, vertical='top')
    w.freeze_panes = 'G2'; w.auto_filter.ref = w.dimensions
hoja('Detalle', R)
hoja('Revisados a mano', [r for r in R if r['comentario'].startswith('Revisado a mano') or r.get('confianza') != 'alta'])
hoja('Reubicaciones', [r for r in R if r['tipo'].startswith('Reubicación')])
hoja('Por identificar', [r for r in R if r['producto_final'] == 'POR IDENTIFICAR'])
wb.save(out); print('ok', out, len(R))
