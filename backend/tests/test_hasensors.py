"""Home Assistant sensors per person (hasensors.py, SPEC §12c)."""

import json
from datetime import date, datetime, timedelta

import pytest
from starlette.testclient import TestClient

from trailbook import db, garminweb, gearnotes, geo, hacards, hasensors, homeassistant
from trailbook.api import create_app

TODAY = date(2026, 3, 1)


def _person(c, pid, label, order=0):
    c.execute("INSERT INTO persons (id, label, sort_order) VALUES (?, ?, ?)", (pid, label, order))


def _activity(c, day, category, km, pid="ann", vo2=None, excluded=0):
    c.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, category,
                                   activity_type, importer_version, distance_m, excluded,
                                   fit_metrics)
           VALUES (?, ?, ?, 3600, ?, ?, 1, ?, ?, ?)""",
        (pid, f"{pid}-{day}-{category}-{km}", f"{day}T10:00:00Z", category, category, km * 1000,
         excluded, json.dumps({"vo2max": vo2}) if vo2 else None),
    )  # fmt: skip


def _conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    _person(c, "ann", "Ann")
    _activity(c, "2025-12-30", "run", 10, vo2=48.04)
    _activity(c, "2026-02-01", "run", 5)  # 28 days before TODAY: just outside
    _activity(c, "2026-02-02", "ride", 40, vo2=60)  # a ride's VO2 max is not the run's
    _activity(c, "2026-02-20", "walk", 3)
    _activity(c, "2026-03-01", "run", 8.26, vo2=49.96)
    _activity(c, "2026-02-27", "run", 100, excluded=1)
    return c


def _by_key(items, pid="ann"):
    return {s["key"]: s for s in items if s["person"] == pid}


def test_values(tmp_path):
    c = _conn(tmp_path)
    found = _by_key(hasensors.sensors(c, TODAY))
    assert {k: s["value"] for k, s in found.items()} == {
        "vo2max_run": 50.0,
        "run_distance_28d": 8.3,
        "ride_distance_28d": 40.0,
        "run_ride_distance_year": 53.3,
        "distance_year": 56.3,
        "distance_all_time": 66.3,
    }
    year = found["run_ride_distance_year"]["attributes"]
    assert (year["run_km"], year["ride_km"]) == (13.3, 40.0)
    assert found["vo2max_run"]["attributes"]["date"] == "2026-03-01"
    assert "device_class" not in found["vo2max_run"]["attributes"]
    assert found["distance_year"]["entity_id"] == "sensor.trailbook_ann_distance_year"
    assert all(s["enabled"] for s in found.values())
    history = dict(found["run_ride_distance_year"]["history"])
    assert (history[date(2025, 12, 31)], history[date(2026, 1, 1)]) == (10.0, 0.0)
    ever = dict(found["distance_all_time"]["history"])  # a new year does not reset it
    assert (ever[date(2025, 12, 31)], ever[date(2026, 1, 1)]) == (10.0, 10.0)
    # the 28 days of a day: the run of 02-01 is in until 02-28
    window = dict(found["run_distance_28d"]["history"])
    assert (window[date(2026, 2, 28)], window[date(2026, 3, 1)]) == (5.0, 8.3)


def test_who_gets_sensors_and_their_names(tmp_path):
    c = _conn(tmp_path)
    _person(c, "Michał Nowak", "Michał", 1)
    _person(c, "empty", "Empty", 2)
    _person(c, "old", "Old", 3)
    _activity(c, "2026-02-01", "ride", 1, pid="Michał Nowak")
    _activity(c, "2026-02-01", "ride", 1, pid="old")
    c.execute("UPDATE persons SET archived = 1 WHERE id = 'old'")
    items = hasensors.sensors(c, TODAY)
    assert {s["person"] for s in items} == {"ann", "Michał Nowak"}
    other = _by_key(items, "Michał Nowak")
    assert "vo2max_run" not in other  # no estimate: no sensor
    assert other["run_distance_28d"]["value"] == 0.0
    assert other["distance_year"]["entity_id"] == "sensor.trailbook_michal_nowak_distance_year"


class FakeHa:
    """Home Assistant's states, the statistics sent to it and those it has ({id: {start: (min,
    max)}}): what was sent and what `record` says it recorded itself."""

    def __init__(self, monkeypatch):
        self.states, self.statistics, self.sets, self.rows = {}, [], 0, {}
        ha = self

        class Ws:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return None

            def call(self, msg):
                if msg["type"] == "recorder/statistics_during_period":
                    (one,) = msg["statistic_ids"]
                    rows = sorted(ha.rows.get(one, {}).items())
                    return {one: [
                        {"start": datetime.fromisoformat(at).timestamp() * 1000,
                         "min": low, "max": high}
                        for at, (low, high) in rows
                        if msg["start_time"] <= at <= msg["end_time"]
                    ]}  # fmt: skip
                ha.statistics.append(msg)
                rows = ha.rows.setdefault(msg["metadata"]["statistic_id"], {})
                rows.update({x["start"]: (x["min"], x["max"]) for x in msg["stats"]})

        def set_state(entity_id, state, attributes):
            ha.sets += 1
            ha.states[entity_id] = (state, attributes)
            return True

        def remove_state(entity_id):
            ha.states.pop(entity_id, None)
            return True

        self.at = lambda day, hour: f"{day}T{hour:02}:00:00+00:00"
        monkeypatch.setattr(homeassistant, "available", lambda: True)
        monkeypatch.setattr(homeassistant, "set_state", set_state)
        monkeypatch.setattr(homeassistant, "remove_state", remove_state)
        monkeypatch.setattr(homeassistant, "has_state", lambda e: e in ha.states)
        monkeypatch.setattr(hacards, "Ws", Ws)


@pytest.fixture
def ha(monkeypatch):
    return FakeHa(monkeypatch)


def test_publish_sends_only_what_changed(tmp_path, ha):
    c = _conn(tmp_path)
    assert hasensors.publish(c, TODAY) == 6
    assert ha.states["sensor.trailbook_ann_run_distance_28d"][0] == "8.3"
    # a year of history per sensor and call, today left out
    assert len(ha.statistics) == 12
    first = ha.statistics[0]
    assert first["type"] == "recorder/import_statistics"
    assert first["metadata"]["source"] == "recorder" and first["metadata"]["mean_type"] == 1
    assert first["stats"][0]["start"] == "2025-12-30T12:00:00+00:00"
    assert max(s["start"] for m in ha.statistics for s in m["stats"]) < "2026-03-01"
    ha.statistics.clear()
    assert hasensors.publish(c, TODAY) == 0 and not ha.statistics
    ha.states.clear()  # Home Assistant restarted: the states again, not the history
    assert hasensors.publish(c, TODAY) == 6 and not ha.statistics
    _activity(c, "2026-02-25", "ride", 10)  # only this year's values change
    assert hasensors.publish(c, TODAY) == 4
    assert {m["stats"][0]["start"][:4] for m in ha.statistics} == {"2026"}


KM = "sensor.trailbook_ann_distance_all_time"


def _record(ha, day, hours, entity=KM):
    """Home Assistant's own hourly rows: {hour: value or (min, max)}."""
    for h, v in hours.items():
        ha.rows.setdefault(entity, {})[ha.at(day, h)] = v if isinstance(v, tuple) else (v, v)


