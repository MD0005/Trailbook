"""MCP: the protocol over HTTP, who may read what, read-only access, the tools on a small
made-up history, download links and the Claude Desktop extension."""

import gzip
import io
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import threading
import time
import zipfile
import zlib
from contextlib import closing
from datetime import UTC, date, datetime, timedelta
from urllib.parse import unquote

import pytest
import uvicorn
from starlette.testclient import TestClient

from trailbook import auth, backup, cli, db, export, geo, streams
from trailbook.api import create_app
from trailbook.mcp import access, analytics, bundle, files, metrics, protocol, training, web
from trailbook.mcp.common import Ctx

TODAY = date.today()
SECRET_DIR = "private-folder"  # part of a stored path that must never be given out


def _day(back: int) -> str:
    return (TODAY - timedelta(days=back)).isoformat()


ZONES = json.dumps({"hr": {
    "times": [0, 600, 1800, 300, 200, 100], "bounds": [100, 120, 140, 155, 168, 185],
}})  # fmt: skip


def _activity(c, aid, pid, back, km=10.0, seconds=3000, hr=150, category="run", hour=8, **more):
    n = 201
    time = [i * seconds / (n - 1) for i in range(n)]
    channels = {
        "time": time,
        "distance": [km * 1000 * i / (n - 1) for i in range(n)],
        "hr": [hr + (i % 5) for i in range(n)],
        "speed": [km * 1000 / seconds] * n,
        "lat": [50.0 + i * 0.0002 for i in range(n)],
        "lon": [18.0 + (0.05 if pid == "q" else 0)] * n,
    }
    values = {
        "id": aid, "person_id": pid, "fit_uid": f"sn1:{aid}",
        "start_time_utc": f"{_day(back)}T{hour:02d}:00:00Z", "utc_offset_s": 0,
        "sport": "running", "category": category, "activity_type": category,
        "elapsed_s": seconds, "timer_s": seconds, "time_s": seconds, "distance_m": km * 1000,
        "ascent_m": 50, "avg_hr": hr, "max_hr": hr + 15, "avg_speed": km * 1000 / seconds,
        "load": 60, "has_gps": 1, "start_lat": 50.0, "start_lon": 18.0,
        "importer_version": 1, "zones": ZONES, **more,
    }  # fmt: skip
    c.execute(
        f"INSERT INTO activities ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})",
        list(values.values()),
    )
    for name, v in channels.items():
        encoding, data = streams.encode(v, "f64" if name in ("lat", "lon") else "f32")
        c.execute("INSERT INTO streams VALUES (?, ?, ?, ?, ?)", (aid, name, encoding, len(v), data))
    points = list(zip(channels["lat"], channels["lon"], strict=True))
    c.execute("INSERT INTO tracks VALUES (?, ?, ?)", (aid, geo.encode_polyline(points), n))
    c.execute(
        "INSERT INTO best_efforts (activity_id, kind, key, value, start_s, end_s)"
        " VALUES (?, 'pace', 5000, ?, 0, 1500)",
        (aid, seconds / km * 5),
    )
    c.execute(
        """INSERT INTO laps (activity_id, idx, start_offset_s, elapsed_s, timer_s, distance_m,
               avg_hr, avg_speed) VALUES (?, 0, 0, ?, ?, ?, ?, ?)""",
        (aid, seconds, seconds, km * 1000, hr, km * 1000 / seconds),
    )


def _night(c, pid, back):
    """A night of Garmin Connect woken from on the day: 23:30 to 07:00."""
    day = _day(back)
    zero = datetime.fromisoformat(day).replace(tzinfo=UTC).timestamp() * 1000
    start, end = zero - 1800_000, zero + 7 * 3600_000
    sleep = {
        "sleepStartTimestampLocal": start, "sleepEndTimestampLocal": end,
        "sleepStartTimestampGMT": start, "sleepEndTimestampGMT": end,
        "sleepTimeSeconds": 25200, "deepSleepSeconds": 5400, "lightSleepSeconds": 14400,
        "remSleepSeconds": 5400, "awakeSleepSeconds": 1800, "awakeCount": 1,
        "sleepNeed": {"actual": 480}, "avgSleepStress": 18, "avgHeartRate": 52,
        "sleepScores": {"overall": {"value": 60 + back, "qualifierKey": "FAIR"},
                        "deepPercentage": {"qualifierKey": "GOOD", "value": 21,
                                           "optimalStart": 16, "optimalEnd": 33}},
    }  # fmt: skip
    for kind, item in (
        ("sleep", sleep),
        ("hrv", {"hrvSummary": {"lastNightAvg": 40 + back % 5, "status": "BALANCED"}}),
        ("day", {"bodyBatteryAtWakeTime": 80, "bodyBatteryDuringSleep": 55}),
        ("heart_rate", {"heartRateValues": [[start + 60_000, 55]], "restingHeartRate": 50}),
    ):
        c.execute(
            "INSERT INTO garmin_sleep VALUES (?, ?, ?, ?, '{}', '2026-01-01T00:00:00Z')",
            (pid, day, kind, zlib.compress(json.dumps(item).encode())),
        )


def _web(c, pid, back, kind, item):
    """What the optional Garmin Connect sign-in kept for a day."""
    c.execute(
        "INSERT INTO garmin_web_data VALUES (?, ?, ?, ?, '2026-01-01T00:00:00Z')",
        (pid, _day(back), kind, zlib.compress(json.dumps(item).encode())),
    )


