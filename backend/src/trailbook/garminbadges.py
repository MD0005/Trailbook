"""Garmin badges and their points, with the optional Garmin Connect sign-in.

Garmin gives one list of the earned badges: the points of each, how many times it was earned and
the day of the *last* time only. Every time counts its points again, so the earlier days of a
repeated badge are looked for day by day (Garmin tells the badges of one day), newest first and a
share per run, until every time has its day or the first possible day is reached. Until then those
points have no day (`undated`) and are left out of the charts.

A badge once kept stays when Garmin no longer lists it; an empty answer changes nothing.
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from datetime import UTC, date, datetime, timedelta

from . import db

log = logging.getLogger("trailbook.garmin-extended")

LIST_PATH = "/badge-service/badge/earned"
DAY_PATH = "/badge-service/badge/{name}/earned/dailysummary/{day}"
ASKED_SETTING = "garmin_badges_asked:"  # + person id: the day the list was last asked for
DAYS_PER_RUN = 90  # days a run looks for the earlier times of repeated badges
FAILS = 8  # answers in a row Garmin refused: the run stops
TRIES = 2  # a day refused this often is given up


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _day(value) -> str | None:
    try:
        return date.fromisoformat(str(value)[:10]).isoformat()
    except ValueError:
        return None


def _near(day: str) -> tuple[str, str]:
    d = date.fromisoformat(day)
    return (d - timedelta(days=1)).isoformat(), (d + timedelta(days=1)).isoformat()


def store_list(conn: sqlite3.Connection, person_id: str, data) -> int:
    """Keep the list of earned badges and the day of each one's last time; the badges kept."""
    kept = 0
    for b in data if isinstance(data, list) else []:
        if not isinstance(b, dict) or not isinstance(b.get("badgeId"), int):
            continue
        day = _day(b.get("badgeEarnedDate"))
        if not day:
            continue
        times = max(1, int(b.get("badgeEarnedNumber") or 1))
        conn.execute(
            """INSERT INTO garmin_badges (person_id, badge_id, key, name, points, category,
                                          difficulty, times, first_day, last_day, fetched_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(person_id, badge_id) DO UPDATE SET key = excluded.key,
                   name = excluded.name, points = excluded.points, category = excluded.category,
                   difficulty = excluded.difficulty, times = excluded.times,
                   first_day = excluded.first_day, last_day = excluded.last_day,
                   fetched_at = excluded.fetched_at""",
            (person_id, b["badgeId"], b.get("badgeKey"), b.get("badgeName") or str(b["badgeId"]),
             int(b.get("badgePoints") or 0), b.get("badgeCategoryId"), b.get("badgeDifficultyId"),
             times, _day(b.get("badgeStartDate")), day, _now()),
        )  # fmt: skip
        # The list's day is the UTC one, a day's own answer the local one: the same time of a
        # badge may stand a day beside. A real second one there is found by the search below.
        known, beside = conn.execute(
            """SELECT COUNT(*), SUM(day BETWEEN ? AND ?) FROM garmin_badge_days
               WHERE person_id = ? AND badge_id = ?""",
            (*_near(day), person_id, b["badgeId"]),
        ).fetchone()
        if known < times and not beside:
            conn.execute(
                "INSERT INTO garmin_badge_days (person_id, badge_id, day, sure)"
                " VALUES (?, ?, ?, 0)",
                (person_id, b["badgeId"], day),
            )
        kept += 1
    return kept


def store_day(conn: sqlite3.Connection, person_id: str, day: str, data) -> None:
    """The badges Garmin gives for one day: their day is sure now."""
    known = {
        r[0]
        for r in conn.execute(
            "SELECT badge_id FROM garmin_badges WHERE person_id = ?", (person_id,)
        )
    }
    for b in data if isinstance(data, list) else []:
        badge = b.get("badgeId") if isinstance(b, dict) else None
        if badge not in known:
            continue
        conn.execute(  # the list's day of the same time, when it stands a day beside
            """DELETE FROM garmin_badge_days WHERE person_id = ? AND badge_id = ? AND sure = 0
               AND day BETWEEN ? AND ?""",
            (person_id, badge, *_near(day)),
        )
        conn.execute(
            """INSERT INTO garmin_badge_days (person_id, badge_id, day, sure) VALUES (?, ?, ?, 1)
               ON CONFLICT(person_id, badge_id, day) DO UPDATE SET sure = 1""",
            (person_id, badge, day),
        )


def _missing(conn: sqlite3.Connection, person_id: str) -> list[sqlite3.Row]:
    """Badges with times whose day is not known yet."""
    return conn.execute(
        """SELECT b.badge_id, b.points, b.first_day, b.last_day,
                  b.times - (SELECT COUNT(*) FROM garmin_badge_days d
                             WHERE d.person_id = b.person_id AND d.badge_id = b.badge_id) AS lacks
           FROM garmin_badges b WHERE b.person_id = ? AND lacks > 0""",
        (person_id,),
    ).fetchall()


