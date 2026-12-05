"""Wellbeing › Sleep: the nights of one person as Garmin Connect gave them (garmin_sleep, see
garminsleep; where that has none, the summary of the optional sign-in). A night belongs to the
day of waking up. Clock times are the watch's local time, as seconds from the midnight that
starts that day (negative: the evening before)."""

from __future__ import annotations

import sqlite3
from bisect import bisect_right
from datetime import UTC, date, datetime, timedelta

from . import garminsleep, garminweb

AROUND = 30  # nights before and after one night, for comparison on its page

# The parts of the sleep score: key, name in Garmin's answer. Garmin gives each as a word.
PARTS = (
    ("duration", "totalDuration"),
    ("deep", "deepPercentage"),
    ("light", "lightPercentage"),
    ("rem", "remPercentage"),
    ("awakenings", "awakeCount"),
    ("restlessness", "restlessness"),
    ("stress", "stress"),
)
LEVELS = {"POOR": 1, "FAIR": 2, "GOOD": 3, "EXCELLENT": 4}


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 else None


def _midnight_ms(day: str) -> float:
    return datetime.fromisoformat(day).replace(tzinfo=UTC).timestamp() * 1000


def _parts(item: dict) -> dict:
    """{part: {level 1 … 4, value, lo, hi}} of the parts Garmin rated: `value` the measurement
    behind it (seconds, share of the night in %, count, stress), `lo` / `hi` its ideal range."""
    scores = item.get("sleepScores") or {}
    measured = {
        "duration": item.get("sleepTimeSeconds"),
        "awakenings": item.get("awakeCount"),
        "stress": item.get("avgSleepStress"),
    }
    out = {}
    for key, name in PARTS:
        s = scores.get(name) or {}
        level = LEVELS.get(s.get("qualifierKey"))
        if level is None:
            continue
        value = measured[key] if key in measured else s.get("value")
        part = {"level": level, "value": _num(value)}
        if key != "duration":  # its ideal is the sleep need, shown apart
            part |= {"lo": _num(s.get("optimalStart")), "hi": _num(s.get("optimalEnd"))}
        out[key] = part
    return out


def night(day: str, item: dict) -> dict | None:
    """One night from Garmin's sleep summary; None when it has no sleep window."""
    start, end = item.get("sleepStartTimestampLocal"), item.get("sleepEndTimestampLocal")
    if not isinstance(start, (int, float)) or not isinstance(end, (int, float)) or end <= start:
        return None
    zero = _midnight_ms(day)
    overall = (item.get("sleepScores") or {}).get("overall") or {}
    need = (item.get("sleepNeed") or {}).get("actual")
    severity = item.get("breathingDisruptionSeverity")
    out = {
        "day": day,
        "start": round((start - zero) / 1000),
        "end": round((end - zero) / 1000),
        "score": _num(overall.get("value")),
        "rating": overall.get("qualifierKey"),
        "parts": _parts(item),
        "need": need * 60 if _num(need) else None,
        "disruption": severity if isinstance(severity, str) else None,
    }
    for key, name in (
        ("sleep", "sleepTimeSeconds"), ("deep", "deepSleepSeconds"),
        ("light", "lightSleepSeconds"), ("rem", "remSleepSeconds"),
        ("awake", "awakeSleepSeconds"), ("nap", "napTimeSeconds"),
        ("awakenings", "awakeCount"), ("stress", "avgSleepStress"),
        ("hr", "avgHeartRate"), ("spo2", "averageSpO2Value"), ("spo2_low", "lowestSpO2Value"),
        ("spo2_high", "highestSpO2Value"), ("resp", "averageRespirationValue"),
        ("resp_low", "lowestRespirationValue"), ("resp_high", "highestRespirationValue"),
    ):  # fmt: skip
        out[key] = _num(item.get(name))
    return out