def _extended(c, pid):
    """Readiness, the night's stages, training status, endurance, FTP, lactate threshold and race
    predictions of a person who signed in to Garmin Connect."""
    for back in range(14, 0, -1):
        _web(c, pid, back, "readiness", {"list": [{
            "inputContext": "AFTER_WAKEUP_RESET", "score": 50 + back, "level": "MODERATE",
            "recoveryTime": 600, "timestamp": "2026-01-01T06:00:00", "hrvFactorPercent": 80,
        }]})  # fmt: skip
        _web(c, pid, back, "training_status", {
            "mostRecentVO2Max": {"generic": {"vo2MaxPreciseValue": 50 + back / 10}},
            "mostRecentTrainingStatus": {"latestTrainingStatusData": {"1": {
                "primaryTrainingDevice": True, "sinceDate": _day(5),
                "trainingStatusFeedbackPhrase": "PRODUCTIVE_2",
                "acuteTrainingLoadDTO": {
                    "dailyTrainingLoadAcute": 300 + back, "dailyTrainingLoadChronic": 600,
                    "minTrainingLoadChronic": 500.5, "maxTrainingLoadChronic": 900,
                    "dailyAcuteChronicWorkloadRatio": 0.5, "acwrStatus": "LOW",
                },
            }}},
            "mostRecentTrainingLoadBalance": {"metricsTrainingLoadBalanceDTOMap": {"1": {
                "primaryTrainingDevice": True, "monthlyLoadAerobicLow": 1200.4,
                "monthlyLoadAerobicLowTargetMin": 700, "monthlyLoadAerobicLowTargetMax": 1500,
                "trainingBalanceFeedbackPhrase": "BALANCED",
            }}},
        })  # fmt: skip
        _web(c, pid, back, "endurance", {
            "overallScore": 7000 + back, "classificationLowerLimitIntermediate": 5100,
            "classificationLowerLimitTrained": 5800, "classificationLowerLimitWellTrained": 6600,
            "classificationLowerLimitExpert": 7300, "classificationLowerLimitSuperior": 8100,
            "classificationLowerLimitElite": 8800,
            "contributors": [{"group": 1, "activityTypeId": None, "contribution": 40.5}],
        })  # fmt: skip
    _web(c, pid, 10, "ftp", {"value": 250.0})
    _web(c, pid, 10, "lactate_speed", {"value": 0.4})
    _web(c, pid, 10, "lactate_hr", {"value": 170.0})
    _web(c, pid, 3, "race", {"time5K": 1200, "time10K": 2500, "timeHalfMarathon": 5600,
                             "timeMarathon": 12000})  # fmt: skip
    zero = datetime.fromisoformat(_day(2)).replace(tzinfo=UTC).timestamp() * 1000
    _web(c, pid, 2, "sleep", {
        "dailySleepDTO": {"sleepStartTimestampLocal": zero - 1800_000,
                          "sleepStartTimestampGMT": zero - 1800_000},
        "sleepLevels": [
            {"activityLevel": 1, "startGMT": _day(3) + "T23:30:00.0",
             "endGMT": _day(2) + "T00:30:00.0"},
            {"activityLevel": 0, "startGMT": _day(2) + "T00:30:00.0",
             "endGMT": _day(2) + "T01:30:00.0"},
        ],
        "sleepStress": [{"startGMT": zero + 3600_000, "value": 17}],
    })  # fmt: skip


def _build(tmp_path):
    path = tmp_path / "t.db"
    with closing(db.connect(path)) as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('p', 'Pat'), ('q', 'Quinn')")
        aid = 0
        for pid in ("p", "q"):
            for back in range(120, 0, -3):
                aid += 1
                _activity(c, aid, pid, back, km=8 + aid % 3, hour=8 if aid % 2 else 18,
                          workout="intervals" if aid % 4 == 0 else "easy")  # fmt: skip
        for back in range(90, 0, -1):
            if back % 10 == 5:
                continue  # a gap
            summary = {
                "movement": {"steps": {"value": 0 if back == 7 else 6000 + back * 30}},
                "heartRate": {"restingValue": 50 + back % 4},
                "stress": {"avgLevel": -1},
            }
            c.execute(
                "INSERT INTO garmin_days VALUES ('p', ?, ?, '2026-01-01T00:00:00Z')",
                (_day(back), json.dumps(summary)),
            )
            c.execute(
                "INSERT INTO garmin_weights (person_id, ts, weight, fetched_at)"
                " VALUES ('p', ?, ?, '2026-01-01T00:00:00Z')",
                (f"{_day(back)}T06:00:00Z", 70 + back / 100),
            )
        for back in range(20, 0, -1):
            _night(c, "p", back)
        _extended(c, "p")
        for kind, mode, metres, semantic, town in (
            ("visit", None, None, "INFERRED_HOME", "Hometown"),
            ("move", "car", 12000.0, None, None),
        ):
            c.execute(
                """INSERT INTO travel_segments (person_id, kind, start_utc, end_utc, day, minute,
                       seconds, mode, distance_m, lat, lon, semantic, place, country, town)
                   VALUES ('p', ?, ?, ?, ?, 480, 600, ?, ?, 50.1234, 18.5678, ?, 'PLACEID',
                           'POL', ?)""",
                (kind, _day(2) + "T08:00:00Z", _day(2) + "T08:10:00Z", _day(2), mode, metres,
                 semantic, town),
            )  # fmt: skip
        c.execute(
            """INSERT INTO segments (id, name, polyline, point_count, distance_m, start_lat,
                   start_lon, end_lat, end_lon, bbox_min_lat, bbox_min_lon, bbox_max_lat,
                   bbox_max_lon, source) VALUES (1, 'Hill', '', 0, 1000, 50, 18, 50.01, 18, 50,
                   18, 50.01, 18, 'map')"""
        )
        for aid_ in range(1, 41):
            c.execute(
                """INSERT INTO segment_efforts (segment_id, activity_id, start_time_utc,
                       start_s, end_s, elapsed_s, avg_hr) SELECT 1, id, start_time_utc, 0, 300,
                       ?, 150 FROM activities WHERE id = ?""",
                (320 - aid_, aid_),
            )
        step = [{"type": "active", "length": {"kind": "time", "value": 3000},
                 "target": {"zone": [2, 2]}, "cue": ""}]  # fmt: skip
        for pid, plan_id in (("p", 1), ("q", 2)):
            c.execute(
                """INSERT INTO planned_workouts (id, person_id, day, name, sport, target, steps,
                       created_at, updated_at) VALUES (?, ?, ?, 'Easy', 'run', 'hr', ?, '', '')""",
                (plan_id, pid, _day(3), json.dumps(step)),
            )
        # one original file per person, in the archive
        for pid, file_id, activity_id in (("p", 1, 40), ("q", 2, 80)):
            a = c.execute("SELECT * FROM activities WHERE id = ?", (activity_id,)).fetchone()
            folder = tmp_path / "uploads" / SECRET_DIR
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{pid}.fit").write_bytes(export.write_fit(c, a))
            c.execute(
                """INSERT INTO files (id, person_id, rel_path, size, mtime, status, activity_id,
                       first_seen, last_seen, fit_type) VALUES (?, ?, ?, 1, 0, 'imported', ?,
                       ?, ?, 'activity')""",
                (file_id, pid, f"@uploads/{SECRET_DIR}/{pid}.fit", activity_id,
                 _day(1) + "T00:00:00Z", _day(1) + "T00:00:00Z"),
            )  # fmt: skip
    return path