def test_history_leaves_the_days_home_assistant_recorded(tmp_path, ha):
    c = _conn(tmp_path)
    hasensors.publish(c, TODAY)
    rows = ha.rows[KM]
    assert rows[ha.at("2026-02-28", 12)] == (58.0, 58.0)
    ha.statistics.clear()
    # the next days are Home Assistant's: a new activity shows at once in the state only
    _record(ha, "2026-03-01", {h: 66.3 for h in range(24)})
    _activity(c, "2026-03-02", "run", 4)
    before = dict(rows)
    hasensors.publish(c, TODAY + timedelta(days=1))
    assert ha.states[KM][0] == "70.3"
    hasensors.publish(c, TODAY + timedelta(days=2))
    assert rows == before and not ha.statistics
    # an older activity: the days before the sensor again, not the ones recorded
    _activity(c, "2026-01-10", "run", 100)
    hasensors.publish(c, TODAY + timedelta(days=2))
    assert rows[ha.at("2026-02-28", 12)] == (158.0, 158.0)
    assert rows[ha.at("2026-03-01", 12)] == (66.3, 66.3)
    # off and on again: only the days without a record are filled
    hasensors.set_enabled(c, "ann", "distance_all_time", False)
    hasensors.publish(c, TODAY + timedelta(days=2))
    hasensors.set_enabled(c, "ann", "distance_all_time", True)
    hasensors.publish(c, TODAY + timedelta(days=5))
    assert rows[ha.at("2026-03-01", 12)] == (66.3, 66.3)
    assert rows[ha.at("2026-03-04", 12)] == (170.3, 170.3)


def test_jumps_of_an_earlier_version_are_put_right_once(tmp_path, ha):
    c = _conn(tmp_path)
    hasensors.publish(c, TODAY)
    sent = json.loads(db.get_setting(c, hasensors.SENT_SETTING))
    for entry in sent.values():  # as 0.3.2 left it
        del entry["from"]
    db.set_setting(c, hasensors.SENT_SETTING, json.dumps(sent))
    lone = ha.rows[KM][ha.at("2026-02-10", 12)]
    wrong = {
        "2026-02-20": ({10: 58, 11: 58, 12: 66, 13: 58, 14: (58, 66)}, 58),
        "2026-02-21": ({11: 58, 12: 66, 13: (58, 66), 14: 66}, 58),  # just after it
        "2026-02-22": ({11: 66, 12: 40, 13: 66}, 66),  # a sum of 28 days goes down too
        "2026-02-23": ({9: 58, 12: 66}, 58),  # Home Assistant was off afterwards
        "2026-02-24": ({12: 66, 15: 58}, 58),  # the day it began
    }
    fine = {
        "2026-02-25": {11: 58, 12: 58, 13: 58},
        "2026-02-26": {11: 58, 12: 66, 13: 66},  # it changed then
        "2026-02-27": {11: 58, 12: (58, 66), 13: 66},
    }
    for day, hours in {**{d: h for d, (h, _) in wrong.items()}, **fine}.items():
        _record(ha, day, hours)
    before = dict(ha.rows[KM])
    ha.statistics.clear()
    hasensors.publish(c, TODAY)
    after = ha.rows[KM]
    assert {d: after[ha.at(d, 12)] for d in wrong} == {d: (v, v) for d, (_, v) in wrong.items()}
    changed = {at for at in after if after[at] != before[at]}
    assert changed == {ha.at(d, 12) for d in wrong}
    assert after[ha.at("2026-02-10", 12)] == lone
    ha.statistics.clear()
    hasensors.publish(c, TODAY + timedelta(days=1))
    assert not ha.statistics  # once


