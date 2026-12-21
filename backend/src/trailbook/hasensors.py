"""Home Assistant sensors per person (SPEC §12c), only when running as an add-on.

Every person with activities gets the sensors of `KINDS` (VO2 max only when a watch estimated
it), switched on until the person switches one off (Home Assistant › Sensors), and the ones added
there (sport, measure and period of the person's choice: `MEASURES`, `PERIODS`). `publish` sends
the states that changed or that Home Assistant lost (a pushed state does not survive a restart
of Home Assistant), removes the sensors that are off or whose person is gone, and imports each
sensor's history into Home Assistant's long-term statistics: one value a day since the
person's first activity, a calendar year again only when its values change. How the values are
computed: docs/MANUAL.md › Sensors (Home Assistant).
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
from datetime import date, timedelta

from . import analysis, db, hacards, homeassistant, sports

log = logging.getLogger("trailbook.hasensors")

OFF_SETTING = "ha_sensors_off"  # ["<person id>/<key>"]: switched off by the person
CUSTOM_SETTING = "ha_sensors_custom"  # [{"person", "sport", "measure", "period"}]: added ones
SENT_SETTING = "ha_sensors_sent"  # {entity id: {"state": hash, "years": {year: hash}}}
WINDOW_DAYS = 28
LATEST = "latest"  # the period of a sensor that shows the latest activity
VO2_UNIT = "mL/(kg·min)"
STAT_HOUR = "T12:00:00+00:00"  # the hour a day's value is filed under (that day almost anywhere)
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


# ---- sensors a person adds (Home Assistant › Sensors › Add sensor) ----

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
    """What Add sensor offers: the measures, the periods and each person's own sports (the
    groups, then the types of a group with more than one name)."""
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
        "sports": people,
    }


def _custom(c: sqlite3.Connection) -> list[dict]:
    return _list(c, CUSTOM_SETTING)


def _custom_specs(c: sqlite3.Connection, person_id: str) -> list[dict]:
    found = (
        _custom_spec(x["sport"], x["measure"], x["period"])
        for x in _custom(c)
        if x["person"] == person_id
    )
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


def preview_custom(c: sqlite3.Connection, person_id: str, sport, measure, period) -> dict | None:
    """The sensor these choices make, before it is added; `exists` when it is there already."""
    spec = _custom_spec(sport, measure, period)
    slugs = {pid: name_part for pid, _, name_part in _persons(c)}
    if not spec or person_id not in slugs:
        return None
    history = custom_series(c, person_id, date.today(), spec)
    return {
        **spec,
        "entity_id": f"sensor.trailbook_{slugs[person_id]}_{spec['key']}",
        "value": history[-1][1] if history else None,
        "exists": spec["key"] in KINDS or any(
            x["key"] == spec["key"] for x in _custom_specs(c, person_id)
        ),
    }  # fmt: skip


def add_custom(c: sqlite3.Connection, person_id: str, sport, measure, period) -> bool | None:
    """Add a sensor, switched on. None: no such person or choice; False: it is there already."""
    found = preview_custom(c, person_id, sport, measure, period)
    if found is None:
        return None
    if found["exists"]:
        return False
    one = {"person": person_id, "sport": sport, "measure": measure, "period": period}
    off = [x for x in _list(c, OFF_SETTING) if x != f"{person_id}/{found['key']}"]
    db.set_setting(c, OFF_SETTING, json.dumps(off))
    db.set_setting(c, CUSTOM_SETTING, json.dumps([*_custom(c), one]))
    return True


def remove_custom(c: sqlite3.Connection, person_id: str, key: str) -> bool:
    """Take an added sensor off the list. False when there is none (a built-in one stays)."""

    def this(x: dict) -> bool:
        spec = _custom_spec(x["sport"], x["measure"], x["period"])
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
        for x in _custom_specs(c, pid):
            kinds.append((x["key"], x["name"], x["unit"], x["icon"], x["tip"], x["decimals"],
                          True, custom_series(c, pid, today, x)))  # fmt: skip
        for key, name, unit, icon, tip, decimals, custom, history in kinds:
            if not history:
                continue
            _, value, extra = history[-1]
            device_class = UNIT_CLASSES.get(unit, (None, None))[0]
            attributes = {
                "friendly_name": f"Trailbook {label} {name}",
                **({"unit_of_measurement": unit} if unit else {}),
                "state_class": "measurement",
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
                "attributes": attributes, "history": [(d, v) for d, v, _ in history],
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


def _changed_years(item: dict, today: date, sent: dict) -> dict[str, tuple[str, list]]:
    """{year: (hash, statistics rows)} for the years whose past days Home Assistant does not
    have as they are now. Today is left to Home Assistant's own recording."""
    years: dict[str, list] = {}
    for day, value in item["history"]:
        if day < today and value is not None:
            years.setdefault(str(day.year), []).append((day.isoformat(), value))
    out = {}
    for year, rows in years.items():
        digest = _hash(rows)
        if sent.get(year) != digest:
            out[year] = (digest, [
                {"start": day + STAT_HOUR, "mean": v, "min": v, "max": v} for day, v in rows
            ])  # fmt: skip
    return out


def _import_history(items: list[dict], today: date, sent: dict) -> None:
    """Send the changed years of every sensor over one websocket; `sent` notes what arrived."""
    todo = [(x, _changed_years(x, today, sent[x["entity_id"]]["years"])) for x in items]
    todo = [(x, years) for x, years in todo if years]
    if not todo:
        return
    with hacards.Ws() as ws:
        for item, years in todo:
            metadata = {
                "statistic_id": item["entity_id"], "source": "recorder", "name": None,
                "unit_of_measurement": item["unit"], "mean_type": MEAN_ARITHMETIC,
                "unit_class": UNIT_CLASSES.get(item["unit"], (None, None))[1], "has_sum": False,
            }  # fmt: skip
            for year, (digest, stats) in sorted(years.items()):
                ws.call({"type": "recorder/import_statistics", "metadata": metadata,
                         "stats": stats})  # fmt: skip
                sent[item["entity_id"]]["years"][year] = digest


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
            entry = sent.setdefault(entity_id, {"state": None, "years": {}})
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
