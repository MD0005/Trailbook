"""The values of the watch's own FIT files (`fit_wellness`, see fitwellness) in the shape of
Garmin Connect's answers (garminsleep), for the days Garmin Connect has nothing of: the night
(`sleep`), the overnight HRV (`hrv`) and the day's heart rate and Body Battery
(`heart_rate`, `body_battery`). nights.records takes them only for such a day, so a day is read
whole from one source; a curve Garmin Connect does not have is filled apart: of the night in
nights.detail, of the day in recovery.hours (`by_hour`).

Each record carries `source: "fit"`. What Garmin Connect has and the files do not (the sleep
need, the Body Battery gained, the ideal range of a score part) is left out.
"""

from __future__ import annotations

import json
import sqlite3
from bisect import bisect_left, bisect_right
from datetime import UTC, date, datetime, timedelta
from itertools import accumulate, groupby

KINDS = ("sleep", "hrv", "heart_rate", "body_battery")
# sleep_level of the files -> the stage numbers of Garmin's sleep levels (0 deep, 1 light,
# 2 REM, 3 awake)
STAGES = {"deep": 0, "light": 1, "rem": 2, "awake": 3}
# the parts of the sleep score: Garmin's name -> the key of the file's sleep assessment
PARTS = {
    "totalDuration": "duration",
    "deepPercentage": "deep",
    "lightPercentage": "light",
    "remPercentage": "rem",
    "awakeCount": "awakenings",
    "restlessness": "restlessness",
    "stress": "recovery",
}
BANDS = ((90, "EXCELLENT"), (80, "GOOD"), (60, "FAIR"), (float("-inf"), "POOR"))
# restlessness is rated a band higher (as Garmin Connect has it for the same nights)
RESTLESS_BANDS = ((80, "EXCELLENT"), (70, "GOOD"), (60, "FAIR"), (float("-inf"), "POOR"))
SAME_NIGHT_S = 15 * 60  # a night of the files is Garmin Connect's when both ends are this close
# the kinds whose rows carry the local offset of their day (a sleep file has none)
OFFSET_FROM = ("hrv", "disruption", "rhr")


def rating(score, bands=BANDS) -> str | None:
    """Garmin's word for a score of 0 … 100: Excellent from 90, Good from 80, Fair from 60."""
    if not isinstance(score, (int, float)):
        return None
    return next(word for floor, word in bands if score >= floor)


def _rows(conn: sqlite3.Connection, person_id: str, kinds, start: str, end: str) -> dict:
    """{(day, kind): [data, …]} of the person's files, the newest file last."""
    marks = ",".join("?" * len(kinds))
    out: dict = {}
    for day, kind, text in conn.execute(
        f"""SELECT w.day, w.kind, w.data FROM fit_wellness w JOIN files f ON f.id = w.file_id
            WHERE f.person_id = ? AND w.kind IN ({marks}) AND w.day BETWEEN ? AND ?
            ORDER BY w.file_id""",  # noqa: S608 (placeholders only)
        (person_id, *kinds, start, end),
    ):
        out.setdefault((day, kind), []).append(json.loads(text))
    return out


def days(conn: sqlite3.Connection, person_id: str, kind: str, op: str = ">", day: str = ""):
    """The days `op` (< or >) `day` with a record of `kind` in the files (unordered)."""
    names = {"sleep": ("sleep",), "hrv": ("hrv",), "heart_rate": ("hr", "rhr")}[kind]
    marks = ",".join("?" * len(names))
    return {
        d
        for (d,) in conn.execute(
            f"""SELECT DISTINCT w.day FROM fit_wellness w JOIN files f ON f.id = w.file_id
                WHERE f.person_id = ? AND w.kind IN ({marks}) AND w.day {op} ?""",  # noqa: S608
            (person_id, *names, day),
        )
    }


def first_day(conn: sqlite3.Connection, person_id: str) -> str | None:
    return conn.execute(
        """SELECT MIN(w.day) FROM fit_wellness w JOIN files f ON f.id = w.file_id
           WHERE f.person_id = ? AND w.kind IN ('sleep', 'hrv', 'hr', 'rhr')""",
        (person_id,),
    ).fetchone()[0]


