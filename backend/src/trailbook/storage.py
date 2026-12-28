"""Settings › General › Storage: how many files Trailbook keeps, where, and their size, and
how many records the database holds per person.

Counted when the page asks. A few times a day the record counts alone are noted down
(`snapshot`), so the table can say how many are new. Only the standard library.
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from collections.abc import Callable, Iterable
from pathlib import Path

from . import backup, db, garminweb

SNAPSHOTS_KEY = "record_snapshots"
SNAPSHOT_EVERY_S = 6 * 3600
_DAY_S = 24 * 3600


def _walk(folder: Path, skip: Iterable[Path] = ()) -> tuple[int, int]:
    """(files, bytes) under `folder`, without the folders in `skip`. Links are not followed;
    what cannot be read is left out."""
    skip = {str(p) for p in skip}
    files = size = 0
    todo = [str(folder)]
    while todo:
        try:
            with os.scandir(todo.pop()) as entries:
                for e in entries:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if e.path not in skip:
                                todo.append(e.path)
                        elif e.is_file(follow_symlinks=False):
                            size += e.stat(follow_symlinks=False).st_size
                            files += 1
                    except OSError:
                        continue
        except OSError:
            continue
    return files, size


def _by_person(table: str, where: str = "1", count: str = "COUNT(*)") -> str:
    return f"SELECT person_id, {count} FROM {table} WHERE {where} GROUP BY person_id"


def _of_activity(table: str, where: str = "1") -> str:
    return (
        f"SELECT a.person_id, COUNT(*) FROM {table} t JOIN activities a ON a.id = t.activity_id "
        f"WHERE {where} GROUP BY a.person_id"
    )


def _of_file(table: str, where: str, count: str) -> str:
    return (
        f"SELECT f.person_id, {count} FROM {table} t JOIN files f ON f.id = t.file_id "
        f"WHERE {where} GROUP BY f.person_id"
    )


# The history Home Assistant gave of the equipment's sensors, by whose Equipment list names them.
_EQUIPMENT_DAYS = """SELECT u.person_id, COUNT(*) FROM ui_settings u
    JOIN json_each(u.value) j ON j.type = 'object'
    JOIN equipment_days d ON d.entity = json_extract(j.value, '$.entity')
    WHERE u.key = 'equipment' GROUP BY u.person_id"""


def _garmin_gear(count: Callable[[sqlite3.Connection, str], int]):
    """Garmin's gear is one packed record per person, so it is unpacked to be counted."""

    def query(conn: sqlite3.Connection):
        people = conn.execute("SELECT DISTINCT person_id FROM garmin_web_data").fetchall()
        return [(row[0], count(conn, row[0])) for row in people]

    return query


# Where a row's records come from (the table's Source column).
WATCH = "Watch files"
ALL = "All sources"
API = "Garmin API"
WEB = "Garmin sign-in"
HA = "Home Assistant"
OWN = "Trailbook, computed"
OWN_IN = "Entered in Trailbook"


# Where an activity came from, read off its file: the first one it was imported from. A member
# named like Strava's export, a download by the Garmin API key, the watched folder (also once
# its files are archived under `_folder`), else an upload.
_ORIGIN = """CASE
    WHEN f.zip_member LIKE 'activities/%' OR f.zip_member LIKE '%/activities/%'
        OR f.zip_member LIKE 'activities.csv#%' THEN 'strava'
    WHEN f.rel_path LIKE '@uploads/%/garmin-%' THEN 'api'
    WHEN substr(f.rel_path, 1, 17) = '@uploads/_folder/' OR f.rel_path NOT LIKE '@uploads/%'
        THEN 'folder'
    ELSE 'upload' END"""


def _activities_from(origin: str) -> str:
    return f"""SELECT a.person_id, COUNT(*) FROM activities a
        JOIN files f ON f.id = (SELECT MIN(id) FROM files WHERE activity_id = a.id)
        WHERE {_ORIGIN} = '{origin}' GROUP BY a.person_id"""


