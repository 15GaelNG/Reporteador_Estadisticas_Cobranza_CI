"""Empaque de artefactos: JSON compacto → gzip 9 (mtime=0) → base64 (.b64).

Mismo método que el sistema de casas del compañero, para que ambos lados lean los archivos del otro:
Apps Script lee los archivos de Drive como texto y un binario se corrompe en ese camino; en base64 pasa sin problemas.
mtime=0: si los datos no cambian, el archivo sale idéntico (mismo md5) y no se vuelve a subir.
"""
import base64
import gzip
import json
import zlib


def empacar(obj) -> str:
    crudo = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str).encode("utf-8")
    return base64.b64encode(gzip.compress(crudo, 9, mtime=0)).decode("ascii")


def desempacar(texto: str | bytes):
    if isinstance(texto, str):
        texto = texto.encode("ascii")
    return json.loads(gzip.decompress(base64.b64decode(texto.strip())).decode("utf-8"))


def pedazo(lote: str, n: int) -> int:
    """Pedazo de un lote: crc32(lote) % n (el navegador calcula lo mismo para abrir solo su pedazo)."""
    return zlib.crc32(str(lote).encode("utf-8")) % n
