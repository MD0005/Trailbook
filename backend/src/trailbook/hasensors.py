"""Home Assistant sensors per person (SPEC §12c), only when running as an add-on.

Every person with activities gets the sensors of `KINDS` (VO2 max only when a watch estimated
it), switched on until the person switches one off (Home Assistant › Sensors), and the ones added
there: summary sensors (sport, measure and period of the person's choice: `MEASURES`, `PERIODS`),
activity sensors (one of the latest activities with its values as attributes:
`activity_state`; no history) and metric sensors (one value of the person: `METRICS`, or the
distance of an equipment).
`publish` sends the states that changed or that Home Assistant lost (a pushed state does not
survive a restart of Home Assistant), removes the sensors that are off or whose person is gone,
and imports each sensor's history into Home Assistant's long-term statistics: one value a day
from the person's first activity (a metric: its first value) until the sensor appeared, a calendar
year again only when its values change. From then on Home Assistant records the sensor itself: a
day it recorded is never written.
How the values are computed: docs/MANUAL.md › Sensors (Home Assistant).
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import sqlite3
import threading
import unicodedata
from collections import deque
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from typing import NamedTuple

from . import (
    analysis,
    db,
    equipment,
    fitfile,
    garminbadges,
    garminweb,
    gearnotes,
    geo,
    hacards,
    homeassistant,
    nights,
    recovery,
    sports,
    wellbeing,
)

log = logging.getLogger("trailbook.hasensors")

OFF_SETTING = "ha_sensors_off"  # ["<person id>/<key>"]: switched off by the person
# added ones: [{"person", "sport", "measure", "period"}] (summary),
# [{"person", "sport", "activity", "map"}] (activity: 0 = the latest, 1 = the one before...) or
# [{"person", "metric"}] (metric: a key of METRICS, or EQUIPMENT + the entity of an equipment of
# the person, then with the "key" the sensor got and the "name" the equipment had)
CUSTOM_SETTING = "ha_sensors_custom"
# {entity id: {"state": hash, "years": {year: hash}, "from": the day it appeared}}
SENT_SETTING = "ha_sensors_sent"
WINDOW_DAYS = 28
LATEST = "latest"  # the period of a sensor that shows the latest activity
VO2_UNIT = "mL/(kg·min)"
STAT_HOUR = 12  # the UTC hour a day's value is filed under (that day almost anywhere)
MEAN_ARITHMETIC = 1  # Home Assistant's StatisticMeanType
_LOCK = threading.Lock()  # one publish at a time in this process

# key -> (name, unit, icon, what it shows)
KINDS = {
    "vo2max_run": (
        "VO2 max running",
        VO2_UNIT,
        "mdi:heart-pulse",
        "The watch's estimate after the latest run that has one.",
    ),
    "run_distance_28d": (
        "Running, 4 weeks",
        "km",
        "mdi:run",
        "Running distance of the last 28 days, today included.",
    ),
    "ride_distance_28d": (
        "Cycling, 4 weeks",
        "km",
        "mdi:bike",
        "Cycling distance of the last 28 days, today included; virtual and e-bike rides too.",
    ),
    "run_ride_distance_year": (
        "Running and cycling, this year",
        "km",
        "mdi:map-marker-distance",
        "Running and cycling distance since 1 January.",
    ),
    "distance_year": (
        "All activities, this year",
        "km",
        "mdi:sigma",
        "Distance of every activity since 1 January, whatever its type.",
    ),
    "distance_all_time": (
        "All activities, all time",
        "km",
        "mdi:map-marker-path",
        "Distance of every activity ever recorded, whatever its type.",
    ),
}


def slug(person_id: str) -> str:
    """A person's part of an entity id: ASCII letters, digits and underscores."""
    text = unicodedata.normalize("NFKD", person_id.replace("ł", "l").replace("Ł", "L"))
    text = text.encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", text).strip("_") or "person"


def _persons(c: sqlite3.Connection) -> list[tuple[str, str, str]]:
    """(id, label, slug) of everyone who can have sensors, in the order shown. Two ids with
    one slug: the person created later gets a number."""
    rows = c.execute(
        """SELECT id, label, sort_order FROM persons p
           WHERE archived = 0 AND id != '_unassigned' AND EXISTS (
                 SELECT 1 FROM activities a WHERE a.person_id = p.id AND NOT a.excluded)
           ORDER BY created_at, id"""
    ).fetchall()
    taken: set[str] = set()
    out = []
    for r in rows:
        base = slug(r["id"])
        name, n = base, 2
        while name in taken:
            name, n = f"{base}_{n}", n + 1
        taken.add(name)
        out.append((r["sort_order"], r["id"], r["label"], name))
    return [x[1:] for x in sorted(out, key=lambda x: (x[0] or 0, x[1]))]


def series(c: sqlite3.Connection, person_id: str, today: date) -> dict[str, list[tuple]]:
    """{key: [(day, value, attributes)]}: each sensor's value at the end of every day from the
    person's first activity to `today`. Activities excluded from the statistics add no
    distance (their VO2 max estimate counts, as on Fitness)."""
    rows = c.execute(
        f"""SELECT {analysis.LOCAL_DAY_SQL} AS day, category, distance_m, excluded,
                   json_extract(fit_metrics, '$.vo2max') AS vo2
            FROM activities WHERE person_id = ? ORDER BY start_time_utc, id""",
        (person_id,),
    ).fetchall()
    days: dict[date, list[float]] = {}  # day -> [run, ride, all] in m
    vo2: dict[date, float] = {}
    for r in rows:
        day = date.fromisoformat(r["day"])
        if r["category"] == "run" and r["vo2"] is not None:
            vo2[day] = r["vo2"]
        if r["excluded"]:
            continue
        sums = days.setdefault(day, [0.0, 0.0, 0.0])
        m = r["distance_m"] or 0.0
        if r["category"] in ("run", "ride"):
            sums[0 if r["category"] == "run" else 1] += m
        sums[2] += m

    out: dict[str, list[tuple]] = {k: [] for k in KINDS}
    if not rows:
        return out
    day = date.fromisoformat(rows[0]["day"])
    window = [0.0, 0.0]
    year = [0.0, 0.0, 0.0]
    total = 0.0
    estimate: tuple[float, date] | None = None
    none = (0.0, 0.0, 0.0)
    km = lambda m: round(m / 1000, 1) + 0.0  # noqa: E731 (+ 0.0: never "-0.0")
    while day <= today:
        new = days.get(day, none)
        gone = days.get(day - timedelta(days=WINDOW_DAYS), none)
        if day.month == day.day == 1:
            year = [0.0, 0.0, 0.0]
        window = [window[i] + new[i] - gone[i] for i in (0, 1)]
        year = [year[i] + new[i] for i in range(3)]
        total += new[2]
        if day in vo2:
            estimate = (round(vo2[day], 1), day)
        if estimate:
            out["vo2max_run"].append((day, estimate[0], {"date": estimate[1].isoformat()}))
        out["run_distance_28d"].append((day, km(window[0]), {}))
        out["ride_distance_28d"].append((day, km(window[1]), {}))
        parts = {"run_km": km(year[0]), "ride_km": km(year[1])}
        out["run_ride_distance_year"].append((day, km(year[0] + year[1]), parts))
        out["distance_year"].append((day, km(year[2]), {}))
        out["distance_all_time"].append((day, km(total), {}))
        day += timedelta(days=1)
    return out


