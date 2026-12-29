"""Cobranza · caché del análisis de cobranza: fotos de cartera y pagos en parquet, con los nombres de cartera.py.

Lee config.json (junto a este archivo) → analisis.cache. Deja ahí:
  fotos/<nombre>.parquet + fotos/indice.json   {nombre: {fecha, hora, origen, filas}}
  pagos/<fuente>_<AAAA-MM>.parquet             editado_ (hoja Editado, con Obs CI 1), neo_ (anual de CI o NeoData)

  fotos.py libros <carpeta de los libros de CI>          una foto por hoja CONTRATADO* de cada libro y los NEO_* del anual
  fotos.py api <filas.jsonl de dl gph/cartera>           foto de la API de Cobranza (fecha y hora del manifiesto de dl)
  fotos.py ti <reporte de lotes de TI> AAAA-MM-DD        foto de TI (sirve para estatus, empresa y qué lotes había)
  fotos.py editado <carpeta con los *COMER_.xlsx> AAAA-MM   pagos del mes (Obs CI 1: corriente, vencido, adelantado…)
  fotos.py neo <pagos.parquet de dl neo payments> AAAA-MM   pagos de NeoData sin Obs CI 1 (solo sirven para reconstruir)

Los archivos de entrada son descargas: se leen como datos, nunca se ejecutan.
"""
import datetime as dt
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polars as pl  # noqa: E402

import cartera as C  # noqa: E402
import libros as L  # noqa: E402

AQUI = os.path.dirname(os.path.abspath(__file__))
MESES_ANUAL = {'NEO_ENE': 1, 'NEO_FEB': 2, 'NEO_MAR': 3, 'NEO_ABR': 4, 'NEO_MAY': 5, 'NEO_JUN': 6,
               'NEO_JUL': 7, 'NEO_AGO': 8, 'NEO_SEP': 9, 'NEO_OCT': 10, 'NEO_NOV': 11, 'NEO_DIC': 12}


def cache():
    c = json.load(open(os.path.join(AQUI, 'config.json'), encoding='utf-8'))['analisis']['cache']
    for d in ('fotos', 'pagos'):
        os.makedirs(os.path.join(c, d), exist_ok=True)
    return c


def indice(c, nombre=None, datos=None):
    ruta = os.path.join(c, 'fotos', 'indice.json')
    idx = json.load(open(ruta, encoding='utf-8')) if os.path.exists(ruta) else {}
    if nombre:
        idx[nombre] = datos
        json.dump(dict(sorted(idx.items())), open(ruta, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return idx


def foto(c, nombre, f, fecha, hora, origen):
    f.write_parquet(os.path.join(c, 'fotos', nombre + '.parquet'))
    indice(c, nombre, {'fecha': fecha, 'hora': hora, 'origen': origen, 'filas': f.height})
    print(f'{nombre}: {f.height} filas · {fecha} {"" if hora is None else str(hora) + " h"} · {origen}')


def fecha_export(nombre):
    """«Cartera clientes-9_11_2026, 5_40_12 p. m..xlsx» → ('2026-11-09', 17)."""
    m = re.search(r'clientes-(\d+)_(\d+)_(\d{4}), (\d+)_(\d+)_\d+\s*([ap])?', nombre)
    d = dt.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    return d.isoformat(), int(m.group(4)) % 12 + (12 if (m.group(6) or 'a') == 'p' else 0)


def libros(c, raiz):
    for carpeta in sorted(glob.glob(os.path.join(raiz, '0*'))):
        cand = [f for f in glob.glob(os.path.join(carpeta, '*Cobranza*.xlsx')) if '~$' not in f and 'Original antes' not in f]
        if not cand:
            continue
        libro = cand[0]
        mes, prob = L.mes_de(os.path.basename(libro)), '_PROB' in libro.upper()
        # la fecha de cada foto: la del archivo exportado que CI pegó (si está junto al libro); si no, último día y día 1
        exp = sorted(fecha_export(os.path.basename(f)) for f in glob.glob(os.path.join(carpeta, '**', 'Cartera clientes-*.xlsx'), recursive=True))
        y, m = map(int, mes.split('-'))
        for cual, k in (('cierre', 0), ('dia1', 1)):
            if len(exp) == 2 and not prob:
                fe, hora = exp[k]
            else:
                fe, hora = ((dt.date(y, m, 1) - dt.timedelta(days=1)) if cual == 'cierre' else dt.date(y, m, 1)).isoformat(), None
            foto(c, f'{mes}_{cual}', C.foto_libro(libro, cual), fe, hora, 'libro CI' + (' _PROB' if prob else ''))
    for anual in glob.glob(os.path.join(raiz, '*Anual*', '*Neodata Anual*.xlsx')):
        import fastexcel
        y = re.search(r'(20\d\d)', os.path.basename(anual)).group(1)
        for h in fastexcel.read_excel(anual).sheet_names:
            if h.upper() in MESES_ANUAL:
                p = C.normalizar_pagos(C.leer_excel(anual, h))
                p.write_parquet(os.path.join(c, 'pagos', f'neo_{y}-{MESES_ANUAL[h.upper()]:02d}.parquet'))
                print(f'pagos {h}: {p.height} filas · aplicados {p["fapl"].min()} a {p["fapl"].max()}')


def api(c, ruta):
    man = os.path.join(os.path.dirname(ruta), 'manifiesto.json')
    cuando = json.load(open(man, encoding='utf-8'))['ultima']['fecha'] if os.path.exists(man) else None
    if not cuando:
        cuando = dt.datetime.fromtimestamp(os.path.getmtime(ruta)).isoformat()
    t = dt.datetime.fromisoformat(cuando)
    foto(c, 'api_' + t.date().isoformat(), C.foto_api(ruta), t.date().isoformat(), t.hour, 'API de Cobranza')


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    c, que, ruta = cache(), sys.argv[1], sys.argv[2]
    if que == 'libros':
        libros(c, ruta)
    elif que == 'api':
        api(c, ruta)
    elif que == 'ti':
        foto(c, 'ti_' + sys.argv[3], C.foto_ti(ruta), sys.argv[3], None, 'reporte de TI')
    elif que in ('editado', 'neo'):
        mes = sys.argv[3]
        if que == 'editado':
            partes = [C.editado(f) for f in sorted(glob.glob(os.path.join(ruta, '*COMER_.xlsx'))) if ' GPH ' not in os.path.basename(f)]
            p = pl.concat(partes, how='vertical_relaxed')
        else:
            p = C.normalizar_pagos(pl.read_parquet(ruta))
        p.write_parquet(os.path.join(c, 'pagos', f'{que}_{mes}.parquet'))
        print(f'pagos {que} {mes}: {p.height} filas · aplicados {p["fapl"].min()} a {p["fapl"].max()}')
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
