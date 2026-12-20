"""get_sleep: the nights of a person as the Sleep pages show them, and one night in detail."""

from __future__ import annotations

from .. import nights
from .common import (
    CURSOR,
    PERIOD,
    PERSON,
    Ctx,
    ToolError,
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

NIGHT_RULE = (
    "A night belongs to the day of waking up: the night after a day is the row of the next day. "
    "Clock times are the watch's local time."
)
RATINGS = {1: "poor", 2: "fair", 3: "good", 4: "excellent"}
STAGES = {0: "deep", 1: "light", 2: "rem", 3: "awake"}

# column -> its value of a night (nights.night)
COLUMNS = {
    "day": lambda n: n["day"],
    "bedtime": lambda n: _clock(n["start"]),
    "wake_up": lambda n: _clock(n["end"]),
    "sleep_h": lambda n: _hours(n["sleep"]),
    "need_h": lambda n: _hours(n["need"]),
    "score": lambda n: n["score"],
    "rating": lambda n: _word(n["rating"]),
    "deep_h": lambda n: _hours(n["deep"]),
    "light_h": lambda n: _hours(n["light"]),
    "rem_h": lambda n: _hours(n["rem"]),
    "awake_h": lambda n: _hours(n["awake"]),
    "awakenings": lambda n: n["awakenings"],
    "stress": lambda n: n["stress"],
    "avg_hr": lambda n: n["hr"],
    "respiration": lambda n: n["resp"],
    "spo2": lambda n: n["spo2"],
    "breathing_disruption": lambda n: _word(n["disruption"]),
    "skin_temp_change_c": lambda n: n["skin"],
}


def _clock(seconds: int) -> str:
    """Seconds from a midnight (negative: the evening before) as HH:MM."""
    minutes = round(seconds / 60) % 1440
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _hours(seconds):
    return None if seconds is None else rounded(seconds / 3600, 2)


def _word(value: str | None) -> str | None:
    return value.lower() if value else None


def _part(key: str, part: dict) -> dict:
    """A part of the score: Garmin's rating, the measurement behind it and its ideal range."""
    value, lo, hi = part.get("value"), part.get("lo"), part.get("hi")
    unit = {"duration": "h", "awakenings": "count", "stress": "0-100"}.get(key)
    if key in ("deep", "light", "rem"):
        unit = "% of sleep"
    if key == "duration":
        value = _hours(value)
    return {
        "rating": RATINGS[part["level"]],
        **({"measured": value, "unit": unit} if value is not None and unit else {}),
        **({"ideal": [lo, hi]} if lo is not None and hi is not None else {}),
    }


def _detail(ctx: Ctx, pid: str, wanted: str) -> dict:
    found = nights.detail(ctx.conn, pid, wanted, neighbours=0)
    if found is None:
        raise ToolError(f"no night of {wanted} (list the nights with from / to / last)")
    hrv, battery = found["hrv"], found["battery"]
    return {
        "person_id": pid,
        "night_rule": NIGHT_RULE,
        "night": {name: value(found) for name, value in COLUMNS.items()},
        "nap_h": _hours(found["nap"]),
        "spo2_range": [found["spo2_low"], found["spo2_high"]],
        "respiration_range": [found["resp_low"], found["resp_high"]],
        "resting_hr": found["resting"],
        "score_parts": {key: _part(key, part) for key, part in found["parts"].items()},
        "hrv_ms": {
            "night": hrv["night"],
            "last_7_nights": hrv["week"],
            "status": _word(hrv["status"]),
            "balanced_range": [hrv["from"], hrv["to"]],
        },
        "body_battery": {"at_wake_up": battery["wake"], "charged_in_sleep": battery["gained"]},
        "restless_moments": None
        if found["restless"] is None
        else [
            _clock(found["start"] + share * (found["end"] - found["start"]))
            for share, _ in found["restless"]
        ],
        "stage_columns": ["from", "to", "stage"],
        "stages": [
            [_clock(a), _clock(b), STAGES[level]] for a, b, level in found["curves"]["stages"]
        ],
        "curve_columns": ["time", "value"],
        "curves": {
            name: [[_clock(t), v] for t, v in found["curves"][key]]
            for name, key in (
                ("heart_rate_bpm", "hr"),
                ("hrv_ms", "hrv"),
                ("body_battery", "battery"),
                ("respiration_brpm", "resp"),
                ("stress", "stress"),
                ("spo2_pct", "spo2"),
            )
        },
        "previous_night": found["prev"],
        "next_night": found["next"],
        "notes": [
            "Score and ratings are Garmin's. The stage timeline, the respiration, stress and "
            "SpO2 curves, the restless moments and the skin temperature change need the "
            "optional Garmin Connect sign-in (Settings › Data sources); otherwise they are "
            "empty or null.",
            "Garmin keeps the curves only for the last months: older nights have them when the "
            "watch's files were imported, else empty curves.",
        ],
    }


@tool(
    "get_sleep",
    "Sleep from Garmin Connect. A period gives one row per night (bedtime, wake-up, sleep and "
    "its stages, need, score, awakenings, stress, heart rate, respiration, SpO2, "
    "skin temperature change); day= gives "
    "one night in detail: the parts of the score, HRV against its baseline, Body Battery and "
    "the sleep stages in time and the heart rate, HRV, Body Battery, respiration and stress "
    "curves (stages, respiration, stress, "
    "SpO2 curve, restless moments and skin temperature need the Garmin Connect sign-in). "
    "For trends use "
    "get_health_trends.",
    {
        "person_id": PERSON,
        **PERIOD,
        "day": text("One night in detail: the day of waking up, YYYY-MM-DD."),
        "limit": integer("Nights per page (default 62).", 1, 366),
        "cursor": CURSOR,
    },
    group="sleep",
)
def get_sleep(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    if args.get("day"):
        return _detail(ctx, pid, day(args["day"], "day").isoformat())
    start, end = period(ctx, pid, args, "4w")
    found = nights.nights(ctx.conn, pid, start.isoformat(), end.isoformat())
    at, limit = offset_of(args), args.get("limit") or 62
    return {
        "person_id": pid,
        "period": span(start, end),
        "night_rule": NIGHT_RULE,
        "nights": len(found),
        "columns": list(COLUMNS),
        "rows": [[value(n) for value in COLUMNS.values()] for n in found[at : at + limit]],
        "next_cursor": cursor(at + limit, len(found)),
    }