def _list(c: sqlite3.Connection, key: str) -> list:
    return json.loads(db.get_setting(c, key) or "[]")


# ---- summary sensors a person adds (Home Assistant › Sensors › Add summary sensor) ----

# measure -> (name, unit, icon, decimals, how activities add up, SQL value).
# "sum" adds up, "mean" is weighted by the activity's time, "max" is the highest.
MEASURES = {
    "distance": ("Distance", "km", "mdi:map-marker-distance", 1, "sum", "distance_m / 1000"),
    "time": ("Time", "h", "mdi:timer-outline", 1, "sum", "time_s / 3600"),
    "ascent": ("Elevation gain", "m", "mdi:elevation-rise", 0, "sum", "ascent_m"),
    "count": ("Activity count", None, "mdi:counter", 0, "sum", "1"),
    "calories": ("Calories", "kcal", "mdi:fire", 0, "sum", "calories"),
    "load": ("Training load", None, "mdi:weight-lifter", 0, "sum", "load"),
    "avg_hr": ("Average heart rate", "bpm", "mdi:heart-pulse", 0, "mean", "avg_hr"),
    "max_hr": ("Maximum heart rate", "bpm", "mdi:heart-pulse", 0, "max", "max_hr"),
    "avg_power": ("Average power", "W", "mdi:flash", 0, "mean", "avg_power"),
    "avg_speed": ("Average speed", "km/h", "mdi:speedometer", 1, "mean", "avg_speed * 3.6"),
}
# period -> (name, in the sensor's name, in its tooltip)
PERIODS = {
    "week": ("This week", "this week", "since Monday"),
    "month": ("This month", "this month", "since the 1st of the month"),
    "year": ("This year", "this year", "since 1 January"),
    "7d": ("Last 7 days", "7 days", "in the last 7 days, today included"),
    "28d": ("Last 4 weeks", "4 weeks", "in the last 28 days, today included"),
    "365d": ("Last 12 months", "12 months", "in the last 365 days, today included"),
    "all_time": ("All time", "all time", "since the first activity"),
    LATEST: ("Latest activity", "latest activity", "of the latest activity"),
}
ROLLING = {"7d": 7, "28d": 28, "365d": 365}
# Home Assistant's class of a unit: (device class of the state, unit class of the statistics)
UNIT_CLASSES = {
    "km": ("distance", "distance"),
    "m": ("distance", "distance"),
    "h": ("duration", "duration"),
    "W": ("power", "power"),
    "km/h": ("speed", "speed"),
    "kcal": (None, "energy"),
    "min": ("duration", "duration"),
    "ms": (None, "duration"),
    "kg": ("weight", "mass"),
    "%": (None, "unitless"),
}


def _sport_name(sport: str) -> str | None:
    """The name of a sport choice: "" (all), a group ("g:ride") or a type ("t:mtb_ride")."""
    kind, _, key = sport.partition(":")
    if not sport:
        return "All activities"
    if kind == "g" and key in sports.GROUPS:
        return sports.GROUPS[key][0]
    if kind == "t" and key in sports.TYPES:
        return sports.TYPES[key].en
    return None


def _custom_spec(sport, measure, period) -> dict | None:
    """What a sensor of these choices is called, or None when there is no such sensor. The keys
    follow KINDS, so a choice that is built in gets the built-in sensor's key."""
    if not all(isinstance(x, str) for x in (sport, measure, period)):
        return None
    sport_name = _sport_name(sport)
    if sport_name is None or measure not in MEASURES or period not in PERIODS:
        return None
    if measure == "count" and period == LATEST:
        return None  # always 1
    name, unit, icon, decimals, _, _ = MEASURES[measure]
    part = sport.partition(":")[2]
    if sport.startswith("t:") and part in sports.GROUPS:
        part += "_type"  # the type `run` next to the group `run`
    if measure == "distance":
        what = sport_name  # as the built-in ones: "Cycling, this month"
    else:
        what = f"{sport_name} {name[0].lower()}{name[1:]}" if sport else name
    return {
        "key": "_".join(x for x in (part, measure, period) if x),
        "name": f"{what}, {PERIODS[period][1]}",
        "tip": f"{name} {PERIODS[period][2]}: {sport_name[0].lower()}{sport_name[1:]}.",
        "unit": unit,
        "icon": icon,
        "decimals": decimals,
        "sport": sport,
        "measure": measure,
        "period": period,
    }


def custom_options(c: sqlite3.Connection) -> dict:
    """What Add summary sensor and Add activity sensor offer: the measures, the periods, the
    activities and each person's own sports (the groups, then the types of a group with more
    than one name)."""
    people = {}
    for pid, _, _ in _persons(c):
        found: dict[str, set[str]] = {}
        for r in c.execute(
            """SELECT DISTINCT category, activity_type FROM activities
               WHERE person_id = ? AND NOT excluded""",
            (pid,),
        ):
            found.setdefault(r["category"], set()).add(r["activity_type"])
        choices = [["", _sport_name("")]]
        for group, (label, _) in sports.GROUPS.items():
            if group not in found:
                continue
            choices.append([f"g:{group}", label])
            choices += [
                [f"t:{t.key}", t.en]
                for t in sports.TYPES.values()
                if t.group == group and t.key in found[group] and t.en != label
            ]
        people[pid] = choices
    return {
        "measures": [[k, v[0]] for k, v in MEASURES.items()],
        "periods": [[k, v[0]] for k, v in PERIODS.items()],
        "activities": [[k, name] for k, name in enumerate(ACTIVITIES)],
        "sports": people,
    }


def _custom(c: sqlite3.Connection) -> list[dict]:
    return _list(c, CUSTOM_SETTING)


def _spec(one: dict) -> dict | None:
    """The sensor of a saved or sent choice, of any kind; None: there is no such one."""
    if "metric" in one:
        if str(one["metric"]).startswith(EQUIPMENT):
            return _equipment_spec(one)
        return _metric_spec(one["metric"])
    if "activity" in one:
        return _activity_spec(one.get("sport"), one["activity"], one.get("map"))
    return _custom_spec(one.get("sport"), one.get("measure"), one.get("period"))


def _custom_specs(c: sqlite3.Connection, person_id: str) -> list[dict]:
    found = (_spec(x) for x in _custom(c) if x["person"] == person_id)
    return [x for x in found if x]


def _add(how: str, a: tuple, b: tuple) -> tuple:
    """Two parts of a period as one: (value, weight); weight 0 = nothing measured."""
    return (max(a[0], b[0]) if how == "max" else a[0] + b[0], a[1] + b[1])


class _Window:
    """The last `days` days added up as they pass. Each day costs the same however long the
    window is: what comes in is added and what drops out taken off (for a maximum: only the
    values nothing later beats are kept)."""

    def __init__(self, how: str, days: int):
        self.how, self.days = how, days
        self.parts: deque[tuple[date, tuple]] = deque()
        self.total = (0.0, 0.0)

    def step(self, day: date, part: tuple | None) -> tuple:
        parts, total = self.parts, self.total
        while parts and parts[0][0] <= day - timedelta(days=self.days):
            old = parts.popleft()[1]
            total = (total[0] - old[0], total[1] - old[1])
        if part:
            while self.how == "max" and parts and parts[-1][1][0] <= part[0]:
                parts.pop()
            parts.append((day, part))
            total = (total[0] + part[0], total[1] + part[1])
        self.total = total if parts else (0.0, 0.0)  # exactly nothing, not a rounding rest
        return parts[0][1] if self.how == "max" and parts else self.total


