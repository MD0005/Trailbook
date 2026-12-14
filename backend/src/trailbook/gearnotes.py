"""Gear: notes and service events of a device (Electronics) or an equipment (Equipment).

One list for both: an entry is a day and a text. Next to it the list shows the use of the gear
up to that day (a device: time of its activities; an equipment: kilometres) and the use since
(the total now minus the use up to that day). How: docs/MANUAL.md › Gear.
"""

from __future__ import annotations

import sqlite3
from datetime import UTC, date, datetime

from . import analysis, equipment, gear

MAX_NOTE = 2000
KINDS = ("device", "equipment")


class NoteError(ValueError):
    pass


def _gear(kind: str, key: str) -> str:
    if kind not in KINDS or not key or len(key) > 200:
        raise NoteError("unknown gear")
    return f"{kind}:{key}"


def _uses(c: sqlite3.Connection, person_id: str, kind: str, key: str) -> tuple[float, list]:
    """(the total now, [(day, amount)] of each activity of the gear): seconds for a device,
    km for an equipment. The total of an equipment is what its source says (Home Assistant,
    Garmin), the activities are those paired with it."""
    if kind == "device":
        rows, found = gear._devices(c, person_id)
        device = next((d for d in found if d.key == key), None)
        if not device:
            return 0.0, []
        uses = [
            (gear._moment(a)["day"], float(a["time_s"] or 0)) for a in device.activities.values()
        ]
        return sum(t for _, t in uses), uses
    chosen = [x for x in equipment.tracked(c, person_id) if x["entity"] == key]
    if not chosen:
        return 0.0, []
    history = equipment._try_history(c, chosen)[0]
    item, ids = equipment._read(c, person_id, chosen, history)[0]
    uses = []
    mine = sorted(ids)
    for k in range(0, len(mine), 500):
        part = mine[k : k + 500]
        uses += [
            (r["day"], (r["distance_m"] or 0) / 1000)
            for r in c.execute(
                f"""SELECT {analysis.LOCAL_DAY_SQL} AS day, distance_m FROM activities
                    WHERE id IN ({",".join("?" for _ in part)})""",
                part,
            )
        ]
    total = item["km"] if item["km"] is not None else sum(a for _, a in uses)
    return float(total), uses


def entries(c: sqlite3.Connection, person_id: str, kind: str, key: str) -> dict:
    """{unit, now, items}: the entries of a gear, the oldest first, each {id, day, note, at,
    since}: `at` the use up to the day (None: no use known), `since` the use after it."""
    gear_id = _gear(kind, key)
    rows = c.execute(
        "SELECT id, day, note FROM gear_notes WHERE person_id = ? AND gear = ? ORDER BY day, id",
        (person_id, gear_id),
    ).fetchall()
    total, uses = _uses(c, person_id, kind, key) if rows else (0.0, [])
    items = []
    for r in rows:
        after = sum(a for day, a in uses if day > r["day"])
        known = bool(uses) or total > 0
        items.append({
            "id": r["id"],
            "day": r["day"],
            "note": r["note"],
            "at": round(max(total - after, 0), 1) if known else None,
            "since": round(after, 1) if known else None,
        })  # fmt: skip
    return {"unit": "s" if kind == "device" else "km", "now": round(total, 1), "items": items}


def counts(c: sqlite3.Connection, person_id: str, kind: str) -> dict[str, int]:
    """{key: number of entries} of the person's gear of that kind."""
    prefix = f"{kind}:"
    return {
        r["gear"][len(prefix) :]: r["n"]
        for r in c.execute(
            "SELECT gear, COUNT(*) AS n FROM gear_notes WHERE person_id = ? AND gear LIKE ?"
            " GROUP BY gear",
            (person_id, prefix + "%"),
        )
    }


def _clean(day, note) -> tuple[str, str]:
    try:
        date.fromisoformat(str(day))
    except ValueError:
        raise NoteError("the date must be YYYY-MM-DD") from None
    text = str(note or "").strip()
    if not text:
        raise NoteError("write the note")
    return str(day), text[:MAX_NOTE]


def add(c: sqlite3.Connection, person_id: str, kind: str, key: str, day, note) -> int:
    gear_id = _gear(kind, key)
    day, text = _clean(day, note)
    stamp = datetime.now(UTC).isoformat(timespec="seconds")
    cur = c.execute(
        "INSERT INTO gear_notes (person_id, gear, day, note, created_at) VALUES (?, ?, ?, ?, ?)",
        (person_id, gear_id, day, text, stamp),
    )
    c.commit()
    return int(cur.lastrowid)


def remove(c: sqlite3.Connection, person_id: str, note_id: int) -> bool:
    cur = c.execute("DELETE FROM gear_notes WHERE id = ? AND person_id = ?", (note_id, person_id))
    c.commit()
    return cur.rowcount > 0