@pytest.fixture
def path(tmp_path):
    return _build(tmp_path)


def _client(path, **kw):
    return TestClient(create_app(path), **kw)


def _share(*persons, groups=access.GROUPS):
    return {p: list(groups) for p in persons}


def _enable(client, persons=("p",), groups=access.GROUPS):
    shared = _share(*persons, groups=groups)
    r = client.put("/api/mcp", json={"enabled": True, "persons": shared})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _rpc(client, token, method, params=None, rid=1, **headers):
    body = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if rid is not None:
        body["id"] = rid
    return client.post("/mcp", json=body, headers={"Authorization": f"Bearer {token}", **headers})


def _call(client, token, name, **arguments):
    r = _rpc(client, token, "tools/call", {"name": name, "arguments": arguments})
    assert r.status_code == 200, r.text
    result = r.json()["result"]
    text = result["content"][0]["text"]
    return (text, True) if result.get("isError") else (json.loads(text), False)


def test_off_by_default_and_token(path):
    c = _client(path)
    assert c.get("/api/mcp").json() == {
        "enabled": False, "persons": {}, "token": None, "addon": False, "port": None,
    }  # fmt: skip
    assert _rpc(c, "x", "ping").status_code == 403
    token = _enable(c)
    assert len(token) > 30
    assert _rpc(c, "wrong", "ping").status_code == 401
    assert c.post("/mcp", json={}).status_code == 401
    assert _rpc(c, token, "ping").json()["result"] == {}
    new = c.post("/api/mcp/token").json()["token"]
    assert new != token and _rpc(c, token, "ping").status_code == 401
    c.put("/api/mcp", json={"enabled": False})
    assert _rpc(c, new, "ping").status_code == 403
    assert c.put("/api/mcp", json={"persons": {"nobody": []}}).status_code == 400


def test_protocol(path):
    c = _client(path)
    token = _enable(c)
    r = _rpc(c, token, "initialize", {"protocolVersion": "2025-06-18"}).json()["result"]
    assert r["protocolVersion"] == "2025-06-18" and "tools" in r["capabilities"]
    assert "list_people" in r["instructions"]
    r = _rpc(c, token, "initialize", {"protocolVersion": "1999-01-01"}).json()["result"]
    assert r["protocolVersion"] == protocol.VERSIONS[0]
    assert _rpc(c, token, "notifications/initialized", rid=None).status_code == 202
    tools = _rpc(c, token, "tools/list").json()["result"]["tools"]
    assert [t["name"] for t in tools] == list(protocol.ORDER) and len(tools) == 31
    writing = {"add_health_entries", "update_health_entry"}  # tests/test_health.py
    assert all(t["annotations"]["readOnlyHint"] == (t["name"] not in writing) for t in tools)
    assert _rpc(c, token, "resources/list").json()["error"]["code"] == -32601
    # a client of the stateless revision falls back on an empty 400
    r = _rpc(c, token, "server/discover")
    assert r.status_code == 400 and r.content == b""
    r = _rpc(c, token, "tools/list", **{"MCP-Protocol-Version": "2026-07-28"})
    assert r.status_code == 400 and r.content == b""
    assert _rpc(c, token, "ping", Origin="http://evil.example").status_code == 403
    assert c.get("/mcp", headers={"Authorization": f"Bearer {token}"}).status_code == 405
    text, failed = _call(c, token, "search_activities", limit="ten")
    assert failed and "limit" in text
    text, failed = _call(c, token, "search_activities", nonsense=1)
    assert failed and "nonsense" in text


def test_only_shared_people(path):
    c = _client(path)
    token = _enable(c, ["p"])
    people, _ = _call(c, token, "list_people")
    assert [x["person_id"] for x in people["people"]] == ["p"]
    for name, arguments in (
        ("search_activities", {"person_id": "q"}),
        ("get_activity", {"activity_id": 80}),
        ("get_training_summary", {"end_activity_id": 80}),
        ("compare_people", {"person_ids": ["p", "q"]}),
        ("get_plan_adherence", {"planned_id": 2}),
        ("list_source_files", {"activity_id": 80}),
        ("inspect_fit", {"file_id": 2}),
        ("download_activity", {"file_id": 2}),
        ("download_activity", {"activity_id": 80}),
        ("compare_activity_sets", {"a": {}, "b": {}, "criteria": {"similar_route_to": 80}}),
        ("compare_activity_sets", {"a": {"activity_ids": [80]}, "b": {}}),
    ):
        result, failed = _call(c, token, name, **arguments)
        if name == "compare_activity_sets" and not failed:
            assert 80 not in result["a"]["activity_ids"]
        else:
            assert failed, (name, arguments)
    text, failed = _call(c, token, "search_activities", equipment_id="sn999")
    assert failed
    # nobody shared: nothing to read
    c.put("/api/mcp", json={"persons": {}})
    assert _call(c, token, "list_people")[0]["people"] == []
    assert _call(c, token, "search_activities", person_id="p")[1]


def test_the_connection_cannot_write(path):
    with closing(access.read_only(path)) as c:
        for sql in ("DELETE FROM activities", "UPDATE persons SET label = 'x'",
                    "CREATE TABLE t (x)"):  # fmt: skip
            with pytest.raises(sqlite3.OperationalError):
                c.execute(sql)


