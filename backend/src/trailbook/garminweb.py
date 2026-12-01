"""The optional Garmin Connect sign-in: e-mail, password and, when Garmin asks, a code (MFA).

The personal API key (garmin.py) stays the main source. A person who also signs in here gets
what the key cannot give: stress through the day, the night in detail (the stages in time, the
breathing) and training readiness. Their answers are kept as they came (`garmin_web_data`,
merged so nothing is lost) and stay when Garmin deletes them or the person signs out. Without a
sign-in nothing changes.

This is not an official interface: the sign-in works like Garmin's own apps, so it is asked for
as little as possible - at most once a day per person (RUN_EVERY_H) and slowly. The library
renews the tokens on every run and they are saved, so a person signs in once; the password is
kept only to sign in again when Garmin refuses the tokens. A code cannot be given by itself:
then the status is `mfa` and the person is told (banner, Home Assistant notification). While the
sign-in is broken the personal API goes on as before.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import logging
import re
import sqlite3
import time
import zlib
from datetime import UTC, date, datetime, timedelta

from . import analysis, db, homeassistant, importer, merge

log = logging.getLogger("trailbook.garmin")

RUN_EVERY_H = 24  # a person's data is asked for no more often than this
RECENT = 3  # today and the 2 days before: asked on every run
DAYS_PER_RUN = 90  # further days a run (3 requests each), newest first
LATE_DAYS = 14  # a day that gave nothing is asked again while it is this young
REQUEST_GAP_S = 2.0  # between two requests
API_FAILS = 8  # answers in a row Garmin refused (not the sign-in): the run stops
PENDING_S = 600  # a started sign-in waits this long for its code
KINDS = ("sleep", "stress", "readiness")
NOTIFIED_SETTING = "garmin_web_notified"  # person ids with an open Home Assistant notification
# Garmin Connect's data API, as the library routes it (it swaps the host for the right one).
API_BASE = "https://connect.garmin.com/gc-api"


class WebError(Exception):
    """A failure to show the person. `kind`: auth, code, mfa, rate, connection, expired,
    unavailable."""

    def __init__(self, message: str, kind: str = "connection"):
        super().__init__(message)
        self.kind = kind


def available() -> bool:
    """Is the sign-in library installed (the `web` extra of the package)?"""
    return importlib.util.find_spec("ha_garmin") is not None


def _lib():
    try:
        import ha_garmin
    except ImportError as exc:
        raise WebError(
            "The Garmin sign-in is not installed here (pip install trailbook[web]).", "unavailable"
        ) from exc
    return ha_garmin


def _base(lib) -> str:
    return getattr(getattr(lib, "const", None), "GARMIN_CONNECT_API", API_BASE)


def _now() -> str:
    return importer.now_iso()


# ---- signing in ---------------------------------------------------------------------------

_pending: dict[str, dict] = {}  # person -> a sign-in waiting for its code (in this process)


async def _drop(person_id: str) -> None:
    old = _pending.pop(person_id, None)
    if old:
        try:
            await old["auth"].cancel_mfa()
        except Exception:  # noqa: BLE001 - it is abandoned anyway
            log.debug("cancelling a pending Garmin sign-in failed", exc_info=True)


def _save_login(conn, person_id: str, email: str, password: str, is_cn: bool, auth) -> None:
    """Keep the sign-in; the first run follows at once (`last_run_at` empty)."""
    conn.execute(
        """INSERT INTO garmin_web (person_id, email, password, is_cn, token, refresh_token,
                                   client_id, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'ok', ?)
           ON CONFLICT(person_id) DO UPDATE SET email = excluded.email,
               password = excluded.password, is_cn = excluded.is_cn, token = excluded.token,
               refresh_token = excluded.refresh_token, client_id = excluded.client_id,
               status = 'ok', last_error = NULL, error_since = NULL, last_run_at = NULL""",
        (person_id, email, password, int(is_cn), auth.di_token, auth.di_refresh_token,
         auth.di_client_id, _now()),
    )  # fmt: skip
    update_ha_notifications(conn)


async def start_login(
    conn: sqlite3.Connection, person_id: str, email: str, password: str, is_cn: bool = False,
    lib=None,
) -> str:  # fmt: skip
    """Sign in. 'ok' (saved) or 'mfa' (Garmin sent a code: `finish_mfa` next); WebError else."""
    lib = lib or _lib()
    await _drop(person_id)
    auth = lib.GarminAuth(is_cn=is_cn)
    try:
        await auth.login(email, password)
    except lib.GarminMFARequired:
        _pending[person_id] = {
            "auth": auth, "email": email, "password": password, "is_cn": is_cn,
            "at": time.monotonic(),
        }  # fmt: skip
        return "mfa"
    except lib.GarminRateLimitError:
        raise WebError(
            "Garmin is limiting sign-ins from this network right now. Try again in an hour.",
            "rate",
        ) from None
    except lib.GarminAuthError:
        raise WebError("Garmin refused the e-mail or password.", "auth") from None
    except lib.GarminConnectError as exc:
        raise WebError(f"Could not sign in to Garmin: {exc}", "connection") from None
    _save_login(conn, person_id, email, password, is_cn, auth)
    return "ok"


async def finish_mfa(conn: sqlite3.Connection, person_id: str, code: str, lib=None) -> None:
    """Give Garmin the code it sent; saves the sign-in. A wrong code can be tried again."""
    lib = lib or _lib()
    pending = _pending.get(person_id)
    if not pending or time.monotonic() - pending["at"] > PENDING_S:
        await _drop(person_id)
        raise WebError("The sign-in has expired. Sign in again.", "expired")
    try:
        await pending["auth"].complete_mfa(code.strip())
    except lib.GarminRateLimitError:
        raise WebError(
            "Garmin is limiting sign-ins right now. Try again in an hour.", "rate"
        ) from None
    except lib.GarminAuthError:
        raise WebError("Garmin refused the code.", "code") from None
    except lib.GarminConnectError as exc:
        await _drop(person_id)
        raise WebError(f"Could not sign in to Garmin: {exc}", "connection") from None
    _pending.pop(person_id, None)
    _save_login(
        conn, person_id, pending["email"], pending["password"], pending["is_cn"], pending["auth"]
    )


def disconnect(conn: sqlite3.Connection, person_id: str) -> None:
    """Forget the sign-in (e-mail, password, tokens); what was downloaded stays."""
    conn.execute("DELETE FROM garmin_web WHERE person_id = ?", (person_id,))
    update_ha_notifications(conn)


# ---- what is stored -----------------------------------------------------------------------


def decode(blob: bytes) -> dict:
    return json.loads(zlib.decompress(blob))


def _store(conn: sqlite3.Connection, person_id: str, day: str, kind: str, data) -> bool:
    """Merge one answer into what is stored; False when the answer holds nothing."""
    if isinstance(data, list):
        data = {"list": data} if data else None
    if not isinstance(data, dict) or not data:
        return False
    row = conn.execute(
        "SELECT data FROM garmin_web_data WHERE person_id = ? AND day = ? AND kind = ?",
        (person_id, day, kind),
    ).fetchone()
    old = decode(row[0]) if row else None
    best = merge.keep_best(old, data)
    if row and best == old:
        return True
    conn.execute(
        """INSERT INTO garmin_web_data (person_id, day, kind, data, fetched_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(person_id, day, kind) DO UPDATE SET data = excluded.data,
               fetched_at = excluded.fetched_at""",
        (person_id, day, kind, zlib.compress(json.dumps(best).encode(), 9), _now()),
    )
    return True


def _floor(conn: sqlite3.Connection, person_id: str, today: date) -> date:
    """The oldest day to ask for: *Download from* of the API key, else the first activity, else
    a year back."""
    row = conn.execute(
        "SELECT history_from FROM garmin_accounts WHERE person_id = ?", (person_id,)
    ).fetchone()
    if row and row[0]:
        return date.fromisoformat(row[0])
    first = conn.execute(
        f"SELECT MIN({analysis.LOCAL_DAY_SQL}) FROM activities WHERE person_id = ?", (person_id,)
    ).fetchone()[0]
    return date.fromisoformat(first) if first else today - timedelta(days=365)


def _todo(conn: sqlite3.Connection, person_id: str, floor: date, today: date) -> list[date]:
    """The days of this run, newest first: the recent ones, then the newest not done."""
    done = {
        r[0]
        for r in conn.execute(
            "SELECT day FROM garmin_web_days WHERE person_id = ? AND done = 1", (person_id,)
        )
    }
    out = [d for d in (today - timedelta(days=k) for k in range(RECENT)) if d >= floor]
    d, older = today - timedelta(days=RECENT), 0
    while d >= floor and older < DAYS_PER_RUN:
        if d.isoformat() not in done:
            out.append(d)
            older += 1
        d -= timedelta(days=1)
    return out


# ---- fetching -----------------------------------------------------------------------------


def _request_of(kind: str, day: str) -> tuple[str, dict | None]:
    if kind == "sleep":
        return "/sleep-service/sleep/dailySleepData", {"date": day, "nonSleepBufferMinutes": 60}
    if kind == "stress":
        return f"/wellness-service/wellness/dailyStress/{day}", None
    return f"/metrics-service/metrics/trainingreadiness/{day}", None


async def _fetch_days(conn, client, lib, person_id, days, today, progress, gap) -> int:
    """Ask for each day's kinds, one request at a time; returns the days that gave data. A
    refused sign-in, a limit or a connection error stops the run (the rest is asked next time)."""
    base, got_days, fails = _base(lib), 0, 0
    for d in days:
        day, got = d.isoformat(), False
        for kind in KINDS:
            path, params = _request_of(kind, day)
            try:
                data = await client._request("GET", base + path, params=params)  # noqa: SLF001
                fails = 0
            except (
                lib.exceptions.GarminAPIError
            ) as exc:  # this answer only (not for this device or day)
                log.debug("Garmin %s of %s not available: %s", kind, day, exc)
                fails += 1
                if fails >= API_FAILS:
                    raise
                data = None
            got = _store(conn, person_id, day, kind, data) or got
            if gap:
                await asyncio.sleep(gap)
        age = (today - d).days
        conn.execute(
            """INSERT INTO garmin_web_days (person_id, day, asked_at, done) VALUES (?, ?, ?, ?)
               ON CONFLICT(person_id, day) DO UPDATE SET asked_at = excluded.asked_at,
                   done = MAX(done, excluded.done)""",
            (person_id, day, _now(), int(age >= RECENT - 1 and (got or age >= LATE_DAYS))),
        )
        got_days += int(got)
        if progress:
            progress(person=person_id, day=day)
    return got_days


def _text(exc: Exception) -> str:
    return (str(exc) or type(exc).__name__)[:300]


def _set_status(conn: sqlite3.Connection, person_id: str, status: str, error: str | None) -> None:
    """`auth_error` and `mfa` keep the time of the first one (`error_since`)."""
    if status in ("auth_error", "mfa"):
        log.error("Garmin sign-in of %s: %s", person_id, error)
        conn.execute(
            """UPDATE garmin_web SET status = ?, last_error = ?,
                   error_since = COALESCE(error_since, ?) WHERE person_id = ?""",
            (status, error, _now(), person_id),
        )
    elif status == "ok":
        conn.execute(
            """UPDATE garmin_web SET status = 'ok', last_error = NULL, error_since = NULL,
                   last_ok_at = ? WHERE person_id = ?""",
            (_now(), person_id),
        )
    else:
        log.error("Garmin extra data of %s failed: %s", person_id, error)
        conn.execute(
            "UPDATE garmin_web SET status = 'error', last_error = ? WHERE person_id = ?",
            (error, person_id),
        )


def _save_tokens(conn: sqlite3.Connection, person_id: str, auth) -> None:
    """The tokens the library renewed (never an emptied set)."""
    if auth.di_token:
        conn.execute(
            "UPDATE garmin_web SET token = ?, refresh_token = ?, client_id = ? WHERE person_id = ?",
            (auth.di_token, auth.di_refresh_token, auth.di_client_id, person_id),
        )


async def _run_person(conn, row, lib, today, progress, gap, now) -> int:
    pid, is_cn = row["person_id"], bool(row["is_cn"])
    auth = lib.GarminAuth(is_cn=is_cn)
    auth.di_token, auth.di_refresh_token, auth.di_client_id = (
        row["token"], row["refresh_token"], row["client_id"],
    )  # fmt: skip
    client = lib.GarminClient(auth, is_cn=is_cn)
    # counted from the start, also when it fails: a failure is not tried again before tomorrow
    conn.execute(
        "UPDATE garmin_web SET last_run_at = ? WHERE person_id = ?",
        (now.strftime("%Y-%m-%dT%H:%M:%SZ"), pid),
    )
    days = _todo(conn, pid, _floor(conn, pid, today), today)
    got = 0
    try:
        for attempt in (1, 2):
            try:
                got = await _fetch_days(conn, client, lib, pid, days, today, progress, gap)
                break
            except lib.GarminAuthError:
                if attempt == 2 or not row["password"]:
                    raise
                # the tokens are refused: sign in again with the password
                await client.close()
                auth = lib.GarminAuth(is_cn=is_cn)
                await auth.login(row["email"], row["password"])
                _save_tokens(conn, pid, auth)
                client = lib.GarminClient(auth, is_cn=is_cn)
        _set_status(conn, pid, "ok", None)
    except lib.GarminMFARequired:
        _set_status(conn, pid, "mfa", "Garmin wants a code to sign in again. Sign in in Settings.")
    except lib.GarminAuthError as exc:
        _set_status(conn, pid, "auth_error", f"Garmin refused the sign-in: {_text(exc)}")
    except lib.GarminRateLimitError:
        _set_status(
            conn, pid, "error", "Garmin is limiting requests right now; tried again tomorrow."
        )
    except (lib.GarminConnectError, OSError) as exc:
        _set_status(conn, pid, "error", _text(exc))
    finally:
        _save_tokens(conn, pid, auth)
        await client.close()
    return got


def _due(row: sqlite3.Row, now: datetime) -> bool:
    if not row["last_run_at"]:
        return True
    last = datetime.strptime(row["last_run_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    return now - last >= timedelta(hours=RUN_EVERY_H)


def run_due(
    conn: sqlite3.Connection, progress=None, now=None, today=None, lib=None, gap=None
) -> int:
    """One run for every person whose last one is a day old (or none): the days that gave data.
    A person whose sign-in is refused or wants a code waits until they sign in again."""
    now = now or datetime.now(UTC)
    gap = REQUEST_GAP_S if gap is None else gap
    rows = conn.execute(
        """SELECT g.* FROM garmin_web g JOIN persons p ON p.id = g.person_id
           WHERE g.status IN ('new', 'ok', 'error') ORDER BY p.sort_order, p.id"""
    ).fetchall()
    total = 0
    for row in rows:
        if not _due(row, now):
            continue
        try:
            total += asyncio.run(
                _run_person(conn, row, lib or _lib(), today or date.today(), progress, gap, now)
            )
        except WebError as exc:
            _set_status(conn, row["person_id"], "error", str(exc))
        except Exception as exc:  # noqa: BLE001 - one person's failure must not stop the others
            log.exception("Garmin extra data of %s", row["person_id"])
            _set_status(conn, row["person_id"], "error", _text(exc))
    update_ha_notifications(conn)
    return total


# ---- state, banner, Home Assistant notification ---------------------------------------------


def accounts(conn: sqlite3.Connection) -> dict[str, dict]:
    """Public state per person (never the password or the tokens)."""
    out = {}
    for r in conn.execute(
        """SELECT g.person_id, g.email, g.is_cn, g.status, g.last_error, g.error_since,
                  g.last_run_at, g.last_ok_at, g.created_at,
                  (SELECT COUNT(DISTINCT day) FROM garmin_web_data d
                    WHERE d.person_id = g.person_id) AS days
           FROM garmin_web g"""
    ):
        row = dict(r)
        due = None
        if r["status"] in ("new", "ok", "error") and r["last_run_at"]:  # else: the next download
            last = datetime.strptime(r["last_run_at"], "%Y-%m-%dT%H:%M:%SZ")
            due = (last + timedelta(hours=RUN_EVERY_H)).strftime("%Y-%m-%dT%H:%M:%SZ")
        out[r["person_id"]] = {**row, "is_cn": bool(r["is_cn"]), "next_run_at": due}
    return out


def alerts(conn: sqlite3.Connection) -> list[dict]:
    """People whose sign-in needs them (refused, or Garmin wants a code): for the banner."""
    return [
        {"person_id": r["person_id"], "label": r["label"], "status": r["status"]}
        for r in conn.execute(
            """SELECT g.person_id, p.label, g.status FROM garmin_web g
               JOIN persons p ON p.id = g.person_id WHERE g.status IN ('auth_error', 'mfa')
               ORDER BY p.sort_order, p.id"""
        )
    ]


def _notified(conn: sqlite3.Connection) -> list[str]:
    try:
        return list(json.loads(db.get_setting(conn, NOTIFIED_SETTING) or "[]"))
    except ValueError:
        return []


def _ha_id(person_id: str) -> str:
    return "trailbook_garmin_web_" + re.sub(r"[^a-z0-9_]", "_", person_id.lower())


def update_ha_notifications(conn: sqlite3.Connection) -> None:
    """A Home Assistant notification for everyone whose sign-in needs them, dismissed once fixed
    (or when they signed out). Nothing outside the add-on."""
    if not homeassistant.available():
        return
    due = {a["person_id"]: a for a in alerts(conn)}
    notified = _notified(conn)
    kept = [pid for pid in notified if pid in due or not homeassistant.dismiss(_ha_id(pid))]
    for pid, a in due.items():
        if pid in kept:
            continue
        why = "wants a code" if a["status"] == "mfa" else "refused the sign-in"
        if homeassistant.notify(
            _ha_id(pid),
            "Trailbook: Garmin sign-in needs you",
            f"Garmin {why} for {a['label']}, so the extra data (stress, sleep in detail) is not "
            "downloaded. Sign in again in Trailbook › Settings › Data sources. The rest goes on.",
        ):
            kept.append(pid)
    if sorted(kept) != sorted(notified):
        db.set_setting(conn, NOTIFIED_SETTING, json.dumps(sorted(kept)) if kept else None)