def records(conn: sqlite3.Connection, person_id: str, kind: str, start: str, end: str):
    """(day, Garmin's answer) of one kind (garminsleep.KINDS), days start … end, oldest first.
    A day whose sleep the API key has no night for is taken from the Garmin Connect sign-in."""
    rows = conn.execute(
        """SELECT day, data FROM garmin_sleep
           WHERE person_id = ? AND kind = ? AND day BETWEEN ? AND ? ORDER BY day""",
        (person_id, kind, start, end),
    )
    if kind != "sleep":
        for day, blob in rows:
            yield day, garminsleep.decode(blob)
        return
    found = {day: garminsleep.decode(blob) for day, blob in rows}
    web = conn.execute(
        """SELECT day FROM garmin_web_data
           WHERE person_id = ? AND kind = 'sleep' AND day BETWEEN ? AND ?""",
        (person_id, start, end),
    ).fetchall()
    for (day,) in web:
        if day not in found or night(day, found[day]) is None:
            if item := _web_summary(conn, person_id, day):
                found[day] = item
    yield from sorted(found.items())


def _web_summary(conn: sqlite3.Connection, person_id: str, day: str) -> dict | None:
    """The night's summary as the sign-in has it (the same fields as the API key's), or None
    when it holds no night."""
    answer = garminweb.record(conn, person_id, "sleep", day) or {}
    item = answer.get("dailySleepDTO") or {}
    return item if night(day, item) else None


def _rows(conn: sqlite3.Connection, person_id: str, start: str, end: str):
    """(night, Garmin's summary) of the days start … end, oldest first."""
    for day, item in records(conn, person_id, "sleep", start, end):
        if found := night(day, item):
            yield found, item


