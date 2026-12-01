"""The optional Garmin Connect sign-in: signing in (with a code), the daily run, signing in again,
what is kept, the state shown. The sign-in library is replaced by a fake: nothing reaches Garmin."""

from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from trailbook import backup, db, garminweb, jobs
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
        self.logins = 0
        self.requests: list[str] = []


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
    # not again the same day, again after a day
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
