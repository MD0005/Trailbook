"""Gear › Equipment (equipment.py, SPEC §12d): sensors, history and pairing."""

import json
from datetime import UTC, date, datetime, timedelta

import pytest
from starlette.testclient import TestClient

from trailbook import db, equipment, hacards, homeassistant
from trailbook.api import create_app


def _day(text):
    return date.fromisoformat(text)


def test_match_one_activity_several_and_a_late_update():
    acts = [
        (1, _day("2026-05-01"), 10.0),
        (2, _day("2026-05-03"), 6.0),
        (3, _day("2026-05-03"), 6.1),
        (4, _day("2026-05-10"), 8.0),
        (5, _day("2026-05-20"), 20.0),
    ]
    events = [
        (_day("2026-05-02"), 10.1),  # the day before, 1 % off
        (_day("2026-05-03"), 12.0),  # two rides together
        (_day("2026-05-19"), 8.0),  # the sensor updated nine days later
        (_day("2026-05-20"), 25.0),  # nothing adds up to it
    ]
    assert equipment.match(events, acts) == {0: [1], 1: [3, 2], 2: [4]}


def test_match_takes_each_activity_once_the_closest_first():
    acts = [(1, _day("2026-05-01"), 10.0), (2, _day("2026-05-02"), 10.2)]
    events = [(_day("2026-05-02"), 10.0), (_day("2026-05-02"), 10.2)]
    assert equipment.match(events, acts) == {0: [1], 1: [2]}


def test_match_an_activity_given_to_the_gear_weeks_later():
    acts = [(1, _day("2026-05-01"), 10.02)]
    acts += [(i, _day("2026-05-02") + timedelta(days=i), 3.0) for i in range(2, 30)]
    acts += [(30, _day("2026-06-10"), 10.2)]
    # the exact distance of 41 days before, not the roughly fitting one of the day
    assert equipment.match([(_day("2026-06-11"), 10.02)], acts) == {0: [1]}
    # too long ago
    assert equipment.match([(_day("2026-07-15"), 10.02)], acts) == {}


def test_a_fall_takes_earlier_growth_back():
    acts = [
        (1, _day("2026-05-01"), 8.49),
        (2, _day("2026-05-03"), 8.42),
        (3, _day("2026-05-10"), 12.0),
        (4, _day("2026-05-10"), 5.0),
        (5, _day("2026-05-12"), 7.0),
    ]
    changes = [
        (_day("2026-05-01"), 8.49),
        (_day("2026-05-03"), 8.42),
        (_day("2026-05-10"), 17.0),  # two activities in a day
        (_day("2026-05-12"), 7.0),
        (_day("2026-05-20"), -16.91),  # the first two moved to other gear
        (_day("2026-05-21"), -5.0),  # one of the two of 10 May
        (_day("2026-05-22"), -3.3),  # corrected by hand: nothing explains it
        (_day("2026-09-01"), -7.0),  # too long after the growth
    ]
    assert equipment.corrected(changes, acts) == [
        (_day("2026-05-10"), 12.0),
        (_day("2026-05-12"), 7.0),
    ]


def test_history_counts_the_change_of_the_state(tmp_path, monkeypatch):
    def row(day, state, change):
        start = datetime(2026, 5, day, tzinfo=UTC).timestamp() * 1000
        return {"start": start, "state": state, "change": change}

    class Ws:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return None

        def call(self, msg):
            # Home Assistant takes the fall of over a tenth for a new meter
            return {"sensor.new": [row(1, 20.0, 20.0), row(2, 35.0, 15.0), row(3, 25.0, 25.0)]}

    monkeypatch.setattr(hacards, "Ws", Ws)
    equipment._asked.clear()
    history = equipment._history(_conn(tmp_path), ["sensor.new"])
    assert [km for _, km in history["sensor.new"]] == [20, 15, -10]


def _conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    c.execute("INSERT INTO persons (id, label) VALUES ('ann', 'Ann')")
    rows = [
        ("2026-05-01", "ride", "road_ride", 40),
        ("2026-05-02", "run", "run", 10),
        ("2026-06-01", "ride", "road_ride", 50),
        ("2026-06-02", "run", "run", 5),
    ]
    for day, category, kind, km in rows:
        c.execute(
            """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s,
                                       category, activity_type, importer_version, distance_m)
               VALUES ('ann', ?, ?, 3600, ?, ?, 1, ?)""",
            (f"{day}-{kind}", f"{day}T10:00:00Z", category, kind, km * 1000),
        )
    c.execute(
        "INSERT INTO ui_settings (person_id, key, value, updated_at) VALUES ('ann', ?, ?, '')",
        (
            equipment.SETTING,
            json.dumps(
                [
                    {"entity": "sensor.bike", "label": "My bike"},
                    {"entity": "sensor.shoes", "label": "Shoes"},
                    {"entity": "light.no", "label": "ignored"},
                ]
            ),
        ),
    )
    return c