CALLS = [
    ("list_people", {}),
    ("get_health_trends", {"metrics": ["steps", "resting_hr", "weight_kg", "sleep_h",
        "fitness_ctl", "run_efficiency", "distance_km"], "bucket": "week"}),
    ("get_daily_context", {"group_by": "weekday"}),
    ("get_daily_context", {"group_by": "threshold", "split_metric": "steps",
        "split_value": 7000, "metrics": ["resting_hr", "hrv"]}),
    ("get_sleep", {"last": "30d", "limit": 5}),
    ("get_sleep", {"day": _day(2)}),
    ("get_travel", {"last": "30d"}),
    ("get_travel", {"day": _day(2)}),
    ("get_recovery", {"last": "30d", "limit": 5}),
    ("get_recovery", {"day": _day(2)}),
    ("get_training_status", {}),
    ("get_fitness_markers", {"bucket": "month"}),
    ("get_data_coverage", {}),
    ("get_training_summary", {"last": "6m", "detect_periods": True,
        "reference": {"preset": "previous"}}),
    ("get_training_summary", {"end_activity_id": 40, "weeks": 12, "detect_periods": True}),
    ("search_activities", {"sport": ["run"], "distance_km_min": 9, "sort": "fastest",
        "limit": 5}),
    ("get_activity", {"activity_id": 40, "include": ["laps", "splits", "zones", "intervals",
        "pauses", "segments", "weather", "surface", "garmin", "devices", "equipment",
        "best_efforts", "source_files", "streams"], "channels": ["hr", "lat", "power"]}),
    ("compare_activity_sets", {"a": {"to": _day(60)}, "b": {"from": _day(59)},
        "criteria": {"similar_route_to": 40, "min_similarity": 0.5}}),
    ("compare_activity_sets", {"a": {"to": _day(60)}, "b": {"from": _day(59)},
        "criteria": {"segment_id": 1}}),
    ("get_records", {}),
    ("get_records", {"metric": "pace", "distance_m": 5000, "top_n": 3}),
    ("get_records", {"metric": "segment"}),
    ("get_records", {"segment_id": 1}),
    ("get_equipment_usage", {}),
    ("get_training_calendar", {"from": _day(30)}),
    ("suggest_training", {"scenario_workouts": [
        {"day": _day(-1), "sport": "run", "minutes": 60}]}),
    ("get_plan_adherence", {}),
    ("get_plan_adherence", {"planned_id": 1}),
    ("evaluate_goals", {"goals": [
        {"metric": "activities", "sport": ["run"], "window": "week", "op": ">=",
         "threshold": 2},
        {"metric": "steps", "window": "week", "op": ">=", "threshold": 8000}]}),
    ("correlate_metrics", {"x": "weight_kg", "y": "run_efficiency",
        "activity_filter": {"hr_max": 200}}),
    ("analyze_event_response", {"event": {"training_type": ["intervals"],
        "start_hour_from": 17}, "reference_event": {"start_hour_to": 12},
        "outcomes": ["resting_hr"]}),
    ("analyze_event_response", {"event": {"metric": "steps", "op": ">=", "value": 8000},
        "outcomes": ["resting_hr"], "from_day": 0, "to_day": 2}),
    ("compare_people", {"person_ids": ["p", "q"], "segment_id": 1,
        "reference": {"from": _day(120), "to": _day(85)}, "sport": ["run"]}),
    ("list_source_files", {}),
    ("inspect_fit", {"file_id": 1}),
    ("inspect_fit", {"file_id": 1, "message_types": ["record", "lap"], "limit": 5,
        "range": {"from_s": 100}}),
    ("download_activity", {"activity_id": 40}),
    ("download_activity", {"activity_id": 39, "variant": "export_fit"}),
    ("download_activity", {"activity_id": 40, "variant": "gpx"}),
]  # fmt: skip


def test_every_tool_answers(path):
    c = _client(path)
    token = _enable(c, ["p", "q"])
    seen = set()
    for name, arguments in CALLS:
        if name not in ("list_people", "compare_people", "get_activity", "inspect_fit",
                        "download_activity"):  # fmt: skip
            arguments = {"person_id": "p", **arguments}
        if name == "get_training_summary" and "end_activity_id" in arguments:
            arguments.pop("person_id")
        if name == "get_plan_adherence" and "planned_id" in arguments:
            arguments.pop("person_id")
        result, failed = _call(c, token, name, **arguments)
        assert not failed, (name, arguments, result)
        assert SECRET_DIR not in json.dumps(result), name
        seen.add(name)
    medical = {"get_health_catalog", "list_health_tests", "get_health_entries", "get_health_file",
               "add_health_entries", "update_health_entry"}  # tests/test_health.py  # fmt: skip
    assert seen == set(protocol.ORDER) - medical


def test_answers_in_detail(path):
    c = _client(path)
    token = _enable(c, ["p", "q"])
    health, _ = _call(c, token, "get_health_trends", person_id="p", last="30d",
                      bucket="day", metrics=["steps", "stress"])  # fmt: skip
    steps = health["metrics"]["steps"]
    assert steps["sources"] == {
        "garmin_connect": {"days": steps["coverage"]["days_with_value"],
                           "first": steps["first_value_day"], "last": steps["last_value_day"]}
    }  # fmt: skip
    assert health["metrics"]["stress"]["coverage"]["days_with_value"] == 0  # -1 = not measured
    cover, _ = _call(c, token, "get_data_coverage", person_id="p", last="30d",
                     metrics=["steps", "activities"])  # fmt: skip
    assert cover["metrics"]["steps"]["recorded_zero_days"] == 1
    assert cover["metrics"]["activities"]["recorded_zero_days"] == 0  # no activity is no record
    assert cover["metrics"]["steps"]["longest_gaps"]
    found, _ = _call(c, token, "search_activities", person_id="p", limit=7)
    assert found["matches"]["activities"] == 40 and len(found["activities"]) == 7
    page, _ = _call(c, token, "search_activities", person_id="p", limit=7,
                    cursor=found["next_cursor"])  # fmt: skip
    assert page["activities"][0]["activity_id"] != found["activities"][0]["activity_id"]
    together, _ = _call(c, token, "compare_people", person_ids=["p", "q"], last="1y")
    assert together["together"][0]["activities_together"] == 0  # 3,5 km apart
    plan, _ = _call(c, token, "get_plan_adherence", planned_id=1)
    assert plan["workouts"][0]["status"] == "likely_match"
    assert plan["workouts"][0]["steps"]["assigned_by"].startswith("one lap per step")


