"""Wellbeing › Sleep: the nights of one person as Garmin Connect gave them (garmin_sleep, see
garminsleep; where that has none, the summary of the optional sign-in). A day Garmin Connect
has nothing of is read from the watch's own files (fitrecords). A night belongs to the day of
waking up. Clock times are the watch's local time, as seconds from the midnight that
starts that day (negative: the evening before)."""

from __future__ import annotations

import sqlite3
from bisect import bisect_right
from datetime import UTC, date, datetime, timedelta

from . import daycache, fitrecords, garminsleep, garminweb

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


def _connect_days(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> set:
    """The days start … end Garmin Connect has anything of (the API key or the sign-in's
    nights): the watch's files fill only the others."""
    return {
        day
        for (day,) in conn.execute(
            """SELECT day FROM garmin_sleep WHERE person_id = ? AND day BETWEEN ? AND ?
               UNION SELECT day FROM garmin_web_data
               WHERE person_id = ? AND kind = 'sleep' AND day BETWEEN ? AND ?""",
            (person_id, start, end, person_id, start, end),
        )
    }


def records(
    conn: sqlite3.Connection, person_id: str, kind: str, start: str, end: str, curves: bool = True
):
    """(day, Garmin's answer) of one kind (garminsleep.KINDS), days start … end, oldest first.
    A day whose sleep the API key has no night for is taken from the Garmin Connect sign-in,
    a day Garmin Connect has nothing of from the watch's files (fitrecords; `curves` False:
    without their heart rate and HRV readings)."""
    rows = conn.execute(
        """SELECT day, data FROM garmin_sleep
           WHERE person_id = ? AND kind = ? AND day BETWEEN ? AND ? ORDER BY day""",
        (person_id, kind, start, end),
    )
    found = {day: garminsleep.decode(blob) for day, blob in rows}
    if kind == "sleep":
        web = conn.execute(
            """SELECT day FROM garmin_web_data
               WHERE person_id = ? AND kind = 'sleep' AND day BETWEEN ? AND ?""",
            (person_id, start, end),
        ).fetchall()
        for (day,) in web:
            if day not in found or night(day, found[day]) is None:
                if item := _web_summary(conn, person_id, day):
                    found[day] = item
    if kind in fitrecords.KINDS:
        covered = _connect_days(conn, person_id, start, end)
        found_in_files = fitrecords.records(conn, person_id, kind, start, end, curves)
        for day, item in found_in_files.items():
            if day not in covered:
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
    temperature was from the person's own usual, °C (the optional sign-in or the watch's
    files; else None). Kept ready by day (daycache)."""
    found = daycache.values(
        conn, person_id, "night", start, end, lambda a, b: _nights(conn, person_id, a, b)
    )
    return list(found.values())


def _nights(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict[str, dict]:
    skin = {
        day: answer.get("avgSkinTempDeviationC")
        for day, answer in garminweb.records(conn, person_id, "sleep", start, end)
    }
    out = {}
    for n, item in _rows(conn, person_id, start, end):
        v = skin.get(n["day"], item.get("avgSkinTempDeviationC"))
        n["skin"] = v if isinstance(v, (int, float)) and not isinstance(v, bool) else None
        out[n["day"]] = n
    return out


def _next_night(conn, person_id: str, op: str, day: str, order: str) -> str | None:
    """The first day `op` (< or >) `day`, in `order`, that has a night from any source."""
    days = {
        d
        for (d,) in conn.execute(
            f"""SELECT day FROM garmin_sleep WHERE person_id = ? AND kind = 'sleep' AND day {op} ?
                UNION SELECT day FROM garmin_web_data
                WHERE person_id = ? AND kind = 'sleep' AND day {op} ?""",  # noqa: S608
            (person_id, day, person_id, day),
        )
    } | fitrecords.days(conn, person_id, "sleep", op, day)
    ordered = sorted(days, reverse=order == "DESC")
    return next((d for d in ordered if night(d, _record(conn, person_id, d, "sleep"))), None)


def first_day(conn: sqlite3.Connection, person_id: str) -> str | None:
    return _next_night(conn, person_id, ">", "", "ASC")


def _record(conn, person_id: str, day: str, kind: str, files: bool = True) -> dict:
    """Garmin's answer of one kind for a day; `files`: from the watch's files when Garmin
    Connect has nothing of the day."""
    row = conn.execute(
        "SELECT data FROM garmin_sleep WHERE person_id = ? AND day = ? AND kind = ?",
        (person_id, day, kind),
    ).fetchone()
    item = garminsleep.decode(row[0]) if row else {}
    if kind == "sleep" and night(day, item) is None:
        item = _web_summary(conn, person_id, day) or item
    if (
        files
        and not item
        and kind in fitrecords.KINDS
        and not _connect_days(conn, person_id, day, day)
    ):
        return fitrecords.records(conn, person_id, kind, day, day).get(day, {})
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
    a night starts the day before. `files`: a night of the watch's files may take the evening
    from them too, one of Garmin Connect never does (no night of two sources)."""

    def __init__(self, conn: sqlite3.Connection, person_id: str):
        self.conn, self.person_id, self.seen = conn, person_id, {}

    def points(self, day: str, kind: str, name: str, files: bool = True) -> list:
        eve = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
        out = []
        for d in (eve, day):
            if (d, kind, files) not in self.seen:
                series = _record(self.conn, self.person_id, d, kind, files).get(name) or []
                self.seen[d, kind, files] = [
                    (r[0], r[1]) for r in series if isinstance(r, list) and len(r) > 1
                ]
            out += self.seen[d, kind, files]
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


