import logging

from trailbook import applog, db, garminweb, weather


def test_progress_lines(caplog):
    caplog.set_level(logging.INFO, logger="trailbook.weather")
    p = applog.Progress("weather", "Weather")
    p.finish()  # nothing ran: no line
    assert p.due(now=0)
    p.note("travel day weather 3", now=0)
    assert not p.due(now=p.EVERY_S)  # nothing fetched since: no line
    p.answered(now=10)
    p.answered(now=20)
    assert not p.due(now=60)
    assert p.due(now=p.EVERY_S)
    p.note("travel day weather 1", now=p.EVERY_S)
    p.finish()
    assert [r.getMessage() for r in caplog.records] == [
        "Weather: started, to get: travel day weather 3",
        "Weather: 2 fetched so far, to get: travel day weather 1",
        "Weather: finished, 2 fetched",
    ]


def test_progress_outage_is_two_lines(caplog):
    caplog.set_level(logging.INFO, logger="trailbook.weather")
    p = applog.Progress("weather", "Weather")
    p.note("x 5", now=0)
    for t in (10, 700, 1400):  # three failed tries, one warning
        p.failed("server not available (HTTP 502)", 600, now=t)
    p.answered(now=1800)
    p.finish()
    assert [r.getMessage() for r in caplog.records] == [
        "Weather: started, to get: x 5",
        "Weather: paused, server not available (HTTP 502); next try in 10 min",
        "Weather: continues, the server answers again (paused 30 min)",
        "Weather: finished, 1 fetched",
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
