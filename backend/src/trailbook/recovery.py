"""Wellbeing › Stress and recovery: what the body says about the load, day by day.

Per day: HRV of the night against its baseline, resting heart rate, the Body Battery range and
what it charged and drained, the time in rest and in low, medium and high stress. From the
stored Garmin answers: the daily summary (`garmin_days`, the longest history) wins, the day's
own summary and the curves of the night (`garmin_sleep`) fill what it lacks, the watch's files
(fitrecords) a day Garmin Connect has nothing of. Hours: the
average heart rate and Body Battery of each hour of a local day, from the day's curves
(Garmin keeps those for the last months only). A night belongs to the day of waking up."""

from __future__ import annotations

import json
import sqlite3
import statistics
from datetime import UTC, date, datetime, timedelta

from . import analysis, daycache, fitrecords, garminsleep, garminweb, nights, usual

STRESS_FIELDS = (  # key, the daily summary's milliseconds, the day's own summary's seconds
    ("rest", "restDurationInMillis", "restStressDuration"),
    ("low", "lowStressDurationInMillis", "lowStressDuration"),
    ("medium", "mediumStressDurationInMillis", "mediumStressDuration"),
    ("high", "highStressDurationInMillis", "highStressDuration"),
)
# key, kind, name of the series, the watch's series (fitrecords.by_hour)
CURVES = (
    ("hr", "heart_rate", "heartRateValues", "hr"),
    ("bb", "body_battery", "bodyBatteryValuesArray", "bb"),
    ("st", "stress", "stressValuesArray", "stress"),
)


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 else None


def _pick(item: dict, *path):
    for key in path:
        item = item.get(key) if isinstance(item, dict) else None
    return _num(item)


def _first(*values):
    return next((v for v in values if v is not None), None)


def _stress(summary: dict, own: dict) -> dict:
    """Seconds in rest, low, medium and high stress; Garmin leaves out a level that did not
    happen, so it counts as none once the others are known."""
    seconds = {}
    for key, millis, secs in STRESS_FIELDS:
        ms = _pick(summary, "stress", millis)
        seconds[key] = ms / 1000 if ms is not None else _num(own.get(secs))
    known = any(v is not None for v in seconds.values())
    out = {f"{k}_s": (0 if v is None and known else v) for k, v in seconds.items()}
    out["stress"] = _first(
        _pick(summary, "stress", "avgLevel"), _num(own.get("averageStressLevel"))
    )
    out["stress_max"] = _first(
        _pick(summary, "stress", "maxLevel"), _num(own.get("maxStressLevel"))
    )
    return out


def _battery(summary: dict, own: dict) -> dict:
    """The Body Battery range of a day and what it charged and drained."""
    return {
        key: _first(_pick(summary, "bodyBattery", name), _num(own.get(fallback)))
        for key, name, fallback in (
            ("bb_low", "minValue", "bodyBatteryLowestValue"),
            ("bb_high", "maxValue", "bodyBatteryHighestValue"),
            ("bb_charged", "chargedValue", "bodyBatteryChargedValue"),
            ("bb_drained", "drainedValue", "bodyBatteryDrainedValue"),
        )
    }


def _readiness(answer: dict) -> dict:
    """Training readiness of a day: the morning score (else the first one) with its level and
    the parts Garmin gives (percent), and the recovery time of the day's last entry in hours."""
    entries = [e for e in answer.get("list") or [] if isinstance(e, dict)]
    if not entries:
        return {}
    wake = next((e for e in entries if e.get("inputContext") == "AFTER_WAKEUP_RESET"), None)
    main = wake or entries[0]
    latest = max(entries, key=lambda e: str(e.get("timestamp") or ""))
    parts = {
        key: _num(main.get(f"{name}FactorPercent"))
        for key, name in (
            ("sleep", "sleepScore"), ("hrv", "hrv"), ("stress", "stressHistory"),
            ("load", "acwr"), ("recovery", "recoveryTime"), ("history", "sleepHistory"),
        )
    }  # fmt: skip
    minutes = _num(latest.get("recoveryTime"))
    level = main.get("level")
    return {
        "ready": _num(main.get("score")),
        "ready_level": level if isinstance(level, str) else None,
        "recovery_h": None if minutes is None else round(minutes / 60, 1),
        "ready_parts": parts if any(v is not None for v in parts.values()) else None,
    }


