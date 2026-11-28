"""Planned workouts: templates, estimates, intervals.icu text and the sync (fake transport)."""

import json
from datetime import date, timedelta

import pytest

from trailbook import db, icu, planner

HR = [100, 120, 140, 155, 168, 185]


@pytest.fixture
def conn():
    c = db.connect(":memory:")
    c.execute("INSERT INTO persons (id, label) VALUES ('p', 'P')")
    return c


def ctx():
    return {
        "run": {"hr": HR, "power": None, "from": "2026-11-01", "speed": 3.0},
        "ride": {"hr": HR, "power": [0, 140, 190, 230, 270, 320, 400, 500], "from": None,
                 "speed": 8.0},
    }  # fmt: skip


def test_starters_are_added_once(conn):
    first = planner.templates(conn, "p")
    assert [w["name"] for w in first][:2] == ["5 × 1 km VO2max", "3 × 10 min threshold"]
    conn.execute("DELETE FROM workout_templates WHERE id = ?", (first[0]["id"],))
    assert len(planner.templates(conn, "p")) == len(planner.STARTERS) - 1


def test_clean_rejects_what_garmin_would_not_get():
    base = {"name": "x", "sport": "run", "target": "hr"}
    with pytest.raises(planner.PlanError):
        planner.clean({**base, "target": "power", "steps": [planner.STARTERS[0]["steps"][0]]})
    step = {"type": "active", "length": {"kind": "lap", "value": 1}, "target": None}
    with pytest.raises(planner.PlanError):
        planner.clean({**base, "steps": [step]})
    with pytest.raises(planner.PlanError):
        planner.clean({**base, "steps": []})


def test_a_rest_over_a_distance_is_a_recovery():
    step = {"type": "rest", "length": {"kind": "distance", "value": 400}, "target": None}
    base = {"name": "x", "sport": "run", "target": "hr"}
    w = planner.clean({**base, "steps": [step]})
    assert w["steps"][0]["type"] == "recovery"
    # one saved before: estimated as moving, not as 400 m standing still
    moving = planner.estimate({**base, "steps": [step]}, ctx())
    assert moving["duration_s"] == planner.estimate(w, ctx())["duration_s"] < 200
    standing = {**step, "length": {"kind": "time", "value": 60}}
    e = planner.estimate(planner.clean({**base, "steps": [standing]}), ctx())
    assert (e["duration_s"], e["distance_m"]) == (60, 0)


def test_estimate_and_kind():
    w = planner.clean(planner.STARTERS[0])
    e = planner.estimate(w, ctx())
    assert e["kind"] == "intervals"
    assert e["steps"] == 5  # warm-up, repeat + 2, cool-down
    assert len(e["blocks"]) == 1 + 5 * 2 + 1
    assert e["blocks"][-1][1] == pytest.approx(1.0)
    step = {"type": "active", "length": {"kind": "time", "value": 2400}, "target": {"zone": [2, 2]}}
    easy = planner.clean({"name": "e", "sport": "run", "target": "hr", "steps": [step]})
    assert planner.estimate(easy, ctx())["kind"] == "easy"


def test_icu_text_uses_numbers():
    w = planner.clean(planner.STARTERS[0])
    text = planner.icu_text(w, ctx(), {"lthr": 170})
    assert "Main set 5x" in text
    assert "- 1km 99-109% LTHR" in text  # zone 5 = 168-185 bpm
    assert text.startswith("Warmup\n- Warm-up 15m")
    ride = planner.clean(planner.STARTERS[2])
    assert "- 20m 230-270w" in planner.icu_text(ride, ctx(), {})
    with pytest.raises(planner.PlanError):
        planner.icu_text(w, ctx(), {})  # no LTHR nor max HR in intervals.icu


class FakeIcu:
    def __init__(self):
        self.calls = []

    def __call__(self, method, url, headers, body):
        self.calls.append((method, url, json.loads(body) if body else None))
        if url.endswith("/athlete/0"):
            return 200, json.dumps({"id": "i1", "name": "P", "sportSettings": [
                {"types": ["Run"], "lthr": 170, "max_hr": 190}]}).encode()  # fmt: skip
        if method == "POST":
            return 200, b'{"id": 77}'
        return 200, b"{}"