def _offset(rows: dict, day: str, own: dict | None = None) -> int:
    """The local offset of a day in seconds: from the files that carry one, else 0."""
    for kind in OFFSET_FROM:
        for data in reversed(rows.get((day, kind)) or []):
            if isinstance(data.get("offset"), int):
                return data["offset"]
    off = (own or {}).get("offset")
    return off if isinstance(off, int) else 0


def _iso(t: float) -> str:
    return datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%dT%H:%M:%S.0")


def _eve(day: str) -> str:
    d = date.fromisoformat(day)
    return (d - timedelta(days=1)).isoformat() if d > date.min else day


def _day_series(rows: dict, day: str, kind: str) -> tuple[list, list]:
    """(times, values) of a minute series of one day from all its files, oldest first, once a
    time; read once (kept in `rows`)."""
    key = (day, kind, "series")
    if key not in rows:
        seen = {}
        for data in rows.get((day, kind)) or []:
            seen.update(zip(accumulate([data["t0"], *data["dt"]]), data["v"], strict=True))
        times = sorted(seen)
        rows[key] = (times, [seen[t] for t in times])
    return rows[key]


def _series(rows: dict, days, kind: str, start: int, end: int) -> list[tuple]:
    """The (unix s, value) of a minute series between start and end over some days in order."""
    out = []
    for d in days:
        times, values = _day_series(rows, d, kind)
        a, b = bisect_left(times, start), bisect_right(times, end)
        out += zip(times[a:b], values[a:b], strict=True)
    return out


def _stats(rows: dict, days, kind: str, start: int, end: int, digits: int = 0) -> tuple:
    """(average, lowest, highest) of the values between start and end; Nones without any.
    Rounded as Garmin gives them."""
    vals = [v for _, v in _series(rows, days, kind, start, end)]
    if not vals:
        return None, None, None
    return tuple(
        round(x, digits) if digits else round(x)
        for x in (sum(vals) / len(vals), min(vals), max(vals))
    )


def stages(night: dict) -> list[list]:
    """[[from, to, level], …] (unix s, STAGES) of a night: the file writes each level at the
    end of its stretch."""
    out, prev = [], night["start"]
    for t, level in night.get("stages") or []:
        if level in STAGES and t > prev:
            out.append([prev, t, STAGES[level]])
        prev = max(prev, t)
    return out


def _sleep(rows: dict, day: str, curves: bool = True) -> dict | None:
    found = [n for n in rows.get((day, "sleep")) or [] if n.get("end", 0) > n.get("start", 0)]
    if not found:
        return None
    n = max(found, key=lambda x: x["end"] - x["start"])  # a copy of the file: the same night
    off = _offset(rows, day, n)
    start, end = n["start"], n["end"]
    seconds = {level: 0 for level in STAGES}
    for a, b, level in stages(n):
        seconds[next(k for k, v in STAGES.items() if v == level)] += b - a
    asleep = seconds["deep"] + seconds["light"] + seconds["rem"]
    scores = n.get("scores") or {}
    parts = {}
    for name, key in PARTS.items():
        bands = RESTLESS_BANDS if key == "restlessness" else BANDS
        if (word := rating(scores.get(key), bands)) is None:
            continue
        parts[name] = {"qualifierKey": word}
        if name.endswith("Percentage") and asleep:
            stage = name.removesuffix("Percentage")
            parts[name]["value"] = round(seconds[stage] / asleep * 100)
    if (overall := scores.get("overall")) is not None:
        parts["overall"] = {"value": overall, "qualifierKey": rating(overall)}
    window = (_eve(day), day)
    hr = _stats(rows, window, "hr", start, end)
    resp = _stats(rows, window, "resp", start, end)
    spo2 = _stats(rows, window, "spo2", start, end)
    naps = {
        (x["start"], x["end"]) for r in rows.get((day, "nap")) or [] for x in r.get("naps") or []
    }
    disruption = next(
        (r.get("overnight") for r in reversed(rows.get((day, "disruption")) or [])), None
    )
    skin = next((r.get("deviation") for r in reversed(rows.get((day, "skin")) or [])), None)
    return {
        "source": "fit",
        "offset": off,
        "sleepStartTimestampGMT": start * 1000,
        "sleepEndTimestampGMT": end * 1000,
        "sleepStartTimestampLocal": (start + off) * 1000,
        "sleepEndTimestampLocal": (end + off) * 1000,
        "sleepTimeSeconds": asleep,
        "deepSleepSeconds": seconds["deep"],
        "lightSleepSeconds": seconds["light"],
        "remSleepSeconds": seconds["rem"],
        "awakeSleepSeconds": seconds["awake"],
        "napTimeSeconds": sum(b - a for a, b in naps),
        "awakeCount": n.get("awakenings"),
        "avgSleepStress": round(n["stress_avg"]) if n.get("stress_avg") is not None else None,
        "sleepScores": parts,
        "avgHeartRate": hr[0],
        "averageRespirationValue": resp[0],
        "lowestRespirationValue": resp[1],
        "highestRespirationValue": resp[2],
        "averageSpO2Value": spo2[0],
        "lowestSpO2Value": spo2[1],
        "highestSpO2Value": spo2[2],
        "breathingDisruptionSeverity": disruption.upper() if isinstance(disruption, str) else None,
        "avgSkinTempDeviationC": skin,
        "stages": stages(n),
    }


