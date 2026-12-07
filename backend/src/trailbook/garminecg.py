"""ECG recordings of the watch, with the optional Garmin Connect sign-in: once a week the list is
asked for, and each new recording becomes a Health test with Garmin's own PDF report attached.

Only recordings made from the day this was first asked: no history. A recording once added is
never added again, also after the entry was deleted. The ECG data lives on its own Garmin host,
outside the routes of the sign-in library, so the requests are sent here with its token. The name,
birth date and sex printed on the report are asked from the Garmin profile and not kept.
"""

from __future__ import annotations

import asyncio
import json
import logging
import sqlite3
import tempfile
from datetime import date, timedelta
from pathlib import Path

from . import db, health

log = logging.getLogger("trailbook.garmin-extended")

SETTING = "garmin_web_ecg:"  # + person id: {since, tried, asked, done: [recording ids]}
EVERY_DAYS = 7
LATE_DAYS = 31  # a watch may sync a recording this long after it was made
PAGE_SIZE = 100
REPORT_TRIES = 6
REPORT_WAIT_S = 30  # at most this long between two tries
# what Garmin's report request asks about its caller and how to write dates
REPORT_CLIENT = "Garmin Connect Web 5.31.3.1"
REPORT_FORMAT = {"locale": "en", "dateFormatKey": "mmddyyyy", "timeFormatKey": "time_twelve_hr"}
RHYTHMS = {"SINUS_NORMAL": "Sinus rhythm"}


class EcgError(Exception):
    pass


def _host(is_cn: bool) -> str:
    return f"https://ghs.{'garmin.cn' if is_cn else 'garmin.com'}/ghs/ecg/v1"


async def _send(client, method: str, url: str, ok=(200,), **kw):
    """One request with the token of the sign-in. A refusal here is a failure of the ECG only,
    never of the sign-in."""
    headers = {**client._auth.get_api_headers(), **kw.pop("headers", {})}  # noqa: SLF001
    response = await client._http.request(  # noqa: SLF001
        method, url, headers=headers, timeout=60, **kw
    )
    if response.status_code not in ok:
        what = url.split("/ghs/ecg/v1")[-1].rsplit("/", 1)[0] or "/"
        raise EcgError(f"Garmin answered {response.status_code} to {method} {what}")
    return response


def result_name(code: str | None) -> str:
    return RHYTHMS.get(code or "") or str(code or "unknown").replace("_", " ").capitalize()


async def _report(client, base: str, recording: dict, who: dict, today: date, gap: float) -> bytes:
    """Garmin makes the PDF on request and gives it out when it is ready."""
    body = {
        **REPORT_FORMAT,
        **who,
        "clientVersion": REPORT_CLIENT,
        "currentDate": today.isoformat(),
        "productName": (recording.get("deviceInfo") or {}).get("productName") or "",
    }
    answer = await _send(
        client, "POST", f"{base}/report/init/{recording['detailId']}", ok=(200, 201, 202),
        json=body, headers={"Content-Type": "application/json"},
    )  # fmt: skip
    made = answer.json()
    report = made.get("reportId")
    if not report:
        raise EcgError("Garmin gave no report id")
    wait = min(REPORT_WAIT_S, (made.get("checkInMilliSeconds") or 2000) / 1000)
    for _ in range(REPORT_TRIES):
        if gap:
            await asyncio.sleep(wait)
        got = await _send(
            client, "GET", f"{base}/report/download/{report}", ok=(200, 202, 204, 404),
            headers={"Accept": "*/*"},
        )  # fmt: skip
        if got.status_code == 200 and got.content.startswith(b"%PDF-"):
            return got.content
    raise EcgError("the PDF report was not ready")


async def _person(client, profile_url: str, settings_url: str) -> dict:
    profile = await client._request("GET", profile_url)  # noqa: SLF001
    settings = await client._request("GET", settings_url)  # noqa: SLF001
    data = settings.get("userData") if isinstance(settings, dict) else None
    profile = profile if isinstance(profile, dict) else {}
    data = data or {}
    return {
        "patientName": profile.get("fullName") or "",
        "dateOfBirth": data.get("birthDate") or "",
        "gender": data.get("gender") or "",
    }


