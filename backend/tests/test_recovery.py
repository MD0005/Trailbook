"""Wellbeing › Stress & recovery: the days, hours and activities read from stored answers."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from starlette.testclient import TestClient

from trailbook import garminsleep, garminweb, recovery
from trailbook.api import create_app


def _ms(text: str) -> int:
    return int(datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp() * 1000)


def _summary(conn, day: str, summary: dict) -> None:
    conn.execute(
        "INSERT INTO garmin_days (person_id, day, summary, fetched_at) VALUES ('alice', ?, ?, 'x')",
        (day, json.dumps(summary)),
    )


def _curve(conn, day: str, kind: str, name: str, rows: list) -> None:
    item = {  # Garmin's calendar day: the local midnight is 23:00 UTC the evening before
        "startTimestampGMT": "2026-07-04T23:00:00.0",
        "startTimestampLocal": f"{day}T00:00:00.0",
        name: rows,
    }
    assert garminsleep.store(conn, "alice", day, kind, item)


def test_days_from_the_summary_and_the_night(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    _summary(conn, "2026-07-05", {
        "heartRate": {"restingValue": 49},
        "bodyBattery": {"minValue": 20, "maxValue": 80, "chargedValue": 70, "drainedValue": 60},
        "stress": {"avgLevel": 24, "maxLevel": 70, "restDurationInMillis": 3_600_000,
                   "lowStressDurationInMillis": 1_800_000, "mediumStressDurationInMillis": 900_000},
    })  # fmt: skip
    assert garminsleep.store(conn, "alice", "2026-07-05", "hrv", {
        "hrvSummary": {"lastNightAvg": 40, "weeklyAvg": 38, "status": "BALANCED",
                       "baseline": {"lowUpper": 33, "balancedLow": 35, "balancedUpper": 45}},
    })  # fmt: skip
    # a day only the day's own summary knows: the values it has, the rest empty
    assert garminsleep.store(conn, "alice", "2026-07-06", "day", {
        "includesWellnessData": True, "restingHeartRate": 51, "bodyBatteryHighestValue": 90,
        "bodyBatteryLowestValue": 30, "averageStressLevel": -1})  # fmt: skip
    one, two = recovery.days(conn, "alice", "2026-07-01", "2026-07-31")
    assert (one["day"], one["resting_hr"], one["hrv"], one["hrv_status"]) == (
        "2026-07-05",
        49,
        40,
        "BALANCED",
    )
    assert (one["hrv_low"], one["hrv_from"], one["hrv_to"], one["hrv_week"]) == (33, 35, 45, 38)
    assert (one["bb_low"], one["bb_high"], one["bb_charged"], one["bb_drained"]) == (20, 80, 70, 60)
    # seconds; a level that did not happen (high) counts as none once the others are known
    assert (one["rest_s"], one["low_s"], one["medium_s"], one["high_s"]) == (3600, 1800, 900, 0)
    assert (one["stress"], one["stress_max"]) == (24, 70)
    assert (two["day"], two["resting_hr"], two["bb_high"], two["bb_low"]) == (
        "2026-07-06",
        51,
        90,
        30,
    )
    assert two["stress"] is None and two["rest_s"] is None
    assert recovery.days(conn, "bob", "2026-07-01", "2026-07-31") == []
    assert recovery.first_day(conn, "alice") == "2026-07-05"


def test_hours_in_local_time(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    midnight = _ms("2026-07-04T23:00:00")  # the watch's midnight in UTC
    _curve(conn, "2026-07-05", "heart_rate", "heartRateValues", [
        [midnight + 10 * 60_000, 60], [midnight + 50 * 60_000, 70],  # hour 0
        [midnight + 5 * 3_600_000, 80], [midnight + 5 * 3_600_000 + 1, None],
        [midnight + 86_400_000 + 1, 99],  # the next day: left out
    ])  # fmt: skip
    got = recovery.hours(conn, "alice", "2026-07-01", "2026-07-31")
    assert set(got) == {"2026-07-05"} and set(got["2026-07-05"]) == {"hr"}
    hr = got["2026-07-05"]["hr"]
    assert (hr[0], hr[5], hr[1]) == (65, 80, None)
    assert len(hr) == 24


def test_activities_in_local_time(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    conn.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, category,
                                   activity_type, name, elapsed_s, time_s, distance_m, load,
                                   importer_version)
           VALUES ('alice', 'a', '2026-07-05T16:30:00Z', 7200, 'run', 'running', 'Evening',
                   3600, 3500, 8000, 55, 1)"""
    )
    (a,) = recovery.activities(conn, "alice", "2026-07-05", "2026-07-05")
    assert (a["day"], a["start"], a["end"], a["type"], a["load"]) == (
        "2026-07-05", 18 * 3600 + 1800, 19 * 3600 + 1800, "running", 55)  # fmt: skip
    assert recovery.activities(conn, "alice", "2026-07-06", "2026-07-06") == []


