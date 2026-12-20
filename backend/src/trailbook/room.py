"""Indoor conditions from Home Assistant sensors (SPEC §12f), only when running as an add-on.

One set of sensors for the home (setting `room`): at most one per field of `FIELDS`, and the
activity types they are read for. An activity of such a type gets the mean of every sensor over
its time, from Home Assistant's statistics: five-minute ones while Home Assistant keeps them
(about ten days), else the hourly long-term ones. Nothing when the person's Google Timeline
says they were away from home. Kept in `activity_room`: `pending` rows (and activities without
a row) are still to be read; what was read is never replaced by an empty answer. How the values
are computed: docs/MANUAL.md › Indoor conditions.
"""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import UTC, datetime, timedelta

from . import db, hacards, homeassistant, sports, workout

log = logging.getLogger("trailbook.room")

SETTING = "room"  # {"sensors": {field: entity}, "types": [activity type]}
# field -> (name, Home Assistant device class)
FIELDS = {
    "temp": ("Temperature", "temperature"),
    "humidity": ("Humidity", "humidity"),
    "co2": ("CO₂", "carbon_dioxide"),
    "pm2_5": ("PM2.5", "pm25"),
    "pm10": ("PM10", "pm10"),
    "no2": ("NO₂", "nitrogen_dioxide"),
    "o3": ("O₃", "ozone"),
    "so2": ("SO₂", "sulphur_dioxide"),
    "co": ("CO", "carbon_monoxide"),
}
DEFAULT_TYPES = ("treadmill_run", "indoor_ride", "virtual_ride", "indoor_row")
INDOOR_TYPES = tuple(k for k, t in sports.TYPES.items() if t.indoor)
# European AQI: the concentrations (µg/m³) at the index values 0, 20, 40, 60, 80 and 100
AQI_STEPS = {
    "pm2_5": (0, 10, 20, 25, 50, 75),
    "pm10": (0, 20, 40, 50, 100, 150),
    "no2": (0, 40, 90, 120, 230, 340),
    "o3": (0, 50, 100, 130, 240, 380),
    "so2": (0, 100, 200, 350, 500, 750),
}
MOLAR = {"no2": 46.01, "o3": 48.0, "so2": 64.07, "co": 28.01}  # g/mol, for ppm / ppb
HOME_M = 300
FRESH = timedelta(minutes=15)  # five-minute statistics are written within minutes
SETTLE = timedelta(hours=2)  # an hour's statistics are written after it is over
BATCH = 200


def config(c: sqlite3.Connection) -> dict:
    kept = json.loads(db.get_setting(c, SETTING) or "{}")
    return {
        "sensors": {k: v for k, v in (kept.get("sensors") or {}).items() if k in FIELDS},
        "types": kept.get("types", list(DEFAULT_TYPES)),
    }


def sensors() -> list[dict] | None:
    """Home Assistant's sensors that can fill a field (their device class, with long-term
    statistics): [{entity, name, field, value, unit}]; None without an answer."""
    found = homeassistant.get_json("states")
    if found is None:
        return None
    by_class = {cls: field for field, (_, cls) in FIELDS.items()}
    out = []
    for s in found:
        entity = str(s.get("entity_id"))
        attrs = s.get("attributes") or {}
        field = by_class.get(attrs.get("device_class"))
        if field and entity.startswith("sensor.") and attrs.get("state_class") == "measurement":
            out.append({
                "entity": entity,
                "name": attrs.get("friendly_name") or entity,
                "field": field,
                "value": s.get("state"),
                "unit": attrs.get("unit_of_measurement") or "",
            })  # fmt: skip
    return sorted(out, key=lambda x: (str(x["name"]).lower(), x["entity"]))


def save(c: sqlite3.Connection, chosen: dict, types: list, history: bool) -> None:
    """Keep the choice. `history`: every activity is read again; else the activities there are
    now stay as they are and only ones added from now on are read."""
    wanted = [t for t in INDOOR_TYPES if t in types]
    db.set_setting(c, SETTING, json.dumps({"sensors": chosen, "types": wanted}))
    if history:
        c.execute("UPDATE activity_room SET pending = 1")
        c.execute("DELETE FROM activity_room WHERE data IS NULL")
    else:
        c.execute("UPDATE activity_room SET pending = 0")
        c.execute("INSERT OR IGNORE INTO activity_room (activity_id) SELECT id FROM activities")


