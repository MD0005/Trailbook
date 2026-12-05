"""Weather during an activity, from Open-Meteo (hourly model data, no key needed).

FIT files and the Garmin personal API carry no weather, so the hour(s) of the activity are
looked up by place and time: the start point and, for routes longer than LONG_M, also the
middle and the end. Coordinates are rounded to 0.01° (~1 km) before they are sent; the model
grid is 9-25 km anyway. Times are UTC. Recent days come from the forecast API (it keeps about
3 months back), older ones from the historical archive. The result is cached per activity:

    {"version": 1, "temp": °C, "temp_min": °C, "temp_max": °C, "wind_speed": km/h,
     "wind_dir": ° (where the wind comes from), "rain": mm, "precip": mm, "code": WMO code,
     "points": n}

Hourly and area values: an estimate for the hour and the area, not the exact street.

Every activity outdoors gets its weather in the background (newest first, BATCH activities
STEP_S apart, then BATCH_PAUSE_S), not only the ones opened. A server that fails is left alone
for COOLDOWN_S, doubled with every further failure up to COOLDOWN_MAX_S; a success takes one
step back.
"""

from __future__ import annotations

import json
import logging
import math
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime, timedelta

from . import __version__, geo, streams

WEATHER_VERSION = 1
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
FORECAST_DAYS_BACK = 80  # newer than this: forecast API; older: archive
LONG_M = 30_000
USER_AGENT = f"Trailbook/{__version__} (self-hosted training log; weather)"
HOURLY = "temperature_2m,wind_speed_10m,wind_direction_10m,rain,precipitation,weather_code"
TIMEOUT_S = 30
BATCH = 20
STEP_S = 3.0
BATCH_PAUSE_S = 120.0  # ~600 activities an hour at most, 1-3 requests each: far below the limits
COOLDOWN_S = 600.0
COOLDOWN_MAX_S = 6 * 3600.0
# Outdoors for sure: a route, not marked indoor, not virtual (an app's world has no weather).
OUTDOORS = "has_gps = 1 AND indoor = 0 AND COALESCE(activity_type, '') NOT LIKE 'virtual%'"
_cool = {"until": 0.0, "fails": 0}


def cooldown_left(now: float | None = None) -> float:
    """Seconds until the weather server may be asked again (0: now)."""
    return max(0.0, _cool["until"] - (time.time() if now is None else now))


def _failed(now: float | None = None) -> float:
    _cool["fails"] += 1
    wait = min(COOLDOWN_S * 2 ** (_cool["fails"] - 1), COOLDOWN_MAX_S)
    _cool["until"] = (time.time() if now is None else now) + wait
    return wait


def _answered() -> None:
    _cool["until"], _cool["fails"] = 0.0, max(0, _cool["fails"] - 1)


def next_missing(conn: sqlite3.Connection) -> int | None:
    """The newest activity outdoors without its weather (or with an older kind of it)."""
    row = conn.execute(
        f"""SELECT id FROM activities WHERE {OUTDOORS}
            AND (weather IS NULL OR json_extract(weather, '$.version') IS NOT ?)
            ORDER BY start_time_utc DESC LIMIT 1""",
        (WEATHER_VERSION,),
    ).fetchone()
    return row["id"] if row else None


def _track(conn: sqlite3.Connection, activity_id: int):
    """The lat, lon and time streams and the indexes of the samples that have a position."""
    ch = {
        r["channel"]: streams.decode(r["encoding"], r["data"])
        for r in conn.execute(
            """SELECT channel, encoding, data FROM streams
               WHERE activity_id = ? AND channel IN ('lat', 'lon', 'time')""",
            (activity_id,),
        )
    }
    lat, lon, t = ch.get("lat") or [], ch.get("lon") or [], ch.get("time") or []
    idx = [i for i in range(min(len(lat), len(lon))) if lat[i] is not None and lon[i] is not None]
    return lat, lon, t, idx