STATES = {
    "sensor.bike": {
        "entity_id": "sensor.bike",
        "state": "9000.4",
        "attributes": {
            "unit_of_measurement": "km",
            "gear_uuid": "a",
            "total_activities": 222,
            "maximum_meters": 10_000_000,
            "total_duration_seconds": 3600,
            "gear_status_name": "active",
            "custom_make_model": "Bike 6.0",
        },
    },
    "sensor.shoes": {
        "entity_id": "sensor.shoes",
        "state": "878229",
        "attributes": {"unit_of_measurement": "m", "device_class": "distance"},
    },
    "sensor.trailbook_ann_distance_year": {
        "entity_id": "sensor.trailbook_ann_distance_year",
        "state": "5",
        "attributes": {"unit_of_measurement": "km", "device_class": "distance"},
    },
    "sensor.temperature": {
        "entity_id": "sensor.temperature",
        "state": "5",
        "attributes": {"unit_of_measurement": "°C"},
    },
}


@pytest.fixture
def ha(monkeypatch):
    """Home Assistant with the states above and daily statistics: growth on some days."""
    asked = []

    def stats(*grown):
        rows, day = [], date(2026, 4, 30)
        wanted = dict(grown)
        while day <= date(2026, 6, 5):
            start = datetime(day.year, day.month, day.day, tzinfo=UTC) - timedelta(hours=2)
            rows.append(
                {"start": start.timestamp() * 1000, "change": wanted.get(day.isoformat(), 0)}
            )
            day += timedelta(days=1)
        return rows

    class Ws:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return None

        def call(self, msg):
            asked.append(msg)
            return {
                "sensor.bike": stats(
                    ("2026-05-01", 40.2), ("2026-06-02", 50.0), ("2026-06-03", 0.1)
                ),
                "sensor.shoes": stats(("2026-05-02", 10.0), ("2026-06-02", 5.0)),
            }

    def get_json(path):
        if path == "states":
            return list(STATES.values())
        return STATES.get(path.removeprefix("states/"))

    monkeypatch.setattr(homeassistant, "available", lambda: True)
    monkeypatch.setattr(homeassistant, "get_json", get_json)
    monkeypatch.setattr(hacards, "Ws", Ws)
    equipment._asked.clear()
    return asked


def test_sensors_of_a_distance(tmp_path, ha):
    found = equipment.sensors(_conn(tmp_path))
    # gear sensors only: not the other distances
    assert [(s["entity"], s["km"]) for s in found] == [("sensor.bike", 9000.4)]
    assert found[0]["name"] == "Bike 6.0"


def test_summary(tmp_path, ha):
    c = _conn(tmp_path)
    data = equipment.summary(c, "ann")
    assert data["addon"] and data["history"] and data["first_day"] == "2026-04-30"
    bike, shoes = data["items"]
    assert (bike["label"], bike["km"], bike["limit_km"], bike["activities"]) == (
        "My bike", 9000.4, 10000, 222)  # fmt: skip
    assert (bike["kind"], bike["paired"], bike["uses"], bike["order"]) == ("bike", 2, 2, 0)
    assert bike["spans"] == [["2026-05-01", "2026-05-01"], ["2026-06-02", "2026-06-02"]]
    assert bike["types"] == [{"type": "road_ride", "activities": 2}]
    assert (shoes["kind"], shoes["km"], shoes["activities"]) == ("shoe", 878.2, None)
    assert ha[0]["type"] == "recorder/statistics_during_period" and ha[0]["period"] == "day"
    assert ha[0]["units"] == {"distance": "km"}


@pytest.fixture
def clock(monkeypatch):
    """Both clocks of equipment.py, moved by hand (seconds)."""
    passed = [0.0]
    start = datetime(2026, 6, 6, tzinfo=UTC)
    monkeypatch.setattr(equipment.time, "monotonic", lambda: 1000.0 + passed[0])
    monkeypatch.setattr(equipment, "_now", lambda: start + timedelta(seconds=passed[0]))
    return passed