def _todo(c: sqlite3.Connection, types: list, only: int | None, limit: int) -> list:
    marks = ",".join("?" * len(types))
    one = "" if only is None else "AND a.id = ?"
    return c.execute(
        f"""SELECT a.id, a.person_id, a.start_time_utc,
                   COALESCE(a.elapsed_s, a.timer_s, 0) AS seconds
            FROM activities a LEFT JOIN activity_room r ON r.activity_id = a.id
            WHERE a.activity_type IN ({marks}) AND (r.activity_id IS NULL OR r.pending) {one}
            ORDER BY a.start_time_utc DESC LIMIT ?""",
        (*types, *([] if only is None else [only]), limit),
    ).fetchall()


def pending(c: sqlite3.Connection) -> int:
    cfg = config(c)
    if not cfg["sensors"] or not cfg["types"]:
        return 0
    return len(_todo(c, cfg["types"], None, -1))


def _utc(text: str) -> datetime:
    at = datetime.fromisoformat(text.replace("Z", "+00:00"))
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def at_home(c: sqlite3.Connection, person_id: str, start: datetime, end: datetime) -> bool:
    """False only when the person's Google Timeline puts them away from home in that time;
    without history of the time they are taken to be at home."""
    # day: local dates, a day of margin on both sides catches what runs over midnight
    rows = c.execute(
        """SELECT kind, start_utc, end_utc, lat, lon FROM travel_segments
           WHERE person_id = ? AND day BETWEEN ? AND ?""",
        (
            person_id,
            (start - timedelta(days=2)).date().isoformat(),
            (end + timedelta(days=1)).date().isoformat(),
        ),
    ).fetchall()
    during = []
    for r in rows:
        overlap = min(end, _utc(r["end_utc"])) - max(start, _utc(r["start_utc"]))
        if overlap > timedelta(0):
            during.append((overlap, r))
    if not during:
        return True
    # the home Google named, the stay nearest in time (people move); else Home Assistant's
    home = c.execute(
        """SELECT lat, lon FROM travel_segments
           WHERE person_id = ? AND kind = 'visit' AND semantic LIKE '%HOME'
           ORDER BY ABS(julianday(start_utc) - julianday(?)) LIMIT 1""",
        (person_id, _iso(start)),
    ).fetchone()
    if home is None:
        zone = (homeassistant.get_json("states/zone.home") or {}).get("attributes") or {}
        if zone.get("latitude") is None:
            return True
        home = {"lat": zone["latitude"], "lon": zone["longitude"]}
    visits = [x for x in during if x[1]["kind"] == "visit"]
    places = [max(visits, key=lambda x: x[0])[1]] if visits else [r for _, r in during]
    return any(
        workout.haversine((home["lat"], home["lon"]), (p["lat"], p["lon"])) <= HOME_M
        for p in places
    )


def _statistics(ws, entities: list[str], start: datetime, end: datetime, period: str) -> dict:
    """{entity: [(start, end, mean)]} of the statistics that overlap the time."""
    width = timedelta(minutes=5) if period == "5minute" else timedelta(hours=1)
    found = ws.call({
        "type": "recorder/statistics_during_period",
        "start_time": _iso(start - width),
        "end_time": _iso(end + width),
        "statistic_ids": entities,
        "period": period,
        "types": ["mean"],
        "units": {"temperature": "°C"},
    })  # fmt: skip
    out = {}
    for entity, rows in (found or {}).items():
        buckets = []
        for r in rows:
            at = datetime.fromtimestamp(r["start"] / 1000, UTC)
            if r.get("mean") is not None and at < end and at + width > start:
                buckets.append((at, at + width, float(r["mean"])))
        if buckets:
            out[entity] = buckets
    return out


def _micrograms(field: str, value: float, unit: str) -> float:
    unit = unit.lower()
    if unit == "mg/m³":
        return value * 1000
    if field in MOLAR and unit in ("ppm", "ppb"):
        return value * MOLAR[field] / 24.45 * (1000 if unit == "ppm" else 1)  # at 25 °C
    return value