def custom_series(
    c: sqlite3.Connection, person_id: str, today: date, spec: dict
) -> list[tuple[date, float | None, dict]]:
    """[(day, value, attributes)] of one added sensor at the end of every day from the person's
    first activity to `today`. An average or a maximum of nothing measured is None (a sum is 0),
    and so is the latest activity's value when it was not measured."""
    _, _, _, decimals, how, sql = MEASURES[spec["measure"]]
    period = spec["period"]
    kind, _, key = spec["sport"].partition(":")
    rows = c.execute(
        f"""SELECT {analysis.LOCAL_DAY_SQL} AS day, category, activity_type, excluded,
                   {sql} AS value, time_s
            FROM activities WHERE person_id = ? ORDER BY start_time_utc, id""",
        (person_id,),
    ).fetchall()
    if not rows:
        return []
    zero = (0.0, 0.0)
    days: dict[date, tuple] = {}
    latest: dict[date, float | None] = {}
    for r in rows:
        if r["excluded"] or (key and r["category" if kind == "g" else "activity_type"] != key):
            continue
        day, value = date.fromisoformat(r["day"]), r["value"]
        latest[day] = value
        if value is None:
            continue
        weight = (r["time_s"] or 0.0) if how == "mean" else 1.0
        if weight > 0:
            part = (value * weight if how == "mean" else value, weight)
            days[day] = _add(how, days.get(day, zero), part)

    def result(total: tuple) -> float | None:
        if how == "sum":
            return total[0]
        if not total[1]:
            return None
        return total[0] / total[1] if how == "mean" else total[0]

    out: list[tuple[date, float | None, dict]] = []
    total, value, attributes = zero, None, {}
    window = _Window(how, ROLLING[period]) if period in ROLLING else None
    day = date.fromisoformat(rows[0]["day"])
    while day <= today:
        if period == LATEST:
            if day in latest:
                value, attributes = latest[day], {"date": day.isoformat()}
        elif window:
            value = result(window.step(day, days.get(day)))
        else:
            if (
                (period == "week" and day.weekday() == 0)
                or (period == "month" and day.day == 1)
                or (period == "year" and day.month == day.day == 1)
            ):
                total = zero
            total = _add(how, total, days.get(day, zero))
            value = result(total)
        shown = None if value is None else round(value, decimals or None)  # 0 decimals: an int
        out.append((day, shown, attributes))
        day += timedelta(days=1)
    return out


# ---- activity sensors a person adds (Home Assistant › Sensors › Add activity sensor) ----

ACTIVITIES = ("Latest", "2nd latest", "3rd latest")
ACTIVITY_ICON = "mdi:run-fast"
STATE_MAX = 255  # characters of a state in Home Assistant
# Home Assistant's recorder drops all attributes of a state over 16 KiB (as JSON): the route is
# simplified until it fits next to the other values
ROUTE_MAX_BYTES = 13_000
ROUTE_TOLERANCE_M = 5.0
# Garmin Connect's name of a type, for an activity that did not come from there; a type that is
# not here keeps Trailbook's name
GARMIN_TYPES = {
    "run": "running", "trail_run": "trail_running", "treadmill_run": "treadmill_running",
    "indoor_run": "indoor_running", "track_run": "track_running", "virtual_run": "virtual_run",
    "ride": "cycling", "road_ride": "road_biking", "mtb_ride": "mountain_biking",
    "gravel_ride": "gravel_cycling", "indoor_ride": "indoor_cycling",
    "ebike_ride": "e_bike_fitness", "emtb_ride": "e_bike_mountain",
    "swim": "swimming", "pool_swim": "lap_swimming", "open_water_swim": "open_water_swimming",
    "walk": "walking", "hike": "hiking", "strength": "strength_training",
    "cardio": "indoor_cardio",
}  # fmt: skip


def _activity_spec(sport, which, route) -> dict | None:
    """What the sensor of the latest activity (`which` 0), the one before it (1)... is called.
    With and without the route it is the same sensor (one entity id)."""
    sport_name = _sport_name(sport) if isinstance(sport, str) else None
    if sport_name is None or type(which) is not int or not 0 <= which < len(ACTIVITIES):
        return None
    part = sport.partition(":")[2]
    if sport.startswith("t:") and part in sports.GROUPS:
        part += "_type"
    name = f"{ACTIVITIES[which]} activity"
    return {
        "key": "_".join(x for x in (part, "latest_activity", str(which + 1) if which else "") if x),
        "name": f"{name}: {sport_name}" if sport else name,
        "tip": "Its name; the attributes have its values" + (" and the route." if route else "."),
        "unit": None,
        "icon": ACTIVITY_ICON,
        "decimals": 0,
        "sport": sport,
        "activity": which,
        "map": bool(route),
    }


@lru_cache(maxsize=16)  # the same few routes are asked for every 5 minutes
def _route(polyline: str) -> tuple[tuple[float, float], ...]:
    """A route as (lat, lon) points, simplified as little as ROUTE_MAX_BYTES asks for."""
    points = geo.decode_polyline(polyline)
    tolerance = ROUTE_TOLERANCE_M
    while len(json.dumps(_points(points), separators=(",", ":"))) > ROUTE_MAX_BYTES:
        points = geo.simplify(points, tolerance)
        tolerance *= 1.5
    return tuple(points)


def _points(points) -> list[dict]:
    return [{"lat": lat, "lon": lon} for lat, lon in points]


