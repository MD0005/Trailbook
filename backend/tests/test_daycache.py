"""The values of a day kept ready (daycache): worked out once, and again after a change."""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing

import pytest

from trailbook import analysis, daycache, db, garminsleep, nights, recovery


@pytest.fixture
def alice(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    return conn


def _rest(conn, day: str, bpm: int) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO garmin_days (person_id, day, summary, fetched_at)"
        " VALUES ('alice', ?, ?, 'x')",
        (day, json.dumps({"heartRate": {"restingValue": bpm}})),
    )


def _days(conn) -> list:
    return [
        (d["day"], d["resting_hr"])
        for d in recovery.days(conn, "alice", "2026-01-01", "2026-12-31")
    ]


def _kept(conn, kind: str) -> dict:
    return dict(conn.execute("SELECT day, data FROM day_cache WHERE kind = ?", (kind,)).fetchall())


def test_worked_out_once(alice, monkeypatch):
    _rest(alice, "2026-03-01", 50)
    _rest(alice, "2026-03-03", 52)
    assert _days(alice) == [("2026-03-01", 50), ("2026-03-03", 52)]
    assert _kept(alice, "day")["2026-03-02"] == "null"  # an empty day is known to be empty
    monkeypatch.setattr(recovery, "_days", lambda *a: pytest.fail("worked out again"))
    assert _days(alice) == [("2026-03-01", 50), ("2026-03-03", 52)]


def test_a_change_works_the_day_out_again(alice):
    _rest(alice, "2026-03-01", 50)
    _rest(alice, "2026-03-03", 52)
    _days(alice)
    _rest(alice, "2026-03-02", 51)  # a gap filled later
    _rest(alice, "2026-03-03", 60)
    _rest(alice, "2026-03-04", 61)
    assert [bpm for _, bpm in _days(alice)] == [50, 51, 60, 61]
    alice.execute("UPDATE garmin_days SET summary = '{}' WHERE day = '2026-03-03'")
    alice.execute("DELETE FROM garmin_days WHERE day = '2026-03-01'")
    assert [bpm for _, bpm in _days(alice)] == [51, 61]


def test_a_night_stored_by_garmin_sleep(alice):
    night = {"sleepStartTimestampLocal": 1_772_400_000_000,
             "sleepEndTimestampLocal": 1_772_428_800_000, "sleepTimeSeconds": 28_000}  # fmt: skip
    assert garminsleep.store(alice, "alice", "2026-03-02", "sleep", night)
    assert nights.nights(alice, "alice", "2026-03-01", "2026-03-31")[0]["sleep"] == 28_000
    assert garminsleep.store(
        alice, "alice", "2026-03-02", "sleep", {**night, "sleepTimeSeconds": 28_500}
    )
    assert nights.nights(alice, "alice", "2026-03-01", "2026-03-31")[0]["sleep"] == 28_500


def test_files_clear_their_day_and_the_next(alice):
    file = alice.execute(
        "INSERT INTO files (person_id, rel_path, size, mtime, status, first_seen, last_seen)"
        " VALUES ('alice', 'a.fit', 1, 0, 'skipped', '', '')"
    ).lastrowid
    for day in ("2026-03-01", "2026-03-04"):
        alice.execute(
            "INSERT INTO fit_wellness VALUES (?, ?, 'rhr', ?)",
            (file, day, json.dumps({"resting": 50})),
        )
    assert [d for d, _ in _days(alice)] == ["2026-03-01", "2026-03-04"]
    alice.execute("INSERT INTO fit_wellness VALUES (?, '2026-03-02', 'hr', '{}')", (file,))
    assert set(_kept(alice, "day")) == {"2026-03-01", "2026-03-04"}
    alice.execute("DELETE FROM files WHERE id = ?", (file,))  # its values go with it
    assert _kept(alice, "day") == {} and _days(alice) == []


def test_a_file_given_to_another_person(alice):
    alice.execute("INSERT INTO persons (id, label) VALUES ('bob', 'Bob')")
    file = alice.execute(
        "INSERT INTO files (person_id, rel_path, size, mtime, status, first_seen, last_seen)"
        " VALUES ('alice', 'a.fit', 1, 0, 'skipped', '', '')"
    ).lastrowid
    alice.execute(
        "INSERT INTO fit_wellness VALUES (?, '2026-03-01', 'rhr', '{\"resting\": 50}')", (file,)
    )
    _rest(alice, "2026-03-02", 51)
    assert [bpm for _, bpm in _days(alice)] == [50, 51]
    alice.execute("UPDATE files SET person_id = 'bob' WHERE id = ?", (file,))
    assert [bpm for _, bpm in _days(alice)] == [51]


