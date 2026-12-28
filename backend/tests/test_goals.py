"""Goals (goals.py): what is kept, and how far the running period is."""

from datetime import date

import pytest
from starlette.testclient import TestClient

from trailbook import db, goals
from trailbook.api import create_app


def add(c, start, group="ride", km=10.0, offset=0, excluded=0):
    c.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, category,
                                   activity_type, importer_version, distance_m, time_s, excluded)
           VALUES ('anna', ?, ?, ?, ?, ?, 1, ?, 3600, ?)""",
        (start + group, start, offset, group, group, km * 1000, excluded),
    )


@pytest.fixture
def anna(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('anna', 'Anna')")
    return conn


def goal(c, **over):
    body = {"sport": "ride", "measure": "distance", "period": "year", "target": 1200, **over}
    return goals.save(c, "anna", body)


def test_year_with_monthly_check(anna):
    add(anna, "2025-12-31T23:30:00Z", km=7, offset=3600)  # already 1 January where it was
    add(anna, "2025-12-31T10:00:00Z", km=500)
    add(anna, "2026-01-10T10:00:00Z", km=43)
    add(anna, "2026-03-02T10:00:00Z", km=120)
    add(anna, "2026-03-03T10:00:00Z", km=99, excluded=1)
    add(anna, "2026-03-03T10:00:00Z", "run", km=20)
    goal(anna, monthly=True)
    (g,) = goals.progress(anna, "anna", date(2026, 3, 15))
    assert g["done"] == pytest.approx(170)
    assert g["months"] == pytest.approx([50, 0, 120])
    assert g["expected"] == pytest.approx(1200 * 73 / 365)  # the days that are over
    assert g["days_left"] == 292


def test_periods_and_measures(anna):
    add(anna, "2026-03-01T10:00:00Z")  # a Sunday
    add(anna, "2026-03-02T10:00:00Z", "run")
    goal(anna, sport="", measure="count", period="week", target=3, monthly=True)
    goal(anna, sport="", measure="time", period="month", target=10)
    week, month = goals.progress(anna, "anna", date(2026, 3, 2))
    assert (week["done"], week["days_left"], week["expected"]) == (1, 7, 0)
    assert week["monthly"] is False and "months" not in week  # only of a yearly goal
    assert month["done"] == pytest.approx(2)


def test_what_is_refused(anna):
    first = goal(anna)
    for bad in ({"target": 0}, {"target": "5"}, {"target": float("nan")}, {"sport": "x"},
                {"measure": "x"}, {"period": "day"}, {}):  # fmt: skip
        with pytest.raises(goals.GoalError):
            goal(anna, **bad)  # the last one: the same goal again
    other = goal(anna, period="month")
    with pytest.raises(goals.GoalError):
        goals.save(anna, "anna", {"sport": "ride", "measure": "distance", "period": "year",
                                  "target": 5}, other)  # fmt: skip
    goals.save(anna, "anna", {"sport": "ride", "measure": "distance", "period": "year",
                              "target": 5}, first)  # fmt: skip
    assert goals.progress(anna, "anna", date(2026, 1, 1))[0]["target"] == 5


def test_api(tmp_path):
    path = tmp_path / "t.db"
    c = db.connect(path)
    c.execute("INSERT INTO persons (id, label) VALUES ('anna', 'Anna'), ('ben', 'Ben')")
    c.close()
    client = TestClient(create_app(path))
    body = {"sport": "run", "measure": "distance", "period": "month", "target": 100}
    made = client.post("/api/goals/anna", json=body)
    assert made.status_code == 201
    url = f"/api/goals/anna/{made.json()['id']}"
    assert client.post("/api/goals/anna", json=body).status_code == 400
    assert client.post("/api/goals/nobody", json=body).status_code == 404
    assert client.put(url.replace("anna", "ben"), json=body).status_code == 404
    assert client.put(url, json={**body, "target": 120}).status_code == 200
    got = client.get("/api/goals/anna?today=2026-02-28").json()
    assert got["goals"][0]["target"] == 120 and got["goals"][0]["days_left"] == 1
    assert ["run", "Running"] in got["options"]["sports"]
    assert {p["id"]: p["goals"] for p in client.get("/api/persons").json()}["anna"] == 1
    client.delete(url.replace("anna", "ben"))
    assert client.get("/api/goals/anna").json()["goals"]
    assert client.delete(url).status_code == 204
    assert not client.get("/api/goals/anna").json()["goals"]
