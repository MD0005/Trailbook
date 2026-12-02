"""Sleep and night data from Garmin Connect, against a fake Garmin server (no network)."""

from __future__ import annotations

import json
import urllib.parse
from datetime import date, timedelta

import pytest

from trailbook import api, garmin, garminsleep, merge

TODAY = date(2026, 7, 20)


class FakeSleep:
    """Sleep, curves and day summaries for any day; `empty` days have nothing."""

    def __init__(self):
        self.asked: list[tuple[str, str]] = []  # (what, day or "from..to")
        self.empty: set[str] = set()
        self.status: dict[str, int] = {}  # what -> HTTP status instead of an answer
        self.fail: set[tuple[str, str]] = set()  # (what, day) that answer 504
        self.points = 3  # points of each curve

    def __call__(self, method, url, headers, timeout):
        parsed = urllib.parse.urlparse(url)
        if parsed.path == garmin.TOKEN_PATH:
            return 200, {}, b'{"access_token": "tok", "expires_in": 86400}'
        q = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}
        path = parsed.path
        if path in (garminsleep.SLEEP_PATH, garminsleep.BATTERY_PATH):
            what = "sleep" if path == garminsleep.SLEEP_PATH else "body_battery"
            a, b = date.fromisoformat(q["startDate"]), date.fromisoformat(q["endDate"])
            self.asked.append((what, f"{a}..{b}"))
            days = [a + timedelta(days=k) for k in range((b - a).days + 1)]
            body = [
                self.record(what, d.isoformat()) for d in days if d.isoformat() not in self.empty
            ]
        else:
            if path == garminsleep.HEART_PATH:
                what, day = "heart_rate", q["date"]
            elif path == garminsleep.DAY_PATH:
                what, day = "day", q["calendarDate"]
            else:
                what = "hrv" if path.startswith("/hrv-service/") else "spo2"
                day = path.rsplit("/", 1)[1]
            self.asked.append((what, day))
            if (what, day) in self.fail:
                return 504, {}, b"error code: 504"
            body = None if day in self.empty else self.record(what, day)
        if what in self.status:
            return self.status[what], {}, b"no"
        return 200, {}, json.dumps(body).encode()

    def record(self, what: str, day: str) -> dict:
        series = [[i, 50 + i] for i in range(self.points)]
        return {
            "sleep": {"calendarDate": day, "sleepTimeSeconds": 27000, "deepSleepSeconds": 4000,
                      "sleepScores": {"overall": {"value": 80}}},
            "body_battery": {"date": day, "charged": 50, "bodyBatteryValuesArray": series},
            "heart_rate": {"calendarDate": day, "restingHeartRate": 50, "heartRateValues": series},
            "hrv": {"hrvSummary": {"lastNightAvg": 40},
                    "hrvReadings": [{"hrvValue": 40}] * self.points},
            "spo2": {"avgSleepSpO2": 96, "spO2HourlyAverages": series},
            "day": {"calendarDate": day, "includesWellnessData": True,
                    "bodyBatteryAtWakeTime": 70},
        }[what]  # fmt: skip


