"""Sleep and night data of each day from the Garmin Connect personal API.

Per day: the sleep summary (stages, score, sleep need, breathing disruptions, naps), the
heart rate, HRV, Body Battery and Pulse Ox curves and the day's own summary (Body Battery at
wake-up). Garmin gives the curves only for the last months; the summaries stay.

Every run asks for the last RECENT days again, then for NIGHTS_PER_RUN more days that are not
done yet, newest first, down to the same start as the daily summaries (`Download from`). A day
without anything is asked again for LATE_DAYS (a watch syncing late). What is stored is never
replaced by less (merge.keep_best).
"""

from __future__ import annotations

import json
import logging
import sqlite3
import zlib
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

from . import garmin, importer, merge

log = logging.getLogger("trailbook.garmin-api")

SLEEP_PATH = "/sleep-service/sleep/dailySleepSummariesByDate"
BATTERY_PATH = "/wellness-service/wellness/bodyBattery/reports/daily"
HEART_PATH = "/wellness-service/wellness/dailyHeartRate"
HRV_PATH = "/hrv-service/hrv/{day}"
SPO2_PATH = "/wellness-service/wellness/daily/spo2acclimation/{day}"
DAY_PATH = "/usersummary-service/usersummary/daily"

RECENT = 3  # today and the 2 days before: asked on every run
NIGHTS_PER_RUN = 14  # further days a run (4 requests a day and 2 a month of them)
RANGE_DAYS = 31  # the longest range of one sleep or Body Battery request
LATE_DAYS = 14  # a day that gave nothing is asked again while it is this young
LATE_WAIT_H = 12  # ... at most this often
BATTERY_CHUNKS = 96  # Body Battery: the lowest and highest value of every quarter of an hour

KINDS = ("sleep", "heart_rate", "hrv", "body_battery", "spo2", "day")


def decode(blob: bytes) -> dict:
    return json.loads(zlib.decompress(blob))


# ---- what an answer holds -----------------------------------------------------------------


def _points(series) -> list:
    """The values of a series of [time, value, …] rows that have one."""
    return [
        r[1] for r in series or []
        if isinstance(r, list) and len(r) > 1 and isinstance(r[1], (int, float)) and r[1] >= 0
    ]  # fmt: skip


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 else None


def contents(kind: str, item: dict) -> dict | None:
    """What a record holds, for Settings › Imported ({key: value}); None when there is nothing
    to keep (a day the watch was not worn, a curve Garmin no longer has and nothing else)."""
    if kind == "sleep":
        seconds = _num(item.get("sleepTimeSeconds"))
        score = _num(((item.get("sleepScores") or {}).get("overall") or {}).get("value"))
        if not seconds and score is None:
            return None
        out = {"sleep": seconds, "score": score}
    elif kind == "heart_rate":
        n = len(_points(item.get("heartRateValues")))
        if not n and _num(item.get("restingHeartRate")) is None:
            return None
        out = {"heart_rate": n or None}
    elif kind == "hrv":
        night = _num((item.get("hrvSummary") or {}).get("lastNightAvg"))
        if night is None and not item.get("hrvSummary") and not item.get("hrvReadings"):
            return None
        out = {"hrv": night}
    elif kind == "body_battery":
        values = _points(item.get("bodyBatteryValuesArray"))
        if not values and not (_num(item.get("charged")) or _num(item.get("drained"))):
            return None
        out = {"body_battery": max(values, default=None)}
    elif kind == "spo2":
        avg = _num(item.get("avgSleepSpO2")) or _num(item.get("averageSpO2"))
        if avg is None and not _points(item.get("spO2HourlyAverages")):
            return None
        out = {"spo2": avg}
    else:
        if not item.get("includesWellnessData"):
            return None
        out = {"wake_battery": _num(item.get("bodyBatteryAtWakeTime"))}
    return {k: v for k, v in out.items() if v is not None}


