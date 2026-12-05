import logging

from trailbook import applog, db, garminweb, weather


def test_progress_lines(caplog):
    caplog.set_level(logging.INFO, logger="trailbook.weather")
    p = applog.Progress("weather", "Weather")
    p.finish()  # nothing ran: no line
    assert p.due(now=0)
    p.note("travel day weather 3", now=0)
    p.done = 2
    assert not p.due(now=60)
    assert p.due(now=p.EVERY_S)
    p.note("travel day weather 1", now=p.EVERY_S)
    p.finish()
    assert [r.getMessage() for r in caplog.records] == [
        "Weather: fetching in the background, to get: travel day weather 3",
        "Weather: 2 fetched so far, to get: travel day weather 1",
        "Weather: all fetched (2)",
    ]


def test_remaining_empty(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    assert set(weather.remaining(conn).values()) == {0}
    conn.close()


def test_connect_job_status_nobody(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    assert garminweb.job_status(conn) is None
    conn.execute("INSERT INTO persons (id, label) VALUES ('a', 'A')")
    conn.execute(
        "INSERT INTO garmin_web (person_id, email, created_at)"
        " VALUES ('a', 'a@x', '2026-01-01T00:00:00Z')"
    )
    status = garminweb.job_status(conn)
    assert status["every_h"] == garminweb.RUN_EVERY_H and status["last_run_at"] is None
    conn.close()
