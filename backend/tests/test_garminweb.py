"""The optional Garmin Connect sign-in: signing in (with a code), the daily run, signing in again,
what is kept, the state shown. The sign-in library is replaced by a fake: nothing reaches Garmin."""

from __future__ import annotations

import asyncio
import json
import zlib
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from trailbook import backup, db, garmin, garminweb, jobs, streams
from trailbook.api import create_app


class ConnectError(Exception):
    pass


class AuthError(ConnectError):
    pass


class MFARequired(ConnectError):
    pass


class RateLimitError(ConnectError):
    pass


class APIError(ConnectError):
    pass


class Script:
    """What the fake Garmin does; one per test."""

    def __init__(self):
        self.mfa_first = False  # a sign-in asks for a code
        self.code = "123456"
        self.bad_login = False
        self.stale_tokens = False  # the stored tokens are refused
        self.limit = False
        self.gear_ids = [11, 12]  # the activities given to the gear g1 ...
        self.gear_m = 5000.0  # ... and its distance
        self.numbers = False  # the profile, race predictions, gear ... are answered
        self.profile = False  # only the profile is answered, every history is empty
        self.refused: set[str] = set()  # parts of addresses Garmin answers with an error
        self.logins = 0
        self.requests: list[str] = []
        self.urls: list[str] = []


def make_lib(script: Script):
    class Auth:
        def __init__(self, is_cn=False):
            self.is_cn = is_cn
            self.di_token = self.di_refresh_token = self.di_client_id = None

        async def login(self, email, password):
            script.logins += 1
            if script.bad_login:
                raise AuthError("bad password")
            if script.mfa_first:
                raise MFARequired("ticket")
            self._grant()

        def _grant(self):
            self.di_token, self.di_refresh_token, self.di_client_id = f"t{script.logins}", "r", "c"

        async def complete_mfa(self, code):
            if code != script.code:
                raise AuthError("wrong code")
            self._grant()

        async def cancel_mfa(self):
            pass

    class Client:
        def __init__(self, auth, is_cn=False):
            self.auth = auth

        async def _request(self, method, url, params=None):
            if script.limit:
                raise RateLimitError("429")
            if script.stale_tokens and self.auth.di_token in (None, "old"):
                raise AuthError("Session expired")
            script.requests.append(url.rsplit("/", 1)[-1])
            script.urls.append(url)
            if any(part in url for part in script.refused):
                raise APIError("500")
            if url.endswith("/details"):
                return {
                    "metricDescriptors": [
                        {"key": "directTimestamp", "metricsIndex": 0},
                        {"key": "directBodyBattery", "metricsIndex": 1},
                    ],
                    "activityDetailMetrics": [{"metrics": [1767254400000, 80]}],
                }
            if script.profile and "socialProfile" in url:
                return {"displayName": "abc", "profileId": 7}
            if script.numbers:
                for key, answer in {
                    "socialProfile": {"displayName": "abc", "profileId": 7, "fullName": "Secret"},
                    "racepredictions": [
                        {"calendarDate": "2026-07-09", "time5K": 1200, "time10K": 2500,
                         "timeHalfMarathon": 5600, "timeMarathon": 12000, "userId": 7},
                        {"calendarDate": "2026-07-10", "time5K": 0},
                    ],
                    "functionalThresholdPower": [{"from": "2026-07-01", "value": 250.0}],
                    "lactateThresholdSpeed": [{"from": "2026-07-02", "value": 0.4}],
                    "lactateThresholdHeartRate": [{"from": "2026-07-02", "value": 170.0}],
                    "trainingstatus": {"mostRecentVO2Max": {}},
                    "fitnessage-service/fitnessage": {
                        "chronologicalAge": 40, "fitnessAge": 31.4,
                        "achievableFitnessAge": 29.0, "lastUpdated": "2026-07-10T00:00:00.0",
                    },
                    "fitnessage-service/stats": [
                        {"calendarDate": "2026-07-01",
                         "values": {"fitnessAge": 32.5, "achievableFitnessAge": 29.0, "rhr": 50}},
                        {"calendarDate": "2026-07-02", "values": {}},
                    ],
                    "endurancescore": {"overallScore": 60},
                    "filterGear": [{"uuid": "g1"}],
                    "gear/stats/g1": {
                        "totalDistance": script.gear_m, "totalActivities": len(script.gear_ids)
                    },
                    "activities/g1/gear": [{"activityId": i} for i in script.gear_ids],
                    "dailySummaryChart": [
                        {"startGMT": "2026-07-10T08:00:00.0", "steps": 120},
                    ],
                }.items():  # fmt: skip
                    if key in url:
                        return answer
            if "dailySleepData" in url:
                return {"dailySleepDTO": {"id": 1}, "sleepLevels": [{"activityLevel": 1}]}
            if "dailyStress" in url:
                return {"stressValuesArray": [[1, 20]]}
            return []  # no readiness

        async def close(self):
            pass

    return SimpleNamespace(
        GarminAuth=Auth, GarminClient=Client,
        GarminAuthError=AuthError, GarminMFARequired=MFARequired,
        GarminRateLimitError=RateLimitError, GarminConnectError=ConnectError,
        exceptions=SimpleNamespace(GarminAPIError=APIError),
    )  # fmt: skip


