"""Wellbeing › Stress and recovery: what the body says about the load, day by day.

Per day: HRV of the night against its baseline, resting heart rate, the Body Battery range and
what it charged and drained, the time in rest and in low, medium and high stress. From the
stored Garmin answers: the daily summary (`garmin_days`, the longest history) wins, the day's
own summary and the curves of the night (`garmin_sleep`) fill what it lacks. Hours: the
average heart rate and Body Battery of each hour of a local day, from the day's curves
(Garmin keeps those for the last months only). A night belongs to the day of waking up."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, timedelta

from . import analysis, garminweb, nights

STRESS_FIELDS = (  # key, the daily summary's milliseconds, the day's own summary's seconds
    ("rest", "restDurationInMillis", "restStressDuration"),
    ("low", "lowStressDurationInMillis", "lowStressDuration"),
    ("medium", "mediumStressDurationInMillis", "mediumStressDuration"),
    ("high", "highStressDurationInMillis", "highStressDuration"),
)
# key, kind, name of the series, where the records are read from (stress: the optional sign-in)
CURVES = (
    ("hr", "heart_rate", "heartRateValues", nights.records),
    ("bb", "body_battery", "bodyBatteryValuesArray", nights.records),
    ("st", "stress", "stressValuesArray", garminweb.records),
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
    the optional sign-in, ready (training readiness), ready_level, recovery_h, ready_parts."""
    summaries = {
        day: json.loads(text)
        for day, text in conn.execute(
            "SELECT day, summary FROM garmin_days WHERE person_id = ? AND day BETWEEN ? AND ?",
            (person_id, start, end),
        )
    }
    kept = {
        kind: dict(nights.records(conn, person_id, kind, start, end))
        for kind in ("day", "hrv", "heart_rate")
    }
    readiness = {
        day: _readiness(answer)
        for day, answer in garminweb.records(conn, person_id, "readiness", start, end)
    }
    out = []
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
            out.append(row)
    return out


def _local_ms(text: str) -> float:
    return datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp() * 1000


def hours(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict[str, dict]:
    """{day: {"hr": [24 averages], "bb": [24 averages], "st": [24 averages]}} (stress only with
    the optional sign-in) of the local days start … end; an hour
    without a reading is null, a day without curves is left out."""
    out: dict[str, dict] = {}
    for key, kind, field, read in CURVES:
        for day, item in read(conn, person_id, kind, start, end):
            try:
                zero = _local_ms(item["startTimestampLocal"])
                offset = zero - _local_ms(item["startTimestampGMT"])
            except (KeyError, TypeError, ValueError):
                continue
            sums, counts = [0.0] * 24, [0] * 24
            for r in item.get(field) or []:
                if not isinstance(r, list) or len(r) < 2 or _num(r[1]) is None:
                    continue
                hour = int((r[0] + offset - zero) // 3_600_000)
                if 0 <= hour < 24:
                    sums[hour] += r[1]
                    counts[hour] += 1
            values = [round(s / n, 1) if n else None for s, n in zip(sums, counts, strict=True)]
            if any(v is not None for v in values):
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


def first_day(conn: sqlite3.Connection, person_id: str) -> str | None:
    return conn.execute(
        """SELECT MIN(d) FROM (
               SELECT MIN(day) d FROM garmin_days WHERE person_id = ?
               UNION ALL
               SELECT MIN(day) FROM garmin_sleep WHERE person_id = ?
               UNION ALL
               SELECT MIN(day) FROM garmin_web_data WHERE person_id = ? AND kind = 'sleep')""",
        (person_id, person_id, person_id),
    ).fetchone()[0]


def empty() -> dict:
    return {"days": [], "hours": {}, "nights": [], "activities": []}


def page(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict:
    """Everything of the page for the local days start … end: the daily values, the hours,
    the nights (the evening of the last day belongs to the night after it) and the activities."""
    after = (date.fromisoformat(end) + timedelta(days=1)).isoformat()
    return {
        "days": days(conn, person_id, start, end),
        "hours": hours(conn, person_id, start, end),
        "nights": [
            {k: n[k] for k in ("day", "start", "end", "score", "sleep", "need")}
            for n in nights.nights(conn, person_id, start, after)
        ],
        "activities": activities(conn, person_id, start, end),
    }