def test_place_send_move_remove(conn, monkeypatch):
    monkeypatch.setattr(planner, "context", lambda c, pid: ctx())
    t = planner.templates(conn, "p")[0]
    day = (date.today() + timedelta(days=2)).isoformat()
    pid = icu.place(conn, "p", t["id"], day)
    # no key: nothing to send, and the calendar says why
    assert icu.next_due(conn) is None
    assert "API key" in icu.planned(conn, "p", day, day)[0]["sync"]
    fake = FakeIcu()
    icu.set_account(conn, "p", "abcdefghijkl")
    assert icu.sync_due(conn, fake) == 1
    post = next(c for c in fake.calls if c[0] == "POST")
    assert post[2]["start_date_local"] == f"{day}T00:00:00"
    assert post[2]["type"] == "Run" and "Main set 5x" in post[2]["description"]
    assert icu.planned(conn, "p", day, day)[0]["sync"] is None
    # moved: waits its minute, then updates the same event
    later = (date.today() + timedelta(days=3)).isoformat()
    icu.move(conn, pid, later)
    assert icu.sync_due(conn, fake) == 0
    conn.execute("UPDATE planned_workouts SET send_after = '2000-01-01T00:00:00Z'")
    assert icu.sync_due(conn, fake) == 1
    assert fake.calls[-1][0] == "PUT" and fake.calls[-1][1].endswith("/events/77")
    icu.remove(conn, pid)
    assert icu.planned(conn, "p", later, later) == []
    assert icu.sync_due(conn, fake) == 1
    assert fake.calls[-1][0] == "DELETE"
    assert not conn.execute("SELECT 1 FROM planned_workouts").fetchone()


def test_no_planning_in_the_past(conn):
    t = planner.templates(conn, "p")[0]
    with pytest.raises(planner.PlanError):
        icu.place(conn, "p", t["id"], (date.today() - timedelta(days=1)).isoformat())


def test_new_starters_reach_people_seeded_before(conn):
    conn.execute("INSERT INTO settings (key, value) VALUES ('workouts_seeded:p', '1')")
    names = [w["name"] for w in planner.templates(conn, "p")]
    assert names == [w["name"] for w in planner.STARTERS[4:]]
    assert len(planner.templates(conn, "p")) == len(planner.STARTERS) - 4


def test_pace_target_goes_as_share_of_threshold_pace():
    step = {"type": "active", "length": {"kind": "distance", "value": 1000},
            "target": {"pace": [265, 255]}}  # fmt: skip
    w = planner.clean({"name": "p", "sport": "run", "target": "pace", "steps": [step]})
    assert w["steps"][0]["target"] == {"pace": [255, 265]}  # fast first
    assert "- 1km 94-98% Pace" in planner.icu_text(w, ctx(), {"threshold_pace": 4.0})
    with pytest.raises(planner.PlanError):
        planner.icu_text(w, ctx(), {"lthr": 170})  # no threshold pace in intervals.icu
    e = planner.estimate(w, ctx())
    assert e["duration_s"] == 260  # 1 km at its own pace
    with pytest.raises(planner.PlanError):
        planner.clean({"name": "p", "sport": "ride", "target": "pace", "steps": [step]})


def test_editing_a_planned_workout_leaves_its_template(conn, monkeypatch):
    monkeypatch.setattr(planner, "context", lambda c, pid: ctx())
    t = planner.templates(conn, "p")[0]
    day = (date.today() + timedelta(days=1)).isoformat()
    pid = icu.place(conn, "p", t["id"], day)
    conn.execute("UPDATE planned_workouts SET sync_state = 'sent', icu_event_id = '9'")
    icu.update(conn, pid, {**planner.STARTERS[1], "name": "Changed"})
    row = conn.execute("SELECT * FROM planned_workouts").fetchone()
    assert row["name"] == "Changed" and row["sync_state"] == "pending"
    assert planner.templates(conn, "p")[0]["name"] == t["name"]


# ---- the calendar changes while a request is on its way ------------------------------------


def _in(days):
    return (date.today() + timedelta(days=days)).isoformat()


def _make_due(c):
    c.execute("UPDATE planned_workouts SET send_after = '2000-01-01T00:00:00Z'")


def _file_calendar(tmp_path, monkeypatch, count=1):
    """A calendar in a file (the page and the sync have their own connections) with `count`
    workouts due now."""
    monkeypatch.setattr(planner, "context", lambda c, pid: ctx())
    path = tmp_path / "t.db"
    c = db.connect(path)
    c.execute("INSERT INTO persons (id, label) VALUES ('p', 'P')")
    icu.set_account(c, "p", "abcdefghijkl")
    template = planner.templates(c, "p")[0]["id"]
    ids = [icu.place(c, "p", template, _in(1)) for _ in range(count)]
    _make_due(c)
    return c, db.connect(path, apply_migrations=False), ids, template