def _hrv(rows: dict, day: str, curves: bool = True) -> dict | None:
    found = rows.get((day, "hrv"))
    if not found:
        return None
    h = found[-1]
    off = _offset(rows, day, h)
    status = h.get("status")
    return {
        "source": "fit",
        "hrvSummary": {
            "lastNightAvg": h.get("night_avg"),
            "lastNight5MinHigh": h.get("night_high"),
            "weeklyAvg": h.get("weekly_avg"),
            "status": status.upper() if isinstance(status, str) else None,
            "baseline": {
                "lowUpper": h.get("low_upper"),
                "balancedLow": h.get("balanced_lower"),
                "balancedUpper": h.get("balanced_upper"),
            },
        },
        "hrvReadings": [
            {"hrvValue": v, "readingTimeGMT": _iso(t), "readingTimeLocal": _iso(t + off)}
            for t, v in (h.get("values") or [] if curves else [])
        ],
    }


def _heart_rate(rows: dict, day: str, curves: bool = True) -> dict | None:
    times, values = _day_series(rows, day, "hr")
    points = list(zip(times, values, strict=True))
    rhr = (rows.get((day, "rhr")) or [{}])[-1]
    resting = rhr.get("current_day") or rhr.get("resting")
    if not points and not resting:
        return None
    off = _offset(rows, day)
    midnight = datetime.fromisoformat(day).replace(tzinfo=UTC).timestamp() - off
    return {
        "source": "fit",
        "startTimestampGMT": _iso(midnight),
        "startTimestampLocal": _iso(midnight + off),
        "restingHeartRate": resting,
        "heartRateValues": [[t * 1000, v] for t, v in points],
    }


def _body_battery(rows: dict, day: str, curves: bool = True) -> dict | None:
    times, values = _day_series(rows, day, "bb")
    if not times:
        return None
    points = [[t * 1000, v] for t, v in zip(times, values, strict=True)]
    return {"source": "fit", "bodyBatteryValuesArray": points}