def test_sleep(path):
    c = _client(path)
    token = _enable(c, ["p", "q"])
    found, _ = _call(c, token, "get_sleep", person_id="p", last="30d", limit=5)
    assert found["nights"] == 20 and len(found["rows"]) == 5
    row = dict(zip(found["columns"], found["rows"][0], strict=True))
    assert (row["day"], row["bedtime"], row["wake_up"]) == (_day(20), "23:30", "07:00")
    assert (row["sleep_h"], row["need_h"], row["score"], row["rating"]) == (7, 8, 80, "fair")
    night, _ = _call(c, token, "get_sleep", person_id="p", day=_day(2))
    assert night["score_parts"]["deep"] == {
        "rating": "good", "measured": 21, "unit": "% of sleep", "ideal": [16, 33]
    }  # fmt: skip
    assert night["hrv_ms"]["night"] == 42 and night["hrv_ms"]["status"] == "balanced"
    assert night["body_battery"] == {"at_wake_up": 80, "charged_in_sleep": 55}
    assert night["curves"]["heart_rate_bpm"] == [["23:31", 55]] and night["resting_hr"] == 50
    assert (night["previous_night"], night["next_night"]) == (_day(3), _day(1))
    message, failed = _call(c, token, "get_sleep", person_id="p", day=_day(40))
    assert failed and "no night" in message
    none, _ = _call(c, token, "get_sleep", person_id="q")
    assert none["nights"] == 0
    health, _ = _call(c, token, "get_health_trends", person_id="p", last="all", bucket="day",
                      metrics=["sleep_h", "sleep_balance_h", "bedtime_h", "hrv",
                               "body_battery_wake"])  # fmt: skip
    values = {k: v["mean_per_day"] for k, v in health["metrics"].items()}
    assert (values["sleep_h"], values["sleep_balance_h"], values["bedtime_h"]) == (7, -1, -0.5)
    assert values["body_battery_wake"] == 80
    assert health["metrics"]["hrv"]["coverage"]["days_with_value"] == 20
    people, _ = _call(c, token, "list_people")
    mine = {p["person_id"]: p["available_metrics"] for p in people["people"]}
    assert mine["p"]["hrv"] == [_day(20), _day(1), 20] and "sleep_h" not in mine["q"]
    assert "sleep_spo2" not in mine["p"]  # never measured


def test_garmin_extended_data(path):
    c = _client(path)
    token = _enable(c, ["p", "q"])
    night, _ = _call(c, token, "get_sleep", person_id="p", day=_day(2))
    assert night["stages"] == [["23:30", "00:30", "light"], ["00:30", "01:30", "deep"]]
    assert night["curves"]["stress"] == [["01:00", 17]]
    rec, _ = _call(c, token, "get_recovery", person_id="p", last="30d")
    assert rec["days_with_data"] >= 14 and rec["readiness_days"] == 14
    row = dict(zip(rec["columns"], rec["rows"][-1], strict=True))
    assert (row["day"], row["readiness"], row["readiness_level"], row["recovery_h"]) == (
        _day(1),
        51,
        "moderate",
        10,
    )
    detail, _ = _call(c, token, "get_recovery", person_id="p", day=_day(2))
    assert detail["readiness_parts_pct"]["hrv"] == 80
    none, failed = _call(c, token, "get_recovery", person_id="q", day=_day(2))
    assert failed and "no recovery data" in none
    status, _ = _call(c, token, "get_training_status", person_id="p")
    last = dict(zip(status["columns"], status["rows"][-1], strict=True))
    assert (last["status"], last["acute_load"], last["load_ratio_status"]) == (
        "productive",
        301,
        "low",
    )
    assert (last["chronic_range_low"], last["balance"]) == (500.5, "balanced")
    assert status["latest"]["balance_target_ranges"]["aerobic_low"] == [700, 1500]
    marks, _ = _call(c, token, "get_fitness_markers", person_id="p", bucket="day")
    assert marks["vo2max"]["rows"][-1] == [_day(1), 50.1, None]
    assert marks["endurance_score"]["latest"]["level"] == "well_trained"
    assert marks["ftp_w"] == [[_day(10), 250]]
    assert marks["lactate_threshold"]["rows"] == [[_day(10), 4, 250, 170]]
    assert marks["race_predictions_s"]["rows"] == [[_day(3), 1200, 2500, 5600, 12000]]
    health, _ = _call(c, token, "get_health_trends", person_id="p", last="30d", bucket="day",
                      metrics=["training_readiness", "endurance_score", "ftp_w", "acute_load",
                               "race_5k_s"])  # fmt: skip
    assert health["metrics"]["training_readiness"]["coverage"]["days_with_value"] == 14
    assert health["metrics"]["race_5k_s"]["coverage"]["days_with_value"] == 1
    people, _ = _call(c, token, "list_people")
    mine = {p["person_id"]: p["available_metrics"] for p in people["people"]}
    assert mine["p"]["endurance_score"] == [_day(14), _day(1), 14]
    assert "endurance_score" not in mine["q"]


def test_excluded_activities_stay_out_of_totals(path):
    with closing(db.connect(path)) as w:
        w.execute("UPDATE activities SET excluded = 1 WHERE id = 40")
    c = _client(path)
    token = _enable(c)
    summary, _ = _call(c, token, "get_training_summary", last="1y")
    assert summary["totals"]["activities"] == 39
    found, _ = _call(c, token, "search_activities")
    assert found["matches"]["activities"] == 40
    records, _ = _call(c, token, "get_records", metric="pace", top_n=50)
    assert 40 not in [p["activity_id"] for r in records["rankings"] for p in r["places"]]


def test_download_links(path, monkeypatch):
    c = _client(path)
    token = _enable(c)
    original = (path.parent / "uploads" / SECRET_DIR / "p.fit").read_bytes()
    link, _ = _call(c, token, "download_activity", activity_id=40)
    assert link["url"].startswith("http://testserver/mcp/file/")
    assert link["origin"] == "the original file" and link["bytes"] == len(original)
    r = c.get(link["url"])  # the link needs no header
    assert r.status_code == 200 and r.content == original
    gpx, _ = _call(c, token, "download_activity", activity_id=40, variant="gpx")
    assert c.get(gpx["url"]).content.startswith(b"<?xml")
    missing, failed = _call(c, token, "download_activity", activity_id=39)
    assert failed and "export_fit" in missing
    rebuilt, _ = _call(c, token, "download_activity", activity_id=39, variant="export_fit")
    assert rebuilt["origin"].startswith("REBUILT")
    assert c.get(link["url"] + "x").status_code == 404
    c.put("/api/mcp", json={"persons": {}})  # access is checked again when it is opened
    assert c.get(link["url"]).status_code == 404
    c.put("/api/mcp", json={"persons": _share("p")})
    c.post("/api/mcp/token")  # a new token ends every link
    assert c.get(link["url"]).status_code == 404
    assert access.open_ticket("s", access.ticket("s", {"file_id": 1}, ttl=-5)) is None
    assert access.open_ticket("s", access.ticket("s", {"file_id": 1}))["file_id"] == 1