def test_switched_off_removed_and_on_again_when_it_comes_back(tmp_path, ha):
    c = _conn(tmp_path)
    hasensors.publish(c, TODAY)
    assert hasensors.set_enabled(c, "ann", "distance_year", False)
    assert not hasensors.set_enabled(c, "ann", "nothing", False)
    hasensors.publish(c, TODAY)
    assert "sensor.trailbook_ann_distance_year" not in ha.states and len(ha.states) == 5
    assert not _by_key(hasensors.sensors(c, TODAY))["distance_year"]["enabled"]
    c.execute("UPDATE persons SET archived = 1")
    hasensors.publish(c, TODAY)
    assert ha.states == {}
    c.execute("UPDATE persons SET archived = 0")
    ha.statistics.clear()
    assert hasensors.publish(c, TODAY) == 6 and ha.statistics  # all on, with their history
    assert _by_key(hasensors.sensors(c, TODAY))["distance_year"]["enabled"]


def test_api(tmp_path):
    c = _conn(tmp_path)
    c.commit()
    c.close()
    with TestClient(create_app(tmp_path / "t.db")) as client:
        data = client.get("/api/ha/sensors").json()
        assert data["addon"] is False
        one = data["sensors"][0]
        assert one["enabled"] and one["tip"] and "history" not in one
        body = {"person": "ann", "key": one["key"], "enabled": False}
        assert client.put("/api/ha/sensors", json=body).status_code == 204
        assert not client.get("/api/ha/sensors").json()["sensors"][0]["enabled"]
        assert client.put("/api/ha/sensors", json={**body, "key": "x"}).status_code == 404
        assert client.put("/api/ha/sensors", json={**body, "enabled": 1}).status_code == 400


# ---- sensors a person adds ----


def _measured(c, day, type_, group="ride", pid="ann", excluded=0, **cols):
    names = ["person_id", "fit_uid", "start_time_utc", "utc_offset_s", "category",
             "activity_type", "importer_version", "excluded", *cols]  # fmt: skip
    values = [pid, f"{pid}-{day}-{type_}", f"{day}T10:00:00Z", 3600, group, type_, 1, excluded,
              *cols.values()]  # fmt: skip
    marks = ", ".join("?" for _ in names)
    c.execute(f"INSERT INTO activities ({', '.join(names)}) VALUES ({marks})", values)


def _rides(tmp_path):
    """TODAY is a Sunday: the week began on 02-23."""
    c = db.connect(tmp_path / "t.db")
    _person(c, "ann", "Ann")
    _measured(c, "2025-12-31", "road_ride", distance_m=50000, time_s=7200, ascent_m=500, avg_hr=120)
    _measured(c, "2026-02-01", "mtb_ride", distance_m=20000, time_s=3600, ascent_m=300, avg_hr=140,
              max_hr=171)  # fmt: skip
    _measured(c, "2026-02-23", "mtb_ride", distance_m=10000, time_s=10800, ascent_m=200, avg_hr=100)
    _measured(c, "2026-02-24", "mtb_ride", distance_m=9000, time_s=60, avg_hr=190, excluded=1)
    _measured(c, "2026-02-28", "strength", "fitness", time_s=1800)
    return c


def _series(c, sport, measure, period):
    spec = hasensors._custom_spec(sport, measure, period)
    return {d: v for d, v, _ in hasensors.custom_series(c, "ann", TODAY, spec)}


def test_custom_sums(tmp_path):
    c = _rides(tmp_path)
    now = lambda *a: _series(c, *a)[TODAY]  # noqa: E731
    assert now("g:ride", "ascent", "year") == 500 and now("g:ride", "ascent", "all_time") == 1000
    assert now("t:mtb_ride", "distance", "all_time") == 30.0
    assert now("t:mtb_ride", "count", "week") == 1 and now("", "count", "week") == 2
    assert now("", "time", "7d") == 3.5
    assert now("g:run", "distance", "month") == 0  # no activity: a sum is 0
    month = _series(c, "g:ride", "ascent", "month")
    assert month[date(2026, 2, 28)] == 500 and month[TODAY] == 0
    week = _series(c, "", "count", "week")  # Monday starts it
    assert week[date(2026, 2, 1)] == 1 and week[date(2026, 2, 2)] == 0
    rolling = _series(c, "g:ride", "distance", "28d")
    assert (rolling[date(2026, 2, 28)], rolling[TODAY]) == (30.0, 10.0)
    # the same numbers as the built-in sensors
    built_in = _by_key(hasensors.sensors(c, TODAY))
    for sport, period, key in (
        ("g:ride", "28d", "ride_distance_28d"),
        ("", "year", "distance_year"),
    ):
        assert _series(c, sport, "distance", period) == dict(built_in[key]["history"])