def activity_state(c: sqlite3.Connection, person_id: str, spec: dict) -> tuple[str | None, dict]:
    """(state, attributes) of an activity sensor: the activity's name and its values under the
    names Garmin Connect uses (units too: m, s, m/s), so what is made for a Garmin sensor reads
    this one. A value that was not measured is left out. No such activity: (None, {})."""
    kind, _, key = spec["sport"].partition(":")
    column = "category" if kind == "g" else "activity_type"
    a = c.execute(
        f"""SELECT a.*, g.summary AS garmin, g.type_key, t.polyline FROM activities a
            LEFT JOIN garmin_activities g ON g.trailbook_id = a.id
            LEFT JOIN tracks t ON t.activity_id = a.id
            WHERE a.id = (SELECT id FROM activities
                          WHERE person_id = ? AND NOT excluded {f"AND {column} = ?" if key else ""}
                          ORDER BY start_time_utc DESC, id DESC LIMIT 1 OFFSET ?)
            LIMIT 1""",
        (person_id, *([key] if key else []), spec["activity"]),
    ).fetchone()
    if a is None:
        return None, {}
    fm = json.loads(a["fit_metrics"]) if a["fit_metrics"] else {}
    garmin = json.loads(a["garmin"]) if a["garmin"] else {}
    type_ = sports.TYPES.get(a["activity_type"])
    name = a["name"] or (type_.en if type_ else a["activity_type"])
    own_type = GARMIN_TYPES.get(a["activity_type"], a["activity_type"])
    steps = fm.get("steps")
    values = {
        "activityId": a["id"],
        "activityName": name,
        "activityType": own_type if a["type_overridden"] else a["type_key"] or own_type,
        "startTime": a["start_time_utc"].replace("Z", "+00:00"),
        "distance": a["distance_m"],
        "duration": a["timer_s"],
        "elapsedDuration": a["elapsed_s"],
        "elevationGain": a["ascent_m"],
        "elevationLoss": a["descent_m"],
        "averageSpeed": a["avg_speed"],
        "maxSpeed": a["max_speed"],
        "calories": a["calories"],
        "averageHR": a["avg_hr"],
        "maxHR": a["max_hr"],
        "avgPower": a["avg_power"],
        "maxPower": a["max_power"],
        "normPower": a["np_power"],
        "steps": int(steps) if steps else None,
        "avgStrideLength": a["distance_m"] * 100 / steps if steps and a["distance_m"] else None,
        "aerobicTrainingEffect": garmin.get("aerobicTrainingEffect", fm.get("te_aerobic")),
        "anaerobicTrainingEffect": garmin.get("anaerobicTrainingEffect", fm.get("te_anaerobic")),
        "activityTrainingLoad": garmin.get("activityTrainingLoad", fm.get("load")),
        **{
            k: garmin.get(k)
            for k in ("trainingEffectLabel", "aerobicTrainingEffectMessage",
                      "anaerobicTrainingEffectMessage", "moderateIntensityMinutes",
                      "vigorousIntensityMinutes")
        },
        "startLatitude": a["start_lat"],
        "startLongitude": a["start_lon"],
    }  # fmt: skip
    if a["category"] in fitfile.STEP_GROUPS:
        # stored as steps on foot, as strides in team and racket sports
        per = 1 if a["category"] in sports.ON_FOOT_GROUPS else 2
        for k, column in (("average", "avg_cadence"), ("max", "max_cadence")):
            if a[column] is not None:
                values[f"{k}RunningCadenceInStepsPerMinute"] = a[column] * per
    elif a["category"] == "ride":
        values["averageBikingCadenceInRevPerMinute"] = a["avg_cadence"]
        values["maxBikingCadenceInRevPerMinute"] = a["max_cadence"]
    hr = (json.loads(a["zones"]) if a["zones"] else {}).get("hr")
    if hr:  # times: below zone 1, zones 1..n, above the last bound (part of zone n)
        times = hr["times"]
        zones = [*times[1:-2], times[-2] + times[-1]]
        values |= {f"hrTimeInZone_{n}": t for n, t in enumerate(zones, start=1)}
    out = {
        k: round(v, 6 if k.startswith("start") else 3) if isinstance(v, float) else v
        for k, v in values.items()
        if v is not None
    }
    if spec["map"]:
        out["polyline"] = _points(_route(a["polyline"])) if a["polyline"] else []
    return name[:STATE_MAX], out


# ---- metric sensors a person adds (Home Assistant › Sensors › Add metric sensor) ----


class Metric(NamedTuple):
    group: str  # where the app shows it: a heading of the list
    name: str
    unit: str | None
    icon: str
    decimals: int
    source: str  # the method of _MetricDays that reads it ...
    field: str  # ... and the name of the value there
    tip: str
    # True: the value stands until the next one (a weight, an FTP), so its history has it every
    # day; False: it is of its own day (a night's sleep, a day's steps)
    stands: bool = False


