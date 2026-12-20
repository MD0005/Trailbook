"""Indoor conditions from Home Assistant sensors (room.py, SPEC §12f)."""

from datetime import UTC, datetime, timedelta

import pytest
from starlette.testclient import TestClient

from trailbook import db, hacards, homeassistant, room, storage
from trailbook.api import create_app

START = datetime(2026, 3, 1, 17, 0, tzinfo=UTC)
HOME = (52.0, 21.0)


def _state(entity, cls, unit, state_class="measurement"):
    attrs = {"device_class": cls, "unit_of_measurement": unit, "state_class": state_class}
    return {"entity_id": entity, "state": "1", "attributes": attrs}


class Ha:
    """Home Assistant with hourly statistics (`hourly`) and five-minute ones (`fine`)."""

    def __init__(self):
        self.states = [
            _state("sensor.t", "temperature", "°C"),
            _state("sensor.pm", "pm25", "µg/m³"),
            _state("sensor.raw", "temperature", "°C", None),
            _state("sensor.power", "power", "W"),
        ]
        self.fine: dict = {}
        self.hourly: dict = {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        pass

    def call(self, msg):
        found = self.fine if msg["period"] == "5minute" else self.hourly
        return {
            e: [{"start": at.timestamp() * 1000, "mean": v} for at, v in found[e]]
            for e in msg["statistic_ids"]
            if e in found
        }


@pytest.fixture
def ha(monkeypatch):
    fake = Ha()
    monkeypatch.setattr(homeassistant, "available", lambda: True)
    monkeypatch.setattr(homeassistant, "get_json", lambda path: fake.states)
    monkeypatch.setattr(hacards, "Ws", lambda: fake)
    return fake


@pytest.fixture
def conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    c.execute("INSERT INTO persons (id, label) VALUES ('a', 'A')")
    yield c
    c.close()


def _activity(c, aid, kind="indoor_ride", start=START, seconds=3600):
    c.execute(
        """INSERT INTO activities (id, person_id, fit_uid, start_time_utc, category,
               activity_type, indoor, elapsed_s, importer_version)
           VALUES (?, 'a', ?, ?, 'ride', ?, 1, ?, 1)""",
        (aid, str(aid), start.strftime("%Y-%m-%dT%H:%M:%SZ"), kind, seconds),
    )


def _segment(c, kind, lat, lon, semantic=None, start=START, hours=2):
    end = start + timedelta(hours=hours)
    c.execute(
        """INSERT INTO travel_segments (person_id, kind, start_utc, end_utc, day, minute,
               seconds, lat, lon, semantic)
           VALUES ('a', ?, ?, ?, ?, 0, 0, ?, ?, ?)""",
        (kind, start.isoformat(), end.isoformat(), start.date().isoformat(), lat, lon, semantic),
    )


def test_sensors_that_can_fill_a_field(ha):
    assert [(s["entity"], s["field"]) for s in room.sensors()] == [
        ("sensor.pm", "pm2_5"),
        ("sensor.t", "temp"),
    ]


def test_aqi_is_the_worst_pollutant():
    assert room.aqi({"pm2_5": 10, "pm10": 20}) == 20
    assert room.aqi({"pm2_5": 5, "pm10": 100}) == 80
    assert room.aqi({"pm2_5": 100}) == 120
    assert room.aqi({"co2": 900, "co": 100}) is None


def test_read_from_hourly_and_five_minute_statistics(ha, conn):
    _activity(conn, 1)
    _activity(conn, 2, "road_ride")
    room.save(conn, {"temp": "sensor.t", "pm2_5": "sensor.pm"}, ["indoor_ride"], history=True)
    ha.hourly = {"sensor.pm": [(START, 10.0)]}
    ha.fine = {"sensor.t": [(START, 19.0), (START + timedelta(minutes=15), 21.0)]}
    assert room.pending(conn) == 1
    assert room.process(conn) == 1
    assert room.of_activity(conn, 1) == {
        "temp": 20.0,
        "temp_min": 19.0,
        "temp_max": 21.0,
        "pm2_5": 10.0,
        "aqi": 20,
    }
    assert room.of_activity(conn, 2) is None
    assert room.pending(conn) == 0
    rows = [r for g in storage.records(conn)["groups"] for r in g["rows"]]
    assert {r["label"]: r["counts"] for r in rows}["Activities with indoor conditions"] == {"a": 1}


def test_fresh_activity_read_from_five_minute_statistics(ha, conn):
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    _activity(conn, 1, start=now - timedelta(minutes=70))  # ended 10 min ago
    _activity(conn, 2, start=now - timedelta(minutes=80))  # ended 20 min ago
    room.save(conn, {"temp": "sensor.t"}, ["indoor_ride"], history=True)
    ha.hourly = {"sensor.t": [(now - timedelta(hours=2), 17.0)]}
    assert room.process(conn) == 1  # only hourly ones: its hour is not written yet
    assert room.of_activity(conn, 2) is None and room.pending(conn) == 2
    ha.fine = {
        "sensor.t": [(now - timedelta(minutes=80), 19.0), (now - timedelta(minutes=30), 21.0)]
    }
    room.process(conn)
    assert room.of_activity(conn, 2)["temp_max"] == 21.0
    assert room.of_activity(conn, 1) is None and room.pending(conn) == 1


def test_history_or_only_activities_added_from_now(ha, conn):
    ha.hourly = {"sensor.t": [(START, 20.0)]}
    _activity(conn, 1)
    room.save(conn, {"temp": "sensor.t"}, ["indoor_ride"], history=False)
    assert room.process(conn) == 0
    _activity(conn, 2, start=START - timedelta(days=1))  # added later, dated earlier
    ha.hourly = {"sensor.t": [(START - timedelta(days=1), 18.0)]}
    assert room.process(conn) == 1
    assert room.of_activity(conn, 2)["temp"] == 18.0
    # read again: an empty answer keeps what was read
    ha.hourly = {}
    room.save(conn, {"temp": "sensor.t"}, ["indoor_ride"], history=True)
    assert room.process(conn) == 2
    assert room.of_activity(conn, 2)["temp"] == 18.0


def test_nothing_when_away_from_home(ha, conn):
    ha.hourly = {"sensor.t": [(START, 20.0)]}
    _activity(conn, 1)
    _segment(conn, "visit", *HOME, "INFERRED_HOME", start=START - timedelta(days=3))
    _segment(conn, "visit", 52.1, 21.0)
    room.save(conn, {"temp": "sensor.t"}, ["indoor_ride"], history=True)
    room.process(conn)
    assert room.of_activity(conn, 1) is None
    end = START + timedelta(hours=1)
    assert not room.at_home(conn, "a", START, end)
    conn.execute("DELETE FROM travel_segments WHERE semantic IS NULL")
    assert room.at_home(conn, "a", START, end)  # no history of the time
    _segment(conn, "visit", 52.001, 21.0)
    assert room.at_home(conn, "a", START, end)


def test_api(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    db.connect(tmp_path / "t.db").close()
    client = TestClient(create_app(tmp_path / "t.db"))
    got = client.get("/api/room").json()
    assert got["addon"] is False and got["types"] == list(room.DEFAULT_TYPES)
    body = {"sensors": {"temp": "sensor.t"}, "types": ["spin", "road_ride"], "history": False}
    assert client.put("/api/room", json=body).json()["types"] == ["spin"]
    assert client.put("/api/room", json={**body, "sensors": {"x": "sensor.t"}}).status_code == 400