def days(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> list[dict]:
    """One row per day with any value, oldest first: hrv (night), hrv_week, hrv_status, hrv_low,
    hrv_from, hrv_to (the baseline), resting_hr, bb_low, bb_high, bb_charged, bb_drained,
    stress (average level), stress_max and rest_s, low_s, medium_s, high_s (seconds), and, from
    the optional sign-in, ready (training readiness), ready_level, recovery_h, ready_parts.
    Kept ready by day (daycache)."""
    found = daycache.values(
        conn, person_id, "day", start, end, lambda a, b: _days(conn, person_id, a, b)
    )
    return list(found.values())


def _days(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict[str, dict]:
    summaries = {
        day: json.loads(text)
        for day, text in conn.execute(
            "SELECT day, summary FROM garmin_days WHERE person_id = ? AND day BETWEEN ? AND ?",
            (person_id, start, end),
        )
    }
    kept = {  # the heart rate and HRV for their day's values only
        kind: dict(nights.records(conn, person_id, kind, start, end, curves=False))
        for kind in ("day", "hrv", "heart_rate")
    }
    readiness = {
        day: _readiness(answer)
        for day, answer in garminweb.records(conn, person_id, "readiness", start, end)
    }
    out = {}
    for day in sorted(set(summaries) | set().union(*kept.values()) | set(readiness)):
        s, own = summaries.get(day, {}), kept["day"].get(day, {})
        hrv = (kept["hrv"].get(day) or {}).get("hrvSummary") or {}
        base = hrv.get("baseline") or {}
        row = {
            "day": day,
            "hrv": _num(hrv.get("lastNightAvg")),
            "hrv_week": _num(hrv.get("weeklyAvg")),
            "hrv_status": hrv.get("status") if isinstance(hrv.get("status"), str) else None,
            "hrv_low": _num(base.get("lowUpper")),
            "hrv_from": _num(base.get("balancedLow")),
            "hrv_to": _num(base.get("balancedUpper")),
            "resting_hr": _first(
                _pick(s, "heartRate", "restingValue"),
                _num((kept["heart_rate"].get(day) or {}).get("restingHeartRate")),
                _num(own.get("restingHeartRate")),
            ),
            **_battery(s, own),
            **_stress(s, own),
            **{k: None for k in ("ready", "ready_level", "recovery_h", "ready_parts")},
            **readiness.get(day, {}),
        }
        if any(v is not None for k, v in row.items() if k != "day"):
            out[day] = row
    return out


def _local_ms(text: str) -> float:
    return datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp() * 1000


def _by_hour(item: dict, field: str) -> list | None:
    """The 24 hourly averages of a day's curve (None for an hour without a reading), or None
    when it has no reading at all."""
    try:
        zero = _local_ms(item["startTimestampLocal"])
        offset = zero - _local_ms(item["startTimestampGMT"])
    except (KeyError, TypeError, ValueError):
        return None
    sums, counts = [0.0] * 24, [0] * 24
    for r in item.get(field) or []:
        if not isinstance(r, list) or len(r) < 2 or _num(r[1]) is None:
            continue
        hour = int((r[0] + offset - zero) // 3_600_000)
        if 0 <= hour < 24:
            sums[hour] += r[1]
            counts[hour] += 1
    values = [round(s / n, 1) if n else None for s, n in zip(sums, counts, strict=True)]
    return values if any(v is not None for v in values) else None


def _answers(conn: sqlite3.Connection, person_id: str, kind: str, start: str, end: str):
    """(day, Garmin Connect's answer) of a curve: stress is the optional sign-in's."""
    if kind == "stress":
        yield from garminweb.records(conn, person_id, kind, start, end)
        return
    for day, blob in conn.execute(
        """SELECT day, data FROM garmin_sleep
           WHERE person_id = ? AND kind = ? AND day BETWEEN ? AND ?""",
        (person_id, kind, start, end),
    ):
        yield day, garminsleep.decode(blob)


def hours(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict[str, dict]:
    """{day: {"hr": [24 averages], "bb": [24 averages], "st": [24 averages]}} of the local days
    start … end; an hour without a reading is null, a day without curves is left out. Each
    curve is Garmin Connect's (stress: of the optional sign-in); only a day it has none of
    takes the watch's (fitrecords), never hours of both. Kept ready by day (daycache)."""
    return daycache.values(
        conn, person_id, "hours", start, end, lambda a, b: _hours(conn, person_id, a, b)
    )


def _hours(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for key, kind, field, series in CURVES:
        found = {}
        for day, item in _answers(conn, person_id, kind, start, end):
            if (values := _by_hour(item, field)) is not None:
                found[day] = values
        found |= fitrecords.by_hour(conn, person_id, series, start, end, set(found))
        for day, values in found.items():
            out.setdefault(day, {})[key] = values
    return out


def activities(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> list[dict]:
    """The activities of the local days start … end: id, type, name, day, start and end (seconds
    from the local midnight, cut at midnight), distance_m, time_s, load."""
    rows = conn.execute(
        f"""SELECT id, activity_type, name, start_time_utc, utc_offset_s, elapsed_s, time_s,
                   distance_m, load
            FROM activities WHERE person_id = ? AND {analysis.LOCAL_DAY_SQL} BETWEEN ? AND ?
            ORDER BY start_time_utc""",
        (person_id, start, end),
    )
    out = []
    for r in rows:
        began = datetime.fromisoformat(r["start_time_utc"].replace("Z", "+00:00"))
        local = began + timedelta(seconds=r["utc_offset_s"] or 0)
        first = local.hour * 3600 + local.minute * 60 + local.second
        length = r["elapsed_s"] or r["time_s"] or 0
        out.append({
            "id": r["id"], "type": r["activity_type"], "name": r["name"],
            "day": local.date().isoformat(), "start": first,
            "end": min(86400, first + round(length)),
            "distance_m": r["distance_m"], "time_s": r["time_s"], "load": r["load"],
        })  # fmt: skip
    return out


# The text under the HRV chart (summaries.js › hrvSummary): what each night had before it.
USUAL_DAYS = 30  # resting heart rate and sleep: the median of this many days before a night
HISTORY_DAYS = 730  # the text learns the person's patterns from this many days before the end
HEALTH_TYPES = ("illness", "vaccination", "procedure")
USUAL_MIN = 10  # … a usual value needs at least this many days


def _median(values: list) -> float | None:
    got = sorted(v for v in values if v is not None)
    return statistics.median(got) if len(got) >= USUAL_MIN else None


def hrv_facts(
    conn: sqlite3.Connection, person_id: str, start: str, end: str, known: list | None = None
) -> dict:
    """What the text under the HRV chart reads, for the nights start … end with an HRV (the
    text learns from all of them and tells the chosen period): `nights` [{day, hrv, from, to,
    rhr, rhr_usual, sleep, sleep_usual, short (a short night for this
    person), load1 / load2 (the training load of the day before and the one before that), level1
    / level2 (what that load is for this person: easy, mid, hard, heavy; usual.load_level), hard
    {at (local clock), hour, before_s} or None: the last session that was hard for them and ended
    the day before or that evening, before falling asleep}],
    `flights` {day: km}, `health` [{day, end, type, title}] (illnesses, vaccinations,
    procedures), `health_used` (the person keeps a Health log at all) and `first`: the first
    night with an HRV. `known`: days() from USUAL_DAYS + 1 before `start`, when already read."""
    d0 = date.fromisoformat(start)
    early = (d0 - timedelta(days=USUAL_DAYS + 1)).isoformat()
    found = known if known is not None else days(conn, person_id, early, end)
    rows = {r["day"]: r for r in found}
    slept = {n["day"]: n for n in nights.nights(conn, person_id, early, end)}
    loads = analysis.daily_loads(conn, person_id)
    fitness = usual.fitness_before(analysis.fitness_series(loads))

    def back(day: str, n: int) -> str:
        return (date.fromisoformat(day) - timedelta(days=n)).isoformat()

    ends = {}  # local day: [(seconds from its midnight the session ended)]
    for r in conn.execute(
        """SELECT start_time_utc, utc_offset_s, elapsed_s, time_s, load FROM activities
           WHERE person_id = ? AND load >= ? AND start_time_utc >= ? AND start_time_utc < ?""",
        (
            person_id,
            usual.LOAD_HARD[1],
            back(start, 2),
            (date.fromisoformat(end) + timedelta(days=1)).isoformat(),
        ),
    ):
        began = datetime.fromisoformat(r["start_time_utc"].replace("Z", "+00:00"))
        done = began + timedelta(
            seconds=(r["utc_offset_s"] or 0) + (r["elapsed_s"] or r["time_s"] or 0)
        )
        if usual.load_level(r["load"], fitness.get(done.date().isoformat())) in ("easy", "mid"):
            continue
        midnight = datetime(done.year, done.month, done.day, tzinfo=done.tzinfo)
        ends.setdefault(done.date().isoformat(), []).append((done - midnight).total_seconds())

    def hard(day: str, bed: int | None) -> dict | None:
        """The last hard session of the day before (bed: falling asleep in seconds from the
        midnight of the waking day, negative the evening before; a session after it is the
        next day's)."""
        at = [sec - 86400 for sec in ends.get(back(day, 1), [])]
        at += [sec for sec in ends.get(day, []) if bed is not None and sec < bed]
        at = [t for t in at if bed is None or t <= bed]
        if not at:
            return None
        last = max(at)
        clock = int(last % 86400)
        return {"at": f"{clock // 3600}:{clock % 3600 // 60:02d}", "hour": round(clock / 3600, 2),
                "before_s": round(bed - last) if bed is not None else None}  # fmt: skip

    calendar = [
        (d0 + timedelta(days=n)).isoformat()
        for n in range(-USUAL_DAYS, (date.fromisoformat(end) - d0).days + 1)
    ]
    place = {day: i for i, day in enumerate(calendar)}
    out = []
    for day in sorted(rows):
        r = rows[day]
        if day < start or r["hrv"] is None or r["hrv_from"] is None:
            continue
        past = calendar[place[day] - USUAL_DAYS : place[day]]
        n = slept.get(day)
        rhr_usual = _median([rows[d]["resting_hr"] for d in past if d in rows])
        sleeps = [slept[d]["sleep"] for d in past if d in slept]
        limit = usual.sleep_limits(_median(sleeps), sleeps)["short"]
        load = [loads.get(back(day, k), 0) for k in (1, 2)]
        level = [usual.load_level(load[k], fitness.get(back(day, k + 1))) for k in (0, 1)]
        out.append({
            "day": day, "hrv": r["hrv"], "from": r["hrv_from"], "to": r["hrv_to"],
            "rhr": r["resting_hr"], "rhr_usual": rhr_usual,
            "sleep": n["sleep"] if n else None,
            "sleep_usual": _median(sleeps),
            "short": bool(n and n["sleep"] and n["sleep"] < limit),
            "load1": round(load[0]), "load2": round(load[1]),
            "level1": level[0], "level2": level[1],
            "hard": hard(day, n["start"] if n else None),
        })  # fmt: skip
    flights = {
        day: round(m / 1000)
        for day, m in conn.execute(
            """SELECT day, SUM(distance_m) FROM travel_segments
               WHERE person_id = ? AND mode = 'flight' AND day BETWEEN ? AND ? GROUP BY day""",
            (person_id, back(start, 2), end),
        )
    }
    marks = ",".join("?" * len(HEALTH_TYPES))
    health = [
        {"day": r[0], "end": r[1], "type": r[2], "title": r[3]}
        for r in conn.execute(
            f"""SELECT date, end_date, type, title FROM health_entries
                WHERE person_id = ? AND planned = 0 AND type IN ({marks})
                  AND date <= ? AND COALESCE(end_date, date) >= ? ORDER BY date""",  # noqa: S608
            (person_id, *HEALTH_TYPES, end, back(start, 2)),
        )
    ]
    first = conn.execute(
        "SELECT 1 FROM health_entries WHERE person_id = ? AND planned = 0 LIMIT 1", (person_id,)
    ).fetchone()
    hrv_first = next((d for d in sorted(rows) if rows[d]["hrv"] is not None), None)
    return {"nights": out, "flights": flights, "health": health, "health_used": bool(first),
            "first": hrv_first}  # fmt: skip


def first_day(conn: sqlite3.Connection, person_id: str) -> str | None:
    return conn.execute(
        """SELECT MIN(d) FROM (
               SELECT MIN(day) d FROM garmin_days WHERE person_id = ?
               UNION ALL
               SELECT MIN(day) FROM garmin_sleep WHERE person_id = ?
               UNION ALL
               SELECT MIN(day) FROM garmin_web_data WHERE person_id = ? AND kind = 'sleep'
               UNION ALL
               SELECT MIN(w.day) FROM fit_wellness w JOIN files f ON f.id = w.file_id
               WHERE f.person_id = ? AND w.kind IN ('sleep', 'hrv', 'hr', 'rhr'))""",
        (person_id, person_id, person_id, person_id),
    ).fetchone()[0]


def empty() -> dict:
    return {"days": [], "hours": {}, "nights": [], "activities": [], "hrv_facts": None}


def page(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict:
    """Everything of the page for the local days start … end: the daily values, the hours,
    the nights (the evening of the last day belongs to the night after it) and the activities."""
    after = (date.fromisoformat(end) + timedelta(days=1)).isoformat()
    # the text under HRV learns from up to two years before the end and its usual values look
    # 30 days further back: one read for both
    since = min(start, (date.fromisoformat(end) - timedelta(days=HISTORY_DAYS)).isoformat())
    early = (date.fromisoformat(since) - timedelta(days=USUAL_DAYS + 1)).isoformat()
    known = days(conn, person_id, early, end)
    return {
        "days": [d for d in known if d["day"] >= start],
        "hours": hours(conn, person_id, start, end),
        "nights": [
            {k: n[k] for k in ("day", "start", "end", "score", "sleep", "need")}
            for n in nights.nights(conn, person_id, start, after)
        ],
        "activities": activities(conn, person_id, start, end),
        "hrv_facts": hrv_facts(conn, person_id, since, end, known),
    }