def test_custom_rolling_windows_match_a_plain_count(tmp_path):
    c = db.connect(tmp_path / "t.db")
    _person(c, "ann", "Ann")
    start, rows = date(2024, 1, 1), {}
    for k in range(0, 790, 3):  # gaps, equal values and highs that drop out of the window
        day, hr = start + timedelta(days=k), 100 + k * 7 % 61
        if k % 150 < 40:
            continue
        rows[day] = (1000 + k * 13, 600 + k, hr)
        _measured(c, day.isoformat(), "ride", distance_m=rows[day][0], time_s=rows[day][1],
                  avg_hr=hr, max_hr=hr + 20)  # fmt: skip
    for period, n in hasensors.ROLLING.items():
        got = {m: _series(c, "", m, period) for m in ("distance", "avg_hr", "max_hr")}
        for day in list(got["distance"])[::5]:
            seen = [v for d, v in rows.items() if day - timedelta(days=n) < d <= day]
            assert got["distance"][day] == pytest.approx(sum(v[0] for v in seen) / 1000, abs=0.051)
            time = sum(v[1] for v in seen)
            mean = sum(v[2] * v[1] for v in seen) / time if seen else None
            assert got["avg_hr"][day] == (pytest.approx(mean, abs=0.51) if seen else None)
            assert got["max_hr"][day] == (max(v[2] for v in seen) + 20 if seen else None)
    assert hasensors._custom_spec("g:ride", "distance", "365d")["name"] == "Cycling, 12 months"


def test_custom_averages_and_what_was_not_measured(tmp_path):
    c = _rides(tmp_path)
    # weighted by time: (1 h of 140 + 3 h of 100) / 4 h; strength without a heart rate is out
    assert _series(c, "", "avg_hr", "year")[TODAY] == 110
    assert _series(c, "", "max_hr", "all_time")[TODAY] == 171
    assert _series(c, "", "avg_hr", "month")[TODAY] is None
    assert _series(c, "", "max_hr", "7d")[TODAY] is None
    latest = _series(c, "g:ride", "ascent", "latest")
    assert (latest[date(2026, 2, 22)], latest[TODAY]) == (300, 200)
    assert _series(c, "", "avg_hr", "latest")[TODAY] is None  # strength: not measured


def test_custom_names_follow_the_built_in_ones():
    spec = hasensors._custom_spec
    one = spec("g:ride", "distance", "month")
    assert (one["key"], one["name"]) == ("ride_distance_month", "Cycling, this month")
    one = spec("t:mtb_ride", "ascent", "year")
    assert (one["key"], one["name"]) == (
        "mtb_ride_ascent_year", "Mountain bike elevation gain, this year",
    )  # fmt: skip
    assert spec("", "ascent", "28d")["name"] == "Elevation gain, 4 weeks"
    assert spec("g:ride", "distance", "28d")["key"] in hasensors.KINDS
    # the type "run" is not the group "run"
    assert spec("t:run", "time", "week")["key"] != spec("g:run", "time", "week")["key"]
    for bad in (("g:x", "time", "week"), ("ride", "time", "week"), ("", "x", "week"),
                ("", "time", "x"), ("", None, "week"), ("", "count", "latest")):  # fmt: skip
        assert spec(*bad) is None


def test_custom_added_published_and_removed(tmp_path, ha):
    c = _rides(tmp_path)
    assert hasensors.add_custom(c, "ann", "g:ride", "ascent", "year")
    assert hasensors.add_custom(c, "ann", "", "avg_hr", "month")
    assert hasensors.add_custom(c, "ann", "g:ride", "ascent", "year") is False
    assert hasensors.add_custom(c, "ann", "g:ride", "distance", "28d") is False  # built in
    assert hasensors.add_custom(c, "nobody", "", "time", "week") is None
    found = _by_key(hasensors.sensors(c, TODAY))
    assert found["ride_ascent_year"]["enabled"] and found["ride_ascent_year"]["custom"]
    assert not found["distance_year"]["custom"]
    hasensors.publish(c, TODAY)
    state, attributes = ha.states["sensor.trailbook_ann_ride_ascent_year"]
    assert state == "500" and attributes["unit_of_measurement"] == "m"
    assert attributes["friendly_name"] == "Trailbook Ann Cycling elevation gain, this year"
    assert ha.states["sensor.trailbook_ann_avg_hr_month"][0] == "unknown"
    sent = [m for m in ha.statistics
            if m["metadata"]["statistic_id"] == "sensor.trailbook_ann_avg_hr_month"]  # fmt: skip
    rows = [r for m in sent for r in m["stats"]]
    assert rows and all(r["mean"] is not None for r in rows)  # days without a value are left out
    assert hasensors.publish(c, TODAY) == 0

    assert hasensors.set_enabled(c, "ann", "ride_ascent_year", False)
    hasensors.publish(c, TODAY)
    assert "sensor.trailbook_ann_ride_ascent_year" not in ha.states
    assert "ride_ascent_year" in _by_key(hasensors.sensors(c, TODAY))  # off: still on the list
    assert hasensors.remove_custom(c, "ann", "ride_ascent_year")
    assert not hasensors.remove_custom(c, "ann", "distance_year")  # built in: stays
    assert "ride_ascent_year" not in _by_key(hasensors.sensors(c, TODAY))
    assert hasensors.add_custom(c, "ann", "g:ride", "ascent", "year")  # again: on
    assert _by_key(hasensors.sensors(c, TODAY))["ride_ascent_year"]["enabled"]