def nights(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> list[dict]:
    """The nights of the days start … end, oldest first, each with `skin`: how far the skin
    temperature was from the person's own usual, °C (the optional sign-in only; else None)."""
    skin = {
        day: answer.get("avgSkinTempDeviationC")
        for day, answer in garminweb.records(conn, person_id, "sleep", start, end)
    }
    out = []
    for n, _ in _rows(conn, person_id, start, end):
        v = skin.get(n["day"])
        n["skin"] = v if isinstance(v, (int, float)) and not isinstance(v, bool) else None
        out.append(n)
    return out


def _next_night(conn, person_id: str, op: str, day: str, order: str) -> str | None:
    """The first day `op` (< or >) `day`, in `order`, that has a night from either source."""
    days = conn.execute(
        f"""SELECT day FROM garmin_sleep WHERE person_id = ? AND kind = 'sleep' AND day {op} ?
            UNION SELECT day FROM garmin_web_data
            WHERE person_id = ? AND kind = 'sleep' AND day {op} ?
            ORDER BY day {order}""",  # noqa: S608 (fixed words)
        (person_id, day, person_id, day),
    )
    return next((d for (d,) in days if night(d, _record(conn, person_id, d, "sleep"))), None)


def first_day(conn: sqlite3.Connection, person_id: str) -> str | None:
    return _next_night(conn, person_id, ">", "", "ASC")


def _record(conn, person_id: str, day: str, kind: str) -> dict:
    row = conn.execute(
        "SELECT data FROM garmin_sleep WHERE person_id = ? AND day = ? AND kind = ?",
        (person_id, day, kind),
    ).fetchone()
    item = garminsleep.decode(row[0]) if row else {}
    if kind == "sleep" and night(day, item) is None:
        return _web_summary(conn, person_id, day) or item
    return item


def _window(points, start_ms: float, end_ms: float, offset_ms: float) -> list[list]:
    """The (UTC ms, value) points of a night as [local seconds from its midnight, value]."""
    seen = {}
    for t, v in points:
        if _num(v) is not None and start_ms <= t <= end_ms:
            seen[round((t + offset_ms) / 1000)] = v
    return [[t, seen[t]] for t in sorted(seen)]


def _to_the_edges(points: list, start_ms: float, end_ms: float) -> list:
    """A slow series (Body Battery) with a point at the start and at the end of the night, so
    its line spans it: between the readings on both sides, else the nearest one."""
    known = sorted((t, v) for t, v in points if _num(v) is not None)
    if not any(start_ms <= t <= end_ms for t, _ in known):
        return points

    def at(t: float) -> float:
        before = next((p for p in reversed(known) if p[0] <= t), None)
        after = next((p for p in known if p[0] >= t), None)
        if not before or not after or before[0] == after[0]:
            return (before or after)[1]
        share = (t - before[0]) / (after[0] - before[0])
        return round(before[1] + (after[1] - before[1]) * share)

    return [(start_ms, at(start_ms)), *known, (end_ms, at(end_ms))]


class _Curves:
    """The heart rate and Body Battery of the nights: Garmin gives them by calendar day, and
    a night starts the day before."""

    def __init__(self, conn: sqlite3.Connection, person_id: str):
        self.conn, self.person_id, self.seen = conn, person_id, {}

    def points(self, day: str, kind: str, name: str) -> list:
        eve = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
        out = []
        for d in (eve, day):
            if (d, kind) not in self.seen:
                series = _record(self.conn, self.person_id, d, kind).get(name) or []
                self.seen[d, kind] = [
                    (r[0], r[1]) for r in series if isinstance(r, list) and len(r) > 1
                ]
            out += self.seen[d, kind]
        return out


def _web_curves(web: dict, day: str) -> dict:
    """What the optional Garmin sign-in knows of a night, in the night's local seconds: `stages`
    [[from, to, level]] (0 deep, 1 light, 2 REM, 3 awake), `resp` [[time, breaths a minute]],
    `stress` [[time, level]] and `spo2` [[time, %]] a minute. Only what it has."""
    dto = web.get("dailySleepDTO") or {}
    try:
        offset = dto["sleepStartTimestampLocal"] - dto["sleepStartTimestampGMT"]
    except (KeyError, TypeError):
        return {}
    zero = _midnight_ms(day)

    def local(ms) -> int:
        return round((ms + offset - zero) / 1000)

    stages = []
    for x in web.get("sleepLevels") or []:
        try:
            level = int(x["activityLevel"])
            if level in (0, 1, 2, 3):
                stages.append([local(_utc_ms(x["startGMT"])), local(_utc_ms(x["endGMT"])), level])
        except (KeyError, TypeError, ValueError):
            continue

    def series(name: str, time: str, value: str, floor: float) -> list:
        out = []
        for p in web.get(name) or []:
            v = p.get(value) if isinstance(p, dict) else None
            if _num(v) is not None and v >= floor and isinstance(p.get(time), (int, float)):
                out.append([local(p[time]), v])
        return out

    found = {
        "stages": stages,
        "resp": series(
            "wellnessEpochRespirationDataDTOList", "startTimeGMT", "respirationValue", 1
        ),
        "stress": series("sleepStress", "startGMT", "value", 0),
        "spo2": [
            [local(_utc_ms(p["epochTimestamp"])), p["spo2Reading"]]
            for p in web.get("wellnessEpochSPO2DataDTOList") or []
            if p.get("epochTimestamp") and (_num(p.get("spo2Reading")) or 0) > 0
        ],
    }
    return {k: v for k, v in found.items() if v}


def _span(item: dict) -> tuple[float, float] | None:
    span = (item.get("sleepStartTimestampGMT"), item.get("sleepEndTimestampGMT"))
    return span if all(isinstance(x, (int, float)) for x in span) else None


def _utc_ms(text: str) -> float:
    return datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp() * 1000


def _body(answer: dict) -> dict:
    """What only the sign-in has of a night's body: `skin` (°C from the person's usual) and
    `restless`, the restless moments as [share of the night (0 … 1), how much movement in that
    minute (Garmin's activity level, None unknown)]; None where not there."""
    skin = answer.get("avgSkinTempDeviationC")
    dto = answer.get("dailySleepDTO") or {}
    start, end = dto.get("sleepStartTimestampGMT"), dto.get("sleepEndTimestampGMT")
    moments = answer.get("sleepRestlessMoments")
    restless = None
    if (
        isinstance(moments, list)
        and isinstance(start, int)
        and isinstance(end, int)
        and end > start
    ):
        moved = [
            (_utc_ms(x["startGMT"]), x.get("activityLevel"))
            for x in answer.get("sleepMovement") or []
            if x.get("startGMT")
        ]
        times = [t for t, _ in moved]

        def level(ms: int) -> float | None:
            i = bisect_right(times, ms) - 1
            if i < 0 or ms - times[i] >= 60_000 or _num(moved[i][1]) is None:
                return None
            return round(moved[i][1], 2)

        restless = sorted(
            [round((m["startGMT"] - start) / (end - start), 3), level(m["startGMT"])]
            for m in moments
            if isinstance(m, dict)
            and isinstance(m.get("startGMT"), int)
            and start <= m["startGMT"] <= end
        )
    ok = isinstance(skin, (int, float)) and not isinstance(skin, bool)
    return {"skin": skin if ok else None, "restless": restless}


def detail(
    conn: sqlite3.Connection, person_id: str, day: str, neighbours: int = AROUND
) -> dict | None:
    """Everything of one night: its summary, the curves over it (heart rate, HRV, Body
    Battery), HRV against the baseline, Body Battery gained, and up to `neighbours` nights
    before and after it."""
    item = _record(conn, person_id, day, "sleep")
    head = night(day, item) if item else None
    if head is None:
        return None
    span = _span(item)
    curves = {
        "hr": [],
        "hrv": [],
        "battery": [],
        "stages": [],
        "resp": [],
        "stress": [],
        "spo2": [],
    }
    zero = _midnight_ms(day)
    kept = _Curves(conn, person_id)
    if span:
        offset = item["sleepStartTimestampLocal"] - span[0]
        heart = kept.points(day, "heart_rate", "heartRateValues")
        curves["hr"] = _window(heart, *span, offset - zero)
        battery = kept.points(day, "body_battery", "bodyBatteryValuesArray")
        curves["battery"] = _window(_to_the_edges(battery, *span), *span, offset - zero)
    if web := garminweb.record(conn, person_id, "sleep", day):
        curves.update(_web_curves(web, day))
    hrv = _record(conn, person_id, day, "hrv")
    readings = [
        (_utc_ms(r["readingTimeGMT"]), r.get("hrvValue"), r.get("readingTimeLocal"))
        for r in hrv.get("hrvReadings") or []
        if r.get("readingTimeGMT") and r.get("readingTimeLocal")
    ]
    curves["hrv"] = [
        [round((_utc_ms(local) - zero) / 1000), v] for _, v, local in readings if _num(v)
    ]
    summary = hrv.get("hrvSummary") or {}
    base = summary.get("baseline") or {}
    own = _record(conn, person_id, day, "day")
    # Garmin's resting heart rate of the day (the heart rate answer, else the day's summary)
    resting = _num(_record(conn, person_id, day, "heart_rate").get("restingHeartRate"))
    around = list(_rows(
        conn, person_id,
        (date.fromisoformat(day) - timedelta(days=neighbours * 2)).isoformat(),
        (date.fromisoformat(day) + timedelta(days=neighbours * 2)).isoformat(),
    ))  # fmt: skip
    before = [x for x in around if x[0]["day"] < day][::-1][:neighbours][::-1]
    after = [x for x in around if x[0]["day"] > day][:neighbours]
    keys = (
        "day", "start", "end", "score", "parts", "sleep", "stress", "hr", "resp", "resp_low",
        "resp_high", "spo2", "spo2_low", "spo2_high",
    )  # fmt: skip
    far = timedelta(days=neighbours * 2)
    bodies = {
        d: _body(answer)
        for d, answer in garminweb.records(
            conn, person_id, "sleep",
            (date.fromisoformat(day) - far).isoformat(),
            (date.fromisoformat(day) + far).isoformat(),
        )
    }  # fmt: skip
    none = {"skin": None, "restless": None}
    others = []
    for other, summary_of in [*before, *after]:
        window = _span(summary_of)
        heart = [
            v for t, v in kept.points(other["day"], "heart_rate", "heartRateValues")
            if window and _num(v) and window[0] <= t <= window[1]
        ]  # fmt: skip
        others.append({
            **{k: other[k] for k in keys},
            **bodies.get(other["day"], none),
            "hr_low": min(heart, default=None), "hr_high": max(heart, default=None),
        })  # fmt: skip
    return {
        **head,
        **bodies.get(day, none),
        "curves": curves,
        "resting": resting or _num(own.get("restingHeartRate")),
        "hrv": {
            "night": _num(summary.get("lastNightAvg")),
            "week": _num(summary.get("weeklyAvg")),
            "status": summary.get("status"),
            "low": _num(base.get("lowUpper")),
            "from": _num(base.get("balancedLow")),
            "to": _num(base.get("balancedUpper")),
        },
        "battery": {
            "wake": _num(own.get("bodyBatteryAtWakeTime")),
            "gained": _num(own.get("bodyBatteryDuringSleep")),
        },
        "around": others,
        "prev": _next_night(conn, person_id, "<", day, "DESC"),
        "next": _next_night(conn, person_id, ">", day, "ASC"),
    }