def to_search(conn: sqlite3.Connection, person_id: str, floor: date, today: date) -> list[date]:
    """The days that may still hold a time without a day, newest first. Not before the first
    badge ever earned or `floor`, the earlier of them."""
    lacking = _missing(conn, person_id)
    if not lacking:
        return []
    first = conn.execute(
        "SELECT MIN(day) FROM garmin_badge_days WHERE person_id = ?", (person_id,)
    ).fetchone()[0]
    low = min(floor, date.fromisoformat(first)) if first else floor
    one = timedelta(days=1)
    spans = [
        (
            max(low, date.fromisoformat(m["first_day"]) - one) if m["first_day"] else low,
            min(today - one, date.fromisoformat(m["last_day"]) + one),
        )
        for m in lacking
    ]
    settled = {
        r[0]
        for r in conn.execute(
            "SELECT day FROM garmin_badge_search WHERE person_id = ? AND (done OR tries >= ?)",
            (person_id, TRIES),
        )
    }
    d, end, out = max(b for _, b in spans), min(a for a, _ in spans), []
    while d >= end:
        if d.isoformat() not in settled and any(a <= d <= b for a, b in spans):
            out.append(d)
        d -= one
    return out


async def fetch(conn, client, lib, base: str, person_id: str, name: str, floor, today, gap) -> None:
    """The list once a day, then a share of the days to search. `name`: the profile's."""
    refused = lib.exceptions.GarminAPIError
    key = ASKED_SETTING + person_id
    if db.get_setting(conn, key) != today.isoformat():
        if gap:
            await asyncio.sleep(gap)
        try:
            data = await client._request("GET", base + LIST_PATH)  # noqa: SLF001
        except refused as exc:
            log.debug("Garmin badges of %s not available: %s", person_id, exc)
            return
        if store_list(conn, person_id, data):
            db.set_setting(conn, key, today.isoformat())
    fails = 0
    for d in to_search(conn, person_id, floor, today)[:DAYS_PER_RUN]:
        if not _missing(conn, person_id):
            return
        if gap:
            await asyncio.sleep(gap)
        day, ok = d.isoformat(), True
        try:
            data = await client._request(  # noqa: SLF001
                "GET", base + DAY_PATH.format(name=name, day=day)
            )
            fails = 0
            store_day(conn, person_id, day, data)
        except refused as exc:
            log.debug("Garmin badges of %s on %s not available: %s", person_id, day, exc)
            ok, fails = False, fails + 1
        conn.execute(
            """INSERT INTO garmin_badge_search (person_id, day, done, tries) VALUES (?, ?, ?, 1)
               ON CONFLICT(person_id, day) DO UPDATE SET done = excluded.done, tries = tries + 1""",
            (person_id, day, int(ok)),
        )
        if fails >= FAILS:
            return


def by_day(conn: sqlite3.Connection, person_id: str) -> dict[str, dict]:
    """{day: {points, badges}}: every time a badge was earned counts."""
    return {
        r["day"]: {"points": r["points"], "badges": r["badges"]}
        for r in conn.execute(
            """SELECT d.day, SUM(b.points) AS points, COUNT(*) AS badges
               FROM garmin_badge_days d
               JOIN garmin_badges b ON b.person_id = d.person_id AND b.badge_id = d.badge_id
               WHERE d.person_id = ? GROUP BY d.day ORDER BY d.day""",
            (person_id,),
        )
    }


def undated(conn: sqlite3.Connection, person_id: str) -> dict:
    """Points and badges whose day is not known (yet)."""
    rows = _missing(conn, person_id)
    return {
        "points": sum(r["points"] * r["lacks"] for r in rows),
        "badges": sum(r["lacks"] for r in rows),
    }


def totals(conn: sqlite3.Connection, person_id: str) -> dict:
    """Points and badges altogether, with the ones whose day is not known; every time counts."""
    points, badges = conn.execute(
        "SELECT COALESCE(SUM(points * times), 0), COALESCE(SUM(times), 0)"
        " FROM garmin_badges WHERE person_id = ?",
        (person_id,),
    ).fetchone()
    return {"points": points, "badges": badges}


def latest(conn: sqlite3.Connection, person_id: str, count: int) -> list[dict]:
    """The last badges earned, the newest first: name, points, day."""
    return [
        dict(r)
        for r in conn.execute(
            """SELECT b.name, b.points, d.day FROM garmin_badge_days d
               JOIN garmin_badges b ON b.person_id = d.person_id AND b.badge_id = d.badge_id
               WHERE d.person_id = ? ORDER BY d.day DESC, b.points DESC, b.name LIMIT ?""",
            (person_id, count),
        )
    ]
