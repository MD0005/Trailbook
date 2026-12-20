"""Wellness values of the FIT files Trailbook does not import as activities.

A Garmin export (or the watch itself) holds them for the months before Garmin Connect's data
starts: the nights (sleep stages and the sleep assessment, naps), the overnight HRV and its
status, the night's skin temperature, sleep disruptions, VO2 max, and in monitoring files the
day's heart rate, respiration, SpO2, stress, Body Battery and resting heart rate. `parse`
turns a file into rows (local day, kind, data) for the `fit_wellness` table (minute series
packed: `pack`); they sit beside Garmin Connect's data and never replace it. Times in
the data are Unix seconds (UTC); a night belongs to the day of waking. Field meanings:
docs/GARMIN-DATA.md.
"""

from __future__ import annotations

from datetime import UTC, datetime
from itertools import accumulate

from garmin_fit_sdk import Decoder, Stream

FIT_EPOCH_S = 631065600  # 1989-12-31T00:00:00Z in Unix seconds

# FIT file types read here (fitfile.FILE_TYPE_NAMES)
TYPE_METRICS, TYPE_SLEEP, TYPE_HRV, TYPE_SKIN, TYPE_SNAPSHOT = 44, 49, 68, 73, 79
TYPES_MONITORING = (15, 32)
TYPES = (TYPE_METRICS, TYPE_SLEEP, TYPE_HRV, TYPE_SKIN, TYPE_SNAPSHOT, *TYPES_MONITORING)

KINDS = ("sleep", "nap", "hrv", "skin", "disruption", "vo2max", "hr", "resp", "spo2", "rhr",
         "stress", "bb")  # fmt: skip

# Undocumented field of `stress_level`: the Body Battery. Checked against the timed values
# (highest, lowest, start and end of the sleep) of Garmin's own daily summaries, 2021 to 2026:
# the same number, at most 1 off.
BODY_BATTERY_FIELD = 3
BODY_BATTERY_STEP_S = 180  # it moves slowly: a reading every 3 min, as Garmin Connect gives it

SLEEP_EVENT = 74  # event_mesgs: the start and the end of the sleep
SCORES = {  # sleep_assessment field -> key
    "overall_sleep_score": "overall", "sleep_quality_score": "quality",
    "sleep_duration_score": "duration", "deep_sleep_score": "deep",
    "light_sleep_score": "light", "rem_sleep_score": "rem",
    "sleep_recovery_score": "recovery", "awake_time_score": "awake_time",
    "awakenings_count_score": "awakenings", "sleep_restlessness_score": "restlessness",
    "interruptions_score": "interruptions", "combined_awake_score": "combined_awake",
}  # fmt: skip
HRV_SUMMARY = {
    "last_night_average": "night_avg", "last_night_5_min_high": "night_high",
    "weekly_average": "weekly_avg", "baseline_low_upper": "low_upper",
    "baseline_balanced_lower": "balanced_lower", "baseline_balanced_upper": "balanced_upper",
    "status": "status",
}  # fmt: skip


def _unix(fit_ts) -> int | None:
    if isinstance(fit_ts, datetime):
        return int(fit_ts.timestamp())
    return int(fit_ts) + FIT_EPOCH_S if isinstance(fit_ts, (int, float)) else None


def _round(v, digits: int = 2):
    return round(float(v), digits) if isinstance(v, (int, float)) else v


def offset_of(messages: dict) -> int | None:
    """The local time offset the file was written with, in seconds (15-min steps): from
    timestamp_correlation, monitoring_info or the undocumented messages of a sleep file that
    pair a UTC time (253) with a local one."""
    pairs = []
    for m in messages.get("timestamp_correlation_mesgs") or []:
        pairs.append((m.get("timestamp"), m.get("local_timestamp")))
    for m in messages.get("monitoring_info_mesgs") or []:
        pairs.append((m.get("timestamp"), m.get("local_timestamp")))
    for m in messages.get(273) or []:
        pairs.append((m.get(253), m.get(2)))
    for m in messages.get(521) or []:
        pairs.append((m.get(253), m.get(0)))
    for utc, local in pairs:
        u = _unix(utc)
        if u is not None and isinstance(local, int):
            off = local + FIT_EPOCH_S - u
            if abs(off) <= 14 * 3600:
                return int(round(off / 900) * 900)
    return None


def device_of(messages: dict) -> str | None:
    fid = (messages.get("file_id_mesgs") or [{}])[0]
    name = fid.get("garmin_product") or fid.get("product")
    return str(name) if name is not None else None


def _decode(data: bytes) -> dict:
    messages, _errors = Decoder(Stream.from_byte_array(bytearray(data))).read(
        apply_scale_and_offset=True,
        convert_datetimes_to_dates=False,
        convert_types_to_strings=True,
        expand_sub_fields=True,
        expand_components=False,
        merge_heart_rates=False,
    )
    return messages