# What Settings counts, by group: one row = one plain count per person (SQL, or a function of
# the connection giving the same pairs). A new kind of data gets a line here.
RECORDS: list[tuple[str, list[tuple]]] = [
    (
        "Activities (count)",
        [
            ("Activities", ALL, _by_person("activities")),
            ("Activities", API, _activities_from("api")),
            ("Activities", "Strava export", _activities_from("strava")),
            ("Activities", "Watched folder", _activities_from("folder")),
            ("Activities", "Upload", _activities_from("upload")),
            ("With a GPS route", ALL, _by_person("activities", "has_gps = 1")),
            ("Laps", ALL, _of_activity("laps")),
            ("Data streams", ALL, _of_activity("streams")),
            ("Best efforts", OWN, _of_activity("best_efforts")),
            ("Segment efforts", OWN, _of_activity("segment_efforts")),
            ("Visited tiles by activity", OWN, _of_activity("activity_tiles")),
            ("Records for notifications", OWN, _by_person("record_events")),
            ("Garmin Connect activities", API, _by_person("garmin_activities")),
            ("Garmin Connect data streams", API, _of_activity("connect_streams")),
        ],
    ),
    (
        "Sleep and night (days)",
        [
            ("Sleep", API, _by_person("garmin_sleep", "kind = 'sleep'")),
            ("HRV", API, _by_person("garmin_sleep", "kind = 'hrv'")),
            ("Heart rate", API, _by_person("garmin_sleep", "kind = 'heart_rate'")),
            ("Body Battery", API, _by_person("garmin_sleep", "kind = 'body_battery'")),
            ("Pulse Ox", API, _by_person("garmin_sleep", "kind = 'spo2'")),
            ("Sleep stages and night stress", WEB, _by_person("garmin_web_data", "kind = 'sleep'")),
        ],
    ),
    (
        "Daily (days)",
        [
            ("Daily summaries", API, _by_person("garmin_days")),
            (
                "Steps from watch files",
                WATCH,
                _of_file("daily_parts", "t.metric LIKE 'steps:%'", "COUNT(DISTINCT t.day)"),
            ),
            (
                "Stress from watch files",
                WATCH,
                _of_file("daily_parts", "t.metric = 'stress'", "COUNT(DISTINCT t.day)"),
            ),
            ("Steps by quarter hour", WEB, _by_person("garmin_web_data", "kind = 'steps'")),
            ("Stress through the day", WEB, _by_person("garmin_web_data", "kind = 'stress'")),
            ("Training readiness", WEB, _by_person("garmin_web_data", "kind = 'readiness'")),
            ("Race predictions", WEB, _by_person("garmin_web_data", "kind = 'race'")),
        ],
    ),
    (
        "Body (weigh-ins)",
        [
            ("From files", WATCH, _of_file("body_parts", "1", "COUNT(*)")),
            ("From Garmin Connect", API, _by_person("garmin_weights")),
        ],
    ),
    (
        "Fitness markers, Garmin (entries)",
        [
            ("FTP", WEB, _by_person("garmin_web_data", "kind = 'ftp'")),
            (
                "Lactate threshold heart rate",
                WEB,
                _by_person("garmin_web_data", "kind = 'lactate_hr'"),
            ),
            (
                "Lactate threshold pace",
                WEB,
                _by_person("garmin_web_data", "kind = 'lactate_speed'"),
            ),
            ("Endurance score", WEB, _by_person("garmin_web_data", "kind = 'endurance'")),
            ("Training status", WEB, _by_person("garmin_web_data", "kind = 'training_status'")),
            ("Badges earned", WEB, _by_person("garmin_badge_days")),
        ],
    ),
    (
        "Gear (count)",
        [
            ("Devices", WATCH, _by_person("devices")),
            ("Equipment history, Home Assistant (days)", HA, _EQUIPMENT_DAYS),
            ("Garmin gear", WEB, _garmin_gear(lambda c, p: len(garminweb.gear_list(c, p)))),
            (
                "Activities with Garmin gear",
                WEB,
                _garmin_gear(
                    lambda c, p: len(
                        {i for g in garminweb.gear_use(c, p).values() for i in g.get("ids") or []}
                    )
                ),
            ),
        ],
    ),
    (
        "Travels (count)",
        [
            ("Trips", "Google Timeline", _by_person("travel_segments", "kind = 'move'")),
            ("Places visited", "Google Timeline", _by_person("travel_segments", "kind = 'visit'")),
        ],
    ),
    (
        "Other (count)",
        [
            (
                "Activities with road surface",
                "OpenStreetMap",
                _by_person("activities", "json_extract(surface, '$.runs[0]') IS NOT NULL"),
            ),
            (
                "Activities with weather",
                "Open-Meteo",
                _by_person("activities", "json_extract(weather, '$.points') > 0"),
            ),
            (
                "Travel days with weather",
                "Open-Meteo",
                _by_person("travel_weather", "data != '[]'"),
            ),
            (
                "Activities with indoor conditions",
                HA,
                """SELECT a.person_id, COUNT(*) FROM activity_room r
                   JOIN activities a ON a.id = r.activity_id
                   WHERE r.data IS NOT NULL GROUP BY a.person_id""",
            ),
            ("Files read", ALL, _by_person("files")),
            ("Planned workouts", OWN_IN, _by_person("planned_workouts")),
            ("Workout templates", OWN_IN, _by_person("workout_templates")),
            ("Goals", OWN_IN, _by_person("goals")),
        ],
    ),
]