def test_api(conn, tmp_path):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    _summary(conn, "2026-07-05", {"heartRate": {"restingValue": 49}})
    _summary(conn, "2025-01-05", {"heartRate": {"restingValue": 50}})
    cl = TestClient(create_app(tmp_path / "test.db"))
    data = cl.get("/api/wellbeing/recovery?person=alice&from=2026-07-01&to=2026-07-31").json()
    assert [d["day"] for d in data["days"]] == ["2026-07-05"]
    assert (data["first"], data["hours"], data["nights"], data["activities"]) == (
        "2025-01-05",
        {},
        [],
        [],
    )
    years = cl.get("/api/wellbeing/recovery?person=alice&years=2025").json()
    assert [d["day"] for d in years["days"]] == ["2025-01-05"]
    empty = cl.get("/api/wellbeing/recovery?person=alice&from=2030-01-01&to=2030-02-01").json()
    assert empty["days"] == [] and empty["hours"] == {}


def test_stress_by_hour_and_readiness_from_the_sign_in(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    midnight = _ms("2026-07-04T23:00:00")  # the watch's midnight in UTC
    assert garminweb._store(conn, "alice", "2026-07-05", "stress", {
        "startTimestampGMT": "2026-07-04T23:00:00.0",
        "startTimestampLocal": "2026-07-05T00:00:00.0",
        "stressValuesArray": [
            [midnight + 5 * 60_000, 20], [midnight + 20 * 60_000, 40], [midnight + 30 * 60_000, -1],
            [midnight + 9 * 3_600_000, 60], [midnight + 9 * 3_600_000 + 60_000, -2],
        ],
    })  # fmt: skip
    got = recovery.hours(conn, "alice", "2026-07-01", "2026-07-31")["2026-07-05"]["st"]
    assert (got[0], got[9], got[1]) == (30, 60, None)  # the unmeasured -1 / -2 are not averaged
    assert garminweb._store(conn, "alice", "2026-07-05", "readiness", {"list": [
        {"inputContext": "AFTER_POST_EXERCISE_RESET", "score": 55, "level": "MODERATE",
         "recoveryTime": 1338, "timestamp": "2026-07-05T18:00:00"},
        {"inputContext": "AFTER_WAKEUP_RESET", "score": 72, "level": "HIGH", "recoveryTime": 60,
         "timestamp": "2026-07-05T05:00:00", "sleepScoreFactorPercent": 80},
    ]})  # fmt: skip
    (day,) = recovery.days(conn, "alice", "2026-07-01", "2026-07-31")
    # the morning score, the recovery time of the last entry of the day (minutes → hours)
    assert (day["ready"], day["ready_level"], day["recovery_h"]) == (72, "HIGH", 22.3)
    assert day["ready_parts"]["sleep"] == 80 and day["ready_parts"]["hrv"] is None
