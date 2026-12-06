"""Travels: the Google Maps Timeline export of a phone (`Timeline.json`).

Only `semanticSegments` is read: moves (`activity`), stays (`visit`) and the route points
(`timelinePath`). The raw signals (30 days of GPS fixes, Wi-Fi scans) are never read.

A new file only adds: the local days not stored yet. A stored day is never read again, except
the latest one when the file reaches further into it (it was exported before the day ended).
A way of travel the person chose (set_mode) stays.

The file is read one segment at a time, so a large export fits a small computer.
"""

from __future__ import annotations

import gzip
import json
import math
import sqlite3
from bisect import bisect_left, bisect_right
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta, timezone
from functools import cache
from itertools import pairwise
from pathlib import Path

from . import countries, db, geo, nights

MODES = {
    "IN_PASSENGER_VEHICLE": "car",
    "IN_VEHICLE": "car",
    "WALKING": "walk",
    "RUNNING": "run",
    "CYCLING": "cycle",
    "MOTORCYCLING": "motorcycle",
    "IN_BUS": "bus",
    "IN_TRAIN": "train",
    "IN_TRAM": "tram",
    "IN_SUBWAY": "subway",
    "IN_FERRY": "ferry",
    "FLYING": "flight",
    "SKIING": "ski",
}
# The average speed (km/h) a way of travel can have. Google mislabels some trips (a flight
# as a walk): above it the trip is a flight (long and very fast) or of an unknown kind.
TOP_KMH = {
    "walk": 15, "run": 25, "cycle": 60, "ski": 90, "ferry": 100,
    "car": 220, "motorcycle": 220, "bus": 150, "train": 350, "tram": 100, "subway": 120,
    "other": 199,  # a way Google does not name
}  # fmt: skip
FLIGHT_MIN_M, FLIGHT_MIN_KMH = 150_000, 200
# A flight seen as a ground trip: one straight jump is nearly all of the route.
JUMP_MIN_M, JUMP_MIN_SHARE, JUMP_MIN_KMH = 500_000, 0.8, 150
SIMPLIFY_M = 12.0
CHUNK = 1 << 20
_PENDING = "travel_pending:"
_ERROR = "travel_error:"
_ADDED = "travel_added:"

# UN M49 sub-regions with the UN members and the two observer states in each (ISO 3166-1).
_REGIONS = {
    "Northern Africa": "DZA EGY LBY MAR SDN TUN",
    "Eastern Africa": "BDI COM DJI ERI ETH KEN MDG MWI MUS MOZ RWA SYC SOM SSD UGA TZA ZMB ZWE",
    "Middle Africa": "AGO CMR CAF TCD COG COD GNQ GAB STP",
    "Southern Africa": "BWA SWZ LSO NAM ZAF",
    "Western Africa": "BEN BFA CPV CIV GMB GHA GIN GNB LBR MLI MRT NER NGA SEN SLE TGO",
    "Caribbean": "ATG BHS BRB CUB DMA DOM GRD HTI JAM KNA LCA VCT TTO",
    "Central America": "BLZ CRI SLV GTM HND MEX NIC PAN",
    "South America": "ARG BOL BRA CHL COL ECU GUY PRY PER SUR URY VEN",
    "Northern America": "CAN USA",
    "Central Asia": "KAZ KGZ TJK TKM UZB",
    "Eastern Asia": "CHN PRK JPN MNG KOR",
    "South-eastern Asia": "BRN KHM IDN LAO MYS MMR PHL SGP THA TLS VNM",
    "Southern Asia": "AFG BGD BTN IND IRN MDV NPL PAK LKA",
    "Western Asia": "ARM AZE BHR CYP GEO IRQ ISR JOR KWT LBN OMN QAT SAU PSE SYR TUR ARE YEM",
    "Eastern Europe": "BLR BGR CZE HUN POL MDA ROU RUS SVK UKR",
    "Northern Europe": "DNK EST FIN ISL IRL LVA LTU NOR SWE GBR",
    "Southern Europe": "ALB AND BIH HRV GRC VAT ITA MLT MNE MKD PRT SMR SRB SVN ESP",
    "Western Europe": "AUT BEL FRA DEU LIE LUX MCO NLD CHE",
    "Australia and New Zealand": "AUS NZL",
    "Melanesia": "FJI PNG SLB VUT",
    "Micronesia": "KIR MHL FSM NRU PLW",
    "Polynesia": "WSM TON TUV",
}
# codes of the shipped outlines that differ from ISO
_ALIASES = {"SDS": "SSD", "PSX": "PSE"}