METRICS = {
    "vo2max_ride": Metric("Fitness", "VO2 max cycling", VO2_UNIT, "mdi:heart-pulse", 1, "vo2max",
        "ride", "The watch's estimate after the latest ride that has one.", True),
    "vo2max_run_ride": Metric("Fitness", "VO2 max running and cycling", VO2_UNIT,
        "mdi:heart-pulse", 1, "vo2max", "both",
        "The average of the running and the cycling VO2 max.", True),
    "fitness": Metric("Fitness", "Fitness", None, "mdi:chart-line", 0, "training", "ctl",
        "42-day average of the daily training load."),
    "fatigue": Metric("Fitness", "Fatigue", None, "mdi:battery-alert-variant-outline", 0,
        "training", "atl", "7-day average of the daily training load."),
    "form": Metric("Fitness", "Form", None, "mdi:scale-balance", 0, "training", "tsb",
        "Fitness minus fatigue at the start of the day: above 0 fresher, below 0 more tired."),
    "fitness_age": Metric("Fitness", "Fitness age", "years", "mdi:account-heart", 1,
        "fitness_age", "value", "Garmin's fitness age.", True),
    "ftp": Metric("Fitness", "FTP", "W", "mdi:flash", 0, "ftp", "w",
        "Functional threshold power for cycling.", True),
    "ftp_per_kg": Metric("Fitness", "FTP per kg", "W/kg", "mdi:flash", 2, "ftp", "per_kg",
        "Cycling FTP divided by the weight of that day.", True),
    "endurance_score": Metric("Fitness", "Endurance score", None, "mdi:infinity", 0,
        "endurance", "score", "Garmin's endurance score.", True),
    "threshold_hr": Metric("Fitness", "Lactate threshold heart rate", "bpm", "mdi:heart-flash",
        0, "thresholds", "lactate_hr", "Heart rate at the lactate threshold, running.", True),
    "threshold_speed": Metric("Fitness", "Lactate threshold speed", "km/h", "mdi:speedometer", 1,
        "thresholds", "lactate_speed",
        "Running speed at the lactate threshold; the pace is an attribute.", True),
    "race_5k": Metric("Fitness", "Race prediction 5 km", "min", "mdi:flag-checkered", 1,
        "thresholds", "time5K", "Garmin's predicted time.", True),
    "race_10k": Metric("Fitness", "Race prediction 10 km", "min", "mdi:flag-checkered", 1,
        "thresholds", "time10K", "Garmin's predicted time.", True),
    "race_half": Metric("Fitness", "Race prediction half marathon", "min", "mdi:flag-checkered",
        1, "thresholds", "timeHalfMarathon", "Garmin's predicted time.", True),
    "race_marathon": Metric("Fitness", "Race prediction marathon", "min", "mdi:flag-checkered",
        1, "thresholds", "timeMarathon", "Garmin's predicted time.", True),
    "sleep_score": Metric("Sleep", "Sleep score", None, "mdi:sleep", 0, "sleep", "score",
        "Garmin's score of the last night."),
    "sleep_time": Metric("Sleep", "Sleep time", "h", "mdi:bed-clock", 2, "sleep", "sleep",
        "Time asleep in the last night."),
    "sleep_need": Metric("Sleep", "Sleep need", "h", "mdi:bed-clock", 2, "sleep", "need",
        "The sleep Garmin recommended for the last night."),
    "sleep_deep": Metric("Sleep", "Deep sleep", "h", "mdi:sleep", 2, "sleep", "deep",
        "Deep sleep in the last night."),
    "sleep_light": Metric("Sleep", "Light sleep", "h", "mdi:sleep", 2, "sleep", "light",
        "Light sleep in the last night."),
    "sleep_rem": Metric("Sleep", "REM sleep", "h", "mdi:sleep", 2, "sleep", "rem",
        "REM sleep in the last night."),
    "resting_hr": Metric("Stress & recovery", "Resting heart rate", "bpm", "mdi:heart", 0,
        "recovery", "resting_hr", "Resting heart rate of the day."),
    "hrv": Metric("Stress & recovery", "HRV", "ms", "mdi:heart-pulse", 0, "recovery", "hrv",
        "Average heart rate variability of the last night."),
    "hrv_7d": Metric("Stress & recovery", "HRV, 7 days", "ms", "mdi:heart-pulse", 0, "recovery",
        "hrv_week", "Garmin's 7-day average of the nights."),
    "hrv_status": Metric("Stress & recovery", "HRV status", None, "mdi:heart-pulse", 0,
        "recovery", "hrv_status", "Garmin's word for it, e.g. balanced."),
    "stress": Metric("Stress & recovery", "Stress", None, "mdi:head-alert-outline", 0,
        "recovery", "stress", "Average stress level of the day."),
    "body_battery_high": Metric("Stress & recovery", "Body Battery, highest", None,
        "mdi:battery-high", 0, "recovery", "bb_high", "Highest Body Battery of the day."),
    "body_battery_low": Metric("Stress & recovery", "Body Battery, lowest", None,
        "mdi:battery-low", 0, "recovery", "bb_low", "Lowest Body Battery of the day."),
    "readiness": Metric("Stress & recovery", "Training readiness", None, "mdi:run-fast", 0,
        "recovery", "ready", "Garmin's training readiness of the morning."),
    "recovery_time": Metric("Stress & recovery", "Recovery time", "h", "mdi:timer-sand", 1,
        "recovery", "recovery_h", "Garmin's recovery time, last known of the day."),
    "weight": Metric("Body", "Weight", "kg", "mdi:scale-bathroom", 1, "body", "weight",
        "The latest weigh-in.", True),
    "body_fat": Metric("Body", "Fat", "%", "mdi:percent", 1, "body", "fat_pct",
        "Body fat at the latest weigh-in that has it.", True),
    "muscle_mass": Metric("Body", "Muscle", "kg", "mdi:arm-flex", 1, "body", "muscle_kg",
        "Muscle mass at the latest weigh-in that has it.", True),
    "bone_mass": Metric("Body", "Bone", "kg", "mdi:bone", 1, "body", "bone_kg",
        "Bone mass at the latest weigh-in that has it.", True),
    "body_water": Metric("Body", "Water", "%", "mdi:water-percent", 1, "body", "water_pct",
        "Body water at the latest weigh-in that has it.", True),
    "bmi": Metric("Body", "BMI", None, "mdi:human", 1, "body", "bmi",
        "Body mass index at the latest weigh-in that has it.", True),
    "steps": Metric("Movement", "Steps", None, "mdi:walk", 0, "movement", "steps",
        "Steps of the day so far."),
    "floors": Metric("Movement", "Floors", None, "mdi:stairs-up", 0, "movement", "floors",
        "Floors climbed in the day so far."),
    "intensity_minutes": Metric("Movement", "Intensity minutes", "min", "mdi:lightning-bolt", 0,
        "movement", "intensity", "Of the day so far; vigorous minutes count twice."),
    "active_calories": Metric("Movement", "Active calories", "kcal", "mdi:fire", 0, "movement",
        "calories_active", "Active calories of the day so far."),
    "garmin_points": Metric("Badges", "Garmin points", None, "mdi:trophy", 0, "badges", "points",
        "Points of all Garmin badges; a repeated badge counts every time.", True),
    "garmin_badges": Metric("Badges", "Garmin badges", None, "mdi:medal", 0, "badges", "badges",
        "All Garmin badges; a repeated badge counts every time.", True),
}  # fmt: skip
TEXT_METRICS = {"hrv_status"}  # a word, not a number: no long-term statistics


def _clock(seconds: float) -> str:
    """4:05, 1:34:02"""
    m, s = divmod(round(seconds), 60)
    return f"{m // 60}:{m % 60:02}:{s:02}" if m >= 60 else f"{m}:{s:02}"