def test_home_assistant_is_asked_every_few_hours(tmp_path, ha, clock, monkeypatch):
    states = []
    real = homeassistant.get_json
    monkeypatch.setattr(homeassistant, "get_json", lambda path: states.append(path) or real(path))
    c = _conn(tmp_path)
    first = equipment.summary(c, "ann")
    equipment.sensors(c)
    # one call for all the states, one for the whole history
    assert states == ["states"] and len(ha) == 1
    assert ha[0]["start_time"].startswith("2000-")
    clock[0] += equipment.REFRESH_S - 1
    assert equipment.summary(c, "ann") == first
    assert states == ["states"] and len(ha) == 1
    # then the states and the last 90 days only, the older ones kept
    clock[0] += 2
    assert equipment.summary(c, "ann") == first
    assert states == ["states"] * 2 and len(ha) == 2
    assert ha[1]["start_time"].startswith("2026-03-08")  # 90 days before 6 June
    # a restart: the history is kept, so still the last days only
    equipment._asked.clear()
    clock[0] += equipment.REFRESH_S
    equipment.summary(c, "ann")
    assert ha[2]["start_time"].startswith("2026-03-08")
    # not asked for longer than that: from the day before the last answer, no gap
    clock[0] += 200 * 24 * 3600
    equipment.summary(c, "ann")
    assert ha[3]["start_time"].startswith("2026-06-05")


def test_a_sensor_without_a_value_is_asked_for_sooner(tmp_path, ha, clock, monkeypatch):
    asked = []
    value = ["unavailable"]

    def get_json(path):
        asked.append(path)
        return [{**STATES["sensor.bike"], "state": value[0]}]

    monkeypatch.setattr(homeassistant, "get_json", get_json)
    c = _conn(tmp_path)
    wanted = ("sensor.bike",)
    assert equipment._states(c, wanted) == {}
    clock[0] += equipment.RETRY_S + 1
    value[0] = "9001"
    assert equipment._states(c, wanted)["sensor.bike"]["state"] == "9001" and len(asked) == 2
    clock[0] += equipment.RETRY_S + 1
    equipment._states(c, wanted)
    assert len(asked) == 2  # it has a value now: kept for the hour


def test_nothing_kept_is_replaced_by_nothing(tmp_path, ha, clock, monkeypatch):
    c = _conn(tmp_path)
    first = equipment.summary(c, "ann")
    unavailable = {
        "entity_id": "sensor.bike",
        "state": "unavailable",
        "attributes": {"unit_of_measurement": "km"},
    }

    class Empty:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return None

        def call(self, msg):
            return {"sensor.bike": [{"start": 0, "state": None, "change": None}]}

    class Down(Empty):
        def call(self, msg):
            raise OSError("down")

    # the bike unavailable, the shoes gone, no statistics
    monkeypatch.setattr(homeassistant, "get_json", lambda path: [unavailable])
    monkeypatch.setattr(hacards, "Ws", Empty)
    clock[0] += equipment.REFRESH_S + 1
    assert equipment.summary(c, "ann") == first
    # after a restart, with Home Assistant not answering: all of it from the database
    c.close()
    c = db.connect(tmp_path / "t.db")
    equipment._asked.clear()
    monkeypatch.setattr(homeassistant, "get_json", lambda path: None)
    monkeypatch.setattr(hacards, "Ws", Down)
    clock[0] += equipment.REFRESH_S + 1
    assert equipment.summary(c, "ann") == first


def test_no_answer_and_nothing_kept(tmp_path, ha, monkeypatch):
    class Down:
        def __enter__(self):
            raise OSError("down")

        def __exit__(self, *exc):
            return None

    monkeypatch.setattr(hacards, "Ws", Down)
    data = equipment.summary(_conn(tmp_path), "ann")
    assert data["history"] is False and data["items"][0]["uses"] == 0


def test_a_type_set_by_the_person(tmp_path, ha):
    c = _conn(tmp_path)
    chosen = [
        {"entity": "sensor.bike", "label": "Bike", "kind": "trainer"},
        {"entity": "sensor.shoes", "label": "Shoes", "kind": "bike"},
    ]
    c.execute(
        "UPDATE ui_settings SET value = ? WHERE key = ?",
        (json.dumps(chosen), equipment.SETTING),
    )
    bike, shoes = equipment.summary(c, "ann")["items"]
    assert (bike["kind"], bike["paired"]) == ("trainer", 2)
    # as a bike it is paired with rides only: none adds up to the runs' distances
    assert (shoes["kind"], shoes["paired"]) == ("bike", 0)


