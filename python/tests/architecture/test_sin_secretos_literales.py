"""Ningún archivo trae escrito un texto con la forma de un secreto de firma.

Los detectores de secretos no distinguen uno inventado de uno real. Los tests los arman con
`tests.support.secretos` (`test/support/secrets.ts` en TypeScript). Quedan afuera los vectores
de conformidad y su generador, que son datos y están exceptuados en `.github/secret_scanning.yml`.
"""

import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[3]
FORMA = re.compile(r"wh(?:sec|sk)_[A-Za-z0-9+/]{20,}")
CARPETAS = ("ts", "python", "tools", "examples", "docs", ".github")
SIN_MIRAR = {"node_modules", "dist", ".venv", "__pycache__", "coverage", ".astro", ".git"}
EXCEPTUADOS = {"tools/gen_vectors.py"}
TEXTO = {".py", ".ts", ".mts", ".mjs", ".js", ".json", ".md", ".mdx", ".yml", ".yaml", ".toml"}


def _archivos() -> list[Path]:
    return [
        ruta
        for carpeta in CARPETAS
        for ruta in (RAIZ / carpeta).rglob("*")
        if SIN_MIRAR.isdisjoint(ruta.parts) and ruta.suffix in TEXTO and ruta.is_file()
    ]


def test_ningun_archivo_trae_un_secreto_escrito() -> None:
    hallados = []
    for ruta in _archivos():
        relativa = ruta.relative_to(RAIZ).as_posix()
        if relativa in EXCEPTUADOS:
            continue
        for numero, linea in enumerate(ruta.read_text(encoding="utf-8").splitlines(), 1):
            if FORMA.search(linea):
                hallados.append(f"{relativa}:{numero}")
    assert hallados == []