def test_custom_api(tmp_path):
    c = _rides(tmp_path)
    c.close()
    with TestClient(create_app(tmp_path / "t.db")) as client:
        options = client.get("/api/ha/sensors").json()["options"]
        assert options["sports"]["ann"] == [
            ["", "All activities"], ["g:ride", "Cycling"], ["t:road_ride", "Road ride"],
            ["t:mtb_ride", "Mountain bike"], ["g:fitness", "Fitness & gym"],
            ["t:strength", "Strength training"],
        ]  # fmt: skip
        body = {"person": "ann", "sport": "t:mtb_ride", "measure": "ascent", "period": "all_time"}
        found = client.get("/api/ha/sensors/preview", params=body).json()
        assert found["entity_id"] == "sensor.trailbook_ann_mtb_ride_ascent_all_time"
        assert (found["value"], found["exists"]) == (500, False)
        assert client.post("/api/ha/sensors", json=body).status_code == 201
        assert client.get("/api/ha/sensors/preview", params=body).json()["exists"]
        assert client.post("/api/ha/sensors", json=body).status_code == 409
        assert client.post("/api/ha/sensors", json={**body, "period": "x"}).status_code == 400
        assert client.get("/api/ha/sensors/preview", params={"person": "ann"}).status_code == 400
        one = {"person": "ann", "key": "mtb_ride_ascent_all_time"}
        assert client.delete("/api/ha/sensors", params=one).status_code == 204
        assert client.delete("/api/ha/sensors", params=one).status_code == 404


# ---- activity sensors ----


def _state(c, sport="", which=0, route=False):
    return hasensors.activity_state(c, "ann", hasensors._activity_spec(sport, which, route))


def test_activity_sensor_values(tmp_path):
    c = _rides(tmp_path)
    assert _state(c)[0] == "Strength training"  # no name: its type
    state, ride = _state(c, "g:ride")  # the excluded one of 02-24 does not count
    assert state == "Mountain bike" and ride["activityType"] == "mountain_biking"
    assert ride["startTime"] == "2026-02-23T10:00:00+00:00"
    assert (ride["distance"], ride["averageHR"]) == (10000.0, 100)
    assert "avgPower" not in ride and "polyline" not in ride  # not measured, not asked for
    assert _state(c, "g:ride", 2)[1]["activityType"] == "road_biking"
    assert _state(c, "t:road_ride", 1) == (None, {})  # there is only one

    zones = json.dumps({"hr": {"times": [9, 1, 2, 3, 4, 5, 6], "bounds": [1, 2, 3, 4, 5, 6]}})
    _measured(c, "2026-03-01", "soccer", "team", name="Match", distance_m=8000, avg_cadence=44.0,
              zones=zones, fit_metrics=json.dumps({"steps": 8000.0, "load": 120.5}))  # fmt: skip
    state, match = _state(c, route=True)
    assert state == match["activityName"] == "Match" and match["polyline"] == []  # no GPS
    assert (match["steps"], match["avgStrideLength"]) == (8000, 100.0)
    assert match["averageRunningCadenceInStepsPerMinute"] == 88  # stored per stride
    assert [match[f"hrTimeInZone_{n}"] for n in range(1, 6)] == [1, 2, 3, 4, 11]
    assert match["activityTrainingLoad"] == 120.5
    _measured(c, "2026-03-02", "run", "run", avg_cadence=170.0)
    assert _state(c)[1]["averageRunningCadenceInStepsPerMinute"] == 170  # stored as steps

    # what Garmin Connect has goes first; a type changed by hand stays the person's
    aid = _state(c)[1]["activityId"]
    c.execute(
        """INSERT INTO garmin_activities (person_id, activity_id, type_key, status, fetched_at,
                                          trailbook_id, summary)
           VALUES ('ann', 1, 'street_running', 'downloaded', '', ?, ?)""",
        (aid, json.dumps({"trainingEffectLabel": "TEMPO"})),
    )
    run = _state(c)[1]
    assert (run["activityType"], run["trainingEffectLabel"]) == ("street_running", "TEMPO")
    c.execute("UPDATE activities SET type_overridden = 1 WHERE id = ?", (aid,))
    assert _state(c)[1]["activityType"] == "running"