def aqi(values: dict) -> int | None:
    """European AQI: the worst of the pollutants measured; None without any."""
    worst = None
    for field, steps in AQI_STEPS.items():
        v = values.get(field)
        if v is None:
            continue
        i = next((i for i in range(1, len(steps)) if v <= steps[i]), len(steps) - 1)
        index = 20 * (i - 1) + 20 * (v - steps[i - 1]) / (steps[i] - steps[i - 1])
        worst = index if worst is None else max(worst, index)
    return None if worst is None else round(max(worst, 0))


def values(
    fine: dict, hourly: dict, chosen: dict, units: dict, start: datetime, end: datetime
) -> dict:
    """What the sensors showed during the activity: {field: mean}, with temp_min, temp_max,
    and aqi. Empty without any statistics."""
    out: dict = {}
    for field, entity in chosen.items():
        buckets = fine.get(entity) or hourly.get(entity)
        if not buckets:
            continue
        weights = [(min(b, end) - max(a, start)).total_seconds() for a, b, _ in buckets]
        mean = sum(w * v for w, (_, _, v) in zip(weights, buckets, strict=True)) / sum(weights)
        if field == "temp":
            out["temp_min"] = round(min(v for _, _, v in buckets), 1)
            out["temp_max"] = round(max(v for _, _, v in buckets), 1)
        elif field != "humidity" and field != "co2":
            mean = _micrograms(field, mean, units.get(entity, ""))
        out[field] = round(mean, 1)
    index = aqi(out)
    if index is not None:
        out["aqi"] = index
    return out


def _keep(c: sqlite3.Connection, activity_id: int, data: dict | None, away: bool = False) -> None:
    # nothing measured keeps what was read before; being away is an answer, it clears
    c.execute(
        f"""INSERT INTO activity_room (activity_id, data, pending) VALUES (?, ?, 0)
            ON CONFLICT (activity_id) DO UPDATE SET pending = 0,
                data = {"excluded.data" if away else "COALESCE(excluded.data, data)"}""",
        (activity_id, json.dumps(data) if data else None),
    )


def process(c: sqlite3.Connection, only: int | None = None) -> int:
    """Read the pending activities (newest first, BATCH at most); how many were looked at. Read
    FRESH after the end from five-minute statistics; a sensor that has only hourly ones waits
    until SETTLE. Without an answer from Home Assistant they stay pending (OSError /
    ValueError)."""
    cfg = config(c)
    if not homeassistant.available() or not cfg["sensors"] or not cfg["types"]:
        return 0
    now = datetime.now(UTC)
    todo = []
    for row in _todo(c, cfg["types"], only, -1):
        start = _utc(row["start_time_utc"])
        end = start + timedelta(seconds=max(row["seconds"], 60))
        if end < now - FRESH:
            todo.append((row, start, end, end > now - SETTLE))
        if len(todo) == BATCH:
            break
    if not todo:
        return 0
    known = sensors()
    if known is None:
        raise OSError("Home Assistant did not answer")
    units = {s["entity"]: s["unit"] for s in known}
    entities = sorted(set(cfg["sensors"].values()))
    with hacards.Ws() as ws:
        for row, start, end, recent in todo:
            if not at_home(c, row["person_id"], start, end):
                _keep(c, row["id"], None, away=True)
                continue
            fine = _statistics(ws, entities, start, end, "5minute")
            rest = [e for e in entities if e not in fine]
            if rest and recent:
                continue  # its hour is not written yet: stays pending until SETTLE
            hourly = _statistics(ws, rest, start, end, "hour") if rest else {}
            _keep(c, row["id"], values(fine, hourly, cfg["sensors"], units, start, end))
    return len(todo)


def of_activity(c: sqlite3.Connection, activity_id: int) -> dict | None:
    """The kept conditions of an activity whose type the sensors are read for."""
    types = config(c)["types"]
    row = c.execute(
        """SELECT a.activity_type, r.data FROM activities a
           JOIN activity_room r ON r.activity_id = a.id WHERE a.id = ?""",
        (activity_id,),
    ).fetchone()
    if row is None or row["activity_type"] not in types or not row["data"]:
        return None
    return json.loads(row["data"])