def store(conn: sqlite3.Connection, pid: str, day: str, kind: str, item) -> bool:
    """Merge one record into what is stored; False when the answer holds nothing. A record
    that did not change is not written: `fetched_at` is when its data last changed."""
    if not isinstance(item, dict) or contents(kind, item) is None:
        return False
    row = conn.execute(
        "SELECT data, contents FROM garmin_sleep WHERE person_id = ? AND day = ? AND kind = ?",
        (pid, day, kind),
    ).fetchone()
    old = decode(row[0]) if row else None
    best = merge.keep_best(old, item)
    held = json.dumps(contents(kind, best) or {})
    if row and best == old and row[1] == held:
        return True
    text = json.dumps(best, separators=(",", ":"))
    conn.execute(
        """INSERT INTO garmin_sleep (person_id, day, kind, data, contents, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(person_id, day, kind) DO UPDATE SET data = excluded.data,
               contents = excluded.contents, fetched_at = excluded.fetched_at""",
        (pid, day, kind, zlib.compress(text.encode(), 9), held, importer.now_iso()),
    )  # fmt: skip
    return True


# The parts of a day shown in Settings › Imported, in this order.
CONTENT_KEYS = (
    "sleep", "score", "heart_rate", "hrv", "body_battery", "spo2", "wake_battery",
)  # fmt: skip


def day_contents(records: list[dict]) -> list[list]:
    """[[key, value], …] of the parts the records of one day hold (CONTENT_KEYS order)."""
    merged = {k: v for r in records for k, v in r.items()}
    return [[k, merged[k]] for k in CONTENT_KEYS if k in merged]


# ---- fetching ------------------------------------------------------------------------------


class _Unavailable(Exception):
    """Garmin does not give this to the key (or has nothing): skipped, the run goes on."""


class _Transient(Exception):
    """Garmin answered with a server error (after the client asked again): this one is skipped,
    its day is asked again later, and the run goes on - until MAX_BAD of them."""


MAX_BAD = 3  # server errors of one run (days or windows) before it stops
GIVE_UP = 4  # runs that a day failed in before it is left for good


def _ask(client: garmin.Client, path: str, params: dict | None = None):
    try:
        return json.loads(client.get(path, params) or b"null")
    except garmin.GarminError as exc:
        if exc.status is not None and exc.status >= 500:
            log.warning("Garmin %s: %s", path, exc)
            raise _Transient from None
        # 403: this resource is not allowed (a refused key fails with 401)
        if exc.stop_run or (isinstance(exc, garmin.AuthError) and exc.status != 403):
            raise
        if exc.status not in (204, 404):
            log.warning("Garmin %s not available: %s", path, exc)
        raise _Unavailable from None


def _windows(days: list[date]) -> list[list[date]]:
    """Days (newest first) in groups one range request covers."""
    out: list[list[date]] = []
    for d in days:
        if out and (out[-1][0] - d).days < RANGE_DAYS:
            out[-1].append(d)
        else:
            out.append([d])
    return out


def _todo(conn: sqlite3.Connection, pid: str, floor: date, today: date) -> list[date]:
    """The days of this run, newest first: the recent ones, then the newest not done."""
    waiting = (datetime.now(UTC) - timedelta(hours=LATE_WAIT_H)).strftime("%Y-%m-%dT%H:%M:%SZ")
    skip = {
        r[0]
        for r in conn.execute(
            "SELECT day FROM garmin_sleep_days WHERE person_id = ? AND (done OR asked_at > ?)",
            (pid, waiting),
        )
    }
    recent = [today - timedelta(days=k) for k in range(RECENT)]
    out = [d for d in recent if d >= floor]
    d = today - timedelta(days=RECENT)
    older = 0
    while d >= floor and older < NIGHTS_PER_RUN:
        if d.isoformat() not in skip:
            out.append(d)
            older += 1
        d -= timedelta(days=1)
    return out


def _mark_asked(conn: sqlite3.Connection, pid: str, days: list[date]) -> None:
    """Days that could not be asked for now: left alone for LATE_WAIT_H hours, not done."""
    for d in days:
        conn.execute(
            """INSERT INTO garmin_sleep_days (person_id, day, asked_at, done) VALUES (?, ?, ?, 0)
               ON CONFLICT(person_id, day) DO UPDATE SET asked_at = excluded.asked_at""",
            (pid, d.isoformat(), importer.now_iso()),
        )


