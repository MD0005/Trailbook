"""ECG recordings with the Garmin sign-in. The sign-in is replaced by a fake: nothing leaves."""

from __future__ import annotations

import asyncio
import json
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

from trailbook import db, garminecg, health

DAY = date(2026, 7, 10)


class Garmin:
    """The client of the sign-in, as far as the ECG uses it."""

    def __init__(self):
        self.recordings: list[dict] = []
        self.status = 200  # of the list
        self.not_ready = 1  # downloads answered "not yet" before the PDF
        self.sent: list[tuple] = []
        self._auth = SimpleNamespace(get_api_headers=lambda: {"Authorization": "Bearer t"})
        self._http = SimpleNamespace(request=self.request)

    async def request(self, method, url, **kw):
        self.sent.append((method, url, kw))
        if url.endswith("/ecg/list"):
            return answer(self.status, {"content": self.recordings})
        if "/report/init/" in url:
            return answer(202, {"reportId": "r1", "checkInMilliSeconds": 10})
        if self.not_ready:
            self.not_ready -= 1
            return answer(202, {})
        return SimpleNamespace(status_code=200, content=b"%PDF-1.7 test", json=lambda: {})

    async def _request(self, method, url, params=None):
        if url == "profile":
            return {"fullName": "Alice A"}
        return {"userData": {"birthDate": "1990-01-02", "gender": "FEMALE"}}


def answer(status, body):
    return SimpleNamespace(status_code=status, content=b"{}", json=lambda: body)


def recording(ident, day):
    return {
        "detailId": ident,
        "startTimeLocal": f"{day.isoformat()}T22:21:20.0",
        "rhythmClassification": "SINUS_NORMAL",
        "heartRateAverage": 75,
        "symptoms": [],
        "deviceInfo": {"productName": "Watch 9"},
    }


@pytest.fixture
def person(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")


def check(conn, garmin, today, force=False):
    return asyncio.run(
        garminecg.fetch(conn, garmin, "alice", False, today, 0, "profile", "settings", force=force)
    )


def entries(conn):
    return conn.execute("SELECT * FROM health_entries ORDER BY id").fetchall()


def test_a_new_recording_becomes_a_health_test_with_its_report(conn, person):
    garmin = Garmin()
    garmin.recordings = [recording("old", DAY - timedelta(days=5))]
    assert check(conn, garmin, DAY) == 0  # no history: nothing from before the first check
    assert not entries(conn)

    garmin.recordings.append(recording("new", DAY + timedelta(days=2)))
    garmin.sent.clear()
    assert check(conn, garmin, DAY + timedelta(days=6)) == 0 and not garmin.sent  # not a week yet
    assert check(conn, garmin, DAY + timedelta(days=7)) == 1
    (e,) = entries(conn)
    assert (e["type"], e["kind"], e["title"], e["date"]) == ("test", "cardio", "ECG", "2026-07-12")
    assert e["source"] == "garmin" and "Source: Garmin" in e["notes"]
    assert e["summary"] == "Sinus rhythm · 75 bpm"
    f = conn.execute("SELECT * FROM health_files WHERE entry_id = ?", (e["id"],)).fetchone()
    assert (f["mime"], f["name"]) == ("application/pdf", "Garmin ECG 2026-07-12 2221.pdf")
    base = Path(conn.execute("PRAGMA database_list").fetchone()[2]).parent
    stored = health.entry_dir(base, "alice", e["id"]) / f"{f['id']}.pdf"
    assert stored.read_bytes().startswith(b"%PDF-")
    asked = next(kw["json"] for m, url, kw in garmin.sent if "/report/init/" in url)
    assert (asked["locale"], asked["patientName"], asked["gender"]) == ("en", "Alice A", "FEMALE")

    # once added, never again, also after the entry was deleted
    health.delete_entry(conn, base, "alice", e["id"])
    assert check(conn, garmin, DAY + timedelta(days=14)) == 0
    assert not entries(conn)


def test_a_failed_check_leaves_nothing_and_is_tried_another_day(conn, person):
    garmin = Garmin()
    check(conn, garmin, DAY)
    garmin.recordings = [recording("new", DAY)]
    garmin.not_ready = 99
    with pytest.raises(garminecg.EcgError, match="not ready"):
        check(conn, garmin, DAY + timedelta(days=7))
    assert not entries(conn)
    garmin.not_ready = 0
    assert check(conn, garmin, DAY + timedelta(days=7)) == 0  # not twice on one day
    assert check(conn, garmin, DAY + timedelta(days=8)) == 1


def test_an_account_without_ecg_and_a_refusal(conn, person):
    garmin = Garmin()
    garmin.status = 404
    assert check(conn, garmin, DAY) == 0
    assert json.loads(db.get_setting(conn, "garmin_web_ecg:alice"))["asked"] == "2026-07-10"
    garmin.status = 401
    with pytest.raises(garminecg.EcgError, match="401"):
        check(conn, garmin, DAY, force=True)