def _skin_only(item: dict) -> dict:
    """_body of a night the sign-in has nothing of: the skin temperature of the watch's files."""
    return {"skin": item.get("avgSkinTempDeviationC") if item.get("source") else None,
            "restless": None}  # fmt: skip


def _beside(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict[str, dict]:
    """{day: skin, restless (_body), hr_low, hr_high} of the nights start … end: what the page
    of another night shows of them besides their summary. Kept ready by day (daycache)."""
    return daycache.values(
        conn, person_id, "beside", start, end, lambda a, b: _work_beside(conn, person_id, a, b)
    )


def _work_beside(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict:
    bodies = {
        day: _body(answer)
        for day, answer in garminweb.records(conn, person_id, "sleep", start, end)
    }
    kept = _Curves(conn, person_id)
    out = {}
    for n, item in _rows(conn, person_id, start, end):
        day, window, fit = n["day"], _span(item), item.get("source") == "fit"
        heart = [
            v for t, v in kept.points(day, "heart_rate", "heartRateValues", fit)
            if window and _num(v) and window[0] <= t <= window[1]
        ]  # fmt: skip
        if not heart and window and not fit:  # the watch's minutes
            found = fitrecords.minutes(
                conn, person_id, day, ("hr",), window[0] // 1000, window[1] // 1000
            )
            heart = [v for _, v in found["hr"]]
        out[day] = {
            **(bodies[day] if day in bodies else _skin_only(item)),
            "hr_low": min(heart, default=None), "hr_high": max(heart, default=None),
        }  # fmt: skip
    return out


def _from_files(conn, person_id: str, day: str, item: dict, zero: float, curves: dict) -> bool:
    """A night of Garmin Connect without some curve takes it from the watch's files: the minute
    readings (heart rate, breathing, Pulse Ox, stress) and Body Battery during its
    sleep, the stages and HRV only from the same night of the watch (fitrecords.same_night).
    True when any came."""
    span = _span(item)
    if not span:
        return False
    offset = item["sleepStartTimestampLocal"] - span[0]
    start, end = span[0] // 1000, span[1] // 1000

    def local(t: float) -> int:
        return round((t * 1000 + offset - zero) / 1000)

    filled = False
    missing = [k for k in ("hr", "resp", "spo2", "stress") if not curves[k]]
    if not curves["battery"]:
        missing.append("bb")
    for key, points in fitrecords.minutes(conn, person_id, day, missing, start, end).items():
        if points and key == "bb":
            edged = sorted(_to_the_edges([(t * 1000, v) for t, v in points], *span))
            curves["battery"], filled = [[local(t / 1000), v] for t, v in edged], True
        elif points:
            curves[key], filled = [[local(t), v] for t, v in points], True
    if curves["stages"] and curves["hrv"]:
        return filled
    watch = fitrecords.same_night(conn, person_id, day, span)
    if not watch:
        return filled
    if not curves["stages"]:
        curves["stages"] = [
            [local(max(a, start)), local(min(b, end)), level]
            for a, b, level in watch["stages"]
            if min(b, end) > max(a, start)
        ]
    if not curves["hrv"]:
        hrv = fitrecords.records(conn, person_id, "hrv", day, day).get(day) or {}
        curves["hrv"] = [
            [local(t), r["hrvValue"]]
            for r in hrv.get("hrvReadings") or []
            if start <= (t := _utc_ms(r["readingTimeGMT"]) / 1000) <= end
        ]
    return filled or bool(curves["stages"] or curves["hrv"])


def detail(
    conn: sqlite3.Connection, person_id: str, day: str, neighbours: int = AROUND
) -> dict | None:
    """Everything of one night: its summary, the curves over it (heart rate, HRV, Body
    Battery), HRV against the baseline, Body Battery gained, and up to `neighbours` nights
    before and after it. `source`: garmin, fit (the watch's files) or garmin+fit (Garmin
    Connect's night with curves of the files)."""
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
        fit = item.get("source") == "fit"
        heart = kept.points(day, "heart_rate", "heartRateValues", fit)
        curves["hr"] = _window(heart, *span, offset - zero)
        battery = kept.points(day, "body_battery", "bodyBatteryValuesArray", fit)
        curves["battery"] = _window(_to_the_edges(battery, *span), *span, offset - zero)
    web = garminweb.record(conn, person_id, "sleep", day)
    if web:
        curves.update(_web_curves(web, day))
    elif item.get("source") == "fit":
        curves.update(fitrecords.night_curves(item, zero, conn, person_id, day))
    hrv = _record(conn, person_id, day, "hrv")
    readings = [
        (_utc_ms(r["readingTimeGMT"]), r.get("hrvValue"), r.get("readingTimeLocal"))
        for r in hrv.get("hrvReadings") or []
        if r.get("readingTimeGMT") and r.get("readingTimeLocal")
    ]
    curves["hrv"] = [
        [round((_utc_ms(local) - zero) / 1000), v] for _, v, local in readings if _num(v)
    ]
    mixed = item.get("source") != "fit" and _from_files(conn, person_id, day, item, zero, curves)
    summary = hrv.get("hrvSummary") or {}
    base = summary.get("baseline") or {}
    own = _record(conn, person_id, day, "day")
    # Garmin's resting heart rate of the day (the heart rate answer, else the day's summary)
    resting = _num(_record(conn, person_id, day, "heart_rate").get("restingHeartRate"))
    far = timedelta(days=neighbours * 2)
    around = nights(
        conn, person_id,
        (date.fromisoformat(day) - far).isoformat(), (date.fromisoformat(day) + far).isoformat(),
    ) if neighbours else []  # fmt: skip
    before = [n for n in around if n["day"] < day][-neighbours:]
    after = [n for n in around if n["day"] > day][:neighbours]
    keys = (
        "day", "start", "end", "score", "parts", "sleep", "stress", "hr", "resp", "resp_low",
        "resp_high", "spo2", "spo2_low", "spo2_high",
    )  # fmt: skip
    shown = [*before, *after]
    more = _beside(conn, person_id, shown[0]["day"], shown[-1]["day"]) if shown else {}
    none = dict.fromkeys(("skin", "restless", "hr_low", "hr_high"))  # changed since it was read
    others = [{**{k: n[k] for k in keys}, **more.get(n["day"], none)} for n in shown]
    return {
        **head,
        **(_body(web) if web is not None else _skin_only(item)),
        "source": "garmin+fit" if mixed else item.get("source") or "garmin",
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
