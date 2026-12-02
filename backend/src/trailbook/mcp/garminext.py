"""What the optional Garmin Connect sign-in (garminweb.py) keeps, read for the assistant: the
daily metrics made of it, and the readers of Garmin's own training status, endurance score,
FTP, lactate threshold and race predictions. A day without a record is a missing measurement."""

from __future__ import annotations

import sqlite3

from .. import garminweb, recovery

# key -> (unit, meaning, kind, how a bucket is made of days, digits)
METRICS: dict[str, tuple] = {
    "training_readiness": (
        "0-100",
        "Garmin's training readiness of the morning",
        "estimate",
        "mean",
        0,
    ),
    "recovery_h": ("h", "Recovery time Garmin shows at the end of the day", "estimate", "mean", 1),
    "stress_rest_min": ("min/day", "Time in rest (stress)", "measured", "mean", 0),
    "stress_low_min": ("min/day", "Time in low stress", "measured", "mean", 0),
    "stress_medium_min": ("min/day", "Time in medium stress", "measured", "mean", 0),
    "stress_high_min": ("min/day", "Time in high stress", "measured", "mean", 0),
    "stress_max": ("0-100", "Highest stress level of the day", "measured", "mean", 0),
    "garmin_vo2max_run": (
        "ml/kg/min",
        "VO2 max in Garmin's training status (running)",
        "estimate",
        "last",
        1,
    ),
    "garmin_vo2max_ride": (
        "ml/kg/min",
        "VO2 max in Garmin's training status (cycling)",
        "estimate",
        "last",
        1,
    ),
    "acute_load": ("load", "Garmin's acute training load (7 days)", "estimate", "last", 0),
    "chronic_load": ("load", "Garmin's chronic training load (4 weeks)", "estimate", "last", 0),
    "load_ratio": ("ratio", "Acute to chronic load ratio (Garmin)", "estimate", "last", 2),
    "load_aerobic_low": ("load", "Load of the last 4 weeks: low aerobic", "estimate", "last", 0),
    "load_aerobic_high": ("load", "Load of the last 4 weeks: high aerobic", "estimate", "last", 0),
    "load_anaerobic": ("load", "Load of the last 4 weeks: anaerobic", "estimate", "last", 0),
    "endurance_score": ("points", "Garmin's endurance score", "estimate", "last", 0),
    "ftp_w": ("W", "Cycling functional threshold power (Garmin)", "estimate", "last", 0),
    "lt_speed_ms": ("m/s", "Lactate threshold speed (Garmin)", "estimate", "last", 2),
    "lt_hr": ("bpm", "Lactate threshold heart rate (Garmin)", "estimate", "last", 0),
    "race_5k_s": ("s", "Garmin's predicted 5K time", "estimate", "last", 0),
    "race_10k_s": ("s", "Garmin's predicted 10K time", "estimate", "last", 0),
    "race_half_s": ("s", "Garmin's predicted half marathon time", "estimate", "last", 0),
    "race_marathon_s": ("s", "Garmin's predicted marathon time", "estimate", "last", 0),
}
KEYS = tuple(METRICS)
RECOVERY = {
    "training_readiness": "ready", "recovery_h": "recovery_h", "stress_max": "stress_max",
    "stress_rest_min": "rest_s", "stress_low_min": "low_s",
    "stress_medium_min": "medium_s", "stress_high_min": "high_s",
}  # fmt: skip
RACES = {
    "race_5k_s": "time5K", "race_10k_s": "time10K", "race_half_s": "timeHalfMarathon",
    "race_marathon_s": "timeMarathon",
}  # fmt: skip
STATUS_KEYS = {
    "garmin_vo2max_run", "garmin_vo2max_ride", "acute_load", "chronic_load", "load_ratio",
    "load_aerobic_low", "load_aerobic_high", "load_anaerobic",
}  # fmt: skip
LEVELS = ("recreational", "intermediate", "trained", "well_trained", "expert", "superior", "elite")
TYPES = ("mostRecentVO2Max", "mostRecentTrainingLoadBalance", "mostRecentTrainingStatus")


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _device(table, key: str) -> dict:
    """The primary training device's entry of a table Garmin keeps per device."""
    items = [x for x in (table or {}).get(key, {}).values() if isinstance(x, dict)]
    return next((x for x in items if x.get("primaryTrainingDevice")), items[0] if items else {})