class _MetricDays:
    """The values of one person's metrics by day, up to `today`. Each source is read once,
    whatever number of its metrics is asked for."""

    def __init__(self, c: sqlite3.Connection, person_id: str, today: date):
        self.c, self.pid, self.today = c, person_id, today
        self._read: dict[str, dict[str, dict]] = {}

    def days(self, key: str) -> dict[str, tuple]:
        """{day: (value, attributes)}, oldest first; days without a value are left out."""
        m = METRICS[key]
        if m.source not in self._read:
            self._read[m.source] = getattr(self, f"_{m.source}")()
        out = {}
        for day, v in sorted(self._read[m.source].get(m.field, {}).items()):
            if day > self.today.isoformat():
                break
            extra = {}
            if isinstance(v, tuple):
                v, extra = v
            if v is not None:
                out[day] = (v if key in TEXT_METRICS else round(v, m.decimals or None), extra)
        return out

    @staticmethod
    def _columns(rows, fields: tuple) -> dict[str, dict]:
        """Rows with a `day` as {field: {day: value}}; a day's last value wins."""
        out: dict[str, dict] = {f: {} for f in fields}
        for r in rows:
            for f in fields:
                if r[f] is not None:
                    out[f][r["day"]] = r[f]
        return out

    def _vo2max(self) -> dict:
        rows = self.c.execute(
            f"""SELECT {analysis.LOCAL_DAY_SQL} AS day, category,
                       json_extract(fit_metrics, '$.vo2max') AS v
                FROM activities WHERE person_id = ? AND category IN ('run', 'ride')
                  AND json_extract(fit_metrics, '$.vo2max') IS NOT NULL
                ORDER BY start_time_utc, id""",
            (self.pid,),
        )
        ride: dict[str, float] = {}
        both: dict[str, tuple] = {}
        now: dict[str, float] = {}
        for r in rows:
            now[r["category"]] = r["v"]
            if r["category"] == "ride":
                ride[r["day"]] = r["v"]
            if len(now) == 2:  # from the day both are known
                both[r["day"]] = (
                    (now["run"] + now["ride"]) / 2,
                    {"running": round(now["run"], 1), "cycling": round(now["ride"], 1)},
                )
        return {"ride": ride, "both": both}

    def _training(self) -> dict:
        loads = analysis.daily_loads(self.c, self.pid)
        rows = analysis.fitness_series(loads, self.today)
        return {f: {r["date"]: r[f] for r in rows} for f in ("ctl", "atl", "tsb")}

    def _fitness_age(self) -> dict:
        days = garminweb.fitness_age(self.c, self.pid)["days"]
        return {
            "value": {
                day: (v["value"], {"achievable": round(v["achievable"], 1)}
                      if v.get("achievable") else {})
                for day, v in days.items() if v.get("value")
            }
        }  # fmt: skip

    def _ftp(self) -> dict:
        """Garmin's cycling FTP, before its first day (or without the sign-in) the one in the
        files of the rides."""
        garmin = garminweb.thresholds(self.c, self.pid)["ftp"]
        since = min(garmin, default="9999")
        watts = {
            day: v["ftp"]
            for day, v in analysis.watch_history(self.c, self.pid)
            if v["ftp"] and day < since
        } | garmin
        weights = self._body()["weight"]
        days = sorted(d for d in {*watts, *weights} if d >= min(watts, default="9999"))
        filled = zip(
            days,
            garminweb.fill_forward(days, watts),
            garminweb.fill_forward(days, self._weights(weights)),
            strict=True,
        )
        return {"w": watts, "per_kg": {d: w / kg for d, w, kg in filled if kg}}

    def _weights(self, weighed: dict) -> dict:
        """The weigh-ins; without any the latest weight set in Settings or read from the watch."""
        if weighed:
            return weighed
        row = self.c.execute(
            """SELECT weight FROM (
                   SELECT weight, valid_from AS t FROM person_thresholds
                   WHERE person_id = ?1 AND weight IS NOT NULL
                   UNION ALL SELECT watch_weight, start_time_utc FROM activities
                   WHERE person_id = ?1 AND watch_weight IS NOT NULL)
               ORDER BY t DESC LIMIT 1""",
            (self.pid,),
        ).fetchone()
        return {"0000-01-01": row[0]} if row else {}

    def _endurance(self) -> dict:
        found = garminweb.records(self.c, self.pid, "endurance", "0000", "9999")
        return {"score": {day: a["overallScore"] for day, a in found if a.get("overallScore")}}

    def _thresholds(self) -> dict:
        kept = garminweb.thresholds(self.c, self.pid)
        races = {
            name: {
                day: (v[name] / 60, {"time": _clock(v[name])})
                for day, v in kept["race"].items() if v.get(name)
            }
            for name in garminweb.RACE_KEYS
        }  # fmt: skip
        speed = {d: (v * 3.6, {"pace": _clock(1000 / v)}) for d, v in kept["lactate_speed"].items()}
        return {"lactate_hr": kept["lactate_hr"], "lactate_speed": speed, **races}

    def _sleep(self) -> dict:
        found = nights.nights(self.c, self.pid, "2000-01-01", self.today.isoformat())
        times = ("sleep", "need", "deep", "light", "rem")
        out = self._columns(found, ("score", *times))
        return {f: {d: v / 3600 if f in times else v for d, v in x.items()} for f, x in out.items()}

    def _recovery(self) -> dict:
        found = recovery.days(self.c, self.pid, "2000-01-01", self.today.isoformat())
        fields = {m.field for m in METRICS.values() if m.source == "recovery"}
        out = self._columns(found, tuple(fields))
        out["hrv_status"] = {d: v.lower().replace("_", " ") for d, v in out["hrv_status"].items()}
        return out

    def _body(self) -> dict:
        rows = wellbeing.body_rows(self.c, self.pid, "0000", "9999")
        fields = ("weight", "fat_pct", "water_pct", "muscle_kg", "bone_kg", "bmi")
        found = self._columns(rows, fields)
        return {f: {d: v for d, v in x.items() if v > 0} for f, x in found.items()}

    def _movement(self) -> dict:
        rows = wellbeing.movement_days(self.c, self.pid, "2000-01-01", self.today.isoformat())
        return self._columns(rows, ("steps", "floors", "intensity", "calories_active"))

    def _badges(self) -> dict:
        """The sums at the end of each day; the last one has the badges without a day too."""
        out: dict[str, dict] = {"points": {}, "badges": {}}
        sums = dict.fromkeys(out, 0)
        for day, found in garminbadges.by_day(self.c, self.pid).items():
            for k in sums:
                sums[k] += found[k]
                out[k][day] = sums[k]
        if out["badges"]:
            for k, v in garminbadges.totals(self.c, self.pid).items():
                out[k][max(out[k])] = v
        return out


# ---- the person's equipment (Gear › Equipment) as a metric: its distance ----

EQUIPMENT = "equipment:"
NOTES_MAX_BYTES = 13_000  # under the recorder's limit for the attributes of a state
EQUIPMENT_ICONS = {
    "shoe": "mdi:shoe-sneaker",
    "bike": "mdi:bicycle",
    "ebike": "mdi:bicycle-electric",
    "trainer": "mdi:bike-fast",
}


def _equipment_spec(one: dict) -> dict | None:
    key, name = one.get("key"), one.get("name")
    if not isinstance(key, str) or not isinstance(name, str):
        return None
    return {
        "key": key, "name": name, "tip": "Distance of the equipment (Gear › Equipment).",
        "unit": "km", "icon": "mdi:map-marker-distance", "decimals": 1, "metric": one["metric"],
    }  # fmt: skip


def _new_equipment(c: sqlite3.Connection, person_id: str, metric: str) -> dict | None:
    """The choice of an equipment as it is saved. Its key comes from the name it has now and
    stays when the equipment is renamed, so the entity and its history go on."""
    saved = [x for x in _custom(c) if x["person"] == person_id]
    for x in saved:
        if x.get("metric") == metric:
            return x
    entity = metric.removeprefix(EQUIPMENT)
    label = next((x["label"] for x in equipment.tracked(c, person_id) if x["entity"] == entity), "")
    if not label:
        return None
    taken = {x["key"] for x in _custom_specs(c, person_id)}
    text = re.sub("^person$", "", slug(label))
    base = key = f"equipment_{text}".rstrip("_")
    n = 2
    while key in taken:
        key, n = f"{base}_{n}", n + 1
    return {"metric": metric, "key": key, "name": label}


def _equipment_notes(c: sqlite3.Connection, person_id: str, entity: str) -> list[dict]:
    """Notes and service of an equipment (Gear) as an attribute, the newest first; the oldest
    are left out over NOTES_MAX_BYTES."""
    out: list[dict] = []
    size = 0
    for x in reversed(gearnotes.entries(c, person_id, "equipment", entity)["items"]):
        one = {
            "date": x["day"],
            "distance_then": x["at"],
            "distance_since": x["since"],
            "note": x["note"],
        }
        size += len(json.dumps(one, ensure_ascii=False).encode()) + 1
        if size > NOTES_MAX_BYTES:
            break
        out.append(one)
    return out


def equipment_series(found: dict, today: date) -> list[tuple[date, float | None, dict]]:
    """[(day, km, attributes)] of an equipment (`equipment.distances`) from its first use to
    today: the distance at the end of each day."""
    item, by_day = found["item"], found["days"]
    if item["km"] is None:
        return []
    out: list[tuple[date, float | None, dict]] = []
    day = min(by_day, default=today)
    value = None
    while day < today:
        value = by_day.get(day, value)
        out.append((day, value, {}))
        day += timedelta(days=1)
    extra = {
        "date": item["last"] and item["last"]["day"],
        "activities": item["activities"],
        "limit_km": item["limit_km"],
        "retired": item["retired"],
    }
    out.append((today, item["km"], {k: v for k, v in extra.items() if v is not None}))
    return out


def _metric_spec(key) -> dict | None:
    """What the sensor of a metric is called; the key is the metric's."""
    m = METRICS.get(key) if isinstance(key, str) else None
    if m is None:
        return None
    return {
        "key": key, "name": m.name, "tip": m.tip, "unit": m.unit, "icon": m.icon,
        "decimals": m.decimals, "metric": key,
    }  # fmt: skip


