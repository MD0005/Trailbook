"""Who may read what: the MCP switch, the data groups each person shares,
the token, the read-only database connection and the signed download links."""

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
# what a person can share, each on its own (docs/SPEC.md §12e)
# health: read the medical log; health_write: add and change entries (docs/SPEC.md §12g)
GROUPS = ("activities", "sleep", "travel", "fitness", "health", "health_write")
# a person shared before there were groups: what the MCP could read then (travel came later)
BEFORE_GROUPS = ("activities", "sleep", "fitness")


def read_only(db_path: str | Path) -> sqlite3.Connection:
    """A connection that cannot write: the file opened read-only and `query_only` on top."""
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    conn = sqlite3.connect(uri, uri=True, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 10000")
    conn.execute("PRAGMA query_only = ON")
    return conn


def _health_only(action, arg1, arg2, dbname, source) -> int:
    """SQLite authorizer: reading is free, writing only to the health_* tables."""
    if action in (sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE):
        return sqlite3.SQLITE_OK if str(arg1).startswith("health_") else sqlite3.SQLITE_DENY
    if action in (
        sqlite3.SQLITE_READ,
        sqlite3.SQLITE_SELECT,
        sqlite3.SQLITE_FUNCTION,
        sqlite3.SQLITE_TRANSACTION,
        sqlite3.SQLITE_SAVEPOINT,
        sqlite3.SQLITE_RECURSIVE,
    ):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def health_writer(db_path: str | Path) -> sqlite3.Connection:
    """A short-lived writable connection that may change nothing but the health_* tables
    (the only write the MCP has)."""
    conn = db.connect(db_path, apply_migrations=False)
    conn.set_authorizer(_health_only)
    return conn


def enabled(conn: sqlite3.Connection) -> bool:
    return db.get_setting(conn, SETTING_ENABLED) == "1"


def token(conn: sqlite3.Connection) -> str | None:
    return db.get_setting(conn, SETTING_TOKEN) or None


def grants(conn: sqlite3.Connection) -> dict[str, list[str]]:
    """{person id: the data groups shared} of the people who still exist and share something,
    in the app's order."""
    try:
        chosen = json.loads(db.get_setting(conn, SETTING_PERSONS) or "{}")
    except ValueError:
        return {}
    if isinstance(chosen, list):
        chosen = dict.fromkeys(chosen, BEFORE_GROUPS)
    out = {}
    for r in conn.execute("SELECT id FROM persons ORDER BY sort_order, label"):
        shared = [g for g in GROUPS if g in chosen.get(r["id"], ())]
        if shared and r["id"] != importer.UNASSIGNED:
            out[r["id"]] = shared
    return out


def new_token(conn: sqlite3.Connection) -> str:
    value = secrets.token_urlsafe(32)
    db.set_setting(conn, SETTING_TOKEN, value)
    return value


def save(
    conn: sqlite3.Connection, on: bool | None = None, chosen: dict[str, list[str]] | None = None
) -> None:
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