def _add(conn: sqlite3.Connection, person_id: str, recording: dict, pdf: bytes) -> int:
    """The Health test of a recording, with the report attached."""
    local = str(recording.get("startTimeLocal") or "")
    day, clock = local[:10], local[11:16]
    result = result_name(recording.get("rhythmClassification"))
    rate = recording.get("heartRateAverage")
    symptoms = ", ".join(
        str(s).replace("_", " ").lower() for s in recording.get("symptoms") or [] if s
    )
    device = (recording.get("deviceInfo") or {}).get("productName")
    notes = [
        "Source: Garmin (ECG app on the watch)",
        f"Result: {result}",
        f"Average heart rate: {round(rate)} bpm" if rate else None,
        f"Symptoms: {symptoms}" if symptoms else None,
        f"Recorded: {day} {clock}".rstrip(),
        f"Watch: {device}" if device else None,
    ]
    entry, errors = health.normalize(
        {
            "type": "test",
            "date": day,
            "kind": "cardio",
            "area": "cardiology",
            "title": "ECG",
            "summary": f"{result} · {round(rate)} bpm" if rate else result,
            "notes": "\n".join(n for n in notes if n),
        }
    )
    if errors:
        raise EcgError("; ".join(errors))
    base = Path(conn.execute("PRAGMA database_list").fetchone()[2]).parent
    folder = base / health.FILES_DIR
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder, suffix=".part", delete=False) as f:
        f.write(pdf)
        tmp = Path(f.name)
    entry_id = None
    try:
        entry_id = health.store(conn, person_id, entry, source="garmin")
        health.add_file(
            conn, base, person_id, entry_id, f"Garmin ECG {day} {clock.replace(':', '')}.pdf", tmp
        )
    except Exception:
        if entry_id:  # no entry without its report: it is made again by the next check
            health.delete_entry(conn, base, person_id, entry_id)
        raise
    finally:
        tmp.unlink(missing_ok=True)
    return entry_id


async def fetch(
    conn: sqlite3.Connection, client, person_id: str, is_cn: bool, today: date, gap: float,
    profile_url: str, settings_url: str, force: bool = False,
) -> int:  # fmt: skip
    """Ask for new recordings when a week has passed (`force`: now); returns how many were added.
    A failed check is tried again by a run of a later day."""
    key = SETTING + person_id
    state = json.loads(db.get_setting(conn, key) or "{}")
    since = state.setdefault("since", today.isoformat())
    asked, tried = state.get("asked"), state.get("tried")
    if not force:
        if tried == today.isoformat():
            return 0
        if asked and (today - date.fromisoformat(asked)).days < EVERY_DAYS:
            return 0
    state["tried"] = today.isoformat()
    db.set_setting(conn, key, json.dumps(state))
    first = since
    if asked:
        first = max(since, (date.fromisoformat(asked) - timedelta(days=LATE_DAYS)).isoformat())
    base = _host(is_cn)
    # 404: an account without the ECG app
    listing = await _send(
        client, "GET", f"{base}/ecg/list", ok=(200, 204, 404),
        params={"firstDay": first, "lastDay": today.isoformat(), "pageSize": PAGE_SIZE},
    )  # fmt: skip
    found = (listing.json().get("content") or []) if listing.status_code == 200 else []
    done = state.setdefault("done", [])
    new = [
        r for r in found
        if isinstance(r, dict) and r.get("detailId") and r["detailId"] not in done
        and str(r.get("startTimeLocal") or "")[:10] >= since
    ]  # fmt: skip
    added = 0
    if new:
        who = await _person(client, profile_url, settings_url)
        for recording in sorted(new, key=lambda r: str(r.get("startTimeLocal"))):
            pdf = await _report(client, base, recording, who, today, gap)
            _add(conn, person_id, recording, pdf)
            done.append(recording["detailId"])
            db.set_setting(conn, key, json.dumps(state))
            added += 1
            log.info(
                "ECG of %s: recording of %s added to Health",
                person_id, str(recording["startTimeLocal"])[:10],
            )  # fmt: skip
    state["asked"] = today.isoformat()
    db.set_setting(conn, key, json.dumps(state))
    log.info(
        "ECG of %s: checked, %s new%s", person_id, added,
        "" if listing.status_code != 404 else " (Garmin has no ECG for this account)",
    )  # fmt: skip
    return added