@cache
def un_region() -> dict[str, str]:
    """UN member or observer (ISO code) → its sub-region."""
    return {code: region for region, codes in _REGIONS.items() for code in codes.split()}


def visited(codes) -> dict:
    """{countries: [names], regions: [names], un_countries, un_regions: the totals}."""
    un = un_region()
    found = {c for c in (_ALIASES.get(c, c) for c in codes if c) if c in un}
    names = countries.names()
    back = {v: k for k, v in _ALIASES.items()}
    return {
        "countries": sorted(names.get(back.get(c, c), c) for c in found),
        "regions": sorted({un[c] for c in found}),
        "un_countries": len(un),
        "un_regions": len(_REGIONS),
    }


# ---- town names ---------------------------------------------------------------------

# static/places.tsv.gz: GeoNames towns of 1000+ people (CC BY 4.0), tools/build_places.py
PLACES = Path(__file__).resolve().parent / "static" / "places.tsv.gz"
TOWN_MAX_KM = 20
_CELL = 4  # grid cells per degree


def town_finder():
    """A function (lat, lon) → the nearest town within TOWN_MAX_KM, else None. The towns are
    loaded for one import and released with it (the API process never holds them)."""
    grid: dict[tuple[int, int], list] = {}
    with gzip.open(PLACES, "rt", encoding="utf-8") as fh:
        for line in fh:
            lat, lon, name = line.rstrip(chr(10)).split(chr(9))
            la, lo = float(lat), float(lon)
            grid.setdefault((math.floor(la * _CELL), math.floor(lo * _CELL)), []).append(
                (la, lo, name)
            )

    def find(lat: float, lon: float) -> str | None:
        shrink = max(math.cos(math.radians(lat)), 0.1)
        row, col = math.floor(lat * _CELL), math.floor(lon * _CELL)
        wide = math.ceil(TOWN_MAX_KM / (111 * shrink / _CELL))  # cells narrow towards the poles
        best, found = (TOWN_MAX_KM / 111) ** 2, None
        for i in range(row - 1, row + 2):
            for j in range(col - wide, col + wide + 1):
                for la, lo, name in grid.get((i, j), ()):
                    d = (la - lat) ** 2 + ((lo - lon) * shrink) ** 2
                    if d < best:
                        best, found = d, name
        return found

    return find


# ---- reading the file ---------------------------------------------------------------


def read_segments(path: str | Path) -> Iterator[dict]:
    """The items of `semanticSegments`, one at a time. ValueError: not such a file."""
    decoder = json.JSONDecoder()
    key = '"semanticSegments"'
    with open(path, encoding="utf-8-sig") as fh:
        buf = fh.read(CHUNK)
        while (at := buf.find(key)) < 0:
            more = fh.read(CHUNK)
            if not more:
                raise ValueError("not a Google Maps Timeline file (no semanticSegments)")
            buf = buf[-len(key) :] + more
        buf = buf[at + len(key) :]
        while (at := buf.find("[")) < 0:
            more = fh.read(CHUNK)
            if not more:
                raise ValueError("the file is cut off")
            buf += more
        pos = at + 1
        while True:
            while pos < len(buf) and buf[pos] in " \t\r\n,":
                pos += 1
            if pos < len(buf):
                if buf[pos] == "]":
                    return
                try:
                    item, pos = decoder.raw_decode(buf, pos)
                    yield item
                    continue
                except json.JSONDecodeError:
                    pass  # the item goes on in the next chunk
            more = fh.read(CHUNK)
            if not more:
                raise ValueError("the file is cut off or damaged")
            buf, pos = buf[pos:] + more, 0


