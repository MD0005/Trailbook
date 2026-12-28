"""The optional Garmin Connect sign-in: e-mail, password and, when Garmin asks, a code (MFA).

The personal API key (garmin.py) stays the main source. A person who also signs in here gets
what the key cannot give: stress through the day, the night in detail (the stages in time, the
breathing) and training readiness. Their answers are kept as they came (`garmin_web_data`,
merged so nothing is lost) and stay when Garmin deletes them or the person signs out. Without a
sign-in nothing changes.

This is not an official interface: the sign-in works like Garmin's own apps, so it is asked for
as little as possible - at most once a day per person (RUN_EVERY_H), every few hours only
while older days are still to be fetched (BACKLOG_EVERY_H), and slowly. The library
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

from . import (
    analysis,
    daycache,
    db,
    garmin,
    garminbadges,
    garminecg,
    homeassistant,
    importer,
    merge,
)

log = logging.getLogger("trailbook.garmin-extended")

RUN_EVERY_H = 24  # a person's data is asked for no more often than this ...
BACKLOG_EVERY_H = 3  # ... or this often while older days are still to be fetched
RECENT = 3  # today and the 2 days before: asked on every run
DAYS_PER_RUN = 90  # further days a run (3 requests each), newest first
LATE_DAYS = 14  # a day that gave nothing is asked again while it is this young
REQUEST_GAP_S = 2.0  # between two requests
API_FAILS = 8  # answers in a row Garmin refused (not the sign-in): the run stops
PENDING_S = 600  # a started sign-in waits this long for its code
KINDS = ("sleep", "stress", "readiness")
EXTRA = ("steps",)  # asked for every day too; days settled before it existed get only this
EXTRA_PER_RUN = 90  # such days a run
DETAILS_PER_RUN = 20  # activity details the API key could not get, a scheduled run
# settings, per person: the days with an answer Garmin refused ({day: runs it did}) ...
FAILED_SETTING = "garmin_web_failed:"
# ... and, per person and history kind, the oldest day asked for so far
ASKED_SETTING = "garmin_web_asked:"
# ... and, per person, that the days closed with something missing were opened again (once)
REOPENED_SETTING = "garmin_web_reopened:"
# ... and per person: the empty answers kept for days before the watch have been removed
CLEARED_SETTING = "garmin_web_cleared:"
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
        log.info("Sign-in of %s: Garmin sent a code (MFA), waiting for it", person_id)
        return "mfa"
    except lib.GarminRateLimitError:
        log.warning("Sign-in of %s failed: Garmin is limiting sign-ins", person_id)
        raise WebError(
            "Garmin is limiting sign-ins from this network right now. Try again in an hour.",
            "rate",
        ) from None
    except lib.GarminAuthError:
        log.warning("Sign-in of %s failed: Garmin refused the e-mail or password", person_id)
        raise WebError("Garmin refused the e-mail or password.", "auth") from None
    except lib.GarminConnectError as exc:
        log.warning("Sign-in of %s failed: %s", person_id, _text(exc))
        raise WebError(f"Could not sign in to Garmin: {exc}", "connection") from None
    _save_login(conn, person_id, email, password, is_cn, auth)
    log.info("Sign-in of %s saved: the first download follows", person_id)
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
        log.warning("Sign-in of %s: Garmin refused the code", person_id)
        raise WebError("Garmin refused the code.", "code") from None
    except lib.GarminConnectError as exc:
        await _drop(person_id)
        raise WebError(f"Could not sign in to Garmin: {exc}", "connection") from None
    _pending.pop(person_id, None)
    _save_login(
        conn, person_id, pending["email"], pending["password"], pending["is_cn"], pending["auth"]
    )
    log.info("Sign-in of %s saved (code accepted): the first download follows", person_id)


def disconnect(conn: sqlite3.Connection, person_id: str) -> None:
    """Forget the sign-in (e-mail, password, tokens); what was downloaded stays."""
    conn.execute("DELETE FROM garmin_web WHERE person_id = ?", (person_id,))
    update_ha_notifications(conn)
    log.info(
        "Sign-in of %s removed (e-mail, password and tokens forgotten; the data stays)", person_id
    )


# ---- what is stored -----------------------------------------------------------------------


def decode(blob: bytes) -> dict:
    return json.loads(zlib.decompress(blob))


def records(conn: sqlite3.Connection, person_id: str, kind: str, start: str, end: str):
    """(day, answer) of one kind for the days start … end, oldest first."""
    for day, blob in conn.execute(
        """SELECT day, data FROM garmin_web_data
           WHERE person_id = ? AND kind = ? AND day BETWEEN ? AND ? ORDER BY day""",
        (person_id, kind, start, end),
    ):
        yield day, decode(blob)


def record(conn: sqlite3.Connection, person_id: str, kind: str, day: str) -> dict | None:
    return next(records(conn, person_id, kind, day, day), (None, None))[1]


# ---- what the pages read ------------------------------------------------------------------


def thresholds(conn: sqlite3.Connection, person_id: str) -> dict[str, dict]:
    """Race predictions, cycling FTP and the lactate threshold by the day Garmin gave them:
    {"race": {day: {time5K, time10K, timeHalfMarathon, timeMarathon} (seconds)}, "ftp": {day: W},
    "lactate_speed": {day: m/s}, "lactate_hr": {day: bpm}}. Garmin keeps the threshold speed
    tenfold (0,4 for 4,0 m/s: checked against the pace of the person's runs)."""
    out: dict[str, dict] = {"race": {}, "ftp": {}, "lactate_speed": {}, "lactate_hr": {}}
    for kind, found in out.items():
        for day, rec in records(conn, person_id, kind, "0000-01-01", "9999-12-31"):
            value = rec if kind == "race" else rec.get("value")
            if kind == "lactate_speed" and value is not None:
                value *= 10
            if value:
                found[day] = value
    return out


def fitness_age(conn: sqlite3.Connection, person_id: str) -> dict:
    """Garmin's fitness age: {"days": {day: {value, achievable?, body_fat?, rhr?,
    vigorous_days?}}, "age": the person's age in the latest answer or None}."""
    days = dict(records(conn, person_id, "fitness_age", "0000-01-01", "9999-12-31"))
    now = conn.execute(
        "SELECT data FROM garmin_web_data WHERE person_id = ? AND kind = 'fitness_age_now'"
        " ORDER BY day DESC LIMIT 1",
        (person_id,),
    ).fetchone()
    latest = decode(now[0]) if now else {}
    if _num(latest.get("fitnessAge")) and (day := str(latest.get("lastUpdated") or "")[:10]):
        achievable = latest.get("achievableFitnessAge")
        days.setdefault(day, {"value": latest["fitnessAge"]})
        if _num(achievable):
            days[day].setdefault("achievable", achievable)
    age = latest.get("chronologicalAge")
    return {"days": dict(sorted(days.items())), "age": age if _num(age) else None}


def fill_forward(days: list[str], by_day: dict) -> list:
    """The latest value up to each of `days` (in order); None before the first."""
    known, k, cur, out = sorted(by_day.items()), 0, None, []
    for day in days:
        while k < len(known) and known[k][0] <= day:
            cur = known[k][1]
            k += 1
        out.append(cur)
    return out


def steps_quarters(
    conn: sqlite3.Connection, person_id: str, start: str, end: str, years=()
) -> dict | None:
    """The steps of an average day by quarter of an hour (local time) over the days start … end
    that have them: {"days": n, "quarters": [96 averages]}, None without any."""
    found = daycache.values(
        conn, person_id, "steps", start, end, lambda a, b: _day_quarters(conn, person_id, a, b)
    )
    sums, n = [0.0] * 96, 0
    for day, mine in found.items():
        if not years or day[:4] in years:
            sums = [a + b for a, b in zip(sums, mine, strict=True)]
            n += 1
    if not n:
        return None
    return {"days": n, "quarters": [round(v / n, 1) for v in sums]}


def _day_quarters(conn: sqlite3.Connection, person_id: str, start: str, end: str) -> dict:
    """{day: its steps in each of the 96 quarters of an hour (local time)}."""
    offsets = {}
    for day, rec in records(conn, person_id, "stress", start, end):
        try:
            offsets[day] = (
                datetime.fromisoformat(rec["startTimestampLocal"])
                - datetime.fromisoformat(rec["startTimestampGMT"])
            ).total_seconds()
        except (KeyError, TypeError, ValueError):
            continue
    out = {}
    for day, rec in records(conn, person_id, "steps", start, end):
        shift = timedelta(seconds=offsets.get(day, 0))
        mine = [0.0] * 96
        for item in rec.get("list") or []:
            try:
                local = datetime.fromisoformat(item["startGMT"]) + shift
                steps = item["steps"]
            except (KeyError, TypeError, ValueError):
                continue
            if local.date().isoformat() == day and isinstance(steps, (int, float)) and steps >= 0:
                mine[local.hour * 4 + local.minute // 15] += steps
        if any(mine):
            out[day] = mine
    return out


# For a day without a watch Garmin still answers: the date, the profile, empty or null fields.
# What each daily answer has to hold to be data (other kinds: anything at all).
_SERIES = {
    "sleep": ("sleepLevels", "sleepMovement", "sleepRestlessMoments", "sleepStress",
              "sleepHeartRate", "sleepBodyBattery", "hrvData", "wellnessEpochSPO2DataDTOList",
              "wellnessEpochRespirationDataDTOList"),
    "stress": ("stressValuesArray", "bodyBatteryValuesArray"),
}  # fmt: skip
_VALUES = {
    "sleep": ("id", "sleepTimeSeconds", "sleepStartTimestampLocal", "napTimeSeconds"),
    "stress": ("maxStressLevel", "avgStressLevel"),
}


def _holds(kind: str, data: dict) -> bool:
    """Does an answer hold a measurement? An answer of a shape not known here counts as one, so
    nothing real is ever thrown away."""

    def positive(v) -> bool:
        return isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0

    if kind == "steps":
        return "list" not in data or any(
            positive(x.get("steps")) for x in data["list"] if isinstance(x, dict)
        )
    if kind not in _SERIES:
        return True
    own = data.get("dailySleepDTO") if kind == "sleep" else data
    keys = _SERIES[kind]
    known = ("dailySleepDTO",) if kind == "sleep" else _VALUES[kind]
    if not any(k in data for k in (*keys, *known)):
        return True
    if any(positive((own or {}).get(k)) for k in _VALUES[kind]):
        return True
    if _num(data.get("avgSkinTempDeviationC")):
        return True
    if kind == "sleep":
        return any(data.get(k) for k in keys)
    # a point of a series: [time, …]; a reading is a number of 0 or more after the time
    return any(
        _num(v) and v >= 0
        for k in keys
        for point in data.get(k) or []
        if isinstance(point, list)
        for v in point[1 : 2 if k == "stressValuesArray" else 3]
    )


def _store(conn: sqlite3.Connection, person_id: str, day: str, kind: str, data) -> bool:
    """Merge one answer into what is stored; False when the answer holds nothing."""
    if isinstance(data, list):
        data = {"list": data} if data else None
    if not isinstance(data, dict) or not data or not _holds(kind, data):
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


def _watch_from(conn: sqlite3.Connection, person_id: str) -> date | None:
    """The first day the watch recorded, when that is known for sure: the API key has downloaded
    the daily summaries all the way back (it keeps only days with wellness data)."""
    row = conn.execute(
        "SELECT days_done FROM garmin_accounts WHERE person_id = ?", (person_id,)
    ).fetchone()
    if not row or not row[0]:
        return None
    first = conn.execute(
        "SELECT MIN(day) FROM garmin_days WHERE person_id = ?", (person_id,)
    ).fetchone()[0]
    return date.fromisoformat(first) if first else None


def _floor(conn: sqlite3.Connection, person_id: str, today: date) -> date:
    """The oldest day to ask for: *Download from* of the API key, else the first activity, else
    a year back; never before the first day of the watch, when that is known (activities may be
    years older than the watch)."""
    row = conn.execute(
        "SELECT history_from FROM garmin_accounts WHERE person_id = ?", (person_id,)
    ).fetchone()
    if row and row[0]:
        start = date.fromisoformat(row[0])
    else:
        first = conn.execute(
            f"SELECT MIN({analysis.LOCAL_DAY_SQL}) FROM activities WHERE person_id = ?",
            (person_id,),
        ).fetchone()[0]
        start = date.fromisoformat(first) if first else today - timedelta(days=365)
    watch = _watch_from(conn, person_id)
    return max(start, watch) if watch else start


def _clear_empty(conn: sqlite3.Connection, person_id: str) -> None:
    """Once per person: older versions asked for days before the watch and kept Garmin's empty
    answers, which then showed as imported. Only answers before the watch that hold no
    measurement are removed."""
    key = CLEARED_SETTING + person_id
    watch = _watch_from(conn, person_id)
    if watch is None or db.get_setting(conn, key):
        return
    empty = [
        (person_id, day, kind)
        for day, kind, blob in conn.execute(
            """SELECT day, kind, data FROM garmin_web_data
               WHERE person_id = ? AND day < ? AND kind IN ('sleep', 'stress', 'steps')""",
            (person_id, watch.isoformat()),
        )
        if not _holds(kind, decode(blob))
    ]
    conn.executemany(
        "DELETE FROM garmin_web_data WHERE person_id = ? AND day = ? AND kind = ?", empty
    )
    db.set_setting(conn, key, _now())
    if empty:
        log.info("Extra data of %s: removed %s empty answers from before the watch (%s)",
                 person_id, len(empty), watch)  # fmt: skip


def _reopen(conn: sqlite3.Connection, person_id: str) -> None:
    """Once per person: older versions closed a day also when Garmin refused one of its answers,
    and did not note which. So every closed day lacking a kind the person has on other days is
    asked again (a day that really had nothing is closed again by that run)."""
    key = REOPENED_SETTING + person_id
    if db.get_setting(conn, key):
        return
    has = {
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT kind FROM garmin_web_data WHERE person_id = ?", (person_id,)
        )
    }
    opened = 0
    for flag, kinds in (("done", KINDS), ("extra", EXTRA)):
        for kind in (k for k in kinds if k in has):
            opened += conn.execute(
                f"""UPDATE garmin_web_days SET {flag} = 0
                    WHERE person_id = ? AND {flag} = 1 AND NOT EXISTS (
                        SELECT 1 FROM garmin_web_data d
                        WHERE d.person_id = garmin_web_days.person_id
                          AND d.day = garmin_web_days.day AND d.kind = ?)""",  # noqa: S608
                (person_id, kind),
            ).rowcount
    db.set_setting(conn, key, _now())
    if opened:
        log.info("Extra data of %s: %s days with something missing are asked again", person_id,
                 opened)  # fmt: skip


def _todo(
    conn: sqlite3.Connection, person_id: str, floor: date, today: date
) -> list[tuple[date, tuple[str, ...]]]:
    """The days of this run with what to ask for each, newest first: the recent ones, then the
    newest not done, then days done before the steps were asked for (those only for them)."""
    done, asked = set(), set()
    for day, is_done, extra in conn.execute(
        "SELECT day, done, extra FROM garmin_web_days WHERE person_id = ?", (person_id,)
    ):
        if is_done:
            done.add(day)
        if extra:
            asked.add(day)
    every = KINDS + EXTRA
    out = [(d, every) for d in (today - timedelta(days=k) for k in range(RECENT)) if d >= floor]
    d, older, extras = today - timedelta(days=RECENT), 0, 0
    while d >= floor and (older < DAYS_PER_RUN or extras < EXTRA_PER_RUN):
        day = d.isoformat()
        if day not in done:
            if older < DAYS_PER_RUN:
                out.append((d, every))
                older += 1
        elif day not in asked and extras < EXTRA_PER_RUN:
            out.append((d, EXTRA))
            extras += 1
        d -= timedelta(days=1)
    return out


# ---- fetching -----------------------------------------------------------------------------


def _request_of(kind: str, day: str, name: str | None = None) -> tuple[str, dict | None]:
    if kind == "steps":
        return f"/wellness-service/wellness/dailySummaryChart/{name}", {"date": day}
    if kind == "sleep":
        return "/sleep-service/sleep/dailySleepData", {"date": day, "nonSleepBufferMinutes": 60}
    if kind == "stress":
        return f"/wellness-service/wellness/dailyStress/{day}", None
    return f"/metrics-service/metrics/trainingreadiness/{day}", None


async def _fetch_days(conn, client, lib, person_id, days, today, progress, gap, name=None) -> int:
    """Ask for each day's kinds, one request at a time; returns the days that gave data. A
    refused sign-in, a limit or a connection error stops the run (the rest is asked next time).

    A day with an answer Garmin refused stays open, so what is missing is asked again: while it
    is young (LATE_DAYS) every run, an older one once more; then it is given up."""
    base, got_days, fails = _base(lib), 0, 0
    key = FAILED_SETTING + person_id
    failed = json.loads(db.get_setting(conn, key) or "{}")
    for d, kinds in days:
        day, got, refused = d.isoformat(), False, False
        if not name:  # the steps need the name of the profile
            kinds = tuple(k for k in kinds if k not in EXTRA)
            if not kinds:
                continue
        for kind in kinds:
            path, params = _request_of(kind, day, name)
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
                data, refused = None, True
            got = _store(conn, person_id, day, kind, data) or got
            if gap:
                await asyncio.sleep(gap)
        age = (today - d).days
        regular = any(k in KINDS for k in kinds)
        before = failed.get(day, 0)
        give_up = refused and before >= 1 and age >= LATE_DAYS
        closed = not refused or give_up  # nothing more to wait for from this day
        settled = regular and closed and age >= RECENT - 1 and (got or age >= LATE_DAYS)
        if refused and not give_up:
            failed[day] = before + 1
        else:
            failed.pop(day, None)
        db.set_setting(conn, key, json.dumps(failed))
        conn.execute(
            """INSERT INTO garmin_web_days (person_id, day, asked_at, done, extra)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(person_id, day) DO UPDATE SET
                   asked_at = CASE WHEN ? THEN excluded.asked_at ELSE asked_at END,
                   done = MAX(done, excluded.done),
                   extra = MAX(extra, excluded.extra)""",
            (
                person_id,
                day,
                _now(),
                int(settled),
                int(closed and any(k in EXTRA for k in kinds)),
                int(regular),
            ),
        )
        got_days += int(got)
        if progress:
            progress(person=person_id, day=day)
    return got_days


# What Garmin keeps about the person's fitness and gear. The profile first (only its two ids are
# kept: the other requests need them), then once a run the training status (VO2 max, load
# balance), the endurance score and the gear list under that day, so a history builds up from
# the first run; and the series Garmin keeps itself (race predictions, cycling FTP, lactate
# threshold) as a history: the last days every run, and each run a year further back until the
# start (the same as the days').
SNAPSHOTS = (
    ("training_status", "/metrics-service/metrics/trainingstatus/aggregated/{day}", None),
    ("endurance", "/metrics-service/metrics/endurancescore", {"calendarDate": "{day}"}),
    ("gear", "/gear-service/gear/filterGear", {"userProfilePk": "{pk}"}),
    ("fitness_age_now", "/fitnessage-service/fitnessage/{day}", None),  # with the person's age
)
_LT = {"sport": "RUNNING", "aggregation": "daily", "aggregationStrategy": "LATEST"}
HISTORY = (  # kind, path, parameters of a range a..b
    (
        "race",
        "/metrics-service/metrics/racepredictions/daily/{name}",
        lambda a, b: {"fromCalendarDate": a, "toCalendarDate": b},
    ),
    (
        "ftp",
        "/biometric-service/stats/functionalThresholdPower/range/{a}/{b}",
        lambda a, b: {**_LT, "sport": "CYCLING"},
    ),
    (
        "lactate_speed",
        "/biometric-service/stats/lactateThresholdSpeed/range/{a}/{b}",
        lambda a, b: _LT,
    ),
    (
        "lactate_hr",
        "/biometric-service/stats/lactateThresholdHeartRate/range/{a}/{b}",
        lambda a, b: _LT,
    ),
    ("fitness_age", "/fitnessage-service/stats/daily/{a}/{b}", lambda a, b: None),
)
SHORT_SPAN = {"fitness_age": 27}  # Garmin refuses a longer range: more requests a run instead
AGE_KEYS = (  # kept name, Garmin's name in `values`
    ("value", "fitnessAge"),
    ("achievable", "achievableFitnessAge"),
    ("body_fat", "bodyFat"),
    ("rhr", "rhr"),
    ("vigorous_days", "vigorousDaysAvg"),
)
RACE_KEYS = ("time5K", "time10K", "timeHalfMarathon", "timeMarathon")
HISTORY_RECENT = 14  # days a run asks again
HISTORY_STEP = 365  # days a run goes further back


async def _profile(conn, client, lib, person_id, today) -> dict | None:
    """{name, pk} of the profile (kept for later when Garmin does not answer)."""
    base, day = _base(lib), today.isoformat()
    try:
        profile = await client._request("GET", base + "/userprofile-service/socialProfile")  # noqa: SLF001
    except lib.exceptions.GarminAPIError:
        profile = None
    if isinstance(profile, dict) and profile.get("displayName"):
        _store(
            conn,
            person_id,
            day,
            "profile",
            {k: profile.get(k) for k in ("profileId", "displayName")},
        )
        return {"name": profile["displayName"], "pk": profile.get("profileId"), "day": day}
    row = conn.execute(
        "SELECT day FROM garmin_web_data WHERE person_id = ? AND kind = 'profile'"
        " ORDER BY day DESC",
        (person_id,),
    ).fetchone()
    kept = record(conn, person_id, "profile", row[0]) if row else None
    if kept and kept.get("displayName"):
        return {"name": kept["displayName"], "pk": kept.get("profileId"), "day": day}
    return None


async def _fetch_snapshots(conn, client, lib, person_id, names, gap) -> None:
    base, fails = _base(lib), 0
    for kind, path, params in SNAPSHOTS:
        if conn.execute(  # once a day is enough: the runs of a catch-up come round every few hours
            "SELECT 1 FROM garmin_web_data WHERE person_id = ? AND day = ? AND kind = ?",
            (person_id, names["day"], kind),
        ).fetchone():
            continue
        if gap:
            await asyncio.sleep(gap)
        try:
            data = await client._request(  # noqa: SLF001
                "GET",
                base + path.format(**names),
                params={k: v.format(**names) for k, v in params.items()} if params else None,
            )
            fails = 0
        except lib.exceptions.GarminAPIError as exc:  # not for this device or account
            log.debug("Garmin %s of %s not available: %s", kind, person_id, exc)
            fails += 1
            if fails >= API_FAILS:
                raise
            continue
        _store(conn, person_id, names["day"], kind, data)


GEAR_PAGE = 100  # activities of a gear in one request
GEAR_MAX_PAGES = 30  # a gear with more activities than this keeps what it had
GEAR_RELIST_DAYS = 7  # the activities of a gear are listed again at least this often


async def _fetch_gear_use(conn, client, lib, person_id, names, gap) -> None:
    """What each gear of the list has done: its distance and activities (Garmin's own numbers)
    and the ids of the activities given to it, under the run's day (kind `gear_use`). The person
    may move an activity to other gear at any time: the ids are listed again when the number
    or the distance of a gear changed (a move changes both of two gears) and at least every
    GEAR_RELIST_DAYS days; what was kept is never replaced by nothing."""
    base = _base(lib)
    if conn.execute(
        "SELECT 1 FROM garmin_web_data WHERE person_id = ? AND day = ? AND kind = 'gear_use'",
        (person_id, names["day"]),
    ).fetchone():
        return  # once a day
    listing = record(conn, person_id, "gear", names["day"])
    kept = gear_use(conn, person_id)
    found: dict[str, dict] = {}
    fails = 0
    for item in (listing or {}).get("list", []):
        uuid = item.get("uuid") if isinstance(item, dict) else None
        if not uuid:
            continue
        retired = str(item.get("gearStatusName") or "").lower() == "retired"
        old = kept.get(uuid) or {}
        try:
            if gap:
                await asyncio.sleep(gap)
            stats = await client._request("GET", base + f"/gear-service/gear/stats/{uuid}")  # noqa: SLF001
            fails = 0
            if not isinstance(stats, dict):
                continue
            count, meters = stats.get("totalActivities"), stats.get("totalDistance")
            ids, listed = old.get("ids") or [], old.get("listed")
            known = set(ids)
            more = bool(count and old.get("activities") and count > old["activities"])
            # what is asked for: nothing when nothing changed; only the newest activities (the
            # list is newest first, so up to the first page that holds none that is new) when
            # some came and nothing else moved; all of it when the number fell or the distance
            # moved with the same number (a move to other gear), and for gear in use at least
            # every GEAR_RELIST_DAYS days (a move that left both numbers as they were)
            stale = not listed or (
                not retired
                and (date.fromisoformat(names["day"]) - date.fromisoformat(listed)).days
                >= GEAR_RELIST_DAYS
            )
            changed = count != old.get("activities") or meters != old.get("distance")
            if count and (stale or not ids or (changed and not more) or more):
                full = stale or not ids or not more
                if full:
                    ids, listed = [], names["day"]
                start = 0
                for _ in range(GEAR_MAX_PAGES):
                    if gap:
                        await asyncio.sleep(gap)
                    page = await client._request(  # noqa: SLF001
                        "GET",
                        base + f"/activitylist-service/activities/{uuid}/gear",
                        params={"start": start, "limit": GEAR_PAGE},
                    )
                    page = (
                        [
                            a["activityId"]
                            for a in page
                            if isinstance(a, dict) and a.get("activityId")
                        ]
                        if isinstance(page, list)
                        else []
                    )
                    ids += page
                    if len(page) < GEAR_PAGE or (not full and set(page) <= known):
                        break
                    start += GEAR_PAGE
            found[uuid] = {
                "distance": meters,
                "activities": count,
                "ids": sorted(set(ids)) or old.get("ids") or [],  # a page shifts when one moves
                "listed": listed,
            }
        except lib.exceptions.GarminAPIError as exc:
            log.debug("Garmin gear %s of %s not available: %s", uuid, person_id, exc)
            fails += 1
            if fails >= API_FAILS:
                raise
    if found:  # the day's record is replaced, not merged: an activity moved away must go
        data = zlib.compress(json.dumps({"gear": {**kept, **found}}).encode(), 9)
        conn.execute(
            """INSERT INTO garmin_web_data (person_id, day, kind, data, fetched_at)
               VALUES (?, ?, 'gear_use', ?, ?)
               ON CONFLICT(person_id, day, kind) DO UPDATE SET data = excluded.data,
                   fetched_at = excluded.fetched_at""",
            (person_id, names["day"], data, _now()),
        )


async def _fetch_details(conn, client, lib, person_id, gap) -> int:
    """Activity details (Body Battery, grade adjusted speed, Garmin's elevation) the API key was
    refused, newest first, one request each: only while the key gets none
    (garmin.DETAILS_PAUSED_SETTING), so nothing is asked for twice. Returns how many were stored."""
    if not db.get_setting(conn, garmin.DETAILS_PAUSED_SETTING + person_id):
        return 0
    todo = conn.execute(
        """SELECT activity_id, trailbook_id, start_gmt FROM garmin_activities
           WHERE person_id = ? AND trailbook_id IS NOT NULL AND details_at IS NULL
           ORDER BY start_gmt DESC LIMIT ?""",
        (person_id, DETAILS_PER_RUN),
    ).fetchall()

    def settle(activity_id: int) -> None:
        conn.execute(
            "UPDATE garmin_activities SET details_at = ? WHERE person_id = ? AND activity_id = ?",
            (_now(), person_id, activity_id),
        )

    old = (datetime.now(UTC) - timedelta(days=garmin.DETAILS_GIVE_UP_DAYS)).strftime("%Y-%m-%d")
    got, refused = 0, []
    for gid, local, start in todo:
        if len(refused) >= garmin.DETAILS_MISSES:
            break
        if gap:
            await asyncio.sleep(gap)
        try:
            data = await client._request(  # noqa: SLF001
                "GET",
                _base(lib) + garmin.DETAILS_PATH.format(id=gid),
                params={"maxChartSize": 4000},
            )
        except lib.exceptions.GarminAPIError as exc:
            log.debug("Garmin details of activity %s not available: %s", gid, exc)
            refused.append((gid, start or ""))
            continue
        try:
            garmin.store_details(conn, local, data if isinstance(data, dict) else {})
            got += 1
        except Exception:  # unexpected details: skip this activity, never stop the run
            log.exception("Garmin details of activity %s could not be stored", gid)
        settle(gid)
    for gid, start in refused:  # given up when others were answered, or when it is old
        if got or start < old:
            settle(gid)
    if got:
        log.info("Extra data of %s: details of %s activities", person_id, got)
    return got


EXTRA_CONTENT = ("sleep", "stress", "readiness", "steps", "training_status", "endurance", "gear",
                 "race", "ftp", "lactate_speed", "lactate_hr", "fitness_age")  # fmt: skip


def contents(kinds: list[str]) -> list[str]:
    """The kinds one day of the extra data holds, in a fixed order (Settings › Imported)."""
    return [k for k in EXTRA_CONTENT if k in kinds]


def gear_use(conn: sqlite3.Connection, person_id: str) -> dict[str, dict]:
    """{uuid: {distance (m), activities, ids}} as of the latest day it was kept."""
    row = conn.execute(
        "SELECT day FROM garmin_web_data WHERE person_id = ? AND kind = 'gear_use'"
        " ORDER BY day DESC LIMIT 1",
        (person_id,),
    ).fetchone()
    rec = record(conn, person_id, "gear_use", row[0]) if row else None
    return (rec or {}).get("gear") or {}


def gear_list(conn: sqlite3.Connection, person_id: str) -> list[dict]:
    """The gear list of the latest day Garmin gave it."""
    row = conn.execute(
        "SELECT day FROM garmin_web_data WHERE person_id = ? AND kind = 'gear'"
        " ORDER BY day DESC LIMIT 1",
        (person_id,),
    ).fetchone()
    rec = record(conn, person_id, "gear", row[0]) if row else None
    return [g for g in (rec or {}).get("list", []) if isinstance(g, dict) and g.get("uuid")]


def _keep_history(conn, person_id: str, kind: str, data) -> None:
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict):
            continue
        if kind == "fitness_age":
            got = item.get("values") if isinstance(item.get("values"), dict) else {}
            values = {name: got[key] for name, key in AGE_KEYS if _num(got.get(key))}
            if "value" in values and item.get("calendarDate"):
                _store(conn, person_id, item["calendarDate"], kind, values)
        elif kind == "race":
            values = {k: item[k] for k in RACE_KEYS if _num(item.get(k))}
            if values and item.get("calendarDate"):
                _store(conn, person_id, item["calendarDate"], kind, values)
        elif _num(item.get("value")) and item.get("from"):
            _store(conn, person_id, item["from"], kind, {"value": item["value"]})


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0


