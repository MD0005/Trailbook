"""Values kept per activity (actcache.py): used again, and worked out again after any change."""

import sqlite3

import pytest

from trailbook import actcache, db, streams, suggest, tilechart


@pytest.fixture
def conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    c.execute("INSERT INTO persons (id, label) VALUES ('ann', 'Ann')")
    c.execute(
        """INSERT INTO activities (id, person_id, fit_uid, importer_version, start_time_utc,
                                   activity_type, category, workout, time_s, max_hr, zones,
                                   watch_lthr, watch_hr_rest)
           VALUES (1, 'ann', 'a1', 1, '2026-03-01T08:00:00Z', 'running', 'run', 'easy',
                   1200, 180,
                   '{"hr":{"bounds":[95,114,133,152,171,190],"times":[0,0,0,1,0,0]}}', 165, 50)"""
    )
    _stream(c, "time", [float(i) for i in range(1200)])
    _stream(c, "hr", [120.0] * 600 + [170.0] * 600)
    yield c
    c.close()


def _stream(c, channel, values):
    encoding, blob = streams.encode(values, "f32")
    c.execute(
        "INSERT INTO streams (activity_id, channel, encoding, length, data) VALUES (1, ?, ?, ?, ?)",
        (channel, encoding, len(values), blob),
    )


def _kept(c):
    return {r[0] for r in c.execute("SELECT kind FROM activity_cache")}


LIMS = (147.0, 165.0)


def test_kept_values_are_the_same_and_used(conn, monkeypatch):
    chart, levels = tilechart.tile_chart(conn, 1), suggest._by_limits(conn, 1, LIMS)
    assert [b[3] for b in chart["bars"]] == [2, 4]
    assert levels == [600.0, 0.0, 599.0]
    assert _kept(conn) == {"tile", "levels"}
    monkeypatch.setattr(streams, "decode", lambda *a: pytest.fail("read again"))
    assert tilechart.tile_chart(conn, 1) == chart
    assert suggest._by_limits(conn, 1, LIMS) == levels


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE activities SET workout_override = 'long' WHERE id = 1",
        "UPDATE streams SET length = length WHERE channel = 'hr'",
        "DELETE FROM streams WHERE channel = 'hr'",
        "INSERT INTO laps (activity_id, idx) VALUES (1, 0)",
        "DELETE FROM activities WHERE id = 1",
    ],
)
def test_a_change_of_the_activity_clears_them(conn, change):
    tilechart.tile_chart(conn, 1)
    suggest._by_limits(conn, 1, LIMS)
    conn.execute(change)
    assert _kept(conn) == set()


def test_other_thresholds_work_them_out_again(conn):
    before = tilechart.tile_chart(conn, 1)["bars"]
    suggest._by_limits(conn, 1, LIMS)
    # set in Settings: the activity itself does not change
    conn.execute(
        "INSERT INTO person_thresholds (person_id, valid_from, hr_rest)"
        " VALUES ('ann', '2026-01-01', 90)"
    )
    after = tilechart.tile_chart(conn, 1)["bars"]
    assert after[0][2] < before[0][2]  # the scale starts higher
    assert suggest._by_limits(conn, 1, (110.0, 165.0)) == [0.0, 600.0, 599.0]


def test_a_new_version_works_them_out_again(conn, monkeypatch):
    chart = tilechart.tile_chart(conn, 1)
    conn.execute("UPDATE activity_cache SET data = '1'")
    assert tilechart.tile_chart(conn, 1) == 1
    monkeypatch.setattr(actcache, "STAMP", "next")
    assert tilechart.tile_chart(conn, 1) == chart


def test_works_without_writing(conn, tmp_path):
    c = sqlite3.connect(f"file:{tmp_path / 't.db'}?mode=ro", uri=True, isolation_level=None)
    c.row_factory = sqlite3.Row
    assert tilechart.tile_chart(c, 1) == tilechart.tile_chart(conn, 1)
    c.close()
