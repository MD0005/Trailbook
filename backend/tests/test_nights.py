"""Wellbeing › Sleep: the nights read from the stored Garmin answers."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from starlette.testclient import TestClient

from trailbook import garminsleep, garminweb, nights
from trailbook.api import create_app

OFFSET = 3600_000  # the watch is one hour ahead of UTC


def _ms(text: str) -> int:
    return int(datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp() * 1000)


def _sleep(day: str, score: int = 80) -> dict:
    eve = (datetime.fromisoformat(day) - timedelta(days=1)).date().isoformat()
    start, end = _ms(f"{eve}T23:30:00"), _ms(f"{day}T07:00:00")  # local wall time
    return {
        "calendarDate": day,
        "sleepStartTimestampLocal": start, "sleepEndTimestampLocal": end,
        "sleepStartTimestampGMT": start - OFFSET, "sleepEndTimestampGMT": end - OFFSET,
        "sleepTimeSeconds": 27000, "deepSleepSeconds": 5000, "avgHeartRate": 52,
        "awakeCount": 1, "avgSleepStress": 18,
        "sleepNeed": {"actual": 480},
        "breathingDisruptionSeverity": "LOW",
        "sleepScores": {
            "overall": {"value": score, "qualifierKey": "GOOD"},
            "totalDuration": {"qualifierKey": "FAIR"},
            "deepPercentage": {"value": 19, "qualifierKey": "EXCELLENT",
                               "optimalStart": 16, "optimalEnd": 33},
            "stress": {"qualifierKey": "POOR", "optimalStart": 0, "optimalEnd": 15},
        },
    }  # fmt: skip


def _store(conn, day: str, kind: str, item: dict) -> None:
    assert garminsleep.store(conn, "alice", day, kind, item), (day, kind)


def test_a_night_in_local_time_with_its_parts(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    _store(conn, "2026-07-05", "sleep", _sleep("2026-07-05"))
    (night,) = nights.nights(conn, "alice", "2026-07-01", "2026-07-31")
    # seconds from the midnight of the waking day: 23:30 the evening before, 07:00
    assert (night["start"], night["end"]) == (-1800, 25200)
    assert (night["score"], night["sleep"], night["need"]) == (80, 27000, 28800)
    assert night["parts"] == {
        "duration": {"level": 2, "value": 27000},
        "deep": {"level": 4, "value": 19, "lo": 16, "hi": 33},
        "stress": {"level": 1, "value": 18, "lo": 0, "hi": 15},
    }
    assert nights.first_day(conn, "alice") == "2026-07-05"
    assert nights.nights(conn, "bob", "2026-07-01", "2026-07-31") == []


def test_the_page_of_a_night(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    for day in ("2026-07-04", "2026-07-05", "2026-07-06"):
        _store(conn, day, "sleep", _sleep(day))
    night = _sleep("2026-07-05")
    start = night["sleepStartTimestampGMT"]
    # heart rate of both calendar days; a reading before falling asleep is left out
    _store(conn, "2026-07-04", "heart_rate", {
        "heartRateValues": [[start - 600_000, 70], [start + 600_000, 60]]})  # fmt: skip
    _store(conn, "2026-07-05", "heart_rate", {
        "restingHeartRate": 49,
        "heartRateValues": [[start + 3_600_000, 55], [start + 7_200_000, None]]})  # fmt: skip
    _store(conn, "2026-07-05", "body_battery", {
        "bodyBatteryValuesArray": [[start + 900_000, 20]]})  # fmt: skip
    _store(conn, "2026-07-05", "hrv", {
        "hrvSummary": {"lastNightAvg": 40, "weeklyAvg": 38, "status": "BALANCED",
                       "baseline": {"lowUpper": 33, "balancedLow": 35, "balancedUpper": 45}},
        "hrvReadings": [{"hrvValue": 41, "readingTimeGMT": "2026-07-04T23:00:00.0",
                         "readingTimeLocal": "2026-07-05T00:00:00.0"}]})  # fmt: skip
    _store(conn, "2026-07-05", "day", {
        "includesWellnessData": True, "bodyBatteryAtWakeTime": 66,
        "bodyBatteryDuringSleep": 40})  # fmt: skip
    page = nights.detail(conn, "alice", "2026-07-05")
    assert page["curves"] == {
        # Body Battery reaches both ends of the night
        "hr": [[-1200, 60], [1800, 55]], "battery": [[-1800, 20], [-900, 20], [25200, 20]],
        "hrv": [[0, 41]], "stages": [], "resp": [], "stress": [], "spo2": [],
    }  # fmt: skip
    assert page["hrv"] == {"night": 40, "week": 38, "status": "BALANCED", "low": 33,
                           "from": 35, "to": 45}  # fmt: skip
    assert page["battery"] == {"wake": 66, "gained": 40}
    assert page["resting"] == 49
    assert page["around"][0]["stress"] == 18
    assert (page["around"][0]["hr_low"], page["around"][0]["hr_high"]) == (None, None)
    assert (page["prev"], page["next"]) == ("2026-07-04", "2026-07-06")
    assert [n["day"] for n in page["around"]] == ["2026-07-04", "2026-07-06"]
    assert nights.detail(conn, "alice", "2026-07-09") is None


def test_body_battery_between_the_readings_at_the_edges():
    assert nights._to_the_edges([(0, 10), (100, 30), (200, 50)], 50, 150) == [
        (50, 20), (0, 10), (100, 30), (200, 50), (150, 40)]  # fmt: skip
    assert nights._to_the_edges([(0, 10)], 50, 150) == [(0, 10)]


def test_api(conn, tmp_path):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    garminsleep.store(conn, "alice", "2026-07-05", "sleep", _sleep("2026-07-05"))
    cl = TestClient(create_app(tmp_path / "test.db"))
    data = cl.get("/api/wellbeing/sleep?person=alice&from=2026-07-01&to=2026-07-31").json()
    assert [n["day"] for n in data["nights"]] == ["2026-07-05"]
    assert data["first"] == "2026-07-05"
    assert cl.get("/api/wellbeing/sleep/2026-07-05?person=alice").json()["night"]["score"] == 80
    assert cl.get("/api/wellbeing/sleep/2026-07-06?person=alice").json() == {"night": None}
    assert cl.get("/api/wellbeing/sleep/nonsense?person=alice").status_code == 400


def test_the_night_in_detail_from_the_sign_in(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    _store(conn, "2026-07-05", "sleep", _sleep("2026-07-05"))
    assert nights.detail(conn, "alice", "2026-07-05")["curves"]["stages"] == []
    web = {
        "dailySleepDTO": {
            "sleepStartTimestampGMT": _ms("2026-07-04T22:30:00"),
            "sleepStartTimestampLocal": _ms("2026-07-04T23:30:00"),
        },
        "sleepLevels": [
            {
                "startGMT": "2026-07-04T22:30:00.0",
                "endGMT": "2026-07-04T22:40:00.0",
                "activityLevel": 1.0,
            },
            {
                "startGMT": "2026-07-04T22:40:00.0",
                "endGMT": "2026-07-04T23:10:00.0",
                "activityLevel": 0.0,
            },
            {
                "startGMT": "2026-07-04T23:10:00.0",
                "endGMT": "2026-07-04T23:20:00.0",
                "activityLevel": -1.0,
            },
        ],
        "wellnessEpochRespirationDataDTOList": [
            {"startTimeGMT": _ms("2026-07-04T23:00:00"), "respirationValue": 14.0},
            {"startTimeGMT": _ms("2026-07-04T23:02:00"), "respirationValue": 0.0},
        ],
        "sleepStress": [
            {"startGMT": _ms("2026-07-04T23:00:00"), "value": 25},
            {"startGMT": _ms("2026-07-04T23:03:00"), "value": -1},
        ],
    }
    assert garminweb._store(conn, "alice", "2026-07-05", "sleep", web)
    curves = nights.detail(conn, "alice", "2026-07-05")["curves"]
    # local seconds from the midnight of the waking day; an unmeasured stretch is left out
    assert curves["stages"] == [[-1800, -1200, 1], [-1200, 600, 0]]
    assert curves["resp"] == [[0, 14.0]] and curves["stress"] == [[0, 25]]


def _store_web(conn, day: str, item: dict) -> None:
    garminweb._store(conn, "alice", day, "sleep", {"dailySleepDTO": item})


def test_a_night_only_the_sign_in_has(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    _store(conn, "2026-03-10", "sleep", _sleep("2026-03-10", 80))
    _store_web(conn, "2026-03-10", _sleep("2026-03-10", 55))  # the API key's night wins
    _store_web(conn, "2026-03-09", _sleep("2026-03-09", 70))
    _store_web(conn, "2026-03-11", {"id": 1})  # no sleep window: no night
    found = nights.nights(conn, "alice", "2026-03-01", "2026-03-31")
    assert [(n["day"], n["score"]) for n in found] == [("2026-03-09", 70), ("2026-03-10", 80)]
    assert nights.first_day(conn, "alice") == "2026-03-09"
    page = nights.detail(conn, "alice", "2026-03-09")
    assert page["score"] == 70 and page["prev"] is None and page["next"] == "2026-03-10"
    assert nights.detail(conn, "alice", "2026-03-10")["next"] is None
    assert nights.detail(conn, "alice", "2026-03-11") is None
