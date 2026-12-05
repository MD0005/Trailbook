"""Travels: the Google Maps Timeline import and its pages' data (made-up data only)."""

import json

from trailbook import countries, db, geo, travel, weather


def _move(start, end, mode, a, b, metres):
    return {
        "startTime": start,
        "endTime": end,
        "startTimeTimezoneUtcOffsetMinutes": 120,
        "activity": {
            "start": {"latLng": f"{a[0]}°, {a[1]}°"},
            "end": {"latLng": f"{b[0]}°, {b[1]}°"},
            "distanceMeters": metres,
            "topCandidate": {"type": mode},
        },
    }


def _visit(start, end, point, level=0, semantic="HOME"):
    return {
        "startTime": start,
        "endTime": end,
        "startTimeTimezoneUtcOffsetMinutes": 120,
        "visit": {
            "hierarchyLevel": level,
            "topCandidate": {
                "placeId": "p1",
                "semanticType": semantic,
                "placeLocation": {"latLng": f"{point[0]}°, {point[1]}°"},
            },
        },
    }


HOME, WORK = (52.23, 21.01), (52.40, 16.92)


def _file(path, segments):
    path.write_text(
        json.dumps({"semanticSegments": segments, "rawSignals": [{"wifiScan": {}}]}),
        encoding="utf-8",
    )
    return path


def _day(day, metres=10_000, mode="IN_PASSENGER_VEHICLE"):
    return [
        _visit(f"{day}T00:00:00+02:00", f"{day}T08:00:00+02:00", HOME),
        _visit(f"{day}T00:00:00+02:00", f"{day}T08:00:00+02:00", HOME, level=1),
        _move(f"{day}T08:00:00+02:00", f"{day}T09:00:00+02:00", mode, HOME, WORK, metres),
        {
            "startTime": f"{day}T08:00:00+02:00",
            "endTime": f"{day}T10:00:00+02:00",
            "timelinePath": [{"point": "52.30°, 19.00°", "time": f"{day}T08:30:00+02:00"}],
        },
    ]


def _conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    c.execute("INSERT INTO persons (id, label) VALUES ('a', 'A')")
    return c


def test_read_in_small_chunks(tmp_path, monkeypatch):
    monkeypatch.setattr(travel, "CHUNK", 7)
    path = _file(tmp_path / "x.json", _day("2024-05-01"))
    assert len(list(travel.read_segments(path))) == 4


def test_import_merges_by_day(tmp_path):
    c = _conn(tmp_path)
    first = _file(tmp_path / "1.json", _day("2024-05-01") + _day("2024-05-02"))
    assert travel.import_file(c, "a", first)["days"] == 2
    # again, and a changed export: stored days stay, only the new one is added
    assert travel.import_file(c, "a", first)["days"] == 0
    second = _file(tmp_path / "2.json", _day("2024-05-01", 20_000) + _day("2024-05-03"))
    assert travel.import_file(c, "a", second)["days"] == 1
    rows = c.execute(
        "SELECT day, distance_m FROM travel_segments WHERE kind = 'move' ORDER BY day"
    ).fetchall()
    assert [tuple(r) for r in rows] == [
        ("2024-05-01", 10_000),
        ("2024-05-02", 10_000),
        ("2024-05-03", 10_000),
    ]
    line = c.execute("SELECT polyline FROM travel_segments WHERE kind = 'move'").fetchone()[0]
    assert len(geo.decode_polyline(line)) == 3


def test_chosen_way_stays_and_the_last_day_is_completed(tmp_path):
    c = _conn(tmp_path)
    day = _day("2024-05-01")
    travel.import_file(c, "a", _file(tmp_path / "1.json", day))
    trip = c.execute("SELECT id FROM travel_segments WHERE kind = 'move'").fetchone()[0]
    assert not travel.set_mode(c, "b", trip, "train")
    assert travel.set_mode(c, "a", trip, "train")
    later = _visit("2024-05-01T10:00:00+02:00", "2024-05-01T23:00:00+02:00", WORK)
    result = travel.import_file(c, "a", _file(tmp_path / "2.json", [*day, later]))
    assert result["days"] == 0 and result["completed"]
    rows = c.execute("SELECT kind, mode FROM travel_segments ORDER BY start_utc").fetchall()
    assert [tuple(r) for r in rows] == [("visit", None), ("move", "train"), ("visit", None)]


def test_bad_file_changes_nothing(tmp_path):
    c = _conn(tmp_path)
    uploads = tmp_path / "uploads"
    target = travel.timeline_file(uploads, "a")
    target.parent.mkdir(parents=True)
    travel.import_file(c, "a", _file(target, _day("2024-05-01")))
    for text in ("[]", '{"semanticSegments": []}', '{"semanticSegments": [{"st'):
        target.write_text(text, encoding="utf-8")
        travel.queue(c, "a")
        travel.run_pending(c, uploads)
        found = travel.info(c, "a")
        assert found["segments"] == 2 and found["error"] and not found["pending"]