def test_activity_sensor_route_fits_the_recorder(tmp_path):
    c = _rides(tmp_path)
    aid = _state(c, "g:ride")[1]["activityId"]
    short = [(50.0, 19.0), (50.01, 19.02), (50.02, 19.0)]
    c.execute("INSERT INTO tracks VALUES (?, ?, 3)", (aid, geo.encode_polyline(short)))
    route = _state(c, "g:ride", route=True)[1]["polyline"]
    assert route == [{"lat": lat, "lon": lon} for lat, lon in short]  # as it is
    # a very long winding one
    line = [(40 + k / 1000, -120 - (k * k * 7 % 101) / 1000) for k in range(8000)]
    c.execute("UPDATE tracks SET polyline = ?", (geo.encode_polyline(line),))
    c.execute("UPDATE activities SET name = ? WHERE id = ?", ("ż" * 400, aid))
    state, attributes = _state(c, "g:ride", route=True)
    route = attributes["polyline"]
    assert len(state) == 255 and len(json.dumps(attributes).encode()) < 16384
    assert len(route) > 100
    ends = [(p["lat"], p["lon"]) for p in (route[0], route[-1])]
    assert ends == [pytest.approx(line[0]), pytest.approx(line[-1])]


def test_activity_sensor_added_published_and_removed(tmp_path, ha):
    c = _rides(tmp_path)
    one = {"sport": "g:ride", "activity": 0, "map": True}
    assert hasensors.add(c, "ann", one)
    assert hasensors.add(c, "ann", {**one, "map": False}) is False  # the same sensor
    assert hasensors.add(c, "ann", {**one, "activity": 1})
    for bad in ({"activity": 3}, {"activity": True}, {"activity": None}, {"sport": "g:x"}):
        assert hasensors.add(c, "ann", {**one, **bad}) is None
    hasensors.publish(c, TODAY)
    entity = "sensor.trailbook_ann_ride_latest_activity"
    state, attributes = ha.states[entity]
    assert state == "Mountain bike" and attributes["polyline"] == []
    assert attributes["friendly_name"] == "Trailbook Ann Latest activity: Cycling"
    assert "state_class" not in attributes and "unit_of_measurement" not in attributes
    assert ha.states[f"{entity}_2"][1]["startTime"].startswith("2026-02-01")
    assert not [m for m in ha.statistics if "latest_activity" in m["metadata"]["statistic_id"]]
    assert hasensors.publish(c, TODAY) == 0
    _measured(c, "2026-03-01", "mtb_ride", distance_m=7000)  # same name, another activity
    hasensors.publish(c, TODAY)
    assert ha.states[entity][1]["distance"] == 7000
    assert ha.states[f"{entity}_2"][1]["distance"] == 10000
    assert hasensors.remove_custom(c, "ann", "ride_latest_activity")
    hasensors.publish(c, TODAY)
    assert entity not in ha.states and f"{entity}_2" in ha.states


def test_activity_sensor_api(tmp_path):
    c = _rides(tmp_path)
    c.close()
    with TestClient(create_app(tmp_path / "t.db")) as client:
        options = client.get("/api/ha/sensors").json()["options"]
        assert options["activities"] == [[0, "Latest"], [1, "2nd latest"], [2, "3rd latest"]]
        body = {"person": "ann", "sport": "g:ride", "activity": 1, "map": True}
        params = {**body, "map": "true"}
        found = client.get("/api/ha/sensors/preview", params=params).json()
        assert found["entity_id"] == "sensor.trailbook_ann_ride_latest_activity_2"
        assert (found["value"], found["map"], found["exists"]) == ("Mountain bike", True, False)
        assert client.post("/api/ha/sensors", json=body).status_code == 201
        assert client.post("/api/ha/sensors", json=body).status_code == 409
        assert client.post("/api/ha/sensors", json={**body, "activity": 9}).status_code == 400
        bad = {**params, "activity": "x"}
        assert client.get("/api/ha/sensors/preview", params=bad).status_code == 400
        rows = client.get("/api/ha/sensors").json()["sensors"]
        assert [s["value"] for s in rows if s.get("activity") == 1] == ["Mountain bike"]


def _web(c, day, kind, data):
    garminweb._store(c, "ann", day, kind, data)