def training_status(answer: dict) -> dict:
    """A training status answer in plain names: VO2 max (running, cycling), the status with its
    phrase, acute and chronic load and their ratio, the load balance of the last 4 weeks."""
    vo2 = answer.get("mostRecentVO2Max") or {}
    status = _device(answer.get("mostRecentTrainingStatus"), "latestTrainingStatusData")
    balance = _device(
        answer.get("mostRecentTrainingLoadBalance"), "metricsTrainingLoadBalanceDTOMap"
    )
    load = status.get("acuteTrainingLoadDTO") or {}
    phrase = status.get("trainingStatusFeedbackPhrase")
    out = {
        "vo2max_run": _num((vo2.get("generic") or {}).get("vo2MaxPreciseValue")),
        "vo2max_ride": _num((vo2.get("cycling") or {}).get("vo2MaxPreciseValue")),
        "status": phrase.rsplit("_", 1)[0].lower() if isinstance(phrase, str) else None,
        "status_phrase": phrase,
        "status_since": status.get("sinceDate"),
        "status_sport": status.get("sport"),
        "paused": status.get("trainingPaused"),
        "acute_load": _num(load.get("dailyTrainingLoadAcute")),
        "chronic_load": _num(load.get("dailyTrainingLoadChronic")),
        "chronic_load_range": [_num(load.get("minTrainingLoadChronic")),
                               _num(load.get("maxTrainingLoadChronic"))],
        "load_ratio": _num(load.get("dailyAcuteChronicWorkloadRatio")),
        "load_ratio_status": (load.get("acwrStatus") or "").lower() or None,
        "balance_phrase": (balance.get("trainingBalanceFeedbackPhrase") or "").lower() or None,
    }  # fmt: skip
    for key, name in (
        ("aerobic_low", "AerobicLow"),
        ("aerobic_high", "AerobicHigh"),
        ("anaerobic", "Anaerobic"),
    ):
        out[f"load_{key}"] = _num(balance.get(f"monthlyLoad{name}"))
        out[f"load_{key}_target"] = [
            _num(balance.get(f"monthlyLoad{name}TargetMin")),
            _num(balance.get(f"monthlyLoad{name}TargetMax")),
        ]
    return out


def endurance(answer: dict) -> dict:
    """An endurance score answer: the score, its level (from Garmin's limits) and its parts."""
    score = _num(answer.get("overallScore"))
    limits = [answer.get(f"classificationLowerLimit{n}") for n in (
        "Intermediate", "Trained", "WellTrained", "Expert", "Superior", "Elite")]  # fmt: skip
    level = None
    if score is not None and all(_num(v) is not None for v in limits):
        level = LEVELS[sum(score >= v for v in limits)]
    return {
        "score": score,
        "level": level,
        "level_limits": dict(zip(LEVELS[1:], limits, strict=True)) if level else None,
        "gauge": [_num(answer.get("gaugeLowerLimit")), _num(answer.get("gaugeUpperLimit"))],
        "contributors": [
            {"group": c.get("group"), "activity_type_id": c.get("activityTypeId"),
             "share_pct": _num(c.get("contribution"))}
            for c in answer.get("contributors") or [] if isinstance(c, dict)
        ],
    }  # fmt: skip


def load(c: sqlite3.Connection, pid: str, keys: list[str], a: str, b: str, out: dict) -> None:
    """Fills out[metric][day] = (value, source) for the extra metrics among `keys`."""
    source = "garmin_connect_extended"
    wanted = set(keys)
    if wanted & RECOVERY.keys():
        for row in recovery.days(c, pid, a, b):
            for key, field in RECOVERY.items():
                v = row.get(field)
                if key in wanted and v is not None:
                    out[key][row["day"]] = (v / 60 if field.endswith("_s") else v, source)
    if wanted & STATUS_KEYS:
        for day, answer in garminweb.records(c, pid, "training_status", a, b):
            found = training_status(answer)
            for key, field in (
                ("garmin_vo2max_run", "vo2max_run"), ("garmin_vo2max_ride", "vo2max_ride"),
                ("acute_load", "acute_load"), ("chronic_load", "chronic_load"),
                ("load_ratio", "load_ratio"), ("load_aerobic_low", "load_aerobic_low"),
                ("load_aerobic_high", "load_aerobic_high"), ("load_anaerobic", "load_anaerobic"),
            ):  # fmt: skip
                if key in wanted and found[field] is not None:
                    out[key][day] = (found[field], source)
    if "endurance_score" in wanted:
        for day, answer in garminweb.records(c, pid, "endurance", a, b):
            if (score := endurance(answer)["score"]) is not None:
                out["endurance_score"][day] = (score, source)
    if wanted & {"ftp_w", "lt_speed_ms", "lt_hr", *RACES}:
        kept = garminweb.thresholds(c, pid)
        for key, kind in (
            ("ftp_w", "ftp"), ("lt_speed_ms", "lactate_speed"), ("lt_hr", "lactate_hr")
        ):  # fmt: skip
            if key in wanted:
                for day, v in kept[kind].items():
                    if a <= day <= b:
                        out[key][day] = (v, source)
        for key, name in RACES.items():
            if key in wanted:
                for day, v in kept["race"].items():
                    if a <= day <= b and _num(v.get(name)):
                        out[key][day] = (v[name], source)
