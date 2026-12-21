"""Home Assistant sensors per person (hasensors.py, SPEC §12c)."""

import json
from datetime import date, timedelta

import pytest
from starlette.testclient import TestClient

from trailbook import db, hacards, hasensors, homeassistant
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
    """Home Assistant's states and the statistics sent to it."""

    def __init__(self, monkeypatch):
        self.states, self.statistics, self.sets = {}, [], 0
        ha = self

        class Ws:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return None

            def call(self, msg):
                ha.statistics.append(msg)

        def set_state(entity_id, state, attributes):
            ha.sets += 1
            ha.states[entity_id] = (state, attributes)
            return True

        def remove_state(entity_id):
            ha.states.pop(entity_id, None)
            return True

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
