"""Tools made of the optional Garmin Connect sign-in's data and the recovery numbers beside it:
get_recovery (readiness, HRV, Body Battery, stress), get_training_status (Garmin's status and
load) and get_fitness_markers (VO2 max, endurance score, FTP, lactate threshold, race
predictions)."""

from __future__ import annotations

from .. import garminweb, recovery
from . import garminext
from .common import (
    BUCKETS,
    CURSOR,
    PERIOD,
    PERSON,
    Ctx,
    ToolError,
    bucket_of,
    choice,
    cursor,
    day,
    integer,
    offset_of,
    period,
    person,
    rounded,
    span,
    text,
    tool,
)

SIGN_IN = (
    "Needs the optional Garmin Connect sign-in (Settings › Data sources); without it, or for "
    "days before it was fetched, values are null."
)


def _min(seconds):
    return None if seconds is None else rounded(seconds / 60, 0)


# column -> its value of a day of recovery.days
RECOVERY_COLUMNS = {
    "day": lambda r: r["day"],
    "readiness": lambda r: r["ready"],
    "readiness_level": lambda r: r["ready_level"] and r["ready_level"].lower(),
    "recovery_h": lambda r: r["recovery_h"],
    "hrv_ms": lambda r: r["hrv"],
    "hrv_7d_ms": lambda r: r["hrv_week"],
    "hrv_status": lambda r: r["hrv_status"] and r["hrv_status"].lower(),
    "hrv_balanced_low": lambda r: r["hrv_from"],
    "hrv_balanced_high": lambda r: r["hrv_to"],
    "resting_hr": lambda r: r["resting_hr"],
    "body_battery_low": lambda r: r["bb_low"],
    "body_battery_high": lambda r: r["bb_high"],
    "body_battery_charged": lambda r: r["bb_charged"],
    "body_battery_drained": lambda r: r["bb_drained"],
    "stress_avg": lambda r: r["stress"],
    "stress_max": lambda r: r["stress_max"],
    "rest_min": lambda r: _min(r["rest_s"]),
    "low_stress_min": lambda r: _min(r["low_s"]),
    "medium_stress_min": lambda r: _min(r["medium_s"]),
    "high_stress_min": lambda r: _min(r["high_s"]),
}


def _clock(seconds: int) -> str:
    minutes = round(seconds / 60) % 1440
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


# HRV is measured in the night: it goes with the sleep data
HRV_COLUMNS = ("hrv_ms", "hrv_7d_ms", "hrv_status", "hrv_balanced_low", "hrv_balanced_high")


def _columns(ctx: Ctx, pid: str) -> dict:
    sleeps = ctx.has(pid, "sleep")
    return {k: v for k, v in RECOVERY_COLUMNS.items() if sleeps or k not in HRV_COLUMNS}


def _recovery_day(ctx: Ctx, pid: str, wanted: str) -> dict:
    found = recovery.days(ctx.conn, pid, wanted, wanted)
    if not found:
        raise ToolError(f"no recovery data of {wanted} (list the days with from / to / last)")
    row = found[0]
    hours = recovery.hours(ctx.conn, pid, wanted, wanted).get(wanted) or {}
    quarters = garminweb.steps_quarters(ctx.conn, pid, wanted, wanted)
    return {
        "person_id": pid,
        "day": wanted,
        "values": {name: value(row) for name, value in _columns(ctx, pid).items()},
        "readiness_parts_pct": row["ready_parts"]
        and {
            k: v
            for k, v in row["ready_parts"].items()
            if ctx.has(pid, "sleep") or not ("hrv" in k.lower() or "sleep" in k.lower())
        },
        "by_hour": {
            "note": "Average of each local hour, 24 values from 00:00; null = no reading.",
            "heart_rate_bpm": hours.get("hr"),
            "body_battery": hours.get("bb"),
            "stress": hours.get("st"),
        },
        "steps_by_quarter": quarters
        and {
            "note": "Steps in each quarter of an hour, 96 values from 00:00.",
            "quarters": [rounded(v, 0) for v in quarters["quarters"]],
        },
        "activities": [
            {
                "id": a["id"],
                "type": a["type"],
                "name": a["name"],
                "from": _clock(a["start"]),
                "to": _clock(a["end"]),
                "distance_m": a["distance_m"],
                "time_s": a["time_s"],
                "load": a["load"],
            }
            for a in (
                recovery.activities(ctx.conn, pid, wanted, wanted)
                if ctx.has(pid, "activities")
                else []
            )
        ],  # fmt: skip
        "notes": [
            "Readiness and its parts need the Garmin Connect sign-in. The hourly values are "
            "Garmin Connect's (stress: of the sign-in), which keeps them only for the last "
            "months; older days have them when the watch's files were imported.",
            "HRV, resting heart rate and Body Battery belong to the day of waking up.",
        ],
    }