def _counts(groups: list[dict]) -> dict[str, dict[str, int]]:
    return {
        f"{g['title']}|{r['label']}|{r['source']}": r["counts"] for g in groups for r in g["rows"]
    }


def _snapshots(conn: sqlite3.Connection) -> list[dict]:
    return json.loads(db.get_setting(conn, SNAPSHOTS_KEY) or "[]")


def snapshot(conn: sqlite3.Connection, now: float | None = None) -> None:
    """Note the record counts down; kept as long as one of them can be the day-old base."""
    now = time.time() if now is None else now
    kept = [s for s in _snapshots(conn) if now - s["at"] < _DAY_S + 2 * SNAPSHOT_EVERY_S]
    kept.append({"at": now, "counts": _counts(records(conn)["groups"])})
    db.set_setting(conn, SNAPSHOTS_KEY, json.dumps(kept, separators=(",", ":")))


def with_new(conn: sqlite3.Connection, counted: dict, now: float | None = None) -> dict:
    """Add `new` = {person: records more than a day ago} to the rows of `records`, and `since`,
    the time of the snapshot compared with. That is the newest one at least 24 h old (and no
    older than 36 h); while there is none yet, the oldest younger one; else nothing."""
    now = time.time() if now is None else now
    kept = [s for s in _snapshots(conn) if now - s["at"] <= _DAY_S * 1.5]
    if not kept:
        return counted
    old_enough = [s for s in kept if now - s["at"] >= _DAY_S]
    at = max if old_enough else min
    base = at(old_enough or kept, key=lambda s: s["at"])
    before = base["counts"]
    counted["since"] = base["at"]
    for g in counted["groups"]:
        for r in g["rows"]:
            old = before.get(f"{g['title']}|{r['label']}|{r['source']}", {})
            r["new"] = {p: n - old.get(p, 0) for p, n in r["counts"].items() if n > old.get(p, 0)}
    return counted


def records(conn: sqlite3.Connection) -> dict:
    """{persons: [{id, label}], groups: [{title, rows: [{label, source, counts: {person: n}}]}]};
    rows and groups without any record are left out, as are people without one."""
    groups, seen = [], set()
    for title, rows in RECORDS:
        found = []
        for label, source, query in rows:
            found_rows = query(conn) if callable(query) else conn.execute(query)
            counts = {pid: n for pid, n in found_rows if pid and n}
            if counts:
                seen |= set(counts)
                found.append({"label": label, "source": source, "counts": counts})
        if found:
            groups.append({"title": title, "rows": found})
    persons = conn.execute("SELECT id, label FROM persons ORDER BY sort_order, label")
    return {
        "persons": [{"id": i, "label": n or i} for i, n in persons if i in seen],
        "groups": groups,
    }


def usage(db_path: str | Path, root: str | None = None) -> dict:
    """{items: [{key, path, files, bytes}], files, bytes}: the database (with its journal
    and copies), the files uploaded or downloaded, the watched folder `root`, the exports, the
    map tile cache and the rest of the data folder. Places without a file are left out."""
    db_path = Path(db_path).resolve()
    data = db_path.parent
    uploads = backup.uploads_dir(db_path)
    exports = backup.exports_dir(db_path).resolve()
    tiles = data / "tilecache"
    pictures = data / "thumbs"
    medical = data / "health-files"  # health.FILES_DIR

    database = [p for p in data.glob(f"{db_path.name}*") if p.is_file()]
    found = [("database", data, (len(database), sum(p.stat().st_size for p in database)))]
    found.append(("uploads", uploads, _walk(uploads)))
    folder = Path(root).resolve() if root else None
    # a watched folder holding the data folder (or inside it) would be counted twice
    if folder and folder != data and data not in folder.parents and folder not in data.parents:
        found.append(("folder", folder, _walk(folder, [exports])))
    found.append(("exports", exports, _walk(exports)))
    found.append(("tiles", tiles, _walk(tiles)))
    found.append(("thumbs", pictures, _walk(pictures)))
    found.append(("health", medical, _walk(medical)))
    files, size = _walk(data, [uploads, exports, tiles, pictures, medical])
    found.append(("other", data, (files - len(database), size - found[0][2][1])))

    items = [
        {"key": key, "path": str(path), "files": n, "bytes": b} for key, path, (n, b) in found if n
    ]
    return {
        "items": items,
        "files": sum(x["files"] for x in items),
        "bytes": sum(x["bytes"] for x in items),
    }