def test_another_version_is_not_read(alice, monkeypatch):
    _rest(alice, "2026-03-01", 50)
    _days(alice)
    alice.execute("UPDATE day_cache SET data = '{\"wrong\": 1}'")
    monkeypatch.setattr(daycache, "STAMP", "next")
    assert _days(alice) == [("2026-03-01", 50)]


def test_long_stretches_in_parts():
    assert daycache._missing({"2026-01-02": None}, "2026-01-01", "2026-01-04") == [
        ("2026-01-01", "2026-01-01"),
        ("2026-01-03", "2026-01-04"),
    ]
    parts = daycache._missing({}, "2025-01-01", "2025-12-31")
    assert parts[0] == ("2025-01-01", "2025-04-02") and parts[-1][1] == "2025-12-31"
    assert len(parts) == 4


def test_busy_changed_or_read_only_database(tmp_path):
    path = tmp_path / "t.db"
    with closing(db.connect(path)) as c, closing(db.connect(path)) as other:
        c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
        _rest(c, "2026-03-01", 50)
        other.execute("BEGIN IMMEDIATE")  # an import writes: the page neither waits nor fails
        assert _days(c) == [("2026-03-01", 50)]
        assert _kept(c, "day") == {} and not c.in_transaction
        other.execute("ROLLBACK")
        assert c.execute("PRAGMA busy_timeout").fetchone()[0] == 10000

        def while_imported(start, end):  # the data change after they were read
            found = recovery._days(c, "alice", start, end)
            _rest(other, "2026-03-01", 70)
            return found

        daycache.values(c, "alice", "day", "2026-03-01", "2026-03-01", while_imported)
        assert _kept(c, "day") == {}  # the old value is not kept
        assert _days(c) == [("2026-03-01", 70)]
        c.execute("DELETE FROM day_cache")
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as ro:
        ro.row_factory = sqlite3.Row
        assert _days(ro) == [("2026-03-01", 70)]


def test_prepare_keeps_every_kind(alice):
    _rest(alice, "2026-03-01", 50)
    daycache.prepare(alice, "alice")
    kinds = {k for (k,) in alice.execute("SELECT kind FROM day_cache")}
    assert kinds == {"night", "beside", "day", "hours", "steps"}


def test_watch_lookup_is_watch_days():
    history = [
        ("2026-01-01", {"ftp": None, "hr_max": 190}),
        ("2026-02-01", {"ftp": 250, "hr_max": None}),
        ("2026-02-01", {"ftp": 255, "hr_max": 188}),
        ("2026-03-01", {"ftp": 260, "hr_max": None}),
    ]
    on = analysis.watch_lookup(history)
    for day in ("2025-12-01", "2026-01-01", "2026-01-15", "2026-02-01", "2026-02-20", "2026-04-01"):
        assert on(day) == analysis.watch_days(history, day)


def _heart(conn, day: str, first_ms: int, values: list) -> None:
    rows = [[first_ms + i * 600_000, v] for i, v in enumerate(values)]
    assert garminsleep.store(conn, "alice", day, "heart_rate", {"heartRateValues": rows})


def test_the_evening_before_counts_for_the_nights_around(alice):
    bed = 1_772_406_000_000  # 2026-03-01 23:00 UTC
    for n, day in enumerate(("2026-03-02", "2026-03-03")):
        times = {"start": bed + n * 86_400_000, "end": bed + n * 86_400_000 + 8 * 3_600_000}
        night = {f"sleep{end.capitalize()}Timestamp{zone}": ms
                 for end, ms in times.items() for zone in ("Local", "GMT")}  # fmt: skip
        assert garminsleep.store(
            alice, "alice", day, "sleep", {**night, "sleepTimeSeconds": 28_000}
        )

    def low():
        return nights.detail(alice, "alice", "2026-03-03")["around"][0]["hr_low"]

    _heart(alice, "2026-03-02", bed + 7_200_000, [50, 52])
    assert low() == 50
    _heart(alice, "2026-03-01", bed, [44])  # stored later: the same night before midnight
    assert low() == 44
