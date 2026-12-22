"""Values worked out of an activity's streams for the pages, kept ready (`activity_cache`): the
small chart of its tile (tilechart.py) and its time easy, moderate and hard (suggest.py).
Unpacking the streams on every visit is what the calendar and Home would otherwise wait for.

A value is worked out when it is first asked for and stays until the activity, its laps or its
streams change: triggers on those tables (db.MIGRATIONS) delete it then, whoever writes. What it
depends on besides them (the thresholds, which other activities and Settings change too) belongs
in its `key`: another key works it out again. It only ever saves time (see daycache.py)."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from typing import Any

from . import __version__, daycache

# Kept values count for one app version. Raise the number when a calculation changes without one.
STAMP = f"{__version__}/1"


def value(
    conn: sqlite3.Connection, activity_id: int, kind: str, key: Any, compute: Callable[[], Any]
) -> Any:
    """compute() or what it gave last time for the same `key` (both something JSON can hold)."""
    stamp = json.dumps([STAMP, key], separators=(",", ":"))
    row = conn.execute(
        "SELECT data FROM activity_cache WHERE activity_id = ? AND kind = ? AND stamp = ?",
        (activity_id, kind, stamp),
    ).fetchone()
    if row:
        return json.loads(row[0])

    def keep(found: Any) -> None:
        conn.execute(
            "INSERT OR REPLACE INTO activity_cache (activity_id, kind, stamp, data)"
            " VALUES (?, ?, ?, ?)",
            (activity_id, kind, stamp, json.dumps(found, separators=(",", ":"))),
        )

    return daycache.work_out(conn, compute, keep)