def test_beside_the_password_login(path, monkeypatch):
    monkeypatch.setenv(auth.ENV, "secret")
    c = _client(path, follow_redirects=False)
    assert c.put("/api/mcp", json={"enabled": True}).status_code == 401
    assert c.get("/api/mcp").status_code == 401
    c.post("/login", data={"password": "secret"})
    token = _enable(c)
    c.cookies.clear()
    assert _rpc(c, token, "ping").status_code == 200
    assert _rpc(c, "wrong", "ping").status_code == 401
    link, _ = _call(c, token, "download_activity", activity_id=40)
    assert c.get(link["url"]).status_code == 200
    assert c.get("/api/activities").status_code == 401


def test_the_extra_port_serves_only_the_mcp(path):
    app = create_app(path, mcp_port=8100)
    inside = TestClient(app)
    token = _enable(inside)
    outside = TestClient(app, base_url="http://trailbook:8100")
    assert _rpc(outside, token, "ping").status_code == 200
    for url in ("/", "/api/mcp", "/api/activities", "/api/info", "/preview.js"):
        assert outside.get(url).status_code == 404, url
    assert outside.put("/api/mcp", json={"enabled": False}).status_code == 404
    # nor does a path that only starts like a download link (checked as sent, not tidied up)
    for sneaky in ("/mcp/file/a/../../../index.html", "/mcp/file/a/%2e%2e/%2e%2e/preview.js"):
        assert not web.is_public_path(unquote(sneaky))
    assert web.is_public_path("/mcp/file/abc.def") and web.is_public_path("/mcp")
    # the Host header does not open the app on that port
    assert outside.get("/api/info", headers={"Host": "trailbook:8099"}).status_code == 404


def test_extension(path):
    c = _client(path)
    assert c.get("/api/mcp/extension", params={"url": "file:///x"}).status_code == 400
    r = c.get("/api/mcp/extension", params={"url": "http://homeassistant.local:8100/mcp"})
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as z:
        manifest = json.loads(z.read("manifest.json"))
        assert z.read("server/index.js") == bundle.BRIDGE.read_bytes()
    assert manifest["user_config"]["url"]["default"] == "http://homeassistant.local:8100/mcp"
    assert manifest["user_config"]["token"]["sensitive"] is True
    token = _enable(c)
    assert token.encode() not in r.content


def test_the_token_stays_out_of_exports(path, tmp_path):
    c = _client(path)
    _enable(c)
    target = tmp_path / "copy.db"
    backup._snapshot(path, target, include_secrets=True)
    with closing(sqlite3.connect(target)) as copy:
        keys = {r[0] for r in copy.execute("SELECT key FROM settings")}
    assert access.SETTING_TOKEN in backup.TRANSIENT_SETTINGS
    assert access.SETTING_TOKEN not in keys and access.SETTING_PERSONS in keys


def test_large_answers_ask_for_less(path, monkeypatch):
    monkeypatch.setattr(protocol, "MAX_RESULT_CHARS", 200)
    with closing(access.read_only(path)) as conn:
        result = protocol.call_tool(
            Ctx(conn, _share("p"), path.parent, "s", "http://x"), "search_activities", {}
        )
    assert result["isError"] and "too large" in result["content"][0]["text"]


def test_goal_windows():
    goal = {"op": ">=", "threshold": 3}
    assert analytics.judge([1, 1, 1], 7, goal, "sum", True) == ("met", 3)
    assert analytics.judge([1, 0, 0, 0, 0, 0, 0], 7, goal, "sum", True) == ("not_met", 1)
    assert analytics.judge([1, 1], 7, goal, "sum", True)[0] == "insufficient_data"
    assert analytics.judge([], 7, goal, "sum", True) == ("insufficient_data", None)
    mean = {"op": ">=", "threshold": 8000}
    assert analytics.judge([9000] * 5, 7, mean, "mean", True)[0] == "met"
    assert analytics.judge([9000] * 4, 7, mean, "mean", True)[0] == "insufficient_data"
    assert analytics.judge([9000] * 7, 7, mean, "mean", False)[0] == "insufficient_data"


def test_trend_correlation_periods_and_routes():
    assert metrics.trend([(i, i * 2.0) for i in range(20)])["change_per_week"] == 14
    assert metrics.trend([(i, 1.0) for i in range(5)]) is None
    assert analytics.pearson([1, 2, 3], [2, 4, 6]) == pytest.approx(1)
    assert analytics.ranks([10, 30, 10]) == [1.5, 3, 1.5]
    weeks = [(f"w{i:02}", v) for i, v in enumerate([10, 12, 15, 18, 22, 21, 17, 12, 8])]
    found = training.detect_load_periods(weeks)
    assert [f["type"] for f in found] == ["fitness_rising", "fitness_falling"]
    assert found[0]["change"] == 12 and found[1]["from_week"] == "w04"
    weak = training.detect_weak_weeks(
        [(f"w{i}", v, 2) for i, v in enumerate([10, 10, 10, 10, 10, 8])], "m", 0.05
    )
    assert [w["week"] for w in weak] == ["w5"]
    north = [(50 + i * 0.001, 18.0) for i in range(30)]
    a = analytics.route_cells(north, 50)
    assert analytics.similarity(a, analytics.route_cells(north[::-1], 50)) == 1
    far = analytics.route_cells([(lat, 18.01) for lat, _ in north], 50)
    assert analytics.similarity(a, far) == 0
    half = analytics.route_cells(north[:15], 50)
    assert 0.4 < analytics.similarity(a, half) < 0.6


