"""What the pages read of a day, kept ready (`day_cache`): the night, the day's values, the
hourly averages, the steps by quarter of an hour and what the page of a night shows of the nights
around it. Working them out means unpacking Garmin's
whole answers and the watch's minute series, far too slow to repeat for years of days on every
page view.

A day is worked out when it is first asked for and stays until its source data change: triggers
on the source tables (db.MIGRATIONS) delete it then, whoever writes. A day without any value is
kept as null. It only ever saves time: without a writable database the values are worked out
each time.

Each value depends on the data of its own day. A night of the watch's files and the heart rate of
any night (`beside`) also read the evening before: the triggers clear the day after too."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from datetime import date, timedelta
from functools import partial
from typing import Any

from . import __version__

# Kept values count for one app version. Raise the number when a calculation changes without one.
STAMP = f"{__version__}/1"
CHUNK_DAYS = 92  # worked out at a time, so years of minutes never sit in memory together


def _span(conn: sqlite3.Connection, person_id: str) -> tuple[str | None, str | None]:
    """The first and the last day with anything the values come from."""
    found = [
        conn.execute(
            f"SELECT MIN(day), MAX(day) FROM {table} WHERE person_id = ?",  # noqa: S608
            (person_id,),
        ).fetchone()
        for table in ("garmin_days", "garmin_sleep", "garmin_web_data")
    ]
    found.append(
        conn.execute(
            """SELECT MIN(w.day), MAX(w.day) FROM fit_wellness w JOIN files f ON f.id = w.file_id
               WHERE f.person_id = ?""",
            (person_id,),
        ).fetchone()
    )
    known = [(a, b) for a, b in found if a is not None]
    return min((a for a, _ in known), default=None), max((b for _, b in known), default=None)


def _read(conn, person_id: str, kind: str, start: str, end: str) -> dict:
    rows = conn.execute(
        """SELECT day, data FROM day_cache
           WHERE person_id = ? AND kind = ? AND day BETWEEN ? AND ? AND stamp = ? ORDER BY day""",
        (person_id, kind, start, end, STAMP),
    ).fetchall()
    values = json.loads(f"[{','.join(r[1] for r in rows)}]")  # one parse for all of them
    return {r[0]: v for r, v in zip(rows, values, strict=True)}


def _missing(have: dict, start: str, end: str) -> list[tuple[str, str]]:
    """The stretches of days start … end not in `have`, each at most CHUNK_DAYS long."""
    out: list[tuple[str, str]] = []
    day, last, first, n = date.fromisoformat(start), date.fromisoformat(end), None, 0
    while day <= last:
        key = day.isoformat()
        if key in have:
            first = None
        elif first is None or n == CHUNK_DAYS:
            first, n = key, 1
            out.append((key, key))
        else:
            n += 1
            out[-1] = (first, key)
        day += timedelta(days=1)
    return out


def _keep(conn, person_id: str, kind: str, start: str, end: str, values: dict) -> None:
    day, last, rows = date.fromisoformat(start), date.fromisoformat(end), []
    while day <= last:
        key = day.isoformat()
        text = json.dumps(values.get(key), separators=(",", ":"))
        rows.append((person_id, kind, key, STAMP, text))
        day += timedelta(days=1)
    conn.executemany(
        "INSERT OR REPLACE INTO day_cache (person_id, kind, day, stamp, data)"
        " VALUES (?, ?, ?, ?, ?)",
        rows,
    )


def work_out(conn: sqlite3.Connection, compute: Callable[[], Any], keep: Callable[[Any], None]):
    """compute(), given to `keep` (writes it) when the database can be written now. Read
    and written in one transaction: when the source data changed in between, SQLite refuses the
    write, so an old value is never kept. Never waits for another writer (the importer)."""
    if conn.in_transaction:  # somebody else's: only read
        return compute()
    conn.execute("BEGIN")
    try:
        found = compute()
        wait = conn.execute("PRAGMA busy_timeout").fetchone()[0]
        conn.execute("PRAGMA busy_timeout = 0")
        try:
            keep(found)
            conn.execute("COMMIT")
        except sqlite3.OperationalError:  # busy, changed since, or opened read-only
            pass
        finally:
            conn.execute(f"PRAGMA busy_timeout = {int(wait)}")
        return found
    finally:
        if conn.in_transaction:
            conn.execute("ROLLBACK")


def values(
    conn: sqlite3.Connection,
    person_id: str,
    kind: str,
    start: str,
    end: str,
    compute: Callable[[str, str], dict],
) -> dict:
    """{day: value} of the days start … end that have one, oldest first. `compute(start, end)`
    works the values out ({day: something JSON can hold})."""
    first, last = _span(conn, person_id)
    if first is None:
        return {}
    start, end = max(start, first), min(end, last)
    if start > end:
        return {}
    have = _read(conn, person_id, kind, start, end)
    for a, b in _missing(have, start, end):
        have |= work_out(conn, partial(compute, a, b), partial(_keep, conn, person_id, kind, a, b))
    return {day: have[day] for day in sorted(have) if have[day] is not None}


def prepare(conn: sqlite3.Connection, person_id: str) -> None:
    """Works out every day not kept yet (the end of an import run), so no page waits for it."""
    from . import garminweb, nights, recovery  # they read through this module

    everything = ("0000-01-01", "9999-12-31")
    nights.nights(conn, person_id, *everything)
    nights._beside(conn, person_id, *everything)
    recovery.days(conn, person_id, *everything)
    recovery.hours(conn, person_id, *everything)
    garminweb.steps_quarters(conn, person_id, *everything)