@tool(
    "get_recovery",
    "How recovered the body is, day by day: training readiness (score, level, recovery time), "
    "HRV against its baseline, resting heart rate, Body Battery (range, charged, drained) and "
    "stress (average, maximum, minutes in rest and in low, medium, high stress). day= gives "
    "one day in detail: the parts of readiness, the hour by hour heart rate, Body Battery and "
    "stress, steps by quarter of an hour and the day's activities. Readiness and the hourly "
    "stress need the Garmin Connect sign-in. Same data as Stress & recovery in the app.",
    {
        "person_id": PERSON,
        **PERIOD,
        "day": text("One day in detail, YYYY-MM-DD."),
        "limit": integer("Days per page (default 62).", 1, 366),
        "cursor": CURSOR,
    },
    group="fitness",
)
def get_recovery(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    if args.get("day"):
        return _recovery_day(ctx, pid, day(args["day"], "day").isoformat())
    start, end = period(ctx, pid, args, "4w")
    found = recovery.days(ctx.conn, pid, start.isoformat(), end.isoformat())
    at, limit = offset_of(args), args.get("limit") or 62
    columns = _columns(ctx, pid)
    return {
        "person_id": pid,
        "period": span(start, end),
        "days_with_data": len(found),
        "readiness_days": sum(r["ready"] is not None for r in found),
        "columns": list(columns),
        "rows": [[value(r) for value in columns.values()] for r in found[at : at + limit]],
        "next_cursor": cursor(at + limit, len(found)),
        "notes": [SIGN_IN, "Values are Garmin's estimates; a day without a row has no data."],
    }


# ---- Garmin's training status -----------------------------------------------------------------

STATUS_COLUMNS = {
    "day": None,
    "status": "status",
    "status_since": "status_since",
    "acute_load": "acute_load",
    "chronic_load": "chronic_load",
    "chronic_range_low": ("chronic_load_range", 0),
    "chronic_range_high": ("chronic_load_range", 1),
    "load_ratio": "load_ratio",
    "load_ratio_status": "load_ratio_status",
    "aerobic_low_load": "load_aerobic_low",
    "aerobic_high_load": "load_aerobic_high",
    "anaerobic_load": "load_anaerobic",
    "balance": "balance_phrase",
}


def _pick(found: dict, spec):
    if isinstance(spec, tuple):
        return found[spec[0]][spec[1]]
    return found[spec]


@tool(
    "get_training_status",
    "Garmin's own reading of the training: the status (productive, maintaining, peaking, "
    "recovery, unproductive, detraining, strained, overreaching), since when, acute (7 days) and "
    "chronic (4 weeks) training load with the ratio between them and the chronic range, and the "
    "balance of the last 4 weeks between low aerobic, high aerobic and anaerobic load with its "
    "target ranges. One row per day Garmin was asked (a snapshot of that day), so the history "
    "starts when the sign-in was first fetched. " + SIGN_IN,
    {
        "person_id": PERSON,
        **PERIOD,
        "limit": integer("Days per page (default 62).", 1, 366),
        "cursor": CURSOR,
    },
    group="activities",
)
def get_training_status(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "8w")
    rows, latest = [], None
    for d, answer in garminweb.records(
        ctx.conn, pid, "training_status", start.isoformat(), end.isoformat()
    ):
        found = garminext.training_status(answer)
        latest = (d, found)
        rows.append([d if spec is None else _pick(found, spec) for spec in STATUS_COLUMNS.values()])
    at, limit = offset_of(args), args.get("limit") or 62
    return {
        "person_id": pid,
        "period": span(start, end),
        "days_with_data": len(rows),
        "columns": list(STATUS_COLUMNS),
        "rows": rows[at : at + limit],
        "next_cursor": cursor(at + limit, len(rows)),
        "latest": latest
        and {
            "day": latest[0],
            "status_phrase": latest[1]["status_phrase"],
            "status_sport": latest[1]["status_sport"],
            "training_paused": latest[1]["paused"],
            "balance_target_ranges": {
                name: latest[1][f"load_{name}_target"]
                for name in ("aerobic_low", "aerobic_high", "anaerobic")
            },
        },
        "notes": [
            "Loads are Garmin's (a different scale from get_training_summary). A load ratio "
            "around 0.8-1.5 is Garmin's optimal range; the chronic range is the load the "
            "status treats as balanced.",
            "Values are Garmin's estimates.",
        ],
    }


# ---- fitness markers --------------------------------------------------------------------------


def _series(found: dict, bucket: str, digits: int) -> list:
    """[bucket's last day, value] per bucket of {day: value}, oldest first."""
    last: dict[str, tuple] = {}
    for d in sorted(found):
        last[bucket_of(d, bucket)] = (d, found[d])
    return [[d, rounded(v, digits)] for d, v in last.values()]


def _table(columns: list, by_day: dict[str, list], bucket: str, digits=0) -> dict:
    """{columns, rows}: the last row of each bucket of {day: [values]}."""
    last: dict[str, list] = {}
    for d in sorted(by_day):
        last[bucket_of(d, bucket)] = [d, *(rounded(v, digits) for v in by_day[d])]
    return {"columns": ["day", *columns], "rows": list(last.values())}


@tool(
    "get_fitness_markers",
    "Garmin's numbers on fitness over time: VO2 max (running, cycling), endurance score with "
    "its level, cycling FTP, lactate threshold (speed and heart rate) and race predictions "
    "(5K, 10K, half marathon, marathon). Each series gives the last value of every bucket, "
    "oldest first; a value stands until the next one. All are Garmin's estimates. " + SIGN_IN,
    {
        "person_id": PERSON,
        **PERIOD,
        "bucket": choice(BUCKETS[:3], "One value per day, week (default) or month."),
    },
    group="activities",
)
def get_fitness_markers(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "1y")
    a, b = start.isoformat(), end.isoformat()
    bucket = args.get("bucket") or "week"
    c = ctx.conn
    vo2: dict[str, list] = {}
    for d, answer in garminweb.records(c, pid, "training_status", a, b):
        found = garminext.training_status(answer)
        if found["vo2max_run"] is not None or found["vo2max_ride"] is not None:
            vo2[d] = [found["vo2max_run"], found["vo2max_ride"]]
    scores, latest = {}, None
    for d, answer in garminweb.records(c, pid, "endurance", a, b):
        found = garminext.endurance(answer)
        if found["score"] is not None:
            scores[d], latest = found["score"], (d, found)
    kept = garminweb.thresholds(c, pid)

    def within(values: dict) -> dict:
        return {d: v for d, v in values.items() if a <= d <= b}

    races = {
        d: [v.get(name) for name in garminext.RACES.values()]
        for d, v in within(kept["race"]).items()
    }
    return {
        "person_id": pid,
        "period": span(start, end),
        "bucket": bucket,
        "vo2max": _table(["running", "cycling"], vo2, bucket, 1) | {"unit": "ml/kg/min"},
        "endurance_score": {
            "series": _series(scores, bucket, 0),
            "latest": latest and {"day": latest[0], **latest[1]},
            "note": "Levels from Garmin's limits; contributors are Garmin's own group and "
            "activity type ids, with their share of the score in percent.",
        },
        "ftp_w": _series(within(kept["ftp"]), bucket, 0),
        "lactate_threshold": _table(
            ["speed_ms", "pace_s_km", "heart_rate_bpm"],
            {
                d: [
                    kept["lactate_speed"].get(d),
                    1000 / kept["lactate_speed"][d] if kept["lactate_speed"].get(d) else None,
                    kept["lactate_hr"].get(d),
                ]
                for d in sorted(
                    set(within(kept["lactate_speed"])) | set(within(kept["lactate_hr"]))
                )
            },
            bucket,
            2,
        ),
        "race_predictions_s": _table(["5k", "10k", "half_marathon", "marathon"], races, bucket),
        "notes": [
            SIGN_IN,
            "Garmin's FTP, lactate threshold and race predictions are estimates from the "
            "person's own activities; VO2 max here is the figure in Garmin's training status, "
            "not the per-activity value of the metric vo2max_run.",
        ],
    }