def test_a_second_port_is_opened_for_the_mcp(monkeypatch):
    monkeypatch.delenv(web.PORT_ENV, raising=False)
    assert cli._sockets("127.0.0.1", 8099) is None
    monkeypatch.setenv(web.PORT_ENV, "8099")
    assert cli._sockets("127.0.0.1", 8099) is None


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js not installed")
def test_the_extension_bridge_talks_to_a_server(path, monkeypatch):
    """Claude Desktop's side: JSON lines into the bridge, which asks a real server over both
    ports."""

    def free_port():
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]

    port, extra = free_port(), free_port()
    monkeypatch.setenv(web.PORT_ENV, str(extra))
    app = create_app(path, mcp_port=extra)
    token = _enable(TestClient(app))
    config = uvicorn.Config(app, log_level="critical", lifespan="off", log_config=None)
    server = uvicorn.Server(config)
    sockets = cli._sockets("127.0.0.1", port)
    assert len(sockets) == 2
    thread = threading.Thread(target=server.run, args=(sockets,), daemon=True)
    thread.start()
    try:
        for _ in range(200):
            if server.started:
                break
            time.sleep(0.05)
        lines = [
            {"jsonrpc": "2.0", "id": 0, "method": "server/discover"},
            {"jsonrpc": "2.0", "id": 1, "method": "initialize",
             "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/call",
             "params": {"name": "list_people", "arguments": {}}},
        ]  # fmt: skip

        def ask(secret, url):
            run = subprocess.run(
                [shutil.which("node"), str(bundle.BRIDGE)],
                input="".join(f"{json.dumps(x)}\n" for x in lines),
                env={**os.environ, "TRAILBOOK_URL": url, "TRAILBOOK_TOKEN": secret},
                capture_output=True,
                encoding="utf-8",
                timeout=60,
            )
            return {m["id"]: m for m in map(json.loads, run.stdout.splitlines())}

        answers = ask(token, f"http://127.0.0.1:{extra}/mcp")
        assert answers[0]["error"]["code"] == -32601
        assert answers[1]["result"]["protocolVersion"] == "2025-06-18"
        assert "Pat" in answers[2]["result"]["content"][0]["text"]
        assert set(answers) == {0, 1, 2}  # nothing for the notification
        refused = ask("wrong", f"http://127.0.0.1:{extra}/mcp")
        assert "token" in refused[1]["error"]["message"]
        gone = ask(token, f"http://127.0.0.1:{free_port()}/mcp")
        assert "not reachable" in gone[1]["error"]["message"]
    finally:
        server.should_exit = True
        thread.join(timeout=10)
        for s in sockets:
            s.close()


def _sql(path, sql, *params):
    with closing(db.connect(path)) as w:
        w.execute(sql, params)


def _add_file(path, file_id, rel, content=None, pid="p", **more):
    """A file row in the archive, with its content when given."""
    if content is not None:
        target = path.parent / "uploads" / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    values = {
        "id": file_id, "person_id": pid, "rel_path": f"@uploads/{rel}", "size": 1, "mtime": 0,
        "status": "skipped", "first_seen": _day(1), "last_seen": _day(1), **more,
    }  # fmt: skip
    _sql(
        path,
        f"INSERT INTO files ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})",
        *values.values(),
    )


def test_another_persons_files_do_not_come_with_an_activity(path):
    # q has a duplicate of p's activity 40 (as the importer links a shared recording), with a
    # Garmin summary of q's account, and for one moment the only "imported" file of it
    _add_file(path, 10, "q-copy.fit", b"x" * 20, pid="q", activity_id=40, status="duplicate")
    _sql(
        path,
        "INSERT INTO garmin_activities (person_id, activity_id, status, file_rel, fetched_at,"
        " summary) VALUES ('q', 7, 'downloaded', '@uploads/q-copy.fit', '', ?)",
        json.dumps({"locationName": "QUINNS PLACE"}),
    )
    c = _client(path)
    token = _enable(c, ["p"])
    got, _ = _call(c, token, "get_activity", activity_id=40, include=["garmin", "source_files"])
    assert got["garmin"]["from_garmin_connect"] is None
    assert [f["file_id"] for f in got["source_files"]] == [1]
    _sql(path, "UPDATE files SET person_id = 'q' WHERE id = 1")
    text, failed = _call(c, token, "download_activity", activity_id=40)
    assert failed and "no original FIT" in text
    # q sees the own copy, without the id and day of p's activity
    c.put("/api/mcp", json={"persons": _share("q")})
    listed, _ = _call(c, token, "list_source_files", person_id="q", import_status="duplicate")
    assert listed["files"][0]["file_id"] == 10 and "activity_id" not in listed["files"][0]


def test_only_activity_files_inside_the_folders_are_given_out(path):
    (path.parent / "secret.fit").write_bytes(
        (path.parent / "uploads" / SECRET_DIR / "p.fit").read_bytes()
    )
    _add_file(path, 11, "../secret.fit")  # leads out of the archive
    _add_file(path, 12, "passwords.fit", b"wifi: hunter2")  # not what its name says
    _add_file(
        path, 13, "broken.fit", b"x", status="error",
        error="cannot read file: [Errno 2] '/share/hidden/broken.fit'",
    )  # fmt: skip
    c = _client(path)
    token = _enable(c)
    for file_id, why in ((11, "not available"), (12, "not a FIT, GPX or TCX")):
        for name in ("download_activity", "inspect_fit"):
            text, failed = _call(c, token, name, file_id=file_id)
            assert failed and why in text, (file_id, name, text)
    listed, _ = _call(c, token, "list_source_files")
    rows = {f["file_id"]: f for f in listed["files"]}
    assert rows[11]["available"] is False
    assert rows[13]["reason"] == files.IMPORT_FAILED
    assert "hidden" not in json.dumps(listed)


def test_file_size_is_limited_while_reading(path, monkeypatch):
    original = (path.parent / "uploads" / SECRET_DIR / "p.fit").read_bytes()
    bomb = gzip.compress(original + bytes(5_000_000))  # small file, large content
    _add_file(path, 14, "bomb.fit.gz", bomb)
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("big.fit", original + bytes(5_000_000))
    _add_file(path, 15, "big.zip", packed.getvalue(), zip_member="big.fit")
    c = _client(path)
    token = _enable(c)
    monkeypatch.setattr(files, "MAX_FILE_BYTES", 1_000_000)
    for file_id in (14, 15):
        text, failed = _call(c, token, "inspect_fit", file_id=file_id)
        assert failed and "too large" in text, text
        link, failed = _call(c, token, "download_activity", file_id=file_id)
        assert not failed  # the link reads the first bytes only
        r = c.get(link["url"])
        assert r.status_code == 404 and "too large" in r.json()["error"]
    monkeypatch.setattr(files, "MAX_FILE_BYTES", 40_000_000)
    link, _ = _call(c, token, "download_activity", file_id=14)
    assert c.get(link["url"]).content == original + bytes(5_000_000)