def parse(data: bytes, default_offset: int | None = None) -> list[tuple[str, str, dict]]:
    """Rows (local day, kind, data) of a wellness or monitoring FIT file; [] for any other.
    `default_offset`: the local offset to use when the file carries none."""
    messages = _decode(data)
    fid = (messages.get("file_id_mesgs") or [{}])[0]
    ftype = fid.get("type")
    if isinstance(ftype, str):  # the SDK names the types it knows
        ftype = {"monitoring_a": 15, "monitoring_b": 32}.get(ftype, ftype)
    off = offset_of(messages)
    off = off if off is not None else default_offset  # a sleep file carries none

    def day(t: int) -> str:
        return datetime.fromtimestamp(t + (off or 0), UTC).strftime("%Y-%m-%d")

    device = device_of(messages)
    parser = {
        TYPE_SLEEP: _sleep, TYPE_HRV: _hrv, TYPE_SKIN: _skin, TYPE_SNAPSHOT: _disruption,
        TYPE_METRICS: _vo2max, 15: _monitoring, 32: _monitoring,
    }.get(ftype)  # fmt: skip
    if parser is None:
        return []
    rows = parser(messages, day)
    for _d, _k, v in rows:
        if device:
            v["device"] = device
        if off is not None:
            v["offset"] = off
    return rows


# ---- the night ------------------------------------------------------------------------------


def _sleep(messages: dict, day) -> list:
    """The night: start, end, `stages` [[t, level]] (each level written at the end of its
    stretch, the first one starting at `start`), the sleep assessment's `scores`, awakenings,
    stress_avg; and the naps."""
    rows = []
    levels = [
        [_unix(m.get("timestamp")), m.get("sleep_level")]
        for m in messages.get("sleep_level_mesgs") or []
        if _unix(m.get("timestamp")) is not None and isinstance(m.get("sleep_level"), str)
    ]
    events = [m for m in messages.get("event_mesgs") or [] if m.get("event") == SLEEP_EVENT]
    start = next((_unix(m["timestamp"]) for m in events if m.get("event_type") == "start"), None)
    end = next((_unix(m["timestamp"]) for m in events if m.get("event_type") == "stop"), None)
    start = start or (levels[0][0] if levels else None)
    end = end or (levels[-1][0] if levels else None)
    if start and end and end > start:
        night: dict = {"start": start, "end": end, "stages": levels}
        a = (messages.get("sleep_assessment_mesgs") or [{}])[0]
        scores = {k: a[f] for f, k in SCORES.items() if isinstance(a.get(f), (int, float))}
        if scores:
            night["scores"] = scores
        if isinstance(a.get("awakenings_count"), int):
            night["awakenings"] = a["awakenings_count"]
        if isinstance(a.get("average_stress_during_sleep"), (int, float)):
            night["stress_avg"] = _round(a["average_stress_during_sleep"], 1)
        rows.append((day(end), "sleep", night))
    naps: dict[str, list] = {}
    for m in messages.get("nap_event_mesgs") or []:
        s, e = _unix(m.get("start_time")), _unix(m.get("end_time"))
        if s and e and e > s:
            nap = {"start": s, "end": e, "feedback": m.get("feedback")}
            naps.setdefault(day(e), []).append(nap)
    rows += [(d, "nap", {"naps": n}) for d, n in naps.items()]
    return rows


def _hrv(messages: dict, day) -> list:
    values = [
        [_unix(m.get("timestamp")), _round(m.get("value"), 1)]
        for m in messages.get("hrv_value_mesgs") or []
        if _unix(m.get("timestamp")) is not None and isinstance(m.get("value"), (int, float))
        and m["value"] > 0
    ]  # fmt: skip
    s = (messages.get("hrv_status_summary_mesgs") or [{}])[0]
    out: dict = {k: _round(s[f], 1) for f, k in HRV_SUMMARY.items() if s.get(f) is not None}
    if values:
        out["values"] = values
    t = _unix(s.get("timestamp")) or (values[-1][0] if values else None)
    return [(day(t), "hrv", out)] if t and out else []


def _skin(messages: dict, day) -> list:
    rows = []
    for m in messages.get("skin_temp_overnight_mesgs") or []:
        t = _unix(m.get("timestamp"))
        if t is None or not isinstance(m.get("nightly_value"), (int, float)):
            continue
        rows.append((day(t), "skin", {
            "t": t, "nightly": _round(m["nightly_value"]),
            "deviation": _round(m.get("average_deviation")),
            "deviation_7d": _round(m.get("average_7_day_deviation")),
        }))  # fmt: skip
    return rows[-1:]