@pytest.fixture
def person(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    return "alice"


def sign_in(conn, lib, **kw):
    return asyncio.run(garminweb.start_login(conn, "alice", "a@b.c", "pw", lib=lib, **kw))


TODAY = date(2026, 7, 10)
NOW = datetime(2026, 7, 10, 12, tzinfo=UTC)


def test_sign_in_saves_tokens_and_hides_them(conn, person):
    script = Script()
    assert sign_in(conn, make_lib(script)) == "ok"
    row = conn.execute("SELECT * FROM garmin_web").fetchone()
    assert (row["email"], row["password"], row["token"], row["status"]) == (
        "a@b.c",
        "pw",
        "t1",
        "ok",
    )
    assert row["last_run_at"] is None  # the first run follows at once
    state = garminweb.accounts(conn)["alice"]
    assert state["status"] == "ok" and state["days"] == 0 and state["next_run_at"] is None
    assert not {"password", "token", "refresh_token", "client_id"} & set(state)


def test_a_refused_sign_in_is_not_kept(conn, person):
    script = Script()
    script.bad_login = True
    with pytest.raises(garminweb.WebError) as err:
        sign_in(conn, make_lib(script))
    assert err.value.kind == "auth"
    assert conn.execute("SELECT COUNT(*) FROM garmin_web").fetchone()[0] == 0


def test_sign_in_with_a_code(conn, person):
    script = Script()
    script.mfa_first = True
    lib = make_lib(script)

    async def go():
        assert await garminweb.start_login(conn, "alice", "a@b.c", "pw", lib=lib) == "mfa"
        assert conn.execute("SELECT COUNT(*) FROM garmin_web").fetchone()[0] == 0
        with pytest.raises(garminweb.WebError) as err:  # a wrong code can be tried again
            await garminweb.finish_mfa(conn, "alice", "000000", lib=lib)
        assert err.value.kind == "code"
        await garminweb.finish_mfa(conn, "alice", " 123456 ", lib=lib)

    asyncio.run(go())
    assert conn.execute("SELECT status, token FROM garmin_web").fetchone()[:] == ("ok", "t1")
    with pytest.raises(garminweb.WebError) as gone:  # the code is used up
        asyncio.run(garminweb.finish_mfa(conn, "alice", "123456", lib=lib))
    assert gone.value.kind == "expired"


def test_a_run_stores_the_answers_once_a_day(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    got = garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    assert got == garminweb.RECENT + garminweb.DAYS_PER_RUN
    kinds = {r[0] for r in conn.execute("SELECT DISTINCT kind FROM garmin_web_data")}
    assert kinds == {"sleep", "stress"}  # an empty answer is not kept
    day = conn.execute(
        "SELECT data FROM garmin_web_data WHERE day = '2026-07-10' AND kind = 'sleep'"
    ).fetchone()
    assert garminweb.decode(day[0])["sleepLevels"] == [{"activityLevel": 1}]
    state = garminweb.accounts(conn)["alice"]
    assert state["status"] == "ok" and state["last_run_at"] and state["next_run_at"]
    # the recent days are asked again; a day that gave data is done once it is older
    done = {r[0] for r in conn.execute("SELECT day FROM garmin_web_days WHERE done = 1")}
    assert "2026-07-10" not in done and "2026-07-07" in done
    # older days are still to come: the next run is some hours later, not at once
    before = len(script.requests)
    assert garminweb.run_due(conn, now=NOW + timedelta(hours=2), today=TODAY, lib=lib, gap=0) == 0
    assert len(script.requests) == before
    garminweb.run_due(conn, now=NOW + timedelta(hours=4), today=TODAY, lib=lib, gap=0)
    assert len(script.requests) > before
    # Download now: not waiting for the time
    before = len(script.requests)
    assert (
        garminweb.run_due(
            conn, now=NOW + timedelta(hours=4, minutes=1), today=TODAY, lib=lib, gap=0
        )
        == 0
    )
    assert len(script.requests) == before
    garminweb.run_due(
        conn, now=NOW + timedelta(hours=4, minutes=1), today=TODAY, lib=lib, gap=0, force=True
    )
    assert len(script.requests) > before


def _activities(conn, starts):
    for n, start in enumerate(starts):
        aid = conn.execute(
            """INSERT INTO activities (person_id, fit_uid, start_time_utc, category,
                                       activity_type, importer_version)
               VALUES ('alice', ?, '2026-01-01T08:00:00Z', 'run', 'run', 1)""",
            (f"a-{n}",),
        ).lastrowid
        encoding, blob = streams.encode([0, 1], "f32")
        conn.execute(
            "INSERT INTO streams (activity_id, channel, encoding, length, data)"
            " VALUES (?, 'time', ?, 2, ?)",
            (aid, encoding, blob),
        )
        conn.execute(
            """INSERT INTO garmin_activities (person_id, activity_id, start_gmt, status,
                                              fetched_at, trailbook_id)
               VALUES ('alice', ?, ?, 'matched', '2026-01-01T00:00:00Z', ?)""",
            (n, start, aid),
        )


def _waiting(conn):
    return [
        r[0]
        for r in conn.execute(
            "SELECT activity_id FROM garmin_activities WHERE details_at IS NULL ORDER BY 1"
        )
    ]


def test_details_the_key_was_refused_come_with_the_scheduled_run(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    recent = datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S")
    _activities(conn, [recent] * 3)

    def run(hours, **kw):
        script.urls.clear()
        garminweb.run_due(conn, now=NOW + timedelta(hours=hours), today=TODAY, lib=lib, gap=0, **kw)
        return [u for u in script.urls if u.endswith("/details")]

    assert run(0) == []  # the key works: nothing is asked for here
    db.set_setting(conn, garmin.DETAILS_PAUSED_SETTING + "alice", "2026-07-10T00:00:00Z")
    assert run(1) == []  # not before its time ...
    assert run(1, force=True) == []  # ... nor with Download now
    script.refused = {"/activity/1/details"}
    assert len(run(30)) == 3 and _waiting(conn) == []  # the refused one is given up
    stored = conn.execute("SELECT channel, COUNT(*) FROM connect_streams GROUP BY 1").fetchall()
    assert [tuple(r) for r in stored] == [("body_battery", 2)]
    assert run(60) == []  # each is asked for once


def test_details_refused_here_too_wait_until_they_are_old(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    recent = datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S")
    _activities(conn, [recent, recent, "2020-01-01 08:00:00", "2019-01-01 08:00:00"])
    db.set_setting(conn, garmin.DETAILS_PAUSED_SETTING + "alice", "2026-07-10T00:00:00Z")
    script.refused = {"/details"}
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    assert sum(u.endswith("/details") for u in script.urls) == garmin.DETAILS_MISSES
    assert _waiting(conn) == [0, 1, 3]
    assert garminweb.accounts(conn)["alice"]["status"] == "ok"


def test_caught_up_is_asked_once_a_day_only(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    floor = garminweb._floor(conn, "alice", TODAY)
    for k in range(garminweb.RECENT, (TODAY - floor).days + 1):  # everything older is settled
        conn.execute(
            "INSERT OR REPLACE INTO garmin_web_days (person_id, day, asked_at, done, extra)"
            " VALUES ('alice', ?, '2026-07-01T00:00:00Z', 1, 1)",
            ((TODAY - timedelta(days=k)).isoformat(),),
        )
    assert not garminweb._backlog(conn, "alice", TODAY)
    before = len(script.requests)
    assert garminweb.run_due(conn, now=NOW + timedelta(hours=23), today=TODAY, lib=lib, gap=0) == 0
    assert len(script.requests) == before
    garminweb.run_due(conn, now=NOW + timedelta(hours=25), today=TODAY, lib=lib, gap=0)
    assert len(script.requests) > before


def test_each_person_is_asked_on_their_own(conn, person):
    conn.execute("INSERT INTO persons (id, label) VALUES ('bob', 'Bob')")
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    asyncio.run(garminweb.start_login(conn, "bob", "b@b.c", "pw2", lib=lib))
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    rows = conn.execute("SELECT person_id, COUNT(*) FROM garmin_web_data GROUP BY 1").fetchall()
    assert [r[0] for r in rows] == ["alice", "bob"]
    conn.execute("DELETE FROM garmin_web WHERE person_id = 'bob'")  # signing out keeps the data
    assert conn.execute("SELECT COUNT(*) FROM garmin_web_data WHERE person_id = 'bob'").fetchone()[
        0
    ]


def test_refused_tokens_are_replaced_with_the_password(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    conn.execute("UPDATE garmin_web SET token = 'old'")
    script.stale_tokens = True
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    row = conn.execute("SELECT status, token FROM garmin_web").fetchone()
    assert tuple(row) == ("ok", "t2")  # signed in again by itself
    assert script.logins == 2 and conn.execute("SELECT COUNT(*) FROM garmin_web_data").fetchone()[0]


def test_a_code_cannot_be_given_by_itself(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    conn.execute("UPDATE garmin_web SET token = 'old'")
    script.stale_tokens = True
    script.mfa_first = True
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    state = garminweb.accounts(conn)["alice"]
    assert state["status"] == "mfa" and state["error_since"] and state["next_run_at"] is None
    assert [a["status"] for a in garminweb.alerts(conn)] == ["mfa"]
    # waits for the person: not asked again
    logins = script.logins
    garminweb.run_due(conn, now=NOW + timedelta(days=3), today=TODAY, lib=lib, gap=0)
    assert script.logins == logins
    # signing in again clears it
    script.mfa_first = False
    sign_in(conn, lib)
    assert garminweb.alerts(conn) == []
    assert garminweb.accounts(conn)["alice"]["status"] == "ok"


def test_a_refused_password_waits_for_the_person(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    conn.execute("UPDATE garmin_web SET token = 'old'")
    script.stale_tokens = True
    script.bad_login = True
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    assert garminweb.accounts(conn)["alice"]["status"] == "auth_error"
    assert [a["person_id"] for a in garminweb.alerts(conn)] == ["alice"]


def test_a_limit_is_tried_again_tomorrow(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    script.limit = True
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    state = garminweb.accounts(conn)["alice"]
    assert state["status"] == "error" and state["next_run_at"]
    assert garminweb.alerts(conn) == []  # nothing the person can do
    script.limit = False
    assert garminweb.run_due(conn, now=NOW + timedelta(hours=2), today=TODAY, lib=lib, gap=0) == 0
    assert garminweb.run_due(conn, now=NOW + timedelta(hours=25), today=TODAY, lib=lib, gap=0)
    assert garminweb.accounts(conn)["alice"]["status"] == "ok"


def test_the_export_leaves_the_secrets_out(tmp_path, person):
    path = tmp_path / "db.sqlite"
    with db.connect(path) as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
        c.execute(
            """INSERT INTO garmin_web (person_id, email, password, token, refresh_token, client_id,
                                       status, created_at)
               VALUES ('alice', 'a@b.c', 'pw', 't', 'r', 'c', 'ok', 'x')"""
        )
    for secrets, password in ((False, None), (True, "pw")):
        target = tmp_path / f"copy{secrets}.sqlite"
        backup._snapshot(path, target, secrets)
        row = (
            db.connect(target, apply_migrations=False)
            .execute("SELECT * FROM garmin_web")
            .fetchone()
        )
        assert (row["password"], row["token"], row["refresh_token"]) == (password, None, None)
        assert row["status"] == ("ok" if secrets else "auth_error")


def test_api(tmp_path, monkeypatch):
    script = Script()
    lib = make_lib(script)
    monkeypatch.setattr(garminweb, "_lib", lambda: lib)
    monkeypatch.setattr(garminweb, "available", lambda: True)
    monkeypatch.setattr(jobs.ImportJob, "_spawn", lambda self, command, args: True)
    with db.connect(tmp_path / "test.db") as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    cl = TestClient(create_app(tmp_path / "test.db"))
    assert cl.get("/api/garmin-web").json() == {"available": True, "accounts": {}}
    assert cl.post("/api/garmin-web/alice/login", json={"email": "a@b.c"}).status_code == 400
    assert (
        cl.post("/api/garmin-web/nobody/login", json={"email": "a", "password": "b"}).status_code
        == 400
    )
    script.bad_login = True
    bad = cl.post("/api/garmin-web/alice/login", json={"email": "a@b.c", "password": "x"}).json()
    assert bad["ok"] is False and bad["kind"] == "auth"
    script.bad_login, script.mfa_first = False, True
    step = cl.post("/api/garmin-web/alice/login", json={"email": "a@b.c", "password": "pw"}).json()
    assert (step["ok"], step["status"]) == (True, "mfa")
    wrong = cl.post("/api/garmin-web/alice/mfa", json={"code": "1"}).json()
    assert wrong["ok"] is False and wrong["kind"] == "code"
    done = cl.post("/api/garmin-web/alice/mfa", json={"code": "123456"}).json()
    assert (
        done["accounts"]["alice"]["status"] == "ok" and "password" not in done["accounts"]["alice"]
    )
    assert cl.get("/api/garmin/alerts").json()["web"] == []
    assert cl.delete("/api/garmin-web/alice").json()["accounts"] == {}


def test_the_persons_own_numbers_are_kept_once_a_run(conn, person):
    script = Script()
    script.numbers = True
    lib = make_lib(script)
    sign_in(conn, lib)
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    kinds = {r[0] for r in conn.execute("SELECT DISTINCT kind FROM garmin_web_data")}
    assert {"training_status", "endurance", "gear", "profile", "steps"} <= kinds
    # of the profile only the two ids are kept, not the name
    assert garminweb.record(conn, "alice", "profile", "2026-07-10") == {
        "profileId": 7, "displayName": "abc",
    }  # fmt: skip
    assert garminweb.record(conn, "alice", "gear", "2026-07-10") == {"list": [{"uuid": "g1"}]}
    # Garmin's own numbers of the gear and the activities given to it
    assert garminweb.gear_use(conn, "alice") == {
        "g1": {"distance": 5000.0, "activities": 2, "ids": [11, 12], "listed": "2026-07-10"}
    }
    assert [g["uuid"] for g in garminweb.gear_list(conn, "alice")] == ["g1"]
    # the histories Garmin keeps: a record a day, an empty prediction is left out
    assert garminweb.record(conn, "alice", "race", "2026-07-09") == {
        "time5K": 1200, "time10K": 2500, "timeHalfMarathon": 5600, "timeMarathon": 12000,
    }  # fmt: skip
    assert garminweb.record(conn, "alice", "race", "2026-07-10") is None
    assert garminweb.record(conn, "alice", "ftp", "2026-07-01") == {"value": 250.0}
    # the fitness age: the daily history and the answer with the person's age
    aged = garminweb.fitness_age(conn, "alice")
    assert aged["age"] == 40
    assert aged["days"]["2026-07-01"] == {"value": 32.5, "achievable": 29.0, "rhr": 50}
    assert aged["days"]["2026-07-10"] == {"value": 31.4, "achievable": 29.0}
    assert "2026-07-02" not in aged["days"]
    assert garminweb.record(conn, "alice", "lactate_speed", "2026-07-02") == {"value": 0.4}
    assert garminweb.record(conn, "alice", "lactate_hr", "2026-07-02") == {"value": 170.0}


def test_days_settled_before_the_steps_get_only_the_steps(conn, person):
    script = Script()
    script.numbers = True
    lib = make_lib(script)
    sign_in(conn, lib)
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    first = len([u for u in script.urls if "dailySummaryChart" in u])
    assert first == garminweb.RECENT + garminweb.DAYS_PER_RUN  # every day asked got its steps
    # what an older install has: days settled, the steps never asked for
    conn.execute("UPDATE garmin_web_days SET extra = 0")
    conn.execute("DELETE FROM garmin_web_data WHERE kind = 'steps'")
    script.requests.clear()
    script.urls.clear()
    garminweb.run_due(conn, now=NOW + timedelta(hours=25), today=TODAY, lib=lib, gap=0)
    steps = len([u for u in script.urls if "dailySummaryChart" in u])
    # the recent days and the next older ones with everything, a run's share of the settled ones
    # with the steps alone
    assert steps == garminweb.RECENT + garminweb.DAYS_PER_RUN + garminweb.EXTRA_PER_RUN
    assert script.requests.count("dailySleepData") == garminweb.RECENT + garminweb.DAYS_PER_RUN


def test_what_the_pages_read(conn, person):
    # steps: the day's local time comes from the stress answer of the day (here one hour ahead)
    assert garminweb._store(conn, "alice", "2026-07-05", "stress", {
        "startTimestampGMT": "2026-07-04T23:00:00.0",
        "startTimestampLocal": "2026-07-05T00:00:00.0",
    })  # fmt: skip
    chart = [
        {"startGMT": "2026-07-04T23:00:00.0", "steps": 10},  # 00:00 local, the day's first quarter
        {"startGMT": "2026-07-05T07:15:00.0", "steps": 90},  # 08:15
        {"startGMT": "2026-07-05T07:30:00.0", "steps": 30},  # 08:30
        {"startGMT": "2026-07-05T23:15:00.0", "steps": 5},  # 00:15 of the next day: not this one
    ]
    assert garminweb._store(conn, "alice", "2026-07-05", "steps", chart)
    assert garminweb._store(conn, "alice", "2026-07-06", "steps", [
        {"startGMT": "2026-07-06T07:15:00.0", "steps": 110},
    ])  # fmt: skip
    got = garminweb.steps_quarters(conn, "alice", "2026-07-01", "2026-07-31")
    # an average day of two: 08:15 had 90 on the first (local, one hour ahead of UTC); the second
    # has no stress answer, so its time stays UTC: 07:15 had 110
    assert got["days"] == 2 and got["quarters"][0] == 5.0
    assert got["quarters"][33] == 45.0 and got["quarters"][29] == 55.0
    assert garminweb.steps_quarters(conn, "alice", "2026-07-01", "2026-07-31", ("2025",)) is None
    assert garminweb.steps_quarters(conn, "alice", "2026-08-01", "2026-08-31") is None

    # thresholds: a value a day Garmin gave, the pace's speed is kept tenfold
    for day, kind, rec in (
        ("2026-07-01", "ftp", {"value": 250.0}), ("2026-07-10", "ftp", {"value": 260.0}),
        ("2026-07-02", "lactate_speed", {"value": 0.4}),
        ("2026-07-03", "race", {"time5K": 1200, "time10K": 2500}),
    ):  # fmt: skip
        garminweb._store(conn, "alice", day, kind, rec)
    found = garminweb.thresholds(conn, "alice")
    assert found["ftp"] == {"2026-07-01": 250.0, "2026-07-10": 260.0}
    assert (
        found["lactate_speed"] == {"2026-07-02": 4.0}
        and found["race"]["2026-07-03"]["time5K"] == 1200
    )
    days = ["2026-06-30", "2026-07-01", "2026-07-09", "2026-07-10", "2026-07-11"]
    assert garminweb.fill_forward(days, found["ftp"]) == [None, 250.0, 250.0, 260.0, 260.0]


def test_an_activity_moved_to_other_gear_follows(conn, person):
    script = Script()
    script.numbers = True
    lib = make_lib(script)
    sign_in(conn, lib)
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    assert garminweb.gear_use(conn, "alice")["g1"]["ids"] == [11, 12]
    # one is given to another gear, one of the same distance comes: the count is the same, the
    # distance too, so it is the weekly listing that finds it
    script.gear_ids = [11, 13]
    later = NOW + timedelta(hours=4)
    garminweb.run_due(conn, now=later, today=TODAY, lib=lib, gap=0)
    assert garminweb.gear_use(conn, "alice")["g1"]["ids"] == [11, 12]
    week = TODAY + timedelta(days=8)
    garminweb.run_due(conn, now=NOW + timedelta(days=8), today=week, lib=lib, gap=0)
    assert garminweb.gear_use(conn, "alice")["g1"]["ids"] == [11, 13]
    # a changed distance is found at once
    script.gear_ids, script.gear_m = [11], 3000.0
    next_day = week + timedelta(days=1)
    garminweb.run_due(conn, now=NOW + timedelta(days=9), today=next_day, lib=lib, gap=0)
    assert garminweb.gear_use(conn, "alice")["g1"]["ids"] == [11]


def test_gear_is_asked_in_small_parts(conn, person):
    script = Script()
    script.numbers = True
    lib = make_lib(script)
    sign_in(conn, lib)
    garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    asked = lambda: [u for u in script.urls if "/gear" in u or "gear/stats" in u]  # noqa: E731
    # the next day nothing changed: the numbers are asked for, no activity list
    script.urls.clear()
    garminweb.run_due(
        conn, now=NOW + timedelta(days=1), today=TODAY + timedelta(days=1), lib=lib, gap=0
    )
    assert [u for u in asked() if "gear/stats/g1" in u]  # its numbers, nothing more
    assert not [u for u in asked() if u.endswith("/gear")]
    # one activity came: only the newest page is read and the rest stays
    script.gear_ids = [10, 11, 12]
    script.urls.clear()
    garminweb.run_due(
        conn, now=NOW + timedelta(days=2), today=TODAY + timedelta(days=2), lib=lib, gap=0
    )
    assert len([u for u in asked() if u.endswith("/gear")]) == 1
    assert garminweb.gear_use(conn, "alice")["g1"]["ids"] == [10, 11, 12]


def test_the_run_and_the_sign_in_are_logged_apart(conn, person, caplog):
    script = Script()
    script.numbers = True
    lib = make_lib(script)
    with caplog.at_level("INFO", logger="trailbook.garmin-extended"):
        sign_in(conn, lib)
        garminweb.run_due(conn, now=NOW, today=TODAY, lib=lib, gap=0)
    lines = [(r.name, r.getMessage()) for r in caplog.records]
    assert all(name == "trailbook.garmin-extended" for name, _ in lines)
    text = "\n".join(m for _, m in lines)
    assert "Sign-in of alice saved" in text
    assert "Extra data of alice: started" in text
    assert "Extra data of alice: done" in text and "older days to go" in text
    assert "a@b.c" not in text and "pw" not in text.replace("password", "")  # no secrets


def test_imported_lists_the_extra_data_with_its_source(tmp_path, monkeypatch):
    with db.connect(tmp_path / "test.db") as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
        for kind in ("sleep", "stress", "gear_use"):
            garminweb._store(c, "alice", "2026-07-05", kind, {"x": 1})
    cl = TestClient(create_app(tmp_path / "test.db"))
    items = cl.get("/api/import/files?source=Garmin extended").json()["items"]
    assert len(items) == 1
    row = items[0]
    assert (row["kind"], row["source"], row["day"]) == ("extended", "Garmin extended", "2026-07-05")
    assert row["extended_contents"] == ["sleep", "stress"]  # gear_use is internal
    assert cl.get("/api/import/files?source=Upload").json()["total"] == 0


def test_a_day_with_a_refused_part_stays_open(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    young, old = TODAY - timedelta(days=5), TODAY - timedelta(days=30)
    script.refused = {f"dailyStress/{young}", f"dailyStress/{old}"}
    run = lambda h: garminweb.run_due(  # noqa: E731
        conn, now=NOW + timedelta(hours=h), today=TODAY, lib=lib, gap=0, force=True
    )
    done = lambda d: conn.execute(  # noqa: E731
        "SELECT done FROM garmin_web_days WHERE day = ?", (d.isoformat(),)
    ).fetchone()[0]
    run(0)
    assert not done(young) and not done(old)  # sleep came, stress did not
    run(4)
    assert not done(young)  # young: asked again until it is LATE_DAYS old
    assert done(old)  # old: one more try, then given up
    script.refused = set()
    run(8)
    assert done(young)
    assert garminweb.record(conn, "alice", "stress", young.isoformat())


def test_history_goes_back_over_years_without_a_value(conn, person):
    script = Script()
    script.profile = True  # the histories need the profile; every range is answered empty
    lib = make_lib(script)
    sign_in(conn, lib)
    conn.execute(
        "INSERT INTO garmin_accounts (person_id, api_key, history_from, status, created_at)"
        " VALUES ('alice', 'k', '2023-01-01', 'ok', '2026-01-01T00:00:00Z')"
    )
    starts = []
    for h in range(6):
        script.urls.clear()
        garminweb.run_due(
            conn, now=NOW + timedelta(hours=4 * h), today=TODAY, lib=lib, gap=0, force=True
        )
        asked = [u for u in script.urls if "functionalThresholdPower" in u]
        starts += [u.split("/")[-2] for u in asked[1:]]  # the first one is the last 14 days
    assert starts == sorted(starts, reverse=True) and len(set(starts)) == len(starts)
    assert starts[-1] == "2023-01-01"  # reached the start, then nothing more


def test_days_closed_with_something_missing_are_opened_once(conn, person):
    script = Script()
    lib = make_lib(script)
    sign_in(conn, lib)
    run = lambda h: garminweb.run_due(  # noqa: E731
        conn, now=NOW + timedelta(hours=h), today=TODAY, lib=lib, gap=0, force=True
    )
    run(0)
    day = (TODAY - timedelta(days=30)).isoformat()
    # what an older version left behind: the day closed, its stress never stored
    conn.execute("DELETE FROM garmin_web_data WHERE day = ? AND kind = 'stress'", (day,))
    conn.execute("DELETE FROM settings WHERE key = 'garmin_web_reopened:alice'")
    script.urls.clear()
    run(4)
    assert any(f"dailyStress/{day}" in u for u in script.urls)
    assert garminweb.record(conn, "alice", "stress", day)
    # no readiness on any day (the device has none): its absence opens nothing, and only once
    conn.execute("DELETE FROM garmin_web_data WHERE day = ? AND kind = 'stress'", (day,))
    script.urls.clear()
    run(8)
    assert not any(f"dailyStress/{day}" in u for u in script.urls)


# what Garmin answers for a day without a watch
EMPTY_SLEEP = {
    "dailySleepDTO": {"id": None, "calendarDate": "2019-02-03", "sleepTimeSeconds": None},
    "sleepMovement": None,
    "remSleepData": False,
}
EMPTY_STRESS = {
    "calendarDate": "2019-02-03",
    "maxStressLevel": None,
    "stressValuesArray": [[1, -1]],
    "bodyBatteryValuesArray": [],
}
EMPTY_STEPS = {"list": [{"startGMT": "2019-02-03T00:00:00.0", "steps": 0}]}


def test_empty_answers_are_not_data(conn, person):
    empty = (("sleep", EMPTY_SLEEP), ("stress", EMPTY_STRESS), ("steps", EMPTY_STEPS))
    for kind, answer in empty:
        assert not garminweb._store(conn, "alice", "2019-02-03", kind, answer)
    assert conn.execute("SELECT COUNT(*) FROM garmin_web_data").fetchone()[0] == 0
    stress = {"stressValuesArray": [], "bodyBatteryValuesArray": [[1, "MEASURED", 40, 2.0]]}
    assert garminweb._store(conn, "alice", "2021-04-17", "stress", stress)
    assert garminweb._store(conn, "alice", "2021-04-17", "sleep", {"somethingNew": 1})


def test_nothing_is_asked_before_the_watch(conn, person):
    conn.execute(
        """INSERT INTO garmin_accounts
           (person_id, api_key, key_hint, history_from, status, created_at, days_done)
           VALUES ('alice', 'k', 'k', '2015-01-01', 'ok', 'x', 0)"""
    )
    conn.execute("INSERT INTO garmin_days VALUES ('alice', '2021-05-04', '{}', 'x')")
    for day in ("2019-02-03", "2021-05-08"):
        conn.execute(
            "INSERT INTO garmin_web_data VALUES ('alice', ?, 'sleep', ?, 'x')",
            (day, zlib.compress(json.dumps(EMPTY_SLEEP).encode())),
        )
    # the daily summaries are still going back: the first day of the watch is not known yet
    assert garminweb._floor(conn, "alice", TODAY) == date(2015, 1, 1)
    garminweb._clear_empty(conn, "alice")
    assert conn.execute("SELECT COUNT(*) FROM garmin_web_data").fetchone()[0] == 2
    conn.execute("UPDATE garmin_accounts SET days_done = 1")
    assert garminweb._floor(conn, "alice", TODAY) == date(2021, 5, 4)
    garminweb._clear_empty(conn, "alice")
    assert [r[0] for r in conn.execute("SELECT day FROM garmin_web_data")] == ["2021-05-08"]