def by_hour(
    conn: sqlite3.Connection, person_id: str, kind: str, start: str, end: str, without
) -> dict[str, list]:
    """{day: the 24 averages of its local hours (None: no reading)} of a minute series (hr, bb,
    stress) of the days start … end that are not in `without`. Read a day at a time: years of
    minutes never sit in memory together."""
    offsets = _rows(conn, person_id, OFFSET_FROM, start, end)
    found = conn.execute(
        """SELECT w.day, w.data FROM fit_wellness w JOIN files f ON f.id = w.file_id
           WHERE f.person_id = ? AND w.kind = ? AND w.day BETWEEN ? AND ?
           ORDER BY w.day, w.file_id""",
        (person_id, kind, start, end),
    )
    out = {}
    for day, parts in groupby(found, key=lambda r: r[0]):
        if day in without:
            continue
        rows = {(day, kind): [json.loads(text) for _, text in parts]}
        times, values = _day_series(rows, day, kind)
        zero = datetime.fromisoformat(day).replace(tzinfo=UTC).timestamp() - _offset(offsets, day)
        edges = [bisect_left(times, zero + h * 3600) for h in range(25)]
        hours = [
            round(sum(values[a:b]) / (b - a), 1) if b > a else None
            for a, b in zip(edges, edges[1:], strict=False)
        ]
        if any(v is not None for v in hours):
            out[day] = hours
    return out


def records(
    conn: sqlite3.Connection, person_id: str, kind: str, start: str, end: str, curves: bool = True
) -> dict:
    """{day: record} of one kind (KINDS) for the days start … end from the files; `curves`
    False: the heart rate and HRV without their readings (the resting value and the summary)."""
    if kind not in KINDS:
        return {}
    wanted = {
        "sleep": ("sleep", "nap", "disruption", "skin", "hr", "resp", "spo2", *OFFSET_FROM),
        "hrv": ("hrv", *OFFSET_FROM),
        "heart_rate": ("hr", "rhr", *OFFSET_FROM) if curves else ("rhr", *OFFSET_FROM),
        "body_battery": ("bb", *OFFSET_FROM),
    }[kind]
    rows = _rows(conn, person_id, tuple(set(wanted)), _eve(start), end)
    make = {
        "sleep": _sleep,
        "hrv": _hrv,
        "heart_rate": _heart_rate,
        "body_battery": _body_battery,
    }[kind]
    out = {}
    for day in sorted({key[0] for key in rows if start <= key[0] <= end}):
        if (item := make(rows, day, curves)) is not None:
            out[day] = item
    return out


def minutes(
    conn: sqlite3.Connection, person_id: str, day: str, kinds, start: int, end: int
) -> dict[str, list]:
    """{kind: [(unix s, value), …]} of minute series (hr, resp, spo2, stress, bb) between start
    and end of the night that ends on `day` (its evening and its day)."""
    rows = _rows(conn, person_id, tuple(kinds), _eve(day), day)
    return {k: _series(rows, (_eve(day), day), k, start, end) for k in kinds}


def same_night(conn: sqlite3.Connection, person_id: str, day: str, span_ms) -> dict | None:
    """The night of the files that is Garmin Connect's night `span_ms` (UTC ms, start and end),
    both ends within SAME_NIGHT_S; None without one."""
    item = records(conn, person_id, "sleep", day, day).get(day)
    if not item:
        return None
    ends = (item["sleepStartTimestampGMT"], item["sleepEndTimestampGMT"])
    close = all(abs(a - b) <= SAME_NIGHT_S * 1000 for a, b in zip(ends, span_ms, strict=True))
    return item if close else None


def night_curves(item: dict, midnight_ms: float, conn, person_id: str, day: str) -> dict:
    """The stages, respiration, SpO2 and stress of a night from the files, in the night's local
    seconds from its midnight, as nights.detail draws them: stages [[from, to, level]], the
    others [[time, value]]."""
    off = item.get("offset") or 0
    start, end = item["sleepStartTimestampGMT"] // 1000, item["sleepEndTimestampGMT"] // 1000
    zero = midnight_ms / 1000

    def local(t: float) -> int:
        return round(t + off - zero)

    kinds = ("resp", "spo2", "stress")
    rows = _rows(conn, person_id, kinds, _eve(day), day)
    out = {"stages": [[local(a), local(b), level] for a, b, level in item.get("stages") or []]}
    for kind in kinds:
        out[kind] = [[local(t), v] for t, v in _series(rows, (_eve(day), day), kind, start, end)]
    return {k: v for k, v in out.items() if v}