def _point(text: str | None) -> tuple[float, float] | None:
    try:
        lat, lon = str(text).replace("°", "").split(",")
        return float(lat), float(lon)
    except ValueError:
        return None


def _time(text: str) -> datetime:
    return datetime.fromisoformat(text)


# Overviews, the map and the records show these as one way each ("transit", "foot"); a day
# shows every way of its own.
PUBLIC = ("bus", "train", "tram", "subway", "ferry")
ON_FOOT = ("walk", "run", "ski")
GROUPS = {"transit": PUBLIC, "foot": ON_FOOT}
_SHOWN = {mode: group for group, modes in GROUPS.items() for mode in modes}


def shown(mode: str | None) -> str | None:
    return _SHOWN.get(mode, mode)


def checked_mode(mode: str, metres: float, seconds: int) -> str:
    kmh = metres / max(seconds, 60) * 3.6
    if kmh <= TOP_KMH.get(mode, float("inf")):
        return mode
    return "flight" if metres >= FLIGHT_MIN_M and kmh >= FLIGHT_MIN_KMH else "other"


def _metres(a: tuple, b: tuple) -> float:
    """Distance of two (lat, lon) points over the globe."""
    (y1, x1), (y2, x2) = (map(math.radians, p) for p in (a, b))
    h = math.sin((y2 - y1) / 2) ** 2 + math.cos(y1) * math.cos(y2) * math.sin((x2 - x1) / 2) ** 2
    return 2 * 6_371_000 * math.asin(math.sqrt(h))


def jumped(line: list, metres: float, seconds: int) -> bool:
    """Whether the route is mostly one leap of hundreds of kilometres, faster than the road."""
    if metres / max(seconds, 60) * 3.6 < JUMP_MIN_KMH:
        return False
    legs = [_metres(a, b) for a, b in pairwise(line)]
    return max(legs) >= JUMP_MIN_M and max(legs) >= JUMP_MIN_SHARE * sum(legs)


def parse(path: str | Path) -> list[dict]:
    """The moves and stays of a file, oldest first, each move with its route."""
    rows: list[dict] = []
    path_points: list[tuple[float, float, float]] = []  # (epoch, lat, lon)
    for seg in read_segments(path):
        if "timelinePath" in seg:
            for p in seg["timelinePath"]:
                at = _point(p.get("point"))
                if at and p.get("time"):
                    path_points.append((_time(p["time"]).timestamp(), *at))
            continue
        move, visit = seg.get("activity"), seg.get("visit")
        # level 1: a place inside the place of level 0 (the same time twice)
        if not (move or visit) or (visit and visit.get("hierarchyLevel", 0) != 0):
            continue
        start, end = _time(seg["startTime"]), _time(seg["endTime"])
        offset = seg.get("startTimeTimezoneUtcOffsetMinutes")
        local = (
            start.astimezone(timezone(timedelta(minutes=offset))) if offset is not None else start
        )
        row = {
            "start": start.timestamp(),
            "end": end.timestamp(),
            "day": local.date().isoformat(),
            "minute": local.hour * 60 + local.minute,
            "seconds": max(0, int((end - start).total_seconds())),
        }
        if move:
            a = _point((move.get("start") or {}).get("latLng"))
            b = _point((move.get("end") or {}).get("latLng"))
            if not a or not b:
                continue
            kind = (move.get("topCandidate") or {}).get("type")
            row |= {
                "kind": "move",
                "mode": checked_mode(
                    MODES.get(kind, "other"),
                    float(move.get("distanceMeters") or 0),
                    row["seconds"],
                ),
                "distance_m": float(move.get("distanceMeters") or 0),
                "a": a,
                "b": b,
            }
        else:
            top = visit.get("topCandidate") or {}
            a = _point((top.get("placeLocation") or {}).get("latLng"))
            if not a:
                continue
            row |= {
                "kind": "visit",
                "a": a,
                "semantic": top.get("semanticType"),
                "place": top.get("placeId"),
            }
        rows.append(row)

    path_points.sort()
    times = [p[0] for p in path_points]
    for row in rows:
        if row["kind"] != "move":
            continue
        inside = path_points[bisect_left(times, row["start"]) : bisect_right(times, row["end"])]
        line = [row["a"], *((p[1], p[2]) for p in inside), row["b"]]
        if jumped(line, row["distance_m"], row["seconds"]):
            row["mode"] = "flight"
        row["polyline"] = geo.encode_polyline(geo.simplify(line, SIMPLIFY_M))
    rows.sort(key=lambda r: r["start"])
    return rows


