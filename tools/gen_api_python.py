#!/usr/bin/env python3
"""Arma la referencia de la API de Python a partir de los docstrings.

Recorre lo que cada módulo público exporta y escribe una página por módulo en
`docs/api/python/`. No depende de nada más que del paquete instalado con sus extras.

Uso, desde `python/`: `uv run python ../tools/gen_api_python.py`. Con `--check` no escribe
nada: falla si una clase o una función pública no tiene docstring.
"""

from __future__ import annotations

import dataclasses
import importlib
import inspect
import shutil
import sys
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from types import ModuleType

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "api" / "python"
# Los mismos módulos que la página de compatibilidad declara como API pública.
MODULES = [
    "omniwebhook",
    "omniwebhook.standard",
    "omniwebhook.postgres",
    "omniwebhook.sqlite",
    "omniwebhook.redis",
    "omniwebhook.key_value",
    "omniwebhook.firestore",
    "omniwebhook.httpx",
    "omniwebhook.starlette",
    "omniwebhook.django",
    "omniwebhook.discord",
    "omniwebhook.otel",
    "omniwebhook.testing",
]
FRONT_MATTER = "---\neditLink: false\nlastUpdated: false\n---\n\n"


def public_names(module: ModuleType) -> list[str]:
    names = getattr(module, "__all__", None)
    return sorted(names if names is not None else (n for n in dir(module) if not n.startswith("_")))


def docstring(thing: object) -> str:
    """El docstring propio, sin el que `dataclass` inventa a partir de los campos."""
    if inspect.isclass(thing):
        text = thing.__dict__.get("__doc__")
        if text and dataclasses.is_dataclass(thing) and text.startswith(f"{thing.__name__}("):
            return ""
        return inspect.cleandoc(text) if text else ""
    return inspect.getdoc(thing) or ""


def signature(name: str, thing: object) -> str:
    if not callable(thing):
        return name
    try:
        parameters = list(inspect.signature(thing).parameters.values())
        returns = inspect.signature(thing).return_annotation
    except (TypeError, ValueError):
        return name
    if inspect.isclass(thing) or returns is inspect.Signature.empty:
        suffix = ""
    else:
        suffix = f" -> {returns if isinstance(returns, str) else inspect.formatannotation(returns)}"
    if len(parameters) <= 1:
        return f"{name}({', '.join(str(p) for p in parameters)}){suffix}"
    lines, keyword_only, positional_only = [], False, False
    for parameter in parameters:
        if parameter.kind is parameter.KEYWORD_ONLY and not keyword_only:
            lines.append("    *,")
            keyword_only = True
        if parameter.kind is parameter.VAR_POSITIONAL:
            keyword_only = True
        if positional_only and parameter.kind is not parameter.POSITIONAL_ONLY:
            lines.append("    /,")
            positional_only = False
        positional_only = positional_only or parameter.kind is parameter.POSITIONAL_ONLY
        lines.append(f"    {parameter},")
    return f"{name}(\n" + "\n".join(lines) + f"\n){suffix}"


def code(text: str) -> str:
    return f"```py\n{text}\n```\n"


def prose(text: str) -> str:
    # `v-pre`: el texto de un docstring no es una plantilla, aunque tenga llaves.
    return f"::: v-pre\n{text}\n:::\n" if text else ""


def is_protocol(thing: type) -> bool:
    return bool(getattr(thing, "_is_protocol", False))


def render_class(name: str, thing: type) -> str:
    plain = is_protocol(thing) or issubclass(thing, BaseException)
    parts = [f"## {name}\n", code(f"class {name}" if plain else f"class {signature(name, thing)}")]
    parts.append(prose(docstring(thing)))
    methods = [
        (method_name, method)
        for method_name, method in inspect.getmembers(thing, inspect.isroutine)
        if not method_name.startswith("_")
    ]
    for method_name, method in methods:
        parts.append(f"### {name}.{method_name}\n")
        parts.append(code(signature(method_name, method)))
        parts.append(prose(inspect.getdoc(method) or ""))
    return "\n".join(part for part in parts if part)


def render_module(module_name: str) -> tuple[str, list[str]]:
    module = importlib.import_module(module_name)
    functions, classes, others, missing = [], [], [], []
    for name in public_names(module):
        thing = getattr(module, name)
        if inspect.isclass(thing):
            classes.append(render_class(name, thing))
        elif inspect.isroutine(thing):
            functions.append(
                "\n".join(
                    part
                    for part in (f"## {name}\n", code(signature(name, thing)), prose(docstring(thing)))
                    if part
                )
            )
        else:
            others.append(f"## {name}\n\n" + code(f"{name} = {thing!r}"))
            continue
        if not docstring(thing):
            missing.append(f"{module_name}.{name}")
    page = [FRONT_MATTER + f"# `{module_name}`\n", prose(inspect.getdoc(module) or "")]
    page.append(code(f"from {module_name} import ..."))
    page += functions + classes + others
    return "\n".join(part for part in page if part), missing


def main() -> int:
    check = "--check" in sys.argv[1:]
    pages, missing = {}, []
    for module_name in MODULES:
        pages[module_name], without = render_module(module_name)
        missing += without
    if missing:
        print("Sin docstring:", *missing, sep="\n  ")
        return 1
    if check:
        print("Todo lo público de Python tiene docstring.")
        return 0
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    rows = []
    for module_name, page in pages.items():
        (OUT / f"{module_name}.md").write_text(page, encoding="utf-8")
        summary = (inspect.getdoc(importlib.import_module(module_name)) or "").split("\n")[0]
        rows.append(f"| [`{module_name}`]({module_name}.md) | {summary} |")
    index = FRONT_MATTER + "# Referencia de la API de Python\n\n"
    index += "Sale de los docstrings del código, una página por módulo público.\n\n"
    index += "| Módulo | Qué trae |\n|---|---|\n" + "\n".join(rows) + "\n"
    (OUT / "index.md").write_text(index, encoding="utf-8")
    print(f"Referencia de Python escrita en {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