def _metrics(tmp_path):
    c = _conn(tmp_path)  # runs 2025-12-30 (48,04) and 2026-03-01 (49,96), a ride 2026-02-02 (60)
    c.execute(
        """INSERT INTO garmin_weights (person_id, ts, weight, fat_pct, fetched_at)
           VALUES ('ann', '2026-02-10T06:00:00Z', 60, 0, ''),
                  ('ann', '2026-02-20T06:00:00Z', 61.25, 24.31, '')"""
    )
    _web(c, "2026-02-01", "ftp", {"value": 200.0})
    _web(c, "2026-02-05", "race", {"time5K": 1146, "timeMarathon": 12551})
    _web(c, "2026-02-05", "lactate_speed", {"value": 0.4})
    _web(c, "2026-02-05", "fitness_age", {"value": 30.14, "achievable": 28.0})
    c.execute(
        """INSERT INTO garmin_days (person_id, day, summary, fetched_at) VALUES
           ('ann', '2026-02-25', ?, ''), ('ann', '2026-02-28', ?, '')""",
        [json.dumps({"movement": {"steps": {"value": n}}, "heartRate": {"restingValue": 50}})
         for n in (4000, 9000)],
    )  # fmt: skip
    c.execute(
        """INSERT INTO garmin_badges (person_id, badge_id, name, points, times, last_day,
                                      fetched_at)
           VALUES ('ann', 1, 'A', 4, 3, '2026-02-20', '')"""
    )
    c.execute("INSERT INTO garmin_badge_days VALUES ('ann', 1, '2026-02-20', 1)")
    return c


def test_metric_values(tmp_path):
    c = _metrics(tmp_path)
    read = hasensors._MetricDays(c, "ann", TODAY)
    series = {k: hasensors.metric_series(read, k) for k in hasensors.METRICS}
    last = {k: x[-1][1:] for k, x in series.items() if x}
    assert last["vo2max_ride"] == (60.0, {"date": "2026-02-02"})
    assert last["vo2max_run_ride"] == (
        55.0,
        {"date": "2026-03-01", "running": 50.0, "cycling": 60.0},
    )
    assert series["vo2max_run_ride"][0][:2] == (date(2026, 2, 2), 54.0)  # both known from here
    assert last["ftp"][0] == 200
    assert last["ftp_per_kg"] == (3.27, {"date": "2026-02-20"})  # 200 / 61,25
    assert last["race_5k"] == (19.1, {"date": "2026-02-05", "time": "19:06"})
    assert last["race_marathon"][1]["time"] == "3:29:11"
    assert last["threshold_speed"] == (14.4, {"date": "2026-02-05", "pace": "4:10"})
    assert last["fitness_age"] == (30.1, {"date": "2026-02-05", "achievable": 28.0})
    assert last["body_fat"] == (24.3, {"date": "2026-02-20"})  # 0 was not measured
    assert last["garmin_points"][0] == 12 and last["garmin_badges"][0] == 3
    assert "sleep_score" not in last and "race_10k" not in last
    # the latest value there is; its history has a day's steps on that day only
    assert last["steps"] == (9000, {"date": "2026-02-28"})
    steps = {d.isoformat(): v for d, v, _ in series["steps"]}
    assert (steps["2026-02-25"], steps["2026-02-26"], steps["2026-02-28"]) == (4000, None, 9000)
    weight = {d.isoformat(): v for d, v, _ in series["weight"]}
    assert (weight["2026-02-15"], weight["2026-02-21"]) == (60, 61.2)
    offered = [k for k, _, _ in hasensors.metric_options(c, "ann")]
    assert set(offered) == set(last)


def test_metric_ftp_without_the_sign_in(tmp_path):
    c = _conn(tmp_path)
    c.execute("UPDATE activities SET watch_ftp = 230, watch_weight = 70 WHERE category = 'ride'")
    read = hasensors._MetricDays(c, "ann", TODAY)
    assert hasensors.metric_series(read, "ftp")[-1][1] == 230
    assert hasensors.metric_series(read, "ftp_per_kg")[-1][1] == 3.29


def test_metric_text_added_published_and_removed(tmp_path, ha, monkeypatch):
    c = _metrics(tmp_path)
    status = [{"day": "2026-02-28", "hrv_status": "BALANCED"}]
    fields = {m.field for m in hasensors.METRICS.values() if m.source == "recovery"}
    rows = [dict.fromkeys(fields) | x for x in status]
    monkeypatch.setattr(hasensors.recovery, "days", lambda *a: rows)
    for key in ("hrv_status", "weight"):
        assert hasensors.add(c, "ann", {"metric": key})
    assert hasensors.add(c, "ann", {"metric": "weight"}) is False
    for bad in ("nothing", None, 3, ["weight"]):
        assert hasensors.add(c, "ann", {"metric": bad}) is None
    hasensors.publish(c, TODAY)
    state, attributes = ha.states["sensor.trailbook_ann_hrv_status"]
    assert state == "balanced" and "state_class" not in attributes
    state, attributes = ha.states["sensor.trailbook_ann_weight"]
    assert (state, attributes["friendly_name"]) == ("61.2", "Trailbook Ann Weight")
    assert (attributes["device_class"], attributes["unit_of_measurement"]) == ("weight", "kg")
    sent = {m["metadata"]["statistic_id"]: m["metadata"] for m in ha.statistics}
    assert sent["sensor.trailbook_ann_weight"]["unit_class"] == "mass"
    assert "sensor.trailbook_ann_hrv_status" not in sent
    assert hasensors.publish(c, TODAY) == 0
    c.execute("DELETE FROM garmin_weights")  # still on the list, unknown
    hasensors.publish(c, TODAY)
    assert ha.states["sensor.trailbook_ann_weight"][0] == "unknown"
    assert hasensors.remove_custom(c, "ann", "weight")
    hasensors.publish(c, TODAY)
    assert "sensor.trailbook_ann_weight" not in ha.states