def test_outside_home_assistant(tmp_path, monkeypatch):
    monkeypatch.setattr(homeassistant, "available", lambda: False)
    c = _conn(tmp_path)
    assert equipment.summary(c, "ann") == {
        "addon": False, "history": False, "first_day": None, "items": []}  # fmt: skip
    c.commit()
    c.close()
    assert TestClient(create_app(tmp_path / "t.db")).get("/api/info").json()["ha"] is False


def test_api_and_activities_of_an_equipment(tmp_path, ha):
    c = _conn(tmp_path)
    c.commit()
    c.close()
    client = TestClient(create_app(tmp_path / "t.db"), client=("172.30.32.2", 50000))  # via Ingress
    assert client.get("/api/info").json()["ha"] is True
    assert client.get("/api/equipment").status_code == 400
    assert len(client.get("/api/equipment?person=ann").json()["items"]) == 2
    assert client.get("/api/equipment/sensors").json()["sensors"][0]["entity"] == "sensor.bike"
    data = client.get("/api/activities?person=ann&equipment=sensor.shoes").json()
    assert data["total"] == 2 and data["device"] == {"name": "Shoes"}
    assert {a["category"] for a in data["items"]} == {"run"}
    assert client.get("/api/activities?person=ann&equipment=sensor.x").json()["total"] == 0
    first = data["items"][-1]["id"]
    one = client.get(f"/api/activities/{first}?equipment=sensor.shoes").json()
    assert one["next_id"] == data["items"][0]["id"]