async def _fetch_history(conn, client, lib, person_id, names, floor, today, gap) -> None:
    base, fails = _base(lib), 0

    async def ask(kind, path, params, a: date, b: date) -> bool:
        nonlocal fails
        if gap:
            await asyncio.sleep(gap)
        try:
            data = await client._request(  # noqa: SLF001
                "GET",
                base + path.format(**names, a=a.isoformat(), b=b.isoformat()),
                params=params(a.isoformat(), b.isoformat()),
            )
            fails = 0
        except lib.exceptions.GarminAPIError as exc:
            log.debug("Garmin %s of %s not available: %s", kind, person_id, exc)
            fails += 1
            if fails >= API_FAILS:
                raise
            return False
        _keep_history(conn, person_id, kind, data)
        return True

    for kind, path, params in HISTORY:
        await ask(kind, path, params, today - timedelta(days=HISTORY_RECENT), today)
        first = conn.execute(
            "SELECT MIN(day) FROM garmin_web_data WHERE person_id = ? AND kind = ?",
            (person_id, kind),
        ).fetchone()[0]
        # further back from the older of: the oldest value kept, the oldest day asked for (a
        # year without a value is not asked for again and again)
        key = f"{ASKED_SETTING}{person_id}:{kind}"
        reached = min(filter(None, (first, db.get_setting(conn, key))), default=None)
        end = (
            date.fromisoformat(reached) - timedelta(days=1)
            if reached
            else today - timedelta(days=HISTORY_RECENT + 1)
        )
        step = SHORT_SPAN.get(kind, HISTORY_STEP)
        for _ in range(HISTORY_STEP // step):  # a year further back a run
            start = max(floor, end - timedelta(days=step))
            if end < start or not await ask(kind, path, params, start, end):
                break
            db.set_setting(conn, key, start.isoformat())
            end = start - timedelta(days=1)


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


async def _run_person(conn, row, lib, today, progress, gap, now, force=False) -> int:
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
    floor = _floor(conn, pid, today)
    _clear_empty(conn, pid)
    _reopen(conn, pid)
    days = _todo(conn, pid, floor, today)
    got = 0
    log.info("Extra data of %s: started, %s days to ask for (back to %s)", pid, len(days), floor)
    try:
        for attempt in (1, 2):
            try:
                names = await _profile(conn, client, lib, pid, today)
                got = await _fetch_days(
                    conn, client, lib, pid, days, today, progress, gap, names and names["name"]
                )
                if names:
                    await _fetch_snapshots(conn, client, lib, pid, names, gap)
                    await _fetch_gear_use(conn, client, lib, pid, names, gap)
                    await _fetch_history(conn, client, lib, pid, names, floor, today, gap)
                    await garminbadges.fetch(
                        conn, client, lib, _base(lib), pid, names["name"], floor, today, gap
                    )
                break
            except lib.GarminAuthError:
                if attempt == 2 or not row["password"]:
                    raise
                # the tokens are refused: sign in again with the password
                log.info(
                    "Extra data of %s: tokens refused, signing in again with the password", pid
                )
                await client.close()
                auth = lib.GarminAuth(is_cn=is_cn)
                await auth.login(row["email"], row["password"])
                _save_tokens(conn, pid, auth)
                client = lib.GarminClient(auth, is_cn=is_cn)
        _set_status(conn, pid, "ok", None)
        try:  # last and on its own: a failure here leaves the rest as it is
            await garminecg.fetch(
                conn, client, pid, is_cn, today, gap,
                _base(lib) + "/userprofile-service/socialProfile",
                _base(lib) + "/userprofile-service/userprofile/user-settings/",
                force=force,
            )  # fmt: skip
        except Exception as exc:  # noqa: BLE001
            log.warning("ECG of %s not fetched: %s", pid, _text(exc))
        if not force:  # only on schedule, not with Download now
            try:
                await _fetch_details(conn, client, lib, pid, gap)
            except Exception as exc:  # noqa: BLE001
                log.warning("Activity details of %s not fetched: %s", pid, _text(exc))
        left = _remaining(conn, pid, today)
        log.info(
            "Extra data of %s: done, %s of %s days had data; %s",
            pid, got, len(days),
            f"{left} older days to go, the next run in {BACKLOG_EVERY_H} h" if left
            else f"badges still searched for, the next run in {BACKLOG_EVERY_H} h"
            if _backlog(conn, pid, today)
            else "up to date, the next run in a day",
        )  # fmt: skip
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


def _remaining(conn: sqlite3.Connection, person_id: str, today: date) -> int:
    """How many older days (before the recent ones, back to the floor) are still to be fetched."""
    floor, last = _floor(conn, person_id, today), today - timedelta(days=RECENT)
    if last < floor:
        return 0
    settled = conn.execute(
        """SELECT COUNT(*) FROM garmin_web_days
           WHERE person_id = ? AND done = 1 AND extra = 1 AND day BETWEEN ? AND ?""",
        (person_id, floor.isoformat(), last.isoformat()),
    ).fetchone()[0]
    return max(0, (last - floor).days + 1 - settled)


def _backlog(conn: sqlite3.Connection, person_id: str, today: date) -> bool:
    """Are older days, or the days of repeated badges, still to be fetched?"""
    return _remaining(conn, person_id, today) > 0 or bool(
        garminbadges.to_search(conn, person_id, _floor(conn, person_id, today), today)
    )


def next_run_at(conn: sqlite3.Connection) -> datetime | None:
    """When the next automatic download of the extra data is due (the earliest of the
    signed-in people), or None with nobody to ask. It has its own times, apart from the scan
    interval."""
    now = datetime.now(UTC)
    due = [
        datetime.strptime(a["next_run_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
        if a["next_run_at"]
        else now
        for a in accounts(conn).values()
        if a["status"] in ("new", "ok", "error")
    ]
    return min(due, default=None)


def job_status(conn: sqlite3.Connection) -> dict | None:
    """The sign-in's own automatic download for Settings › Imported: {every_h, next_run_at,
    last_run_at}, or None with nobody to ask."""
    signed = [a for a in accounts(conn).values() if a["status"] in ("new", "ok", "error")]
    due = next_run_at(conn)
    if due is None:
        return None
    today = date.today()
    rows = conn.execute("SELECT * FROM garmin_web WHERE status IN ('new', 'ok', 'error')")
    return {
        "every_h": min(_every_h(conn, r, today) for r in rows.fetchall()),
        "next_run_at": due.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "last_run_at": max((a["last_run_at"] for a in signed if a["last_run_at"]), default=None),
    }


def _every_h(conn: sqlite3.Connection, row: sqlite3.Row, today: date) -> int:
    """Catching up on older days: every few hours; caught up (or after an error): once a day."""
    if row["status"] == "ok" and _backlog(conn, row["person_id"], today):
        return BACKLOG_EVERY_H
    return RUN_EVERY_H


def _due(conn: sqlite3.Connection, row: sqlite3.Row, now: datetime, today: date) -> bool:
    if not row["last_run_at"]:
        return True
    last = datetime.strptime(row["last_run_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    return now - last >= timedelta(hours=_every_h(conn, row, today))


def run_due(
    conn: sqlite3.Connection, progress=None, now=None, today=None, lib=None, gap=None, force=False
) -> int:
    """One run for every person whose last one is old enough (or none), one after another: the
    days that gave data. `force`: everyone now (the Download now button). A person whose
    sign-in is refused or wants a code waits until they sign in again."""
    now = now or datetime.now(UTC)
    gap = REQUEST_GAP_S if gap is None else gap
    rows = conn.execute(
        """SELECT g.* FROM garmin_web g JOIN persons p ON p.id = g.person_id
           WHERE g.status IN ('new', 'ok', 'error') ORDER BY p.sort_order, p.id"""
    ).fetchall()
    total = 0
    for row in rows:
        if not force and not _due(conn, row, now, today or date.today()):
            continue
        try:
            total += asyncio.run(
                _run_person(
                    conn, row, lib or _lib(), today or date.today(), progress, gap, now, force
                )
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
            hours = _every_h(conn, r, date.today())
            due = (last + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
        kinds = [
            k[0]
            for k in conn.execute(
                "SELECT DISTINCT kind FROM garmin_web_data WHERE person_id = ?", (r["person_id"],)
            )
        ]
        out[r["person_id"]] = {
            **row,
            "is_cn": bool(r["is_cn"]),
            "next_run_at": due,
            "kinds": contents(kinds),
        }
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
