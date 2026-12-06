"""A short description of a Health parameter from MedlinePlus (U.S. National Library of
Medicine), looked up by name when the owner asks for it. Only the parameter's name leaves the
computer, never a value. A description is taken only when the name is the title (or another name)
of a MedlinePlus health topic; otherwise there is no answer and the page links to MedlinePlus'
own search."""

from __future__ import annotations

import html
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from .health import fold

URL = "https://wsearch.nlm.nih.gov/ws/query?db=healthTopics&retmax=8&term="
SEARCH = "https://vsearch.nlm.nih.gov/vivisimo/cgi-bin/query-meta?v%3Aproject=medlineplus&query="
SOURCE = "MedlinePlus, U.S. National Library of Medicine"


def search_url(name: str) -> str:
    return SEARCH + urllib.parse.quote(name)


def _text(raw: str | None) -> str:
    return " ".join(re.sub(r"<[^>]+>", " ", html.unescape(raw or "")).split())


def short(summary: str, limit: int = 240) -> str:
    """The first sentences of a summary, at most `limit` characters."""
    out = ""
    for sentence in re.split(r"(?<=[.!?])\s+", _text(summary)):
        if out and len(out) + len(sentence) + 1 > limit:
            break
        out = f"{out} {sentence}".strip()
    return out[: limit + 40]


def pick(xml: bytes, name: str) -> dict | None:
    """The topic whose title or other title is the name (folded); None when there is none."""
    want = fold(name)
    if not want:
        return None
    for doc in ET.fromstring(xml).iter("document"):
        titles: dict[str, list[str]] = {}
        for c in doc.findall("content"):
            titles.setdefault(c.get("name") or "", []).append(_text(c.text))
        names = [*titles.get("title", []), *titles.get("altTitle", [])]
        if want in {fold(n) for n in names} and titles.get("FullSummary"):
            return {
                "title": (titles.get("title") or [name])[0],
                "text": short(titles["FullSummary"][0]),
                "url": doc.get("url"),
            }
    return None


def fetch(name: str) -> bytes:
    req = urllib.request.Request(
        URL + urllib.parse.quote(name), headers={"User-Agent": "Trailbook"}
    )
    with urllib.request.urlopen(req, timeout=15) as r:  # noqa: S310 - a fixed https address
        return r.read()


def lookup(name: str) -> dict | None:
    """The description, or None when there is no sure match. A network problem raises OSError."""
    try:
        return pick(fetch(name), name)
    except ET.ParseError:
        return None
