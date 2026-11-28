"""Who may read what: the MCP switch, the people shared, the token, the read-only database
connection and the signed download links."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from pathlib import Path

from .. import db, importer

SETTING_ENABLED = "mcp_enabled"
SETTING_PERSONS = "mcp_persons"
SETTING_TOKEN = "mcp_token"  # never in an export (backup.TRANSIENT_SETTINGS)
LINK_TTL_S = 30 * 60


def read_only(db_path: str | Path) -> sqlite3.Connection:
    """A connection that cannot write: the file opened read-only and `query_only` on top."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 10000")
    conn.execute("PRAGMA query_only = ON")
    return conn


def enabled(conn: sqlite3.Connection) -> bool:
    return db.get_setting(conn, SETTING_ENABLED) == "1"


def token(conn: sqlite3.Connection) -> str | None:
    return db.get_setting(conn, SETTING_TOKEN) or None


def persons(conn: sqlite3.Connection) -> list[str]:
    """The ids of the people shared that still exist, in the app's order."""
    try:
        chosen = json.loads(db.get_setting(conn, SETTING_PERSONS) or "[]")
    except ValueError:
        return []
    return [
        r["id"]
        for r in conn.execute("SELECT id FROM persons ORDER BY sort_order, label")
        if r["id"] in chosen and r["id"] != importer.UNASSIGNED
    ]


def new_token(conn: sqlite3.Connection) -> str:
    value = secrets.token_urlsafe(32)
    db.set_setting(conn, SETTING_TOKEN, value)
    return value


def save(conn: sqlite3.Connection, on: bool | None = None, chosen: list[str] | None = None) -> None:
    if chosen is not None:
        db.set_setting(conn, SETTING_PERSONS, json.dumps(chosen))
    if on is not None:
        db.set_setting(conn, SETTING_ENABLED, "1" if on else "0")
    if enabled(conn) and not token(conn):
        new_token(conn)


# ---- download links ------------------------------------------------------------------------


def _sign(secret: str, body: str) -> str:
    return hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()[:40]


def ticket(secret: str, what: dict, ttl: int = LINK_TTL_S) -> str:
    """A link part that allows one download for a while: the request and its end, signed with the
    token (a new token ends every link)."""
    data = json.dumps({**what, "until": int(time.time()) + ttl}, separators=(",", ":"))
    body = base64.urlsafe_b64encode(data.encode()).decode().rstrip("=")
    return f"{body}.{_sign(secret, body)}"


def open_ticket(secret: str, value: str) -> dict | None:
    """What a ticket allows; None when it is not ours or too old."""
    body, _, signature = value.partition(".")
    if not signature or not hmac.compare_digest(signature.encode(), _sign(secret, body).encode()):
        return None
    try:
        what = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    except ValueError:
        return None
    return what if what.get("until", 0) >= time.time() else None
