"""Garmin badges and their points: the list, the days of repeated badges, what the pages get."""

import asyncio
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from trailbook import db, garminbadges
from trailbook.api import create_app

TODAY = date(2026, 7, 10)
FLOOR = date(2026, 1, 1)


class Refused(Exception):
    pass


LIB = SimpleNamespace(exceptions=SimpleNamespace(GarminAPIError=Refused))


def badge(badge_id, day, points=1, times=1, start="2020-01-01"):
    return {
        "badgeId": badge_id, "badgeKey": f"b{badge_id}", "badgeName": f"Badge {badge_id}",
        "badgePoints": points, "badgeEarnedDate": f"{day}T07:30:00.0",
        "badgeEarnedNumber": times, "badgeStartDate": f"{start}T00:00:00.0",
    }  # fmt: skip


class Garmin:
    """The earned list and the badge ids of single days."""

    def __init__(self, earned, days=None):
        self.earned, self.days = earned, days or {}
        self.refused: set[str] = set()
        self.asked: list[str] = []

    async def _request(self, method, url, params=None):
        self.asked.append(url.rsplit("/", 1)[-1])
        if self.asked[-1] in self.refused:
            raise Refused("500")
        if url.endswith("/earned"):
            return self.earned
        return [{"badgeId": i} for i in self.days.get(self.asked[-1], [])]


@pytest.fixture
def person(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    return "alice"


def run(conn, garmin, today=TODAY, floor=FLOOR):
    asyncio.run(garminbadges.fetch(conn, garmin, LIB, "", "alice", "abc", floor, today, 0))


def test_points_are_counted_by_day(conn, person):
    run(
        conn,
        Garmin([badge(1, "2026-07-01", 4), badge(2, "2026-07-01", 1), badge(3, "2026-07-05", 8)]),
    )
    assert garminbadges.by_day(conn, person) == {
        "2026-07-01": {"points": 5, "badges": 2},
        "2026-07-05": {"points": 8, "badges": 1},
    }
    assert garminbadges.undated(conn, person) == {"points": 0, "badges": 0}


def test_earlier_times_of_a_repeated_badge_get_their_days(conn, person):
    garmin = Garmin(
        [badge(1, "2026-07-08", 4, times=3), badge(2, "2026-06-01")],
        {"2026-07-08": [1], "2026-06-20": [1], "2026-06-03": [1]},
    )
    run(conn, garmin)
    assert garminbadges.by_day(conn, person) == {
        day: {"points": 4, "badges": 1} for day in ("2026-06-03", "2026-06-20", "2026-07-08")
    } | {"2026-06-01": {"points": 1, "badges": 1}}
    # newest first, and no day further back than the last time found
    assert garmin.asked[1] == "2026-07-09" and garmin.asked[-1] == "2026-06-03"
    assert garminbadges.to_search(conn, person, FLOOR, TODAY) == []
    # the same day: nothing more is asked; the next day only the list
    asked = len(garmin.asked)
    run(conn, garmin)
    assert len(garmin.asked) == asked
    run(conn, garmin, today=TODAY + timedelta(days=1))
    assert garmin.asked[asked:] == ["earned"]


def test_the_search_goes_on_over_the_runs(conn, person):
    garmin = Garmin([badge(1, "2026-07-08", 4, times=2)], {"2026-02-01": [1]})
    run(conn, garmin)
    assert len(garmin.asked) == 1 + garminbadges.DAYS_PER_RUN
    assert garminbadges.undated(conn, person) == {"points": 4, "badges": 1}
    run(conn, garmin)
    assert len(set(garmin.asked)) == len(garmin.asked)  # no day twice
    assert garmin.asked[-1] == "2026-02-01"
    assert garminbadges.undated(conn, person)["points"] == 0


def test_the_search_ends_where_the_badge_begins(conn, person):
    garmin = Garmin([badge(1, "2026-07-08", times=5, start="2026-07-01")])
    run(conn, garmin)
    assert garmin.asked[-1] == "2026-06-30"
    assert garminbadges.to_search(conn, person, FLOOR, TODAY) == []
    assert garminbadges.undated(conn, person)["badges"] == 4


def test_a_day_beside_is_the_same_time(conn, person):
    """The list gives the UTC day, a day's own answer the local one."""
    garmin = Garmin([badge(1, "2026-07-04", 8, times=2)], {"2026-07-05": [1], "2026-06-30": [1]})
    run(conn, garmin)
    assert list(garminbadges.by_day(conn, person)) == ["2026-06-30", "2026-07-05"]
    # the list comes again the next day: the sure day stays
    run(conn, garmin, today=TODAY + timedelta(days=1))
    assert list(garminbadges.by_day(conn, person)) == ["2026-06-30", "2026-07-05"]


def test_a_new_time_is_added_by_the_list(conn, person):
    garmin = Garmin([badge(1, "2026-07-01", 4)])
    run(conn, garmin)
    garmin.earned = [badge(1, "2026-07-10", 4, times=2)]
    run(conn, garmin, today=TODAY + timedelta(days=1))
    assert list(garminbadges.by_day(conn, person)) == ["2026-07-01", "2026-07-10"]
    assert "2026-07-09" not in garmin.asked  # nothing to search for


def test_an_empty_or_refused_answer_changes_nothing(conn, person):
    garmin = Garmin([badge(1, "2026-07-01", 4)])
    run(conn, garmin)
    before = garminbadges.by_day(conn, person)
    garmin.earned = []
    run(conn, garmin, today=TODAY + timedelta(days=1))
    garmin.refused = {"earned"}
    run(conn, garmin, today=TODAY + timedelta(days=2))
    assert garminbadges.by_day(conn, person) == before


def test_a_refused_day_is_asked_once_more_then_given_up(conn, person):
    garmin = Garmin([badge(1, "2026-07-08", times=2, start="2026-07-07")])
    garmin.refused = {"2026-07-07"}
    for _ in range(3):
        run(conn, garmin)
    assert garmin.asked.count("2026-07-07") == garminbadges.TRIES
    assert garminbadges.to_search(conn, person, FLOOR, TODAY) == []


def test_api(tmp_path):
    path = tmp_path / "t.db"
    c = db.connect(path)
    c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    garminbadges.store_list(
        c, "alice", [badge(1, "2025-03-01", 4, times=3), badge(2, "2026-07-01", 8)]
    )
    c.close()
    client = TestClient(create_app(path))
    data = client.get("/api/stats/badges?person=alice").json()
    assert data["days"] == [["2025-03-01", 4, 1], ["2026-07-01", 8, 1]]
    assert data["undated"] == {"points": 8, "badges": 2}
    assert data["total"] == {"points": 20, "badges": 4}
    assert [(b["points"], b["day"]) for b in data["latest"]] == [
        (8, "2026-07-01"),
        (4, "2025-03-01"),
    ]
    url = "/api/stats/totals?person=alice&by=month&badges=1"
    assert client.get(url).json()["badges"] == [
        {"period": "2025-03", "garmin_points": 4}, {"period": "2026-07", "garmin_points": 8},
    ]  # fmt: skip
    assert [b["period"] for b in client.get(url + "&years=2026").json()["badges"]] == ["2026-07"]
    assert "badges" not in client.get("/api/stats/totals?person=alice&by=month").json()
