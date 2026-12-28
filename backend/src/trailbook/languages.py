"""The languages of the interface (docs/SPEC.md › Languages).

English is the text in the code. `lang/<code>.json` holds a language: {"name": its own name,
"strings": {English text: translation}}; `lang/errors.json` the server's messages with values in
them ("{0}"), which the browser recognises by pattern. A new language is a new file."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from functools import cache, lru_cache
from pathlib import Path

from . import countries, db

LANG_DIR = Path(__file__).parent / "lang"
DEFAULT = "en"


@cache
def _read(name: str, _changed: int) -> dict | list:
    return json.loads((LANG_DIR / f"{name}.json").read_text(encoding="utf-8"))


def read(name: str) -> dict | list:
    return _read(name, (LANG_DIR / f"{name}.json").stat().st_mtime_ns)


@cache
def available() -> list[tuple[str, str]]:
    """(code, own name) of every language: English, then by name."""
    codes = [p.stem for p in LANG_DIR.glob("*.json") if p.stem != "errors"]
    found = sorted(((c, read(c)["name"]) for c in codes), key=lambda x: x[1].casefold())
    return [(DEFAULT, "English"), *found]


def current(conn: sqlite3.Connection, accept: str | None = None) -> str:
    """The language chosen in Settings; until someone chooses, the browser's (`accept`)."""
    code = db.get_setting(conn, "language")
    return code if code in dict(available()) else of_browser(accept)


def of_browser(accept: str | None) -> str:
    """The first language of an Accept-Language header we have ("pt-PT" takes "pt-BR"), else
    English."""
    asked = []
    for part in (accept or "").split(","):
        tag, _, quality = part.strip().lower().partition(";q=")
        try:
            weight = float(quality or 1)
        except ValueError:
            continue
        if tag and weight > 0:
            asked.append((-weight, len(asked), tag))
    codes = [code for code, _ in available()]
    for _, _, tag in sorted(asked):
        for code in codes:
            if code.lower() == tag:
                return code
        for code in codes:
            if code.lower().split("-")[0] == tag.split("-")[0]:
                return code
    return DEFAULT


def address(code: str) -> str:
    """Where index.html gets the texts of a language: the language and the hash of its content
    are in the address, so no cache on the way can answer with another language."""
    return f"api/lang.js?lang={code}&amp;v={script(code)[1].strip(chr(34))}"


def script(code: str) -> tuple[bytes, str]:
    """lang.js for a language and its ETag."""
    names = () if code == DEFAULT else (code, "errors")
    return _script(code, tuple((LANG_DIR / f"{n}.json").stat().st_mtime_ns for n in names))


@lru_cache(maxsize=2)  # every page load asks for it
def _script(code: str, _changed: tuple) -> tuple[bytes, str]:
    if code == DEFAULT:
        body = b"window.TB_LANG = null;\n"
    else:
        data = {
            "code": code,
            "strings": read(code)["strings"],
            "errors": read("errors"),
            "countries": {name: c for c, name in countries.names().items()},
        }
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        body = f"window.TB_LANG = {text};\n".encode()
    return body, f'"{hashlib.sha1(body).hexdigest()[:16]}"'