def test_metric_api(tmp_path):
    _metrics(tmp_path).close()
    with TestClient(create_app(tmp_path / "t.db")) as client:
        found = client.get("/api/ha/sensors/metrics", params={"person": "ann"}).json()["metrics"]
        assert ["weight", "Weight", "Body"] in found
        q = {"person": "ann", "metric": "weight"}
        one = client.get("/api/ha/sensors/preview", params=q).json()
        assert (one["entity_id"], one["value"]) == ("sensor.trailbook_ann_weight", 61.2)
        assert client.post("/api/ha/sensors", json=q).status_code == 201
        assert client.post("/api/ha/sensors", json=q).status_code == 409
        assert client.post("/api/ha/sensors", json={**q, "metric": "x"}).status_code == 400
        assert client.delete("/api/ha/sensors?person=ann&key=weight").status_code == 204


def test_equipment_added_published_and_renamed(tmp_path, ha):
    c = _metrics(tmp_path)
    run = [r[0] for r in c.execute("SELECT id FROM activities WHERE category = 'run' ORDER BY id")]
    c.executemany(
        """INSERT INTO garmin_activities (activity_id, person_id, trailbook_id, status, fetched_at)
           VALUES (?, 'ann', ?, 'matched', '')""",
        [(900 + i, i) for i in run],
    )
    _web(c, "2026-02-28", "gear", [{"uuid": "a", "displayName": "Shoes", "gearTypeName": "Shoes",
                                    "maximumMeters": 800000.0}])  # fmt: skip
    use = {"distance": 120000.0, "activities": 9, "ids": [900 + i for i in run]}
    _web(c, "2026-02-28", "gear_use", {"gear": {"a": use}})

    def track(label: str) -> None:
        c.execute(
            """INSERT OR REPLACE INTO ui_settings (person_id, key, value, updated_at)
               VALUES ('ann', ?, ?, '')""",
            ("equipment", json.dumps([{"entity": "gear:a", "label": label}])),
        )

    track("Blue Łapcie 2")
    metric = {"metric": "equipment:gear:a"}
    assert [metric["metric"], "Blue Łapcie 2", "Equipment"] in hasensors.metric_options(c, "ann")
    assert hasensors.add(c, "ann", {"metric": "equipment:gear:x", "key": "x", "name": "x"}) is None
    assert hasensors.preview(c, "ann", metric)["value"] == 120
    assert hasensors.add(c, "ann", metric)
    assert hasensors.add(c, "ann", metric) is False
    hasensors.publish(c, TODAY)
    entity = "sensor.trailbook_ann_equipment_blue_lapcie_2"
    state, attributes = ha.states[entity]
    assert (state, attributes["unit_of_measurement"]) == ("120.0", "km")
    assert (attributes["limit_km"], attributes["activities"]) == (800, 9)
    assert (attributes["icon"], attributes["date"]) == ("mdi:shoe-sneaker", "2026-03-01")
    item = next(x for x in hasensors.sensors(c, TODAY) if x["entity_id"] == entity)
    days = dict(item["history"])  # its runs: 10, 5 and the last day 8,26 km
    assert min(days) == date(2025, 12, 30)
    assert (days[date(2026, 2, 28)], days[TODAY]) == (111.7, 120)
    # its notes and service: the newest first, always there
    assert attributes["notes_and_service"] == []
    for day, note in (("2026-01-01", "New laces"), ("2026-02-28", "Washed")):
        gearnotes.add(c, "ann", "equipment", "gear:a", day, note)
    hasensors.publish(c, TODAY)
    last, first = ha.states[entity][1]["notes_and_service"]
    assert last == {"date": "2026-02-28", "distance_then": 111.7, "distance_since": 8.3,
                    "note": "Washed"}  # fmt: skip
    assert first["distance_then"] + first["distance_since"] == pytest.approx(120)
    for _ in range(20):  # too long for the recorder: the oldest are left out
        gearnotes.add(c, "ann", "equipment", "gear:a", "2026-03-01", "ż" * 1900)
    hasensors.publish(c, TODAY)
    kept = ha.states[entity][1]["notes_and_service"]
    assert len(kept) == 3 and "Washed" not in [x["note"] for x in kept]
    track("Red")  # renamed: the same entity
    hasensors.publish(c, TODAY)
    assert ha.states[entity][1]["friendly_name"] == "Trailbook Ann Red"
    c.execute("DELETE FROM ui_settings")  # no longer followed: on the list, unknown
    hasensors.publish(c, TODAY)
    assert ha.states[entity][0] == "unknown"
    assert hasensors.remove_custom(c, "ann", "equipment_blue_lapcie_2")