@pytest.fixture
def setup(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    garmin.set_account(conn, "alice", "k" * 32, "2026-06-20")
    fake = FakeSleep()
    return conn, fake, garmin.Client("k" * 32, transport=fake, gap_s=0)


def _days(fake, what="heart_rate"):
    return [d for w, d in fake.asked if w == what]


def _stored(conn, day, kind):
    row = conn.execute(
        "SELECT data FROM garmin_sleep WHERE person_id = 'alice' AND day = ? AND kind = ?",
        (day, kind),
    ).fetchone()
    return garminsleep.decode(row[0]) if row else None


def test_history_goes_from_the_newest_day_down_to_download_from(setup):
    conn, fake, client = setup
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    # the 3 recent days and 14 more, newest first, each month asked once
    expected = [(TODAY - timedelta(days=k)).isoformat() for k in range(17)]
    assert _days(fake) == expected
    assert _days(fake, "sleep") == [f"{expected[-1]}..{expected[0]}"]
    kinds = conn.execute("SELECT COUNT(DISTINCT kind), COUNT(*) FROM garmin_sleep").fetchone()
    assert tuple(kinds) == (6, 17 * 6)

    fake.asked.clear()
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    # the recent days again, then the rest down to Download from
    assert _days(fake)[:3] == expected[:3]
    assert _days(fake)[3:] == [f"2026-07-{d:02d}" for d in (3, 2, 1)] + [
        f"2026-06-{d}" for d in range(30, 19, -1)
    ]
    fake.asked.clear()
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert _days(fake) == expected[:3]  # complete: only the recent days


def test_a_poorer_answer_never_replaces_a_richer_one(setup):
    conn, fake, client = setup
    day = TODAY.isoformat()
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    # Garmin dropped the curve and the score later: both stay
    fake.points = 0
    fake.record = lambda what, d, full=fake.record: (
        {**full(what, d), "sleepScores": None, "sleepTimeSeconds": None}
        if what == "sleep" else full(what, d)
    )  # fmt: skip
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert len(_stored(conn, day, "heart_rate")["heartRateValues"]) == 3
    assert len(_stored(conn, day, "hrv")["hrvReadings"]) == 3
    assert _stored(conn, day, "sleep")["sleepScores"]["overall"]["value"] == 80
    assert _stored(conn, day, "sleep")["sleepTimeSeconds"] == 27000
    # a fuller answer does replace
    fake.points = 5
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert len(_stored(conn, day, "heart_rate")["heartRateValues"]) == 5


def test_keep_best():
    old = {"score": 80, "series": [[1, 50], [2, 60]], "note": "a"}
    # newer and as full: its values win
    assert merge.keep_best(old, {**old, "score": 82})["score"] == 82
    # fewer measurements: the stored series and values stay, what was missing is added
    poorer = {"score": 10, "series": [[1, None], [2, None]], "extra": 1}
    assert merge.keep_best(old, poorer) == {**old, "extra": 1}
    # a richer record with one shorter series keeps the longer series
    richer = {"score": 81, "series": [[1, 55]], "note": "b", "a": 1, "b": 2, "c": 3}
    best = merge.keep_best(old, richer)
    assert best["series"] == old["series"] and best["score"] == 81
    # Garmin's "not measured" (-1, -2) does not replace a measurement
    assert merge.keep_best({"stress": 30, "n": 1}, {"stress": -1, "n": 2})["stress"] == 30
    assert merge.keep_best(None, poorer) == poorer
    assert merge.keep_best(old, None) == old


def test_imported_lists_one_row_per_night(setup, tmp_path):
    conn, fake, client = setup
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    # a day with only its own summary (the watch was off at night) gets no sleep row
    conn.execute("DELETE FROM garmin_sleep WHERE day = ? AND kind != 'day'", (TODAY.isoformat(),))
    rows = conn.execute(
        f"SELECT * FROM ({api.IMPORT_ITEMS_SQL}) x WHERE x.kind = 'sleep' ORDER BY x.day DESC"
    ).fetchall()
    assert len(rows) == 16 and rows[0]["day"] == "2026-07-19"
    parts = garminsleep.day_contents(json.loads(rows[0]["summary"]))
    assert parts == [["sleep", 27000], ["score", 80], ["heart_rate", 3], ["hrv", 40],
                     ["body_battery", 52], ["spo2", 96], ["wake_battery", 70]]  # fmt: skip


def test_daily_summaries_keep_what_a_later_answer_lacks(setup):
    conn, _, _ = setup
    full = {"calendarDate": "2026-07-01", "includesWellnessData": True,
            "movement": {"steps": {"value": 900}}, "stress": {"avgLevel": 30}}  # fmt: skip
    poor = {"calendarDate": "2026-07-01", "includesWellnessData": True,
            "movement": {"steps": {"value": None}}}  # fmt: skip
    for item in (full, poor):
        garmin._store_days(conn, "alice", json.dumps({"data": [item]}).encode())
    stored = json.loads(conn.execute("SELECT summary FROM garmin_days").fetchone()[0])
    assert stored["movement"]["steps"]["value"] == 900 and stored["stress"]["avgLevel"] == 30


def _weights(kg: float, fat: float | None = 20.0) -> bytes:
    entry = {"timestampGMT": 1_783_000_000_000, "weight": kg * 1000, "bodyFat": fat,
             "sourceType": "INDEX_SCALE"}  # fmt: skip
    return json.dumps({"dailyWeightSummaries": [{"allWeightMetrics": [entry]}]}).encode()


def test_unchanged_data_keeps_the_date_it_last_changed(setup):
    conn, fake, client = setup
    day = {"calendarDate": "2026-07-01", "includesWellnessData": True,
           "movement": {"steps": {"value": 900}}}  # fmt: skip
    more = {**day, "movement": {"steps": {"value": 950}}}

    def age():
        for table in ("garmin_days", "garmin_weights", "garmin_sleep"):
            conn.execute(f"UPDATE {table} SET fetched_at = 'old'")

    def dates(table):
        # sleep: the recent days only, a later run also adds older ones
        where = "WHERE day >= '2026-07-18'" if table == "garmin_sleep" else ""
        return [r[0] for r in conn.execute(f"SELECT DISTINCT fetched_at FROM {table} {where}")]

    garmin._store_days(conn, "alice", json.dumps({"data": [day]}).encode())
    garmin._store_weights(conn, "alice", _weights(70))
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    age()
    assert garmin._store_days(conn, "alice", json.dumps({"data": [day]}).encode()) == 1
    garmin._store_weights(conn, "alice", _weights(70))
    garmin._store_weights(conn, "alice", _weights(70, None))  # a value missing: no change
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    for table in ("garmin_days", "garmin_weights", "garmin_sleep"):
        assert dates(table) == ["old"], table

    garmin._store_days(conn, "alice", json.dumps({"data": [more]}).encode())
    garmin._store_weights(conn, "alice", _weights(70.5, None))
    fake.points = 5
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert dates("garmin_days") != ["old"]
    row = conn.execute("SELECT weight, fat_pct, fetched_at FROM garmin_weights").fetchone()
    assert (row[0], row[1]) == (70.5, 20.0) and row[2] != "old"
    changed = conn.execute(
        "SELECT DISTINCT kind FROM garmin_sleep WHERE day >= '2026-07-18'"
        " AND fetched_at != 'old' ORDER BY kind"
    ).fetchall()
    # the curves grew; the sleep and day summaries are as before
    assert [r[0] for r in changed] == ["body_battery", "heart_rate", "hrv", "spo2"]


def test_a_day_without_data_waits_for_a_late_sync(setup):
    conn, fake, client = setup
    late, old = "2026-07-12", "2026-06-25"
    fake.empty = {late, old}
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    done = dict(conn.execute("SELECT day, done FROM garmin_sleep_days").fetchall())
    assert (done[late], done[old]) == (0, 1)  # the old one will not come any more
    # asked again only after a while
    fake.asked.clear()
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert late not in _days(fake)
    conn.execute("UPDATE garmin_sleep_days SET asked_at = '2000-01-01T00:00:00Z'")
    fake.empty.clear()
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert late in _days(fake)
    assert _stored(conn, late, "sleep")


def test_server_errors_stop_the_run_and_missing_access_is_quiet(setup):
    conn, fake, client = setup
    fake.status = {"hrv": 429}
    with pytest.raises(garmin.GarminError):
        garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert not conn.execute("SELECT COUNT(*) FROM garmin_sleep_days").fetchone()[0]
    fake.status = {"hrv": 403, "spo2": 404}
    assert garminsleep.fetch(conn, client, "alice", today=TODAY) == 17
    assert _stored(conn, TODAY.isoformat(), "hrv") is None
    fake.status = {"sleep": 403}
    assert garminsleep.fetch(conn, client, "alice", today=TODAY) == 0
    fake.status = {"sleep": 401}
    with pytest.raises(garmin.AuthError):
        garminsleep.fetch(conn, client, "alice", today=TODAY)


def test_a_server_error_leaves_that_day_for_later(setup):
    conn, fake, client = setup
    sick = (TODAY - timedelta(days=5)).isoformat()
    fake.fail = {("hrv", sick)}
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    # the others went through; this one has everything but the HRV and is not settled
    assert _stored(conn, sick, "heart_rate") and _stored(conn, sick, "hrv") is None
    assert _stored(conn, (TODAY - timedelta(days=6)).isoformat(), "hrv")
    done = dict(conn.execute("SELECT day, done FROM garmin_sleep_days").fetchall())
    assert done[sick] == 0 and done[(TODAY - timedelta(days=6)).isoformat()] == 1
    # left alone for a while, then asked again
    fake.fail.clear()
    fake.asked.clear()
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert sick not in _days(fake)
    conn.execute("UPDATE garmin_sleep_days SET asked_at = '2000-01-01T00:00:00Z'")
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert sick in _days(fake) and _stored(conn, sick, "hrv")


def test_server_errors_keep_stopping_a_run(setup):
    conn, fake, client = setup
    fake.fail = {("hrv", (TODAY - timedelta(days=k)).isoformat()) for k in (3, 4, 5)}
    with pytest.raises(garmin.GarminError) as err:
        garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert err.value.stop_run and "server errors" in str(err.value)
    # a window that cannot be read at all waits (its days are left alone for a while)
    conn.execute("DELETE FROM garmin_sleep_days")
    fake.fail.clear()
    fake.status = {"sleep": 504}
    assert garminsleep.fetch(conn, client, "alice", today=TODAY) == 0
    waiting = conn.execute("SELECT COUNT(*), SUM(done) FROM garmin_sleep_days").fetchone()
    assert tuple(waiting) == (17, 0)


def test_a_day_garmin_keeps_failing_on_is_given_up(setup):
    conn, fake, client = setup
    sick = (TODAY - timedelta(days=10)).isoformat()
    fake.fail = {("hrv", sick)}
    for _ in range(garminsleep.GIVE_UP):
        conn.execute("UPDATE garmin_sleep_days SET asked_at = '2000-01-01T00:00:00Z'")
        garminsleep.fetch(conn, client, "alice", today=TODAY)
        row = conn.execute(
            "SELECT done, failed FROM garmin_sleep_days WHERE day = ?", (sick,)
        ).fetchone()
        assert row[0] == (row[1] >= garminsleep.GIVE_UP)
    assert tuple(row) == (1, garminsleep.GIVE_UP)
    fake.asked.clear()
    conn.execute("UPDATE garmin_sleep_days SET asked_at = '2000-01-01T00:00:00Z'")
    garminsleep.fetch(conn, client, "alice", today=TODAY)
    assert sick not in _days(fake)
