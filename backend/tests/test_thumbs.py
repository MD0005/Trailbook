import pytest

from trailbook import db, storage, thumbs

JPEG = b"\xff\xd8\xff" + b"0" * 20


@pytest.fixture
def conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    c.execute("INSERT INTO persons (id, label, created_at) VALUES ('a', 'Ann', 'x')")
    for i in range(1, thumbs.CACHED + 3):  # a higher id is a newer activity
        c.execute(
            """INSERT INTO activities (id, person_id, fit_uid, start_time_utc, sport, category,
                   activity_type, has_gps, importer_version, created_at)
               VALUES (?, 'a', ?, ?, 'running', 'run', 'running', 1, 1, 'x')""",
            (i, str(i), f"2026-01-01T00:{i // 60:02d}:{i % 60:02d}Z"),
        )
    yield c
    c.close()


def test_only_the_newest_activities_are_kept(conn, tmp_path):
    path = tmp_path / "t.db"
    v = thumbs.status(conn, path)["versions"]["light"]
    assert not thumbs.store(conn, path, "light", 1, v, "12.3.4", JPEG)
    assert thumbs.store(conn, path, "light", 50, v, "12.3.4", JPEG)
    assert thumbs.store(conn, path, "light", 50, v, "12.5.6", JPEG)  # replaced
    assert thumbs.status(conn, path)["have"]["light"] == {"50": "12.5.6"}
    with pytest.raises(ValueError):
        thumbs.store(conn, path, "light", 50, v, "../x", JPEG)


def test_a_changed_theme_loses_its_images(conn, tmp_path):
    path = tmp_path / "t.db"
    state = thumbs.status(conn, path)
    assert state["settings"] == thumbs.DEFAULTS
    for theme in thumbs.THEMES:
        thumbs.store(conn, path, theme, 50, state["versions"][theme], "12.3.4", JPEG)
    thumbs.save_settings(conn, path, {"dark": {**thumbs.DEFAULTS["dark"], "relief": "off"}})
    have = thumbs.status(conn, path)["have"]
    assert have == {"light": {"50": "12.3.4"}, "dark": {}}
    assert not list((thumbs.folder(path) / "dark").glob("*.jpg"))
    # an image drawn with the old look is not taken
    old = state["versions"]["dark"]
    assert not thumbs.store(conn, path, "dark", 50, old, "12.3.4", JPEG)
    with pytest.raises(ValueError):
        thumbs.save_settings(conn, path, {"light": {"source": "evil"}})


def test_records_per_person(conn):
    found = storage.records(conn)
    assert found["persons"] == [{"id": "a", "label": "Ann"}]
    rows = {r["label"]: r["counts"] for g in found["groups"] for r in g["rows"]}
    assert rows == {"Activities": {"a": 102}, "With a GPS route": {"a": 102}}
    # every query runs against the schema
    for _, group in storage.RECORDS:
        for _, _, query in group:
            list(query(conn)) if callable(query) else conn.execute(query).fetchall()


def test_activities_by_origin(conn):
    paths = [
        ("@uploads/a/garmin-1.zip", "1.fit", "Garmin API"),
        ("@uploads/a/x-strava.zip", "activities/2.fit.gz", "Strava export"),
        ("@uploads/_folder/a/3.fit", "", "Watched folder"),
        ("a/4.fit", "", "Watched folder"),
        ("@uploads/a/20260101T000000Z-5.fit", "", "Upload"),
    ]
    for i, (rel, member, _) in enumerate(paths, start=1):
        conn.execute(
            """INSERT INTO files (person_id, rel_path, zip_member, size, mtime, status,
                   activity_id, first_seen, last_seen)
               VALUES ('a', ?, ?, 1, 1, 'imported', ?, 'x', 'x')""",
            (rel, member, i),
        )
    rows = storage.records(conn)["groups"][0]["rows"]
    found = {r["source"]: r["counts"]["a"] for r in rows if r["label"] == "Activities"}
    assert found == {
        "All sources": 102,
        "Garmin API": 1,
        "Strava export": 1,
        "Watched folder": 2,
        "Upload": 1,
    }