def _points(conn: sqlite3.Connection, activity_id: int) -> list[tuple[float, float, float]]:
    """(lat, lon, seconds from the start) of the start, and middle and end on long routes."""
    lat, lon, t, idx = _track(conn, activity_id)
    if not idx:
        return []
    dist = conn.execute("SELECT distance_m FROM activities WHERE id = ?", (activity_id,)).fetchone()
    picks = [idx[0]]
    if dist and (dist[0] or 0) >= LONG_M:
        picks += [idx[len(idx) // 2], idx[-1]]
    return [(lat[i], lon[i], (t[i] if i < len(t) and t[i] is not None else 0.0)) for i in picks]


def _fetch(lat: float, lon: float, day: str, url: str) -> dict:
    q = urllib.parse.urlencode({
        "latitude": f"{lat:.2f}", "longitude": f"{lon:.2f}", "start_date": day, "end_date": day,
        "hourly": HOURLY, "timezone": "UTC", "wind_speed_unit": "kmh",
    })  # fmt: skip
    req = urllib.request.Request(f"{url}?{q}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
        return json.loads(resp.read())


def _hour(data: dict, when: datetime, names: str = HOURLY) -> dict | None:
    h = data.get("hourly") or {}
    times = h.get("time") or []
    key = when.replace(minute=0, second=0, microsecond=0)
    if when.minute >= 30:
        key += timedelta(hours=1)
    stamp = key.strftime("%Y-%m-%dT%H:%M")
    if stamp not in times:
        return None
    i = times.index(stamp)
    return {k: (h.get(k) or [None] * len(times))[i] for k in names.split(",")}


def compute(conn: sqlite3.Connection, activity_id: int) -> dict | None:
    """Weather of an activity (cached in activities.weather). None without a route.

    Raises OSError when Open-Meteo cannot be reached (nothing is cached then)."""
    row = conn.execute(
        "SELECT start_time_utc, weather FROM activities WHERE id = ?", (activity_id,)
    ).fetchone()
    if row is None:
        return None
    if row["weather"]:
        cached = json.loads(row["weather"])
        if cached.get("version") == WEATHER_VERSION:
            return cached if cached.get("points") else None
    start = datetime.strptime(row["start_time_utc"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    points = _points(conn, activity_id)
    left = cooldown_left() if points else 0.0
    if left:  # the server failed lately: not asked again before the cooldown ends
        raise OSError(f"weather server busy, next try in {math.ceil(left / 60)} min")
    result: dict = {"version": WEATHER_VERSION, "points": 0}
    if points:
        recent = datetime.now(UTC) - start < timedelta(days=FORECAST_DAYS_BACK)
        url = FORECAST_URL if recent else ARCHIVE_URL
        hours = []
        try:
            for lat, lon, off in points:
                when = start + timedelta(seconds=off)
                got = _hour(_fetch(lat, lon, when.strftime("%Y-%m-%d"), url), when)
                if got and got.get("temperature_2m") is not None:
                    hours.append(got)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            wait = _failed()
            logging.getLogger("trailbook.weather").warning(
                "Weather of activity %s: server not available (%s), next try in %d min",
                activity_id, exc, math.ceil(wait / 60),
            )  # fmt: skip
            raise OSError(f"weather server: {exc}") from exc
        _answered()
        if hours:
            temps = [x["temperature_2m"] for x in hours]
            first = hours[0]
            result.update({
                "points": len(hours),
                "temp": round(sum(temps) / len(temps), 1),
                "temp_min": min(temps), "temp_max": max(temps),
                "wind_speed": round(max(x["wind_speed_10m"] or 0 for x in hours), 1),
                "wind_dir": first.get("wind_direction_10m"),
                "rain": round(sum(x["rain"] or 0 for x in hours), 1),
                "precip": round(sum(x["precipitation"] or 0 for x in hours), 1),
                "code": max((x["weather_code"] or 0) for x in hours),
            })  # fmt: skip
    conn.execute(
        "UPDATE activities SET weather = ? WHERE id = ?",
        (json.dumps(result, separators=(",", ":")), activity_id),
    )
    conn.commit()
    return result if result["points"] else None


# ---- travel days (travel.py) ----------------------------------------------------------------

# A day of travels gets the weather at these local hours, each where the person was then.
TRAVEL_HOURS = (8, 12, 16, 20)


def _utc(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


def travel_places(conn: sqlite3.Connection, person_id: str, day: str) -> list[dict]:
    """[{hour, when (UTC), lat, lon, town}]: where the person was at the TRAVEL_HOURS of the
    day. Between two segments: where the last one ended. Empty: nothing recorded that day."""
    midnight = datetime.fromisoformat(day).replace(tzinfo=UTC)
    rows = conn.execute(
        """SELECT kind, day, minute, start_utc, end_utc, lat, lon, polyline, town
           FROM travel_segments WHERE person_id = ? AND day BETWEEN date(?, '-3 days')
           AND date(?, '+1 day') ORDER BY start_utc""",
        (person_id, day, day),
    ).fetchall()
    own = [r for r in rows if r["day"] == day]
    if not own:
        return []
    # the zone of the day: its first segment's local clock against UTC, to a quarter hour
    local = midnight + timedelta(minutes=own[0]["minute"])
    offset = round((local - _utc(own[0]["start_utc"])).total_seconds() / 900) * 900
    out = []
    for hour in TRAVEL_HOURS:
        when = midnight + timedelta(hours=hour, seconds=-offset)
        before = [r for r in rows if _utc(r["start_utc"]) <= when]
        row = before[-1] if before else rows[0]
        lat, lon = row["lat"], row["lon"]
        if row["kind"] == "move" and row["polyline"]:
            line = geo.decode_polyline(row["polyline"])
            start, end = _utc(row["start_utc"]), _utc(row["end_utc"])
            share = (when - start).total_seconds() / max(1.0, (end - start).total_seconds())
            lat, lon = line[round(max(0.0, min(1.0, share)) * (len(line) - 1))]
        out.append({"hour": hour, "when": when, "lat": lat, "lon": lon, "town": row["town"]})
    return out


def _past(places: list[dict]) -> bool:
    """Whether the last sample hour of the day is over."""
    return places[-1]["when"] < datetime.now(UTC) - timedelta(hours=1)


def next_travel(conn: sqlite3.Connection, table: str = "travel_weather"):
    """(person, day): the newest day of travels (hours past everywhere) not in `table`."""
    row = conn.execute(
        f"""SELECT t.person_id, t.day FROM travel_segments t
           WHERE t.day < date('now', '-12 hours') AND NOT EXISTS (
               SELECT 1 FROM {table} w WHERE w.person_id = t.person_id AND w.day = t.day)
           ORDER BY t.day DESC LIMIT 1"""
    ).fetchone()
    return (row[0], row[1]) if row else None


def keep_travel(conn: sqlite3.Connection, person_id: str, day: str, samples: list) -> None:
    conn.execute(
        "INSERT OR IGNORE INTO travel_weather (person_id, day, data) VALUES (?, ?, ?)",
        (person_id, day, json.dumps(samples, separators=(",", ":"))),
    )
    conn.commit()


def travel_day(conn: sqlite3.Connection, person_id: str, day: str) -> list[dict] | None:
    """The day's samples [{hour, temp, wind_speed, wind_dir, precip, code, town}], kept in
    travel_weather. None: no travels that day, or its last sample hour is still ahead.

    Raises OSError when Open-Meteo cannot be reached (nothing is kept then)."""
    kept = conn.execute(
        "SELECT data FROM travel_weather WHERE person_id = ? AND day = ?", (person_id, day)
    ).fetchone()
    if kept:
        return json.loads(kept["data"])
    places = travel_places(conn, person_id, day)
    if not places or not _past(places):
        return None
    left = cooldown_left()
    if left:
        raise OSError(f"weather server busy, next try in {math.ceil(left / 60)} min")
    asked: dict[tuple, dict] = {}  # a day in one place: one request
    samples = []
    try:
        for p in places:
            date_utc = (p["when"] + timedelta(minutes=30)).strftime("%Y-%m-%d")
            key = (round(p["lat"], 2), round(p["lon"], 2), date_utc)
            if key not in asked:
                recent = datetime.now(UTC) - p["when"] < timedelta(days=FORECAST_DAYS_BACK)
                asked[key] = _fetch(*key, FORECAST_URL if recent else ARCHIVE_URL)
            got = _hour(asked[key], p["when"])
            if got and got.get("temperature_2m") is not None:
                samples.append({
                    "hour": p["hour"], "temp": got["temperature_2m"],
                    "wind_speed": got.get("wind_speed_10m"),
                    "wind_dir": got.get("wind_direction_10m"),
                    "precip": got.get("precipitation"), "code": got.get("weather_code"),
                    "town": p["town"],
                })  # fmt: skip
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        wait = _failed()
        logging.getLogger("trailbook.weather").warning(
            "Weather of travel day %s: server not available (%s), next try in %d min",
            day, exc, math.ceil(wait / 60),
        )  # fmt: skip
        raise OSError(f"weather server: {exc}") from exc
    _answered()
    keep_travel(conn, person_id, day, samples)
    return samples


# ---- air quality ----------------------------------------------------------------------------
# Open-Meteo's air quality (CAMS models): the European AQI and six pollutants in µg/m³. Europe
# from 2013, elsewhere from 2022; {} is kept where there is none. An activity: one value, at
# the middle of its route. A travel day: at the TRAVEL_HOURS, like its weather.

AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
AIR_FROM = "2013-01-01"
AIR_KEYS = {
    "aqi": "european_aqi", "pm2_5": "pm2_5", "pm10": "pm10", "no2": "nitrogen_dioxide",
    "o3": "ozone", "so2": "sulphur_dioxide", "co": "carbon_monoxide",
}  # fmt: skip
_AIR_HOURLY = ",".join(AIR_KEYS.values())


def _fetch_air(lat: float, lon: float, day: str) -> dict:
    q = urllib.parse.urlencode({
        "latitude": f"{lat:.2f}", "longitude": f"{lon:.2f}", "start_date": day, "end_date": day,
        "hourly": _AIR_HOURLY, "timezone": "UTC",
    })  # fmt: skip
    req = urllib.request.Request(f"{AIR_URL}?{q}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 (fixed host)
        return json.loads(resp.read())


def _air_at(places: list[tuple[float, float, datetime]], what: str) -> list[dict]:
    """The air at each (lat, lon, time UTC): {} where the models have none. A place and date
    is asked once. Raises OSError when Open-Meteo cannot be reached."""
    asked: dict[tuple, dict] = {}
    out = []
    left = cooldown_left()
    if left:
        raise OSError(f"weather server busy, next try in {math.ceil(left / 60)} min")
    try:
        for lat, lon, when in places:
            date_utc = (when + timedelta(minutes=30)).strftime("%Y-%m-%d")
            if date_utc < AIR_FROM:
                out.append({})
                continue
            key = (round(lat, 2), round(lon, 2), date_utc)
            if key not in asked:
                asked[key] = _fetch_air(*key)
            got = _hour(asked[key], when, _AIR_HOURLY) or {}
            out.append({k: got[v] for k, v in AIR_KEYS.items() if got.get(v) is not None})
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        wait = _failed()
        logging.getLogger("trailbook.weather").warning(
            "Air quality of %s: server not available (%s), next try in %d min",
            what, exc, math.ceil(wait / 60),
        )  # fmt: skip
        raise OSError(f"air quality server: {exc}") from exc
    if asked:
        _answered()
    return out


def next_air(conn: sqlite3.Connection) -> int | None:
    row = conn.execute(
        f"""SELECT id FROM activities WHERE {OUTDOORS} AND air IS NULL
            ORDER BY start_time_utc DESC LIMIT 1"""
    ).fetchone()
    return row["id"] if row else None


def keep_air(conn: sqlite3.Connection, activity_id: int, value: dict) -> None:
    conn.execute(
        "UPDATE activities SET air = ? WHERE id = ? AND air IS NULL",
        (json.dumps(value, separators=(",", ":")), activity_id),
    )
    conn.commit()


def activity_air(conn: sqlite3.Connection, activity_id: int) -> dict | None:
    """The air at the middle of the activity's route, kept in activities.air."""
    row = conn.execute(
        "SELECT start_time_utc, air FROM activities WHERE id = ?", (activity_id,)
    ).fetchone()
    if row is None:
        return None
    if row["air"] is not None:
        return json.loads(row["air"]) or None
    lat, lon, t, idx = _track(conn, activity_id)
    value: dict = {}
    if idx:
        i = idx[len(idx) // 2]
        offset = t[i] if i < len(t) and t[i] is not None else 0.0
        when = _utc(row["start_time_utc"]) + timedelta(seconds=offset)
        value = _air_at([(lat[i], lon[i], when)], f"activity {activity_id}")[0]
    keep_air(conn, activity_id, value)
    return value or None


def keep_travel_air(conn: sqlite3.Connection, person_id: str, day: str, values: list) -> None:
    conn.execute(
        "INSERT OR IGNORE INTO travel_air (person_id, day, data) VALUES (?, ?, ?)",
        (person_id, day, json.dumps(values, separators=(",", ":"))),
    )
    conn.commit()


def travel_air(conn: sqlite3.Connection, person_id: str, day: str) -> list[dict] | None:
    """[{hour, aqi, pm2_5, …}] of a travel day whose hours are over, kept in travel_air."""
    kept = conn.execute(
        "SELECT data FROM travel_air WHERE person_id = ? AND day = ?", (person_id, day)
    ).fetchone()
    if kept:
        return json.loads(kept["data"])
    places = travel_places(conn, person_id, day)
    if not places or not _past(places):
        return None
    found = _air_at([(p["lat"], p["lon"], p["when"]) for p in places], f"travel day {day}")
    values = [{"hour": p["hour"], **v} for p, v in zip(places, found, strict=True) if v]
    keep_travel_air(conn, person_id, day, values)
    return values


def remaining(conn: sqlite3.Connection) -> dict[str, int]:
    """How much the background run still has to get, per kind."""

    def one(sql: str, *args) -> int:
        return conn.execute(sql, args).fetchone()[0]

    def days(table: str) -> int:
        return one(
            f"""SELECT COUNT(*) FROM (SELECT DISTINCT t.person_id, t.day FROM travel_segments t
               WHERE t.day < date('now', '-12 hours') AND NOT EXISTS (SELECT 1 FROM {table} w
               WHERE w.person_id = t.person_id AND w.day = t.day))"""
        )

    return {
        "activity weather": one(
            f"""SELECT COUNT(*) FROM activities WHERE {OUTDOORS} AND (weather IS NULL
               OR json_extract(weather, '$.version') IS NOT ?)""",
            WEATHER_VERSION,
        ),
        "activity air quality": one(
            f"SELECT COUNT(*) FROM activities WHERE {OUTDOORS} AND air IS NULL"
        ),
        "travel day weather": days("travel_weather"),
        "travel day air quality": days("travel_air"),
    }


def next_job(conn: sqlite3.Connection):
    """(name, fetch(conn), give_up(conn)) of what the background run should get next, or None:
    activities before travel days, the weather before the air quality."""
    if (aid := next_missing(conn)) is not None:
        none = json.dumps({"version": WEATHER_VERSION, "points": 0})

        def drop(c):
            c.execute("UPDATE activities SET weather = ? WHERE id = ?", (none, aid))
            c.commit()

        return f"weather of activity {aid}", lambda c: compute(c, aid), drop
    if (aid := next_air(conn)) is not None:
        return (
            f"air quality of activity {aid}",
            lambda c: activity_air(c, aid),
            lambda c: keep_air(c, aid, {}),
        )
    if place := next_travel(conn):
        return (
            f"weather of travel day {place[1]}",
            lambda c: travel_day(c, *place),
            lambda c: keep_travel(c, *place, []),
        )
    if place := next_travel(conn, "travel_air"):
        return (
            f"air quality of travel day {place[1]}",
            lambda c: travel_air(c, *place),
            lambda c: keep_travel_air(c, *place, []),
        )
    return None


# ---- forecast (Calendar) -------------------------------------------------------------------

FORECAST_DAILY = (
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,"
    "wind_speed_10m_max,wind_direction_10m_dominant"
)
FORECAST_TTL_S = 3 * 3600
_forecasts: dict[tuple[str, str], tuple[float, list]] = {}


def forecast(lat: float, lon: float, now: float | None = None) -> list[dict]:
    """Daily forecast for the next 16 days at a place (rounded to 0.01°), local days:
    [{"date", "code", "temp_min", "temp_max", "precip", "wind_speed", "wind_dir"}] in the
    shape of the activity weather. Kept in memory for FORECAST_TTL_S.

    Raises OSError when Open-Meteo cannot be reached."""
    now = time.time() if now is None else now
    key = (f"{lat:.2f}", f"{lon:.2f}")
    hit = _forecasts.get(key)
    if hit and now - hit[0] < FORECAST_TTL_S:
        return hit[1]
    q = urllib.parse.urlencode({
        "latitude": key[0], "longitude": key[1], "daily": FORECAST_DAILY,
        "timezone": "auto", "wind_speed_unit": "kmh", "forecast_days": 16,
    })  # fmt: skip
    req = urllib.request.Request(f"{FORECAST_URL}?{q}", headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 (fixed host)
            data = json.loads(resp.read())
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        logging.getLogger("trailbook.weather").warning("Forecast not available: %s", exc)
        raise OSError(f"weather server: {exc}") from exc
    d = data.get("daily") or {}
    names = {
        "code": "weather_code", "temp_min": "temperature_2m_min",
        "temp_max": "temperature_2m_max", "precip": "precipitation_sum",
        "wind_speed": "wind_speed_10m_max", "wind_dir": "wind_direction_10m_dominant",
    }  # fmt: skip
    cols = {k: d.get(v) or [] for k, v in names.items()}
    days = []
    for i, date in enumerate(d.get("time") or []):
        day = {k: (c[i] if i < len(c) else None) for k, c in cols.items()}
        if day["temp_max"] is not None:
            days.append({"date": date, **day})
    _forecasts[key] = (now, days)
    return days