# ---- storing -------------------------------------------------------------------------


def _iso(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def import_file(conn: sqlite3.Connection, person_id: str, path: str | Path) -> dict:
    """Read a file and add what is new to the person's travels. {days (new ones), completed
    (the latest day was filled up), moves, visits (both of what was written)}."""
    rows = parse(path)
    if not rows:
        raise ValueError("the file holds no trips and no places")
    stored = dict(
        conn.execute(
            "SELECT day, MAX(end_utc) FROM travel_segments WHERE person_id = ? GROUP BY day",
            (person_id,),
        ).fetchall()
    )
    last = max(stored, default=None)
    ends = [_iso(r["end"]) for r in rows if r["day"] == last]
    again = last if ends and max(ends) > stored[last] else None
    new = {r["day"] for r in rows} - set(stored)
    rows = [r for r in rows if r["day"] in new or r["day"] == again]
    known: dict[tuple[float, float], str | None] = {}

    def country(point) -> str | None:
        key = (round(point[0], 2), round(point[1], 2))  # about 1 km: asked once
        if key not in known:
            known[key] = countries.country_at(*point)
        return known[key]

    town = town_finder()
    values = [
        (
            person_id,
            r["kind"],
            _iso(r["start"]),
            _iso(r["end"]),
            r["day"],
            r["minute"],
            r["seconds"],
            r.get("mode"),
            r.get("distance_m"),
            r["a"][0],
            r["a"][1],
            r.get("polyline"),
            r.get("semantic"),
            r.get("place"),
            country(r["a"]),
            country(r["b"]) if r["kind"] == "move" else None,
            town(*r["a"]) if r["kind"] == "visit" else None,
        )  # fmt: skip
        for r in rows
    ]
    conn.execute("BEGIN")
    try:
        chosen = conn.execute(
            """SELECT set_mode, start_utc FROM travel_segments
               WHERE person_id = ? AND day = ? AND set_mode IS NOT NULL""",
            (person_id, again),
        ).fetchall()
        conn.execute(
            "DELETE FROM travel_segments WHERE person_id = ? AND day = ?", (person_id, again)
        )
        if again:  # the day's route changed: its weather and air are worked out anew
            for table in ("travel_weather", "travel_air"):
                conn.execute(
                    f"DELETE FROM {table} WHERE person_id = ? AND day = ?", (person_id, again)
                )
        conn.executemany(
            """INSERT INTO travel_segments (person_id, kind, start_utc, end_utc, day, minute,
                   seconds, mode, distance_m, lat, lon, polyline, semantic, place, country,
                   end_country, town) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            values,
        )
        conn.executemany(
            """UPDATE travel_segments SET mode = ?1, set_mode = ?1
               WHERE person_id = ?3 AND start_utc = ?2 AND kind = 'move'""",
            [(mode, start, person_id) for mode, start in chosen],
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    moves = sum(r["kind"] == "move" for r in rows)
    return {
        "days": len(new),
        "completed": bool(again),
        "moves": moves,
        "visits": len(rows) - moves,
    }


# every way a trip can be given (the pages' groups are not among them)
CHOICES = (*dict.fromkeys(MODES.values()), "other")


def set_mode(conn: sqlite3.Connection, person_id: str, segment_id: int, mode: str) -> bool:
    """The person's own way of travel for a trip. False: no such trip of theirs."""
    done = conn.execute(
        """UPDATE travel_segments SET mode = ?1, set_mode = ?1
           WHERE id = ?2 AND person_id = ?3 AND kind = 'move'""",
        (mode, segment_id, person_id),
    )
    return done.rowcount > 0


def timeline_file(uploads_dir: Path, person_id: str) -> Path:
    """Where the person's last uploaded file is kept (only the last one)."""
    safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in person_id)
    return Path(uploads_dir) / safe / "google-timeline.json"


def queue(conn: sqlite3.Connection, person_id: str) -> None:
    db.set_setting(conn, _PENDING + person_id, "1")
    db.set_setting(conn, _ERROR + person_id, None)
    db.set_setting(conn, _ADDED + person_id, None)


def run_pending(conn: sqlite3.Connection, uploads_dir: Path) -> list[str]:
    """Read the files uploaded since the last run (in the importer process)."""
    done = []
    waiting = conn.execute(
        "SELECT substr(key, ?) FROM settings WHERE key LIKE ? AND value = '1'",
        (len(_PENDING) + 1, _PENDING + "%"),
    ).fetchall()
    for (pid,) in waiting:
        # cleared before the read: an upload that arrives meanwhile sets it again
        db.set_setting(conn, _PENDING + pid, None)
        try:
            result = import_file(conn, pid, timeline_file(uploads_dir, pid))
            db.set_setting(conn, _ADDED + pid, str(result["days"]))
            done.append(
                f"{pid}: {result['days']} new days, {result['moves']} trips, "
                f"{result['visits']} places"
            )
        except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
            db.set_setting(conn, _ERROR + pid, str(exc)[:300])
            done.append(f"{pid}: Timeline file not read: {exc}")
    return done


# ---- reading for the pages -----------------------------------------------------------


def info(conn: sqlite3.Connection, person_id: str) -> dict:
    first, last, count = conn.execute(
        "SELECT MIN(day), MAX(day), COUNT(*) FROM travel_segments WHERE person_id = ?",
        (person_id,),
    ).fetchone()
    years = [
        r[0]
        for r in conn.execute(
            """SELECT DISTINCT substr(day, 1, 4) y FROM travel_segments
               WHERE person_id = ? ORDER BY y DESC""",
            (person_id,),
        )
    ]
    modes = conn.execute(
        """SELECT mode, COUNT(*) FROM travel_segments
           WHERE person_id = ? AND kind = 'move' GROUP BY mode""",
        (person_id,),
    )
    counts: dict[str, int] = {}
    for mode, n in modes.fetchall():
        counts[shown(mode)] = counts.get(shown(mode), 0) + n
    return {
        "modes": counts,
        "first": first,
        "last": last,
        "years": years,
        "segments": count,
        "pending": db.get_setting(conn, _PENDING + person_id) == "1",
        "error": db.get_setting(conn, _ERROR + person_id),
        "added": int(db.get_setting(conn, _ADDED + person_id) or 0),  # days, by the last file
    }


def default_from(last: str) -> str:
    """The pages open on the last half year that has data."""
    return (date.fromisoformat(last) - timedelta(days=182)).isoformat()


def _category(kind: str, semantic: str | None) -> str:
    if kind == "move":
        return "move"
    semantic = semantic or ""
    return "home" if semantic.endswith("HOME") else "work" if semantic.endswith("WORK") else "other"


def place_labels(conn: sqlite3.Connection) -> dict[tuple[str, str], str]:
    """{(person, place): "HOME" | "WORK"} for places Google ever called so. It labels visit by
    visit, often only from the day a place was set; the label counts for all of them. A place
    called both: the one given more often."""
    rows = conn.execute(
        """SELECT person_id, place, substr(semantic, -4) AS label FROM travel_segments
           WHERE kind = 'visit' AND place IS NOT NULL
               AND substr(semantic, -4) IN ('HOME', 'WORK')
           GROUP BY person_id, place, label ORDER BY COUNT(*)"""
    )
    return {(person, place): label for person, place, label in rows}


def labelled(labels: dict, person: str, place: str | None, semantic: str | None) -> str | None:
    """A visit's own Home or Work, else that of its place."""
    if (semantic or "").endswith(("HOME", "WORK")):
        return semantic
    return labels.get((person, place), semantic)


def overview(conn: sqlite3.Connection, where: str, params: list, raw: bool = False) -> dict:
    """{days: [{day, m: {mode: [metres, seconds, count]}, places, c: [countries]}],
    hours: 24 × {home, work, other, move} seconds, visited}."""
    days: dict[str, dict] = {}
    hours = [{"home": 0, "work": 0, "other": 0, "move": 0} for _ in range(24)]
    codes: set[str] = set()
    labels = place_labels(conn)
    rows = conn.execute(
        f"""SELECT day, kind, mode, distance_m, seconds, minute, semantic, place, country,
                   end_country, town, person_id
            FROM travel_segments WHERE {where} ORDER BY start_utc""",
        params,
    )
    for day, kind, mode, metres, seconds, minute, semantic, place, c1, c2, town, who in rows:
        semantic = labelled(labels, who, place, semantic)
        d = days.setdefault(day, {"day": day, "m": {}, "places": set(), "c": set(), "towns": {}})
        d["c"].update(c for c in (c1, c2) if c)
        codes.update(c for c in (c1, c2) if c)
        if kind == "move":
            total = d["m"].setdefault(mode if raw else shown(mode), [0, 0, 0])
            total[0] += round(metres or 0)
            total[1] += seconds
            total[2] += 1
        else:
            d["places"].add(place)
            if town:
                d["towns"][town] = None  # a dict keeps the order of the day
        category = _category(kind, semantic)
        at, left = minute * 60, min(seconds, 48 * 3600)
        while left > 0:
            part = min(left, 3600 - at % 3600)
            hours[at // 3600 % 24][category] += part
            at, left = at + part, left - part
    names = countries.names()
    return {
        "days": [
            {**d, "places": len(d["places"]), "c": sorted(d["c"]), "towns": list(d["towns"])}
            for d in days.values()
        ],
        "hours": hours,
        "visited": visited(codes),
        "names": {c: names.get(c, c) for c in codes},
    }


def tracks(conn: sqlite3.Connection, where: str, params: list) -> dict:
    """The moves with their routes, and the countries visited in them."""
    items, places, codes = [], [], set()
    labels = place_labels(conn)
    rows = conn.execute(
        f"""SELECT id, day, kind, mode, distance_m, seconds, polyline, country, end_country,
                   lat, lon, semantic, place, person_id
            FROM travel_segments WHERE {where} ORDER BY start_utc""",
        params,
    )
    for r in rows:
        codes.update(c for c in (r["country"], r["end_country"]) if c)
        if r["kind"] == "visit":
            label = labelled(labels, r["person_id"], r["place"], r["semantic"])
            places.append([r["day"], round(r["lat"], 5), round(r["lon"], 5), label])
        else:
            items.append(
                {k: r[k] for k in ("id", "day", "distance_m", "seconds", "polyline")}
                | {"mode": shown(r["mode"])}
            )
    return {"items": items, "places": places, "visited": visited(codes), "codes": sorted(codes)}


def day(conn: sqlite3.Connection, person_id: str, when: str) -> dict:
    """One day: its moves and stays, the steps, the activities and the days around it."""
    names = countries.names()
    segments = [
        {**dict(r), "country_name": names.get(r["country"])}
        for r in conn.execute(
            """SELECT id, kind, mode, distance_m, seconds, minute, lat, lon, polyline,
                      semantic, place, country, town
               FROM travel_segments WHERE person_id = ? AND day = ? ORDER BY start_utc""",
            (person_id, when),
        )
    ]
    labels = place_labels(conn)
    for s in segments:
        s["semantic"] = labelled(labels, person_id, s["place"], s["semantic"])
    near = "SELECT {}(day) FROM travel_segments WHERE person_id = ? AND day {} ?"
    row = conn.execute(
        "SELECT summary FROM garmin_days WHERE person_id = ? AND day = ?", (person_id, when)
    ).fetchone()
    steps = (json.loads(row["summary"]) or {}).get("totalSteps") if row and row["summary"] else None
    around = []
    for r in conn.execute(
        """SELECT day, summary FROM garmin_days WHERE person_id = ?
           AND day BETWEEN date(?, '-30 days') AND date(?, '+30 days') AND day != ?""",
        (person_id, when, when, when),
    ):
        count = (json.loads(r["summary"]) or {}).get("totalSteps") if r["summary"] else None
        if count:
            around.append({"day": r["day"], "steps": count})
    local = "date(a.start_time_utc, printf('%+d seconds', COALESCE(a.utc_offset_s, 0)))"
    activities = [
        dict(r)
        for r in conn.execute(
            f"""SELECT a.id, a.name, a.activity_type, a.distance_m, a.time_s, t.polyline
                FROM activities a LEFT JOIN tracks t ON t.activity_id = a.id
                WHERE a.person_id = ? AND {local} = ? ORDER BY a.start_time_utc""",
            (person_id, when),
        )
    ]
    item = nights.records(conn, person_id, "sleep", when, when)
    night = next((n for d, data in item if (n := nights.night(d, data))), None)
    return {
        "day": when,
        "sleep": night and {k: night[k] for k in ("start", "end", "sleep", "score")},
        "segments": segments,
        "steps": steps,
        "steps_around": around,
        "activities": activities,
        "prev": conn.execute(near.format("MAX", "<"), (person_id, when)).fetchone()[0],
        "next": conn.execute(near.format("MIN", ">"), (person_id, when)).fetchone()[0],
    }


def records(conn: sqlite3.Connection, person_id: str, since: str | None, until: str | None,
            years: list[str]) -> dict:  # fmt: skip
    """The longest distances per mode in a day, a week (from Monday) and a month: the 3 best
    of all time, and the best inside the time filter."""
    sums: dict[str, dict[tuple[str, str], float]] = {"day": {}, "week": {}, "month": {}}
    inside: dict[str, dict[tuple[str, str], float]] = {"day": {}, "week": {}, "month": {}}
    rows = conn.execute(
        """SELECT day, mode, SUM(distance_m) FROM travel_segments
           WHERE person_id = ? AND kind = 'move' AND mode != 'other' GROUP BY day, mode""",
        (person_id,),
    )
    for when, mode, metres in rows:
        mode = shown(mode)
        d = date.fromisoformat(when)
        keys = {
            "day": when,
            "week": (d - timedelta(days=d.weekday())).isoformat(),
            "month": when[:7],
        }
        chosen = (
            (not since or when >= since)
            and (not until or when <= until)
            and (not years or when[:4] in years)
        )
        for period, key in keys.items():
            sums[period][mode, key] = sums[period].get((mode, key), 0) + (metres or 0)
            if chosen:
                inside[period][mode, key] = inside[period].get((mode, key), 0) + (metres or 0)

    def best(table, mode, count):
        found = sorted(
            ((v, k) for (m, k), v in table.items() if m == mode and v > 0), reverse=True
        )[:count]
        return [{"value": round(v), "key": k} for v, k in found]

    modes = sorted({m for m, _ in sums["day"]})
    return {
        "filtered": bool(since or until or years),
        "periods": {
            period: [
                {
                    "mode": mode,
                    "ever": best(sums[period], mode, 3),
                    "range": (best(inside[period], mode, 1) or [None])[0],
                }
                for mode in modes
                if best(sums[period], mode, 1)
            ]
            for period in sums
        },
    }
