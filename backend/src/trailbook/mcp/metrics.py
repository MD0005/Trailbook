"""Daily metrics of one person: what they are, where they come from, bucketing, coverage and
trends. A day without a value is a missing measurement, except for the training totals, where
it means no activity was recorded (zero)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date, timedelta

from .. import analysis, nights, wellbeing
from . import garminext
from .common import DAY, Ctx, ToolError, bucket_of, days_of, marks, rounded


@dataclass(frozen=True)
class Metric:
    key: str
    unit: str
    description: str
    kind: str  # measured | estimate | activity | model | performance
    agg: str = "mean"  # how a bucket is made of days: mean | sum | last
    digits: int = 1


def _m(key, unit, description, kind, agg="mean", digits=1):
    return Metric(key, unit, description, kind, agg, digits)


METRICS: dict[str, Metric] = {
    m.key: m
    for m in (
        _m("steps", "steps/day", "Steps", "measured", digits=0),
        _m("floors", "floors/day", "Floors climbed", "measured"),
        _m("daily_ascent_m", "m/day", "Ascent over the whole day", "measured", digits=0),
        _m("stress", "0-100", "Average stress", "measured", digits=0),
        _m("resting_hr", "bpm", "Resting heart rate", "measured", digits=0),
        _m("min_hr", "bpm", "Lowest heart rate of the day", "measured", digits=0),
        _m("max_hr", "bpm", "Highest heart rate of the day", "measured", digits=0),
        _m("body_battery_max", "0-100", "Highest Body Battery", "measured", digits=0),
        _m("body_battery_min", "0-100", "Lowest Body Battery", "measured", digits=0),
        _m("respiration", "breaths/min", "Average respiration", "measured"),
        _m("spo2", "%", "Average pulse oximetry", "measured"),
        _m("intensity_minutes", "min/day", "Intensity minutes, vigorous twice", "measured",
           digits=0),
        _m("calories_total", "kcal/day", "Calories burned", "estimate", digits=0),
        _m("calories_active", "kcal/day", "Active calories", "estimate", digits=0),
        _m("hydration_ml", "ml/day", "Logged drinking", "measured", digits=0),
        _m("sleep_h", "h/night", "Time asleep", "measured", digits=2),
        _m("sleep_need_h", "h/night", "Sleep Garmin recommended", "estimate", digits=2),
        _m("sleep_balance_h", "h/night", "Time asleep minus the sleep need", "estimate",
           digits=2),
        _m("sleep_score", "0-100", "Garmin's sleep score", "estimate", digits=0),
        _m("sleep_deep_h", "h/night", "Deep sleep", "estimate", digits=2),
        _m("sleep_light_h", "h/night", "Light sleep", "estimate", digits=2),
        _m("sleep_rem_h", "h/night", "REM sleep", "estimate", digits=2),
        _m("sleep_awake_h", "h/night", "Time awake in the night", "estimate", digits=2),
        _m("sleep_awakenings", "count", "Awakenings", "estimate"),
        _m("skin_temp_change_c", "C", "Skin temperature of the night against the usual",
           "measured"),
        _m("bedtime_h", "h from midnight", "Time of falling asleep; -0.5 = 23:30", "measured",
           digits=2),
        _m("wake_up_h", "h from midnight", "Time of waking up; 7.5 = 07:30", "measured",
           digits=2),
        _m("nap_h", "h/day", "Naps", "measured", digits=2),
        _m("sleep_stress", "0-100", "Average stress during sleep", "measured", digits=0),
        _m("sleep_hr", "bpm", "Average heart rate during sleep", "measured", digits=0),
        _m("sleep_respiration", "breaths/min", "Average respiration during sleep", "measured"),
        _m("sleep_spo2", "%", "Average pulse oximetry during sleep", "measured"),
        _m("hrv", "ms", "Heart rate variability, average of the night", "measured", digits=0),
        _m("body_battery_wake", "0-100", "Body Battery at wake-up", "measured", digits=0),
        _m("body_battery_charged", "points", "Body Battery charged during sleep", "measured",
           digits=0),
        _m("weight_kg", "kg", "Weight (last weigh-in of the day)", "measured", digits=2),
        _m("body_fat_pct", "%", "Body fat", "estimate"),
        _m("body_water_pct", "%", "Body water", "estimate"),
        _m("muscle_mass_kg", "kg", "Muscle mass", "estimate", digits=2),
        _m("bone_mass_kg", "kg", "Bone mass", "estimate", digits=2),
        _m("bmi", "kg/m2", "Body mass index", "estimate"),
        _m("vo2max_run", "ml/kg/min", "VO2 max the watch estimated after runs", "estimate"),
        _m("vo2max_ride", "ml/kg/min", "VO2 max the watch estimated after rides", "estimate"),
        _m("activities", "count", "Activities recorded", "activity", "sum", 0),
        _m("training_time_h", "h", "Activity time, pauses left out", "activity", "sum", 2),
        _m("distance_km", "km", "Distance of all activities", "activity", "sum", 2),
        _m("run_distance_km", "km", "Running distance", "activity", "sum", 2),
        _m("ride_distance_km", "km", "Cycling distance", "activity", "sum", 2),
        _m("activity_ascent_m", "m", "Ascent in activities", "activity", "sum", 0),
        _m("longest_activity_min", "min", "Longest activity of the day", "activity", digits=0),
        _m("training_load", "load", "Training load of the activities", "activity", "sum", 0),
        _m("fitness_ctl", "load", "Fitness: 42-day weighted average of the load", "model", "last"),
        _m("fatigue_atl", "load", "Fatigue: 7-day weighted average of the load", "model", "last"),
        _m("form_tsb", "load", "Form: yesterday's fitness minus fatigue", "model", "last"),
        _m("run_efficiency", "m/beat", "Running speed per heart beat (runs of 20 min+)",
           "performance", digits=3),
        _m("run_pace_s_km", "s/km", "Running pace (runs of 20 min+)", "performance"),
        _m("ride_efficiency", "W/bpm", "Power per heart beat (rides of 20 min+)", "performance",
           digits=3),
        _m("ride_speed_kmh", "km/h", "Outdoor riding speed (rides of 20 min+)", "performance",
           digits=2),
    )
}  # fmt: skip
# what the optional Garmin Connect sign-in gives (garminext.py)
METRICS.update({k: Metric(k, *v[:2], v[2], v[3], v[4]) for k, v in garminext.METRICS.items()})

# Asked for by name, not imported yet (docs/TODO.md).
UNAVAILABLE: dict[str, str] = {}

# metric -> path in Garmin Connect's daily summary; True = 0 means not measured
GARMIN = {
    "resting_hr": (("heartRate", "restingValue"), True),
    "min_hr": (("heartRate", "minValue"), True),
    "max_hr": (("heartRate", "maxValue"), True),
    "body_battery_max": (("bodyBattery", "maxValue"), True),
    "body_battery_min": (("bodyBattery", "minValue"), True),
    "respiration": (("respiration", "avgValue"), True),
    "spo2": (("pulseOx", "avgValue"), True),
    "calories_total": (("calories", "burnedTotal"), True),
    "calories_active": (("calories", "burnedActive"), False),
    "hydration_ml": (("hydration", "consumedInMl"), True),
}


def _hours(seconds):
    return None if seconds is None else seconds / 3600


# metric -> its value of a night (nights.night)
NIGHT = {
    "sleep_h": lambda n: _hours(n["sleep"]),
    "sleep_need_h": lambda n: _hours(n["need"]),
    "sleep_balance_h": lambda n: (
        None if n["sleep"] is None or n["need"] is None else _hours(n["sleep"] - n["need"])
    ),
    "sleep_score": lambda n: n["score"],
    "sleep_deep_h": lambda n: _hours(n["deep"]),
    "sleep_light_h": lambda n: _hours(n["light"]),
    "sleep_rem_h": lambda n: _hours(n["rem"]),
    "sleep_awake_h": lambda n: _hours(n["awake"]),
    "sleep_awakenings": lambda n: n["awakenings"],
    "bedtime_h": lambda n: _hours(n["start"]),
    "wake_up_h": lambda n: _hours(n["end"]),
    "nap_h": lambda n: _hours(n["nap"]),
    "sleep_stress": lambda n: n["stress"],
    "sleep_hr": lambda n: n["hr"],
    "sleep_respiration": lambda n: n["resp"],
    "sleep_spo2": lambda n: n["spo2"],
    "skin_temp_change_c": lambda n: n["skin"],
}
# metric -> (record of garmin_sleep, path in it)
NIGHT_RECORDS = {
    "hrv": ("hrv", ("hrvSummary", "lastNightAvg")),
    "body_battery_wake": ("day", ("bodyBatteryAtWakeTime",)),
    "body_battery_charged": ("day", ("bodyBatteryDuringSleep",)),
}
NIGHTLY = (*NIGHT, *NIGHT_RECORDS)
DAILY = {"steps": "steps", "floors": "floors", "daily_ascent_m": "ascent_m", "stress": "stress"}
BODY = {
    "weight_kg": "weight",
    "body_fat_pct": "fat_pct",
    "body_water_pct": "water_pct",
    "muscle_mass_kg": "muscle_kg",
    "bone_mass_kg": "bone_kg",
    "bmi": "bmi",
}
ACTIVITY = {
    "activities": "COUNT(*)",
    "training_time_h": "SUM(time_s) / 3600.0",
    "distance_km": "TOTAL(distance_m) / 1000.0",
    "run_distance_km": "TOTAL(CASE WHEN category = 'run' THEN distance_m END) / 1000.0",
    "ride_distance_km": "TOTAL(CASE WHEN category = 'ride' THEN distance_m END) / 1000.0",
    "activity_ascent_m": "TOTAL(ascent_m)",
    "longest_activity_min": "MAX(time_s) / 60.0",
    "training_load": "SUM(load)",
}
MODEL = {"fitness_ctl": "ctl", "fatigue_atl": "atl", "form_tsb": "tsb"}
PERFORMANCE = {
    # (category, extra condition, value, weight)
    "run_efficiency": ("run", "avg_hr > 0", "distance_m / time_s * 60 / avg_hr", "time_s"),
    "run_pace_s_km": ("run", "1", "time_s / distance_m * 1000", "distance_m"),
    "ride_efficiency": ("ride", "avg_hr > 0 AND avg_power > 0", "1.0 * avg_power / avg_hr",
                        "time_s"),
    "ride_speed_kmh": ("ride", "NOT indoor", "distance_m / time_s * 3.6", "time_s"),
}  # fmt: skip
PERFORMANCE_MIN_S = 20 * 60


def group_of(key: str) -> str:
    """The data group (access.GROUPS) a metric belongs to."""
    if key in NIGHTLY:
        return "sleep"
    training = (*ACTIVITY, *MODEL, *PERFORMANCE, "vo2max_run", "vo2max_ride")
    if key in training or (key in garminext.METRICS and key not in garminext.RECOVERY):
        return "activities"
    return "fitness"


def shared(ctx: Ctx, pid: str, keys) -> list[str]:
    """The metrics among `keys` the person shares (for defaults and overviews)."""
    return [k for k in keys if ctx.has(pid, group_of(k))]


def one(key: str) -> Metric:
    """The metric of a name; raises for unknown and not yet imported ones."""
    if not split([key])[0]:
        raise ToolError(f"{key}: {UNAVAILABLE[key]}")
    return METRICS[key]


def split(keys: list[str]) -> tuple[list[str], dict[str, str]]:
    """(known metrics, {asked but unavailable: why}); raises for unknown names."""
    known, missing = [], {}
    for k in dict.fromkeys(keys):
        if k in METRICS:
            known.append(k)
        elif k in UNAVAILABLE:
            missing[k] = UNAVAILABLE[k]
        else:
            raise ToolError(f"unknown metric '{k}'; metrics: {', '.join(METRICS)}")
    return known, missing


def _value(summary: dict, path: tuple):
    v = summary
    for k in path:
        v = v.get(k) if isinstance(v, dict) else None
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 else None


def load(
    ctx: Ctx, pid: str, keys: list[str], start: date, end: date, performance: dict | None = None
) -> dict[str, dict[str, tuple[float, str]]]:
    """{metric: {day: (value, source)}} for the days start ... end. `performance`: narrows the
    activities behind the performance metrics (hr_min, hr_max, training_type)."""
    for k in keys:
        ctx.need(pid, group_of(k))
    a, b = start.isoformat(), end.isoformat()
    c = ctx.conn
    out: dict[str, dict] = {k: {} for k in keys}
    if any(k in GARMIN or k in DAILY or k == "intensity_minutes" for k in keys):
        summaries = {
            r["day"]: json.loads(r["summary"])
            for r in c.execute(
                "SELECT day, summary FROM garmin_days WHERE person_id = ? AND day BETWEEN ? AND ?",
                (pid, a, b),
            )
        }
        merged = analysis.daily_values(c, pid, a, b) if any(k in DAILY for k in keys) else {}
        for k in keys:
            if k in DAILY:
                field = DAILY[k]
                for d, v in merged.items():
                    if v[field] is None:
                        continue
                    own = analysis.garmin_day_values(summaries.get(d, {}))[field]
                    source = "garmin_connect" if own is not None else "watch_monitoring"
                    out[k][d] = (v[field], source)
            elif k in GARMIN:
                path, positive = GARMIN[k]
                for d, s in summaries.items():
                    v = _value(s, path)
                    if v is not None and (v > 0 or not positive):
                        out[k][d] = (v, "garmin_connect")
            elif k == "intensity_minutes":
                for d, s in summaries.items():
                    mod = _value(s, ("intensityMinutes", "moderate"))
                    vig = _value(s, ("intensityMinutes", "vigorous"))
                    if mod is not None or vig is not None:
                        out[k][d] = ((mod or 0) + 2 * (vig or 0), "garmin_connect")
    if extra := [k for k in keys if k in garminext.METRICS]:
        garminext.load(c, pid, extra, a, b, out)
    wanted = [k for k in keys if k in NIGHT]
    if wanted:
        for night in nights.nights(c, pid, a, b):
            for k in wanted:
                v = NIGHT[k](night)
                if v is not None:
                    out[k][night["day"]] = (v, "garmin_connect")
    for kind in dict.fromkeys(NIGHT_RECORDS[k][0] for k in keys if k in NIGHT_RECORDS):
        for d, item in nights.records(c, pid, kind, a, b):
            for k in keys:
                if k in NIGHT_RECORDS and NIGHT_RECORDS[k][0] == kind:
                    v = _value(item, NIGHT_RECORDS[k][1])
                    if v is not None:
                        out[k][d] = (v, "garmin_connect")
    body = [k for k in keys if k in BODY]
    if body:
        from_files = {
            r[0]
            for r in c.execute(
                "SELECT substr(b.ts, 1, 16) FROM body_parts b JOIN files f ON f.id = b.file_id"
                " WHERE f.person_id = ?",
                (pid,),
            )
        }
        for row in wellbeing.body_rows(c, pid, a, b):  # oldest first: the day's last wins
            source = "scale_file" if row["ts"][:16] in from_files else "garmin_connect"
            for k in body:
                if row[BODY[k]] is not None:
                    out[k][row["day"]] = (row[BODY[k]], source)
    wanted = [k for k in keys if k in ACTIVITY]
    if wanted:
        first = c.execute(
            f"SELECT MIN({DAY}) FROM activities WHERE person_id = ?", (pid,)
        ).fetchone()[0]
        if first:
            columns = ", ".join(f"{ACTIVITY[k]} AS {k}" for k in wanted)
            found = {
                r["day"]: r
                for r in c.execute(
                    f"SELECT {DAY} AS day, {columns} FROM activities WHERE person_id = ?"
                    f" AND NOT excluded AND {DAY} BETWEEN ? AND ? GROUP BY day",
                    (pid, a, b),
                )
            }
            # from the first activity to today a day without one counts as zero
            lo, hi = max(start, date.fromisoformat(first)), min(end, ctx.today)
            for d in days_of(lo, hi):
                for k in wanted:
                    if d in found:
                        if found[d][k] is not None:
                            out[k][d] = (found[d][k], "activities")
                    elif k != "longest_activity_min":
                        out[k][d] = (0, "no activity recorded")
    wanted = [k for k in keys if k in MODEL]
    if wanted:
        series = analysis.fitness_series(analysis.daily_loads(c, pid), until=min(end, ctx.today))
        for point in series:
            if a <= point["date"] <= min(b, ctx.today.isoformat()):
                for k in wanted:
                    out[k][point["date"]] = (point[MODEL[k]], "fitness_model")
    for k in keys:
        if k in ("vo2max_run", "vo2max_ride"):
            for r in c.execute(
                f"""SELECT {DAY} AS day, json_extract(fit_metrics, '$.vo2max') AS v
                    FROM activities WHERE person_id = ? AND category = ?
                    AND json_extract(fit_metrics, '$.vo2max') IS NOT NULL
                    AND {DAY} BETWEEN ? AND ? ORDER BY start_time_utc""",
                (pid, k.rsplit("_", 1)[1], a, b),
            ):
                out[k][r["day"]] = (r["v"], "activity_file")
        elif k in PERFORMANCE:
            category, extra, value, weight = PERFORMANCE[k]
            parts = [extra]
            params: list = [pid, category, PERFORMANCE_MIN_S, a, b]
            f = performance or {}
            for name, op in (("hr_min", ">="), ("hr_max", "<=")):
                if f.get(name) is not None:
                    parts.append(f"avg_hr {op} ?")
                    params.append(f[name])
            if f.get("training_type"):
                parts.append(
                    f"COALESCE(workout_override, workout) IN ({marks(f['training_type'])})"
                )
                params += f["training_type"]
            for r in c.execute(
                f"""SELECT {DAY} AS day, SUM(({value}) * {weight}) / SUM({weight}) AS v
                    FROM activities WHERE person_id = ? AND category = ? AND NOT excluded
                    AND time_s >= ? AND distance_m > 0 AND {DAY} BETWEEN ? AND ?
                    AND {" AND ".join(parts)} GROUP BY day""",
                params,
            ):
                if r["v"] is not None:
                    out[k][r["day"]] = (r["v"], "activities")
    return out


def buckets(
    metric: Metric, values: dict[str, tuple], start: date, end: date, bucket: str
) -> list[list]:
    """[[bucket, value, days with a value, days of the bucket in the period]], oldest first;
    buckets without any value are left out."""
    days: dict[str, int] = {}
    found: dict[str, list] = {}
    for d in days_of(start, end):
        key = bucket_of(d, bucket)
        days[key] = days.get(key, 0) + 1
        if d in values:
            found.setdefault(key, []).append(values[d][0])
    out = []
    for key, v in found.items():
        if metric.agg == "sum":
            total = sum(v)
        else:
            total = v[-1] if metric.agg == "last" else sum(v) / len(v)
        out.append([key, rounded(total, metric.digits), len(v), days[key]])
    return out


def trend(points: list[tuple[int, float]]) -> dict | None:
    """Least squares slope per week of (day number, value); None with too little data (under
    8 values or a span under 14 days)."""
    if len(points) < 8 or points[-1][0] - points[0][0] < 13:
        return None
    n = len(points)
    mx = sum(x for x, _ in points) / n
    my = sum(y for _, y in points) / n
    sxx = sum((x - mx) ** 2 for x, _ in points)
    slope = sum((x - mx) * (y - my) for x, y in points) / sxx
    quarter = max(1, n // 4)
    return {
        "change_per_week": rounded(slope * 7, 4),
        "first_quarter_mean": rounded(sum(y for _, y in points[:quarter]) / quarter, 3),
        "last_quarter_mean": rounded(sum(y for _, y in points[-quarter:]) / quarter, 3),
        "observations": n,
    }


def gaps(values: dict, start: date, end: date, limit: int = 5) -> list[list]:
    """The longest runs of days without a value: [[from, to, days]]."""
    out = []
    first = None
    previous = None
    for d in days_of(start, end):
        if d in values:
            if first:
                out.append([first, previous])
                first = None
        else:
            first = first or d
        previous = d
    if first:
        out.append([first, previous])
    sized = [
        [a, b, (date.fromisoformat(b) - date.fromisoformat(a) + timedelta(days=1)).days]
        for a, b in out
    ]
    return sorted(sized, key=lambda g: (-g[2], g[0]))[:limit]


def sources(values: dict) -> dict:
    """{source: {days, first, last}}."""
    out: dict[str, dict] = {}
    for d in sorted(values):
        s = out.setdefault(values[d][1], {"days": 0, "first": d, "last": d})
        s["days"] += 1
        s["last"] = d
    return out


def units(keys: list[str]) -> dict:
    return {
        k: {"unit": METRICS[k].unit, "meaning": METRICS[k].description, "kind": METRICS[k].kind}
        for k in keys
    }