def _too_many(stats: dict) -> garmin.GarminError:
    return garmin.GarminError(
        "Garmin keeps answering with server errors (sleep and night data)", 504, True
    )


def fetch(
    conn: sqlite3.Connection,
    client: garmin.Client,
    pid: str,
    today: date | None = None,
    progress: Callable[[str], None] | None = None,
) -> int:
    """One run for one person; returns the days that gave data. Refusals stop the run (the days
    not finished stay to do), so do MAX_BAD server errors; fewer of them only leave their day
    for later. A key without access to the sleep data is skipped quietly."""
    today = today or date.today()
    floor = date.fromisoformat(garmin.history_floor(conn, pid, today))
    n = 0
    stats = {"bad": 0}  # server errors of this run
    for window in _windows(_todo(conn, pid, floor, today)):
        span = {"startDate": window[-1].isoformat(), "endDate": window[0].isoformat()}
        incomplete = False
        try:
            nights = _ask(client, SLEEP_PATH, span)
        except _Unavailable:
            return n
        except _Transient:  # these days wait; the next ones go on
            _mark_asked(conn, pid, window)
            stats["bad"] += 1
            if stats["bad"] >= MAX_BAD:
                raise _too_many(stats) from None
            continue
        try:
            battery = _ask(client, BATTERY_PATH, {**span, "chunks": BATTERY_CHUNKS})
        except _Unavailable:
            battery = None
        except _Transient:  # without its curve a day is not settled
            battery, incomplete = None, True
            stats["bad"] += 1
        ranged = {
            "sleep": {x.get("calendarDate"): x for x in nights or [] if isinstance(x, dict)},
            "body_battery": {x.get("date"): x for x in battery or [] if isinstance(x, dict)},
        }
        for d in window:
            n += _fetch_day(conn, client, pid, d, today, ranged, stats, incomplete)
            if progress:
                progress(d.isoformat())
    return n


def _fetch_day(
    conn,
    client,
    pid: str,
    d: date,
    today: date,
    ranged: dict,
    stats: dict,
    incomplete: bool = False,
) -> int:
    day = d.isoformat()
    got = {kind: store(conn, pid, day, kind, items.get(day)) for kind, items in ranged.items()}
    failed = incomplete
    for kind, path, params in (
        ("heart_rate", HEART_PATH, {"date": day}),
        ("hrv", HRV_PATH.format(day=day), None),
        ("spo2", SPO2_PATH.format(day=day), None),
        ("day", DAY_PATH, {"calendarDate": day}),
    ):
        try:
            got[kind] = store(conn, pid, day, kind, _ask(client, path, params))
        except _Unavailable:
            got[kind] = False
        except _Transient:  # the rest of the day is asked for; this one again later
            got[kind] = False
            failed = True
            stats["bad"] += 1
            if stats["bad"] >= MAX_BAD:
                break
    night = any(got[k] for k in KINDS if k != "day")
    # settled: no longer one of the recent days, it gave a night or is too old to get one, and
    # Garmin did not fail on it
    age = (today - d).days
    # a day Garmin keeps failing on (it happens for single days) is given up after GIVE_UP runs
    tries = 0
    if failed:
        row = conn.execute(
            "SELECT failed FROM garmin_sleep_days WHERE person_id = ? AND day = ?", (pid, day)
        ).fetchone()
        tries = (row[0] if row else 0) + 1
    done = age >= RECENT - 1 and (night or age >= LATE_DAYS) and (not failed or tries >= GIVE_UP)
    if failed and tries >= GIVE_UP:
        log.warning("Garmin keeps failing on %s: given up on it", day)
    conn.execute(
        """INSERT INTO garmin_sleep_days (person_id, day, asked_at, done, failed)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(person_id, day) DO UPDATE SET asked_at = excluded.asked_at,
               done = MAX(done, excluded.done), failed = excluded.failed""",
        (pid, day, importer.now_iso(), int(done), tries),
    )
    if stats["bad"] >= MAX_BAD:
        raise _too_many(stats)
    return int(night)