def test_equipment_of_an_activity(tmp_path, ha):
    c = _conn(tmp_path)
    c.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, category,
                                   activity_type, importer_version, distance_m)
           VALUES ('ann', 'unused', '2026-05-20T10:00:00Z', 3600, 'ride', 'road_ride', 1, 33000)"""
    )
    ids = {r["fit_uid"]: r["id"] for r in c.execute("SELECT id, fit_uid FROM activities")}
    c.commit()
    c.close()
    client = TestClient(create_app(tmp_path / "t.db"), client=("172.30.32.2", 50000))  # via Ingress
    ride = client.get(f"/api/activities/{ids['2026-05-01-road_ride']}/equipment").json()
    assert ride == {"items": [{"key": "sensor.bike", "label": "My bike", "kind": "bike"}]}
    run = client.get(f"/api/activities/{ids['2026-06-02-run']}/equipment").json()
    assert [x["key"] for x in run["items"]] == ["sensor.shoes"]
    # the day before the sensor grew
    late = client.get(f"/api/activities/{ids['2026-06-01-road_ride']}/equipment").json()
    assert [x["key"] for x in late["items"]] == ["sensor.bike"]
    # no growth of a sensor adds up to it
    assert client.get(f"/api/activities/{ids['unused']}/equipment").json() == {"items": []}
    assert client.get("/api/activities/999/equipment").status_code == 404


def test_no_answer_is_not_waited_for_again_at_once(tmp_path, ha, clock, monkeypatch):
    asked = []

    class Down:
        def __enter__(self):
            asked.append("history")
            raise OSError("down")

        def __exit__(self, *exc):
            return None

    monkeypatch.setattr(homeassistant, "get_json", lambda path: asked.append(path))
    monkeypatch.setattr(hacards, "Ws", Down)
    c = _conn(tmp_path)
    for _ in range(3):
        assert equipment.summary(c, "ann")["history"] is False
    assert sorted(asked) == ["history", "states"]
    clock[0] += equipment.RETRY_S + 1
    equipment.summary(c, "ann")
    assert sorted(asked) == ["history", "history", "states", "states"]


def _garmin_gear(c, mapped=True):
    """The sign-in's gear: Garmin's list and numbers; its activities 901, 902 (rides, 1 and 3)
    for the bike `a` and 903 (a run, 2) for the shoes `z`."""
    from trailbook import garminweb

    day = "2026-06-10"
    garminweb._store(c, "ann", day, "gear", [
        {"uuid": "a", "customMakeModel": "Garmin bike", "gearTypeName": "Bike",
         "gearStatusName": "active", "maximumMeters": 12_000_000.0},
        {"uuid": "z", "displayName": "Trail shoes", "gearTypeName": "Shoes",
         "gearStatusName": "retired", "dateEnd": "2026-06-01T00:00:00.0",
         "maximumMeters": 800_000.0},
    ])  # fmt: skip
    garminweb._store(c, "ann", day, "gear_use", {"gear": {
        "a": {"distance": 9_050_000.0, "activities": 2, "ids": [901, 902]},
        "z": {"distance": 10_000.0, "activities": 1, "ids": [903]},
    }})  # fmt: skip
    for gid, tid in ((901, 1), (902, 3), (903, 2)) if mapped else ():
        c.execute(
            "INSERT INTO garmin_activities"
            " (person_id, activity_id, status, fetched_at, trailbook_id)"
            " VALUES ('ann', ?, 'downloaded', '', ?)",
            (gid, tid),
        )


def test_garmin_gear_without_home_assistant(tmp_path, monkeypatch):
    monkeypatch.setattr(homeassistant, "available", lambda: False)
    c = _conn(tmp_path)
    _garmin_gear(c)
    options = equipment.garmin_options(c, "ann", set())
    assert [(o["entity"], o["km"]) for o in options] == [("gear:a", 9050.0), ("gear:z", 10.0)]
    c.execute(
        "UPDATE ui_settings SET value = ? WHERE key = ?",
        (json.dumps([{"entity": "gear:z", "label": "Trail shoes"}]), equipment.SETTING),
    )
    out = equipment.summary(c, "ann")
    assert (out["addon"], out["history"]) == (False, False)
    (shoes,) = out["items"]
    assert (shoes["kind"], shoes["km"], shoes["limit_km"], shoes["retired"]) == (
        "shoe",
        10.0,
        800,
        True,
    )
    assert (shoes["retired_on"], shoes["sources"], shoes["paired"]) == ("2026-06-01", ["garmin"], 1)
    assert shoes["first"] == {"day": "2026-05-02", "activity_id": 2}
    assert equipment.activity_ids(c, "ann", "gear:z")[1] == [2]
    assert [x["key"] for x in equipment.of_activity(c, 2)] == ["gear:z"]
    assert [i[0]["key"] for i in equipment.stored(c, "ann")] == ["gear:z"]
    # a period: only what was used then; equipment not used in it is left out
    inside = equipment.summary(c, "ann", "2026-05-01", "2026-05-31")["items"]
    assert [(x["key"], x["activities"], x["limit_km"], x["uses"]) for x in inside] == [
        ("gear:z", 1, None, 1)
    ]
    assert equipment.summary(c, "ann", "2026-06-01", "2026-06-30")["items"] == []


def test_garmin_numbers_win_over_a_sensor_with_the_same_gear(tmp_path, ha):
    c = _conn(tmp_path)
    _garmin_gear(c)
    bike, shoes = equipment.summary(c, "ann")["items"]
    # sensor.bike has gear_uuid a: Garmin's distance and limit, the activities it was given
    assert (bike["key"], bike["km"], bike["limit_km"], bike["paired"]) == (
        "sensor.bike",
        9050.0,
        12000,
        2,
    )
    assert bike["sources"] == ["ha", "garmin"] and shoes["sources"] == ["ha"]
    # the gear a sensor already brings is not offered again
    assert [o["entity"] for o in equipment.garmin_options(c, "ann", {"a"})] == ["gear:z"]


def test_notes_and_service_of_an_equipment(tmp_path, ha):
    c = _conn(tmp_path)
    c.commit()
    c.close()
    client = TestClient(create_app(tmp_path / "t.db"), client=("172.30.32.2", 50000))
    url = "/api/gear-notes?person=ann"
    body = {"kind": "equipment", "key": "sensor.shoes", "day": "2000-01-01", "note": " New laces "}
    assert client.post(url, json=body).status_code == 200
    assert client.post(url, json={**body, "day": "2999-01-01", "note": "Later"}).status_code == 200
    assert client.post(url, json={**body, "day": "soon"}).status_code == 400
    assert client.post(url, json={**body, "note": "  "}).status_code == 400
    assert client.post(url, json={**body, "kind": "other"}).status_code == 400
    data = client.get(f"{url}&kind=equipment&key=sensor.shoes").json()
    first, last = data["items"]
    assert data["unit"] == "km" and first["note"] == "New laces"
    # before every activity: all the use is "since"; after all of it: none
    assert first["at"] + first["since"] == pytest.approx(data["now"], abs=0.11)
    assert first["since"] > 0 and last["since"] == 0 and last["at"] == data["now"]
    shoes = [
        i
        for i in client.get("/api/equipment?person=ann").json()["items"]
        if i["key"] == "sensor.shoes"
    ]
    assert shoes[0]["notes"] == 2
    assert client.delete(f"/api/gear-notes/{first['id']}?person=ann").status_code == 200
    assert client.delete(f"/api/gear-notes/{first['id']}?person=ann").status_code == 404
    assert len(client.get(f"{url}&kind=equipment&key=sensor.shoes").json()["items"]) == 1