def test_overview_day_records(tmp_path):
    c = _conn(tmp_path)
    segments = _day("2024-05-06") + _day("2024-05-07", 30_000) + _day("2024-06-01", 5_000)
    travel.import_file(c, "a", _file(tmp_path / "1.json", segments))
    found = travel.overview(c, "person_id = ?", ["a"])
    assert found["days"][0]["m"] == {"car": [10_000, 3600, 1]}
    assert found["hours"][3]["home"] == 3 * 3600
    assert found["hours"][8]["move"] == 3 * 3600
    assert found["visited"]["countries"] == ["Poland"]
    assert found["visited"]["regions"] == ["Eastern Europe"]
    one = travel.day(c, "a", "2024-05-07")
    assert (one["prev"], one["next"]) == ("2024-05-06", "2024-06-01")
    rec = travel.records(c, "a", "2024-06-01", None, [])
    week = rec["periods"]["week"][0]
    assert week["ever"][0] == {"value": 40_000, "key": "2024-05-06"}
    assert week["range"]["value"] == 5_000


def test_un_list():
    un = travel.un_region()
    assert len(un) == 195
    shipped = {travel._ALIASES.get(c, c) for c in countries.names()}
    assert len(set(un) - shipped) <= 2


def test_impossible_speed():
    assert travel.checked_mode("walk", 5_000, 3600) == "walk"
    assert travel.checked_mode("walk", 9_000_000, 12 * 3600) == "flight"
    assert travel.checked_mode("walk", 40_000, 3600) == "other"


def test_town_names(tmp_path):
    find = travel.town_finder()
    assert find(52.2297, 21.0122) == "Warsaw"
    assert find(0.0, -140.0) is None  # the open ocean
    c = _conn(tmp_path)
    travel.import_file(c, "a", _file(tmp_path / "1.json", _day("2024-05-01")))
    assert travel.day(c, "a", "2024-05-01")["segments"][0]["town"] == "Warsaw"


def test_flights_without_a_name_or_seen_as_road():
    assert travel.checked_mode("other", 2_000_000, 4 * 3600) == "flight"
    assert travel.checked_mode("other", 50_000, 3600) == "other"
    # one leap of 900 km at 190 km/h: a flight; the same road in many points: not
    leap = [(50.0, 20.0), (50.0, 20.1), (50.0, 32.5)]
    assert travel.jumped(leap, 900_000, 17_000)
    assert not travel.jumped(leap, 900_000, 40_000)
    road = [(50.0, 20.0 + i) for i in range(13)]
    assert not travel.jumped(road, 900_000, 17_000)


def test_day_weather(tmp_path, monkeypatch):
    c = _conn(tmp_path)
    travel.import_file(c, "a", _file(tmp_path / "1.json", _day("2024-05-06")))
    places = weather.travel_places(c, "a", "2024-05-06")
    assert [p["hour"] for p in places] == [8, 12, 16, 20]
    assert places[0]["when"].hour == 6  # 8:00 at +02:00
    assert weather.next_travel(c) == ("a", "2024-05-06")
    asked = []

    def fetch(lat, lon, day, url):
        asked.append((lat, lon, day))
        hours = [f"{day}T{h:02d}:00" for h in range(24)]
        values = {k: [1] * 24 for k in weather.HOURLY.split(",")}
        return {"hourly": {"time": hours, **values}}

    monkeypatch.setattr(weather, "_fetch", fetch)
    monkeypatch.setattr(weather, "cooldown_left", lambda: 0.0)
    samples = weather.travel_day(c, "a", "2024-05-06")
    assert len(samples) == 4 and samples[0]["temp"] == 1
    assert len(asked) < 4  # the same place is asked once
    assert weather.next_travel(c) is None


def test_on_foot_is_one_way():
    assert travel.shown("run") == travel.shown("walk") == travel.shown("ski") == "foot"


def test_home_and_work_count_for_every_visit_of_a_place(tmp_path):
    c = _conn(tmp_path)

    def stay(day, semantic):
        return _visit(f"{day}T09:00:00+02:00", f"{day}T10:00:00+02:00", WORK, semantic=semantic)

    segments = [stay("2024-05-06", "UNKNOWN"), stay("2024-05-07", "INFERRED_WORK")]
    travel.import_file(c, "a", _file(tmp_path / "1.json", segments))
    assert travel.day(c, "a", "2024-05-06")["segments"][0]["semantic"] == "WORK"
    assert travel.overview(c, "person_id = ?", ["a"])["hours"][9]["work"] == 2 * 3600


def test_day_air(tmp_path, monkeypatch):
    c = _conn(tmp_path)
    travel.import_file(c, "a", _file(tmp_path / "1.json", _day("2024-05-06")))

    def fetch(lat, lon, day):
        hours = [f"{day}T{h:02d}:00" for h in range(24)]
        values = {k: [7] * 24 for k in weather.AIR_KEYS.values()}
        return {"hourly": {"time": hours, **values}}

    monkeypatch.setattr(weather, "_fetch_air", fetch)
    monkeypatch.setattr(weather, "cooldown_left", lambda: 0.0)
    air = weather.travel_air(c, "a", "2024-05-06")
    assert len(air) == 4 and air[0]["aqi"] == 7 and air[0]["co"] == 7
    assert weather.next_travel(c, "travel_air") is None
