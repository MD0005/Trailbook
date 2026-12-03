"""Backgrounds of the activity thumbnails (Activities › Tiles): how they look (one setting for
everyone, light and dark theme apart) and a cache of the drawn images.

The browser draws them (base map tiles, colours, relief); the server only keeps the image of the
newest CACHED activities of each person under
`<data>/thumbs/<theme>/` (JPEG). The route is not part of
the image. Only the standard library.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from pathlib import Path

from . import basemap, db

CACHED = 100  # newest activities with a route kept, per person
MAX_BYTES = 300_000
THEMES = ("light", "dark")
TONES = (
    "pale",
    "pale-dark",
    "faded",
    "original",
    "muted",
    "grayscale",
    "soft-dark",
    "slate",
    "dusk",
    "dark",
)
DEFAULTS = {
    "light": {"source": "hot", "tone": "pale", "relief": "on"},
    "dark": {"source": "hot", "tone": "pale-dark", "relief": "on"},
}
_KEY = re.compile(r"\d{1,2}(\.-?\d{1,9}){2}")  # the image's place on the map: zoom.x.y
_JPEG = b"\xff\xd8\xff"


def folder(db_path: str | Path) -> Path:
    return Path(db_path).resolve().parent / "thumbs"


def settings(conn: sqlite3.Connection) -> dict:
    saved = json.loads(db.get_setting(conn, "thumbs") or "{}")
    return {t: {**DEFAULTS[t], **saved.get(t, {})} for t in THEMES}


def version(one: dict) -> str:
    return hashlib.sha1(json.dumps(one, sort_keys=True).encode()).hexdigest()[:8]


def _check(one) -> dict:
    allowed = {
        "source": ("none", *basemap.SOURCES),
        "tone": TONES,
        "relief": ("on", "off"),
    }
    if not isinstance(one, dict) or any(one.get(k) not in v for k, v in allowed.items()):
        raise ValueError("unknown thumbnail setting")
    return {k: one[k] for k in allowed}


def _clear(directory: Path) -> None:
    for path in directory.glob("*"):
        path.unlink(missing_ok=True)


def save_settings(conn: sqlite3.Connection, db_path: str | Path, changes: dict) -> None:
    """Keep the new look of one or both themes; the images of a theme that changed go."""
    now = settings(conn)
    new = {**now, **{t: _check(changes[t]) for t in THEMES if t in changes}}
    db.set_setting(conn, "thumbs", json.dumps(new))
    for theme in THEMES:
        if new[theme] != now[theme]:
            _clear(folder(db_path) / theme)


def status(conn: sqlite3.Connection, db_path: str | Path) -> dict:
    """{settings, versions, have: {theme: {activity id: key}}}"""
    now = settings(conn)
    versions = {t: version(now[t]) for t in THEMES}
    have: dict[str, dict[str, str]] = {t: {} for t in THEMES}
    for theme in THEMES:
        for path in (folder(db_path) / theme).glob("*.jpg"):
            parts = path.stem.split("_")
            if len(parts) == 3 and parts[1] == versions[theme]:
                have[theme][parts[0]] = parts[2]
    return {"settings": now, "versions": versions, "have": have}


def path_of(db_path, theme: str, activity_id: int, v: str, key: str) -> Path | None:
    if theme not in THEMES or not _KEY.fullmatch(key) or not v.isalnum():
        return None
    return folder(db_path) / theme / f"{activity_id}_{v}_{key}.jpg"


def _newest(conn: sqlite3.Connection) -> set[int]:
    rows = conn.execute(
        """SELECT id FROM (SELECT id, ROW_NUMBER() OVER
               (PARTITION BY person_id ORDER BY start_time_utc DESC) AS n
               FROM activities WHERE has_gps = 1) WHERE n <= ?""",
        (CACHED,),
    )
    return {r[0] for r in rows}


def store(conn, db_path, theme: str, activity_id: int, v: str, key: str, data: bytes) -> bool:
    """Keep one image; False when it is not kept (an older activity, or the look has changed).
    Images of activities no longer among the newest are removed."""
    path = path_of(db_path, theme, activity_id, v, key)
    if path is None or not data.startswith(_JPEG) or len(data) > MAX_BYTES:
        raise ValueError("not a thumbnail")
    if v != version(settings(conn)[theme]):
        return False
    keep = _newest(conn)
    if activity_id not in keep:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    for old in path.parent.glob("*.jpg"):
        number = old.stem.split("_")[0]
        if not number.isdigit() or int(number) == activity_id or int(number) not in keep:
            old.unlink(missing_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)
    return True