class During(FakeIcu):
    """FakeIcu that runs `action` while the first change of an event is on its way; that
    request answers `status`."""

    def __init__(self, action=None, status=200):
        super().__init__()
        self.action, self.status, self.events = action, status, 0

    def __call__(self, method, url, headers, body):
        answer = super().__call__(method, url, headers, body)
        if method == "GET":
            return answer
        action, self.action = self.action, None
        if action:
            action()
            if self.status != 200:
                return self.status, b"no"
        if method == "POST":
            self.events += 1
            return 200, json.dumps({"id": 76 + self.events}).encode()
        return answer

    def changes(self):
        return [(m, u.rsplit("/", 1)[1], b and b["start_date_local"][:10])
                for m, u, b in self.calls if m != "GET"]  # fmt: skip


def _rows(c):
    sql = "SELECT day, sync_state, icu_event_id, sending FROM planned_workouts ORDER BY id"
    return [tuple(r) for r in c.execute(sql)]


@pytest.mark.parametrize("status", [200, 500, 400])
def test_moved_while_being_sent(tmp_path, monkeypatch, status):
    c, page, (pid,), _ = _file_calendar(tmp_path, monkeypatch)
    fake = During(lambda: icu.move(page, pid, _in(5)), status)
    icu.sync_due(c, fake)
    event = "77" if status == 200 else None
    assert _rows(c) == [(_in(5), "pending", event, 0)]
    _make_due(c)
    icu.sync_due(c, fake)
    expected = ("PUT", "77", _in(5)) if event else ("POST", "events", _in(5))
    assert fake.changes()[-1] == expected
    assert _rows(c)[0][1] == "sent"


def test_removed_while_first_sent(tmp_path, monkeypatch):
    c, page, (pid,), _ = _file_calendar(tmp_path, monkeypatch)
    fake = During(lambda: icu.remove(page, pid))
    icu.sync_due(c, fake)
    assert icu.planned(c, "p", _in(0), _in(9)) == []
    assert icu.next_due(c) is not None
    icu.sync_due(c, fake)
    assert fake.changes()[-1] == ("DELETE", "77", None) and _rows(c) == []


def test_removed_while_the_send_fails(tmp_path, monkeypatch):
    c, page, (pid,), _ = _file_calendar(tmp_path, monkeypatch)
    fake = During(lambda: icu.remove(page, pid), status=400)
    icu.sync_due(c, fake)
    assert icu.planned(c, "p", _in(0), _in(9)) == []
    icu.sync_due(c, fake)
    assert len(fake.changes()) == 1 and _rows(c) == []  # nothing there to remove


def test_removed_while_updated(tmp_path, monkeypatch):
    c, page, (pid,), _ = _file_calendar(tmp_path, monkeypatch)
    icu.sync_due(c, During())
    icu.move(c, pid, _in(2))
    _make_due(c)
    fake = During(lambda: icu.remove(page, pid))
    icu.sync_due(c, fake)
    assert icu.planned(c, "p", _in(0), _in(9)) == []
    icu.sync_due(c, fake)
    assert fake.changes()[-1][:2] == ("DELETE", "77") and _rows(c) == []


def test_replaced_while_first_sent(tmp_path, monkeypatch):
    c, page, (pid,), template = _file_calendar(tmp_path, monkeypatch)

    def replace():
        icu.remove(page, pid)
        assert icu.place(page, "p", template, _in(5)) != pid  # the row is still taken

    fake = During(replace)
    icu.sync_due(c, fake)
    _make_due(c)
    icu.sync_due(c, fake)
    assert sorted(m for m, _, _ in fake.changes()) == ["DELETE", "POST", "POST"]
    assert _rows(c) == [(_in(5), "sent", "78", 0)]


def test_a_later_workout_changed_while_an_earlier_one_is_sent(tmp_path, monkeypatch):
    c, page, (_, second, third), _ = _file_calendar(tmp_path, monkeypatch, count=3)

    def change():
        icu.remove(page, second)
        icu.move(page, third, _in(5))

    fake = During(change)
    assert icu.sync_due(c, fake) == 1
    assert fake.changes() == [("POST", "events", _in(1))]
    assert [(r[0], r[1]) for r in _rows(c)] == [(_in(1), "sent"), (_in(5), "pending")]