def _disruption(messages: dict, day) -> list:
    over = (messages.get("sleep_disruption_overnight_severity_mesgs") or [{}])[0]
    t = _unix(over.get("timestamp"))
    if t is None:
        return []
    periods = [
        [_unix(m.get("timestamp")), m.get("severity")]
        for m in messages.get("sleep_disruption_severity_period_mesgs") or []
        if _unix(m.get("timestamp")) is not None
    ]
    return [(day(t), "disruption", {"t": t, "overnight": over.get("severity"), "periods": periods})]


# ---- VO2 max --------------------------------------------------------------------------------


def _vo2max(messages: dict, day) -> list:
    by_day: dict[str, list] = {}
    for m in messages.get("max_met_data_mesgs") or []:
        t, v = _unix(m.get("update_time")), m.get("vo2_max")
        if t is None or not isinstance(v, (int, float)) or v <= 0:
            continue
        by_day.setdefault(day(t), []).append({
            "t": t, "value": _round(v, 1), "sport": m.get("sport"), "sub_sport": m.get("sub_sport"),
            "category": m.get("max_met_category"), "calibrated": m.get("calibrated_data"),
        })  # fmt: skip
    return [(d, "vo2max", {"items": items}) for d, items in by_day.items()]


# ---- the day from monitoring files ----------------------------------------------------------


def pack(pairs: list, digits: int = 0) -> dict:
    """[[t, v], …] -> {"t0": first t, "dt": seconds since the previous sample, "v": values}:
    a day of minute readings in a few kB."""
    ts = [t for t, _ in pairs]
    vals = [round(v, digits) if digits else int(round(v)) for _, v in pairs]
    return {"t0": ts[0], "dt": [b - a for a, b in zip(ts, ts[1:], strict=False)], "v": vals}


def unpack(data: dict) -> list[list]:
    """The [[t, v], …] of `pack`."""
    return [list(p) for p in zip(accumulate([data["t0"], *data["dt"]]), data["v"], strict=True)]


def _monitoring(messages: dict, day) -> list:
    """Heart rate (each minute it was written), respiration, SpO2, stress, Body Battery and
    resting heart rate, split into local days. Invalid readings (0, negative, off the wrist) are
    left out; a stress or Body Battery of 0 is a value."""
    series: dict[tuple[str, str], list] = {}

    def add(kind: str, t: int | None, v) -> None:
        if t is not None and isinstance(v, (int, float)) and v > 0:
            series.setdefault((day(t), kind), []).append([t, _round(v, 1)])

    last = None
    for m in messages.get("monitoring_mesgs") or []:
        if isinstance(m.get("timestamp"), int):
            last = m["timestamp"]
        elif isinstance(m.get("timestamp_16"), int) and last is not None:
            last += (m["timestamp_16"] - last) & 0xFFFF
        if last is not None and "heart_rate" in m:
            add("hr", last + FIT_EPOCH_S, m["heart_rate"])
    for m in messages.get("respiration_rate_mesgs") or []:
        add("resp", _unix(m.get("timestamp")), m.get("respiration_rate"))
    for m in messages.get("spo2_data_mesgs") or []:
        if m.get("mode") != "off_wrist":
            add("spo2", _unix(m.get("timestamp")), m.get("reading_spo2"))
    kept = None
    for m in messages.get("stress_level_mesgs") or []:
        t = _unix(m.get("stress_level_time"))
        if t is None:
            continue
        v, bb = m.get("stress_level_value"), m.get(BODY_BATTERY_FIELD)
        if isinstance(v, (int, float)) and 0 <= v <= 100:  # negative: moving or not measured
            series.setdefault((day(t), "stress"), []).append([t, v])
        if (
            isinstance(bb, int)
            and 0 <= bb <= 100
            and (kept is None or abs(t - kept) >= BODY_BATTERY_STEP_S)
        ):
            series.setdefault((day(t), "bb"), []).append([t, bb])
            kept = t
    rows = [(d, k, pack(sorted(v), 1 if k == "resp" else 0)) for (d, k), v in series.items()]
    rhr: dict[str, dict] = {}
    for m in messages.get("monitoring_hr_data_mesgs") or []:
        t = _unix(m.get("timestamp"))
        if t is None:
            continue
        v = {
            "t": t, "resting": m.get("resting_heart_rate"),
            "current_day": m.get("current_day_resting_heart_rate"),
        }  # fmt: skip
        if any(isinstance(x, (int, float)) and x > 0 for x in (v["resting"], v["current_day"])):
            rhr[day(t)] = v  # the day's last
    rows += [(d, "rhr", v) for d, v in rhr.items()]
    return rows