def test_one_large_read_at_a_time(path, monkeypatch):
    c = _client(path)
    token = _enable(c)
    monkeypatch.setattr(files, "BUSY_WAIT_S", 0)
    with files._one_at_a_time():
        text, failed = _call(c, token, "inspect_fit", file_id=1)
    assert failed and "try again" in text
    assert not _call(c, token, "inspect_fit", file_id=1)[1]


def test_a_token_replaced_during_a_request_ends_it(path, monkeypatch):
    c = _client(path)
    token = _enable(c)
    real = protocol.handle

    def replaced(message, context):
        with closing(db.connect(path)) as w:  # between letting it in and running it
            access.save(w, chosen=_share("p", "q"))
            access.new_token(w)
        return real(message, context)

    monkeypatch.setattr(protocol, "handle", replaced)
    r = _rpc(c, token, "tools/call", {"name": "list_people", "arguments": {}})
    assert r.status_code == 403 and "replaced" in r.json()["error"]


def test_a_link_does_not_follow_a_reused_id(path):
    c = _client(path)
    token = _enable(c, ["p", "q"])
    by_activity, _ = _call(c, token, "download_activity", activity_id=40, variant="gpx")
    by_file, _ = _call(c, token, "download_activity", file_id=1)
    assert c.get(by_activity["url"]).status_code == 200
    assert c.get(by_file["url"]).status_code == 200
    # the same ids now name something else, of another shared person
    _sql(path, "UPDATE activities SET fit_uid = 'sn1:new', person_id = 'q' WHERE id = 40")
    _sql(path, "UPDATE files SET person_id = 'q' WHERE id = 1")
    assert c.get(by_activity["url"]).status_code == 404
    assert c.get(by_file["url"]).status_code == 404


def test_each_group_is_shared_on_its_own(path):
    c = _client(path)
    own = {"activities": "search_activities", "sleep": "get_sleep", "travel": "get_travel",
           "fitness": "get_recovery"}  # fmt: skip
    for group, tool in own.items():
        token = _enable(c, groups=[g for g in access.GROUPS if g != group])
        listed = [t["name"] for t in _rpc(c, token, "tools/list").json()["result"]["tools"]]
        assert tool not in listed
        text, failed = _call(c, token, tool, person_id="p")
        assert failed, (group, text)
    # a metric of a group not shared is refused by every tool that takes metrics
    for group, metric in (
        ("activities", "distance_km"),
        ("sleep", "hrv"),
        ("fitness", "weight_kg"),
    ):
        token = _enable(c, groups=[g for g in access.GROUPS if g != group])
        for name, arguments in (
            ("get_health_trends", {"metrics": [metric]}),
            ("get_daily_context", {"metrics": [metric]}),
            ("correlate_metrics", {"x": metric, "y": metric}),
            ("evaluate_goals", {"goals": [
                {"metric": metric, "window": "week", "op": ">=", "threshold": 1}]}),
        ):  # fmt: skip
            text, failed = _call(c, token, name, **arguments)
            assert failed and "does not share" in text, (name, metric, text)
        for name in ("list_people", "get_daily_context", "get_data_coverage"):
            result, failed = _call(c, token, name)
            assert not failed, (group, name, result)
            assert f'"{metric}"' not in json.dumps(result), (group, name)


def test_nothing_comes_through_another_group(path):
    c = _client(path)
    token = _enable(c, groups=["fitness"])
    day, _ = _call(c, token, "get_recovery", day=_day(3))
    assert day["activities"] == [] and "hrv_ms" not in day["values"]
    context, _ = _call(c, token, "get_daily_context")
    assert "activity_ids" not in context["columns"]
    people, _ = _call(c, token, "list_people")
    assert people["people"][0]["activities_by_sport"] == []
    assert _call(c, token, "list_source_files")[0]["files"] == []
    for name, arguments in (
        ("inspect_fit", {"file_id": 1}),
        ("download_activity", {"activity_id": 40}),
        ("analyze_event_response", {"event": {}, "outcomes": ["resting_hr"]}),
    ):
        assert _call(c, token, name, **arguments)[1], name


def test_travel_and_the_old_list_of_people(path):
    c = _client(path)
    token = _enable(c)
    found, _ = _call(c, token, "get_travel")
    assert found["totals"] == {"car": [12, 10, 1]} and found["rows"][0][2] == ["Hometown"]
    day, _ = _call(c, token, "get_travel", day=_day(2))
    assert day["rows"][0][-1] == "home"
    for secret in ("50.12", "18.56", "PLACEID"):
        assert secret not in json.dumps([found, day])
    # people shared before there were groups keep what the MCP read then
    _sql(path, "UPDATE settings SET value = ? WHERE key = ?", '["p"]', access.SETTING_PERSONS)
    assert c.get("/api/mcp").json()["persons"] == _share("p", groups=access.BEFORE_GROUPS)


def test_skin_temperature_and_restless_moments(path):
    start = int(datetime.fromisoformat(_day(4)).replace(tzinfo=UTC).timestamp() * 1000)
    with closing(db.connect(path)) as w:
        _web(w, "p", 4, "sleep", {
            "avgSkinTempDeviationC": -0.3,
            "dailySleepDTO": {"sleepStartTimestampGMT": start - 1800_000,
                              "sleepEndTimestampGMT": start + 7 * 3600_000},
            "sleepRestlessMoments": [{"startGMT": start + 3600_000}],
        })  # fmt: skip
    c = _client(path)
    token = _enable(c)
    night, _ = _call(c, token, "get_sleep", day=_day(4))
    assert night["night"]["skin_temp_change_c"] == -0.3
    assert night["restless_moments"] == ["01:00"]
    health, _ = _call(c, token, "get_health_trends", metrics=["skin_temp_change_c"])
    assert health["metrics"]["skin_temp_change_c"]["min"] == -0.3