def metric_options(c: sqlite3.Connection, person_id: str) -> list[list[str]]:
    """What Add metric sensor offers: [key, name, group] of the metrics the person has a value
    of (asked for when the window opens: it reads all of the person's days)."""
    read = _MetricDays(c, person_id, date.today())
    gear = [[EQUIPMENT + x["entity"], x["label"], "Equipment"]
            for x in equipment.tracked(c, person_id)]  # fmt: skip
    return [[k, m.name, m.group] for k, m in METRICS.items() if read.days(k)] + gear


def metric_series(read: _MetricDays, key: str) -> list[tuple[date, float | str | None, dict]]:
    """[(day, value, attributes)] of a metric from its first day to today; the last one is the
    latest value there is, with its day as the attribute `date`. A value that does not stand is
    None on the days without one."""
    known = read.days(key)
    if not known:
        return []
    stands = METRICS[key].stands
    out: list[tuple[date, float | str | None, dict]] = []
    day, last = date.fromisoformat(min(known)), max(known)
    value = None
    while day <= read.today:
        found = known.get(day.isoformat())
        value = found[0] if found else value if stands else None
        out.append((day, value, {}))
        day += timedelta(days=1)
    value, extra = known[last]
    out[-1] = (read.today, value, {"date": last, **extra})
    return out


# ---- adding and removing, any kind ----


def preview_custom(c: sqlite3.Connection, person_id: str, sport, measure, period) -> dict | None:
    return preview(c, person_id, {"sport": sport, "measure": measure, "period": period})


def preview(c: sqlite3.Connection, person_id: str, one: dict) -> dict | None:
    """The sensor these choices make, before it is added; `exists` when it is there already."""
    slugs = {pid: name_part for pid, _, name_part in _persons(c)}
    if person_id not in slugs:
        return None
    gear = str(one.get("metric") or "").startswith(EQUIPMENT)
    spec = _spec((_new_equipment(c, person_id, one["metric"]) or {}) if gear else one)
    if not spec:
        return None
    if "activity" in spec:
        value = activity_state(c, person_id, spec)[0]
    elif gear:
        found = equipment.distances(c, person_id).get(spec["metric"].removeprefix(EQUIPMENT))
        value = found and found["item"]["km"]
    elif "metric" in spec:
        history = metric_series(_MetricDays(c, person_id, date.today()), spec["metric"])
        value = history[-1][1] if history else None
    else:
        history = custom_series(c, person_id, date.today(), spec)
        value = history[-1][1] if history else None
    return {
        **spec,
        "entity_id": f"sensor.trailbook_{slugs[person_id]}_{spec['key']}",
        "value": value,
        "exists": spec["key"] in KINDS or any(
            x["key"] == spec["key"] for x in _custom_specs(c, person_id)
        ),
    }  # fmt: skip


def add_custom(c: sqlite3.Connection, person_id: str, sport, measure, period) -> bool | None:
    return add(c, person_id, {"sport": sport, "measure": measure, "period": period})


def add(c: sqlite3.Connection, person_id: str, one: dict) -> bool | None:
    """Add a sensor, switched on. None: no such person or choice; False: it is there already."""
    found = preview(c, person_id, one)
    if found is None:
        return None
    if found["exists"]:
        return False
    if "metric" in found:
        gear = found["metric"].startswith(EQUIPMENT)
        keys = ("metric", "key", "name") if gear else ("metric",)
    else:
        keys = ("sport", *(("activity", "map") if "activity" in found else ("measure", "period")))
    one = {"person": person_id, **{k: found[k] for k in keys}}
    off = [x for x in _list(c, OFF_SETTING) if x != f"{person_id}/{found['key']}"]
    db.set_setting(c, OFF_SETTING, json.dumps(off))
    db.set_setting(c, CUSTOM_SETTING, json.dumps([*_custom(c), one]))
    return True


def remove_custom(c: sqlite3.Connection, person_id: str, key: str) -> bool:
    """Take an added sensor off the list. False when there is none (a built-in one stays)."""

    def this(x: dict) -> bool:
        spec = _spec(x)
        return x["person"] == person_id and spec is not None and spec["key"] == key

    before = _custom(c)
    kept = [x for x in before if not this(x)]
    if len(kept) == len(before):
        return False
    db.set_setting(c, CUSTOM_SETTING, json.dumps(kept))
    return True


def sensors(c: sqlite3.Connection, today: date | None = None) -> list[dict]:
    """Every sensor there is, on or off: what it shows, its value now and its history."""
    today = today or date.today()
    off = set(_list(c, OFF_SETTING))
    out = []
    for pid, label, name_part in _persons(c):
        values = series(c, pid, today)
        kinds = [(key, *kind, 1, False, values[key]) for key, kind in KINDS.items()]
        added = _custom_specs(c, pid)
        read = _MetricDays(c, pid, today)
        gear = any(str(x.get("metric")).startswith(EQUIPMENT) for x in added)
        distances = equipment.distances(c, pid) if gear else {}
        for x in added:
            if "activity" in x:
                continue
            if str(x.get("metric")).startswith(EQUIPMENT):
                found = distances.get(x["metric"].removeprefix(EQUIPMENT))
                history = (equipment_series(found, today) if found else []) or [(today, None, {})]
                if found:  # as it is called and drawn in the app now
                    x["name"] = found["item"]["label"]
                    x["icon"] = EQUIPMENT_ICONS.get(found["item"]["kind"], x["icon"])
                    day, value, extra = history[-1]
                    notes = _equipment_notes(c, pid, found["item"]["entity"])
                    history = [*history[:-1], (day, value, {**extra, "notes_and_service": notes})]
            elif "metric" in x:  # one whose data are gone stays on the list, unknown
                history = metric_series(read, x["metric"]) or [(today, None, {})]
            else:
                history = custom_series(c, pid, today, x)
            kinds.append((x["key"], x["name"], x["unit"], x["icon"], x["tip"], x["decimals"],
                          True, history))  # fmt: skip
        for key, name, unit, icon, tip, decimals, custom, history in kinds:
            if not history:
                continue
            _, value, extra = history[-1]
            text = custom and key in TEXT_METRICS
            device_class = UNIT_CLASSES.get(unit, (None, None))[0]
            attributes = {
                "friendly_name": f"Trailbook {label} {name}",
                **({"unit_of_measurement": unit} if unit else {}),
                **({} if text else {"state_class": "measurement"}),
                **({"device_class": device_class} if device_class else {}),
                "icon": icon,
                **extra,
            }
            out.append({
                "person": pid, "person_label": label, "key": key,
                "entity_id": f"sensor.trailbook_{name_part}_{key}",
                "name": name, "tip": tip, "unit": unit, "value": value,
                "decimals": decimals, "custom": custom,
                "enabled": f"{pid}/{key}" not in off,
                "attributes": attributes,
                "history": [] if text else [(d, v) for d, v, _ in history],
            })  # fmt: skip
        for x in added:
            if "activity" not in x:
                continue
            value, extra = activity_state(c, pid, x)
            out.append({
                "person": pid, "person_label": label, "key": x["key"],
                "entity_id": f"sensor.trailbook_{name_part}_{x['key']}",
                "name": x["name"], "tip": x["tip"], "unit": None, "value": value,
                "decimals": 0, "custom": True, "activity": x["activity"],
                "enabled": f"{pid}/{x['key']}" not in off,
                "attributes": {"friendly_name": f"Trailbook {label} {x['name']}",
                               "icon": x["icon"], **extra},
                "history": [],  # a name: nothing for the long-term statistics
            })  # fmt: skip
    return out


def set_enabled(c: sqlite3.Connection, person_id: str, key: str, enabled: bool) -> bool:
    """Switch a sensor on or off. False when there is no such sensor."""
    if not any(s["person"] == person_id and s["key"] == key for s in sensors(c)):
        return False
    off = set(_list(c, OFF_SETTING)) - {f"{person_id}/{key}"}
    if not enabled:
        off.add(f"{person_id}/{key}")
    db.set_setting(c, OFF_SETTING, json.dumps(sorted(off)))
    return True


def _hash(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:16]


def _changed_years(item: dict, until: date, sent: dict) -> dict[str, tuple[str, list]]:
    """{year: (hash, [(day, value)])} for the years whose days before `until` Home Assistant
    does not have as they are now."""
    years: dict[str, list] = {}
    for day, value in item["history"]:
        if day < until and value is not None:
            years.setdefault(str(day.year), []).append((day.isoformat(), value))
    found = {year: (_hash(rows), rows) for year, rows in years.items()}
    return {year: x for year, x in found.items() if sent.get(year) != x[0]}


def _stat(day: str, value) -> dict:
    return {"start": f"{day}T{STAT_HOUR:02}:00:00+00:00", "mean": value, "min": value, "max": value}


def _recorded(ws, item: dict, first: str, last: str) -> dict[str, dict[int, tuple]]:
    """{UTC day: {hour: (min, max)}}: the sensor's statistics Home Assistant has of these days."""
    unit_class = UNIT_CLASSES.get(item["unit"], (None, None))[1]
    found = ws.call({
        "type": "recorder/statistics_during_period", "statistic_ids": [item["entity_id"]],
        "start_time": f"{first}T00:00:00+00:00", "end_time": f"{last}T23:59:59+00:00",
        "period": "hour", "types": ["min", "max"],
        **({"units": {unit_class: item["unit"]}} if unit_class else {}),
    })  # fmt: skip
    days: dict[str, dict[int, tuple]] = {}
    for r in (found or {}).get(item["entity_id"]) or []:
        at = datetime.fromtimestamp(r["start"] / 1000, UTC)
        if r.get("min") is not None and r.get("max") is not None:
            days.setdefault(at.date().isoformat(), {})[at.hour] = (r["min"], r["max"])
    return days


def _own(hours: dict[int, tuple] | None) -> bool:
    """Home Assistant recorded this day itself: it has more than the one value sent."""
    return any(h != STAT_HOUR for h in hours or ())


def _spikes(days: dict[str, dict[int, tuple]]) -> list[dict]:
    """Until 0.3.2 the day's last value was written at STAT_HOUR of days Home Assistant had
    recorded too: a jump there and back in the hourly statistics. The rows that put it right:
    such an hour gets the value of the hours next to it; one that agrees with them stays."""
    out = []
    for day, hours in days.items():
        low, high = hours.get(STAT_HOUR, (0, 1))
        if low != high or not _own(hours):
            continue
        before = hours.get(max((h for h in hours if h < STAT_HOUR), default=None))
        after = hours.get(min((h for h in hours if h > STAT_HOUR), default=None))
        near = [set(x) for x in (before, after) if x]
        same = set.intersection(*near)  # what it was before and after
        if low in (same or set.union(*near)):
            continue  # with no such value it really changed within this hour
        out.append(_stat(day, max(same or near[-1], key=lambda v: abs(v - low))))
    return out


def _import_history(items: list[dict], today: date, sent: dict) -> None:
    """Send the changed years of every sensor over one websocket; `sent` notes what arrived."""
    todo = []
    for x in items:
        entry = sent[x["entity_id"]]
        until = date.fromisoformat(entry["from"]) if "from" in entry else today
        years = _changed_years(x, until, entry["years"])
        if years or (x["history"] and "from" not in entry):
            todo.append((x, years))
    if not todo:
        return
    with hacards.Ws() as ws:
        for item, years in todo:
            entry = sent[item["entity_id"]]
            metadata = {
                "statistic_id": item["entity_id"], "source": "recorder", "name": None,
                "unit_of_measurement": item["unit"], "mean_type": MEAN_ARITHMETIC,
                "unit_class": UNIT_CLASSES.get(item["unit"], (None, None))[1], "has_sum": False,
            }  # fmt: skip

            def send(stats: list[dict], metadata=metadata) -> None:
                if stats:
                    ws.call({"type": "recorder/import_statistics", "metadata": metadata,
                             "stats": stats})  # fmt: skip

            if "from" not in entry:  # sent by a version up to 0.3.2
                first = item["history"][0][0].isoformat()
                send(_spikes(_recorded(ws, item, first, today.isoformat())))
                entry["from"] = today.isoformat()
            for year, (digest, rows) in sorted(years.items()):
                has = _recorded(ws, item, rows[0][0], rows[-1][0])
                send([_stat(day, value) for day, value in rows if not _own(has.get(day))])
                entry["years"][year] = digest


def publish(c: sqlite3.Connection, today: date | None = None) -> int:
    """Bring Home Assistant up to date. Returns the number of states sent; stops when Home
    Assistant does not answer (the next call tries again)."""
    if not homeassistant.available():
        return 0
    with _LOCK:
        return _publish(c, today or date.today())


def _publish(c: sqlite3.Connection, today: date) -> int:
    items = sensors(c, today)
    # a sensor that is gone and comes back is on again
    known = {f"{x['person']}/{x['key']}" for x in items}
    off = _list(c, OFF_SETTING)
    if set(off) - known:
        db.set_setting(c, OFF_SETTING, json.dumps([x for x in off if x in known]))
    sent: dict = json.loads(db.get_setting(c, SENT_SETTING) or "{}")
    wanted = {x["entity_id"]: x for x in items if x["enabled"]}
    pushed = 0
    try:
        for entity_id in [e for e in sent if e not in wanted]:
            if not homeassistant.remove_state(entity_id):
                return pushed
            del sent[entity_id]
        for entity_id, item in wanted.items():
            present = homeassistant.has_state(entity_id)
            if present is None:
                return pushed
            entry = sent.setdefault(
                entity_id, {"state": None, "years": {}, "from": today.isoformat()}
            )
            digest = _hash([item["value"], item["attributes"]])
            if present and entry["state"] == digest:
                continue
            state = "unknown" if item["value"] is None else str(item["value"])
            if not homeassistant.set_state(entity_id, state, item["attributes"]):
                return pushed
            entry["state"] = digest
            pushed += 1
        try:
            _import_history(list(wanted.values()), today, sent)
        except (OSError, ValueError) as exc:
            log.warning("Sending the sensor history to Home Assistant failed: %s", exc)
    finally:
        db.set_setting(c, SENT_SETTING, json.dumps(sent))
    return pushed


def refresh_and_publish(c: sqlite3.Connection) -> None:
    """After an import: never fails the run."""
    try:
        publish(c)
    except Exception:  # noqa: BLE001 - sensors are extra; the import itself succeeded
        log.exception("Sensors for Home Assistant failed")
