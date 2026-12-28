"""Goals a person sets (Settings › People): an amount of one sport in every week, month or
year, and how far the running one is. Shown on Home; formulas in docs/MANUAL.md."""

from __future__ import annotations

import math
import sqlite3
from calendar import monthrange
from datetime import date, timedelta

from . import analysis, importer, sports

# measure -> (name, unit, SQL value of an activity); targets are in the unit
MEASURES = {
    "distance": ("Distance", "km", "distance_m / 1000"),
    "time": ("Time", "h", "time_s / 3600"),
    "ascent": ("Elevation gain", "m", "ascent_m"),
    "count": ("Activities", "", "1"),
    "calories": ("Calories", "kcal", "calories"),
}
PERIODS = {"week": "Week", "month": "Month", "year": "Year"}
# offered to everyone, also before the first activity of them
COMMON = ("run", "ride", "swim", "walk", "hike")
MAX_TARGET = 10_000_000
MAX_GOALS = 20  # of a person


class GoalError(ValueError):
    """A goal that cannot be kept; the message is for the person."""


def options(conn: sqlite3.Connection, person_id: str) -> dict:
    """What a goal can be made of: all sports, the common ones and the person's own."""
    own = {
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT category FROM activities WHERE person_id = ? AND NOT excluded",
            (person_id,),
        )
    }
    groups = [[g, names[0]] for g, names in sports.GROUPS.items() if g in own or g in COMMON]
    return {
        "sports": [["", "All sports"], *groups],
        "measures": [[k, v[0], v[1]] for k, v in MEASURES.items()],
        "periods": [[k, v] for k, v in PERIODS.items()],
    }


def _checked(body: dict) -> tuple:
    sport, measure, period = body.get("sport") or "", body.get("measure"), body.get("period")
    if sport and sport not in sports.GROUPS:
        raise GoalError("unknown sport")
    if measure not in MEASURES:
        raise GoalError("unknown measure")
    if period not in PERIODS:
        raise GoalError("unknown period")
    target = body.get("target")
    number = isinstance(target, (int, float)) and not isinstance(target, bool)
    if not number or not math.isfinite(target) or not 0 < target <= MAX_TARGET:
        raise GoalError("The target must be a number over 0")
    return sport, measure, period, float(target), int(period == "year" and bool(body["monthly"]))


def save(conn: sqlite3.Connection, person_id: str, body: dict, goal_id: int | None = None) -> int:
    """Add a goal, or change the person's goal `goal_id`. One goal per sport, measure and
    period."""
    values = _checked({"monthly": False, **body})
    if conn.execute(
        """SELECT 1 FROM goals WHERE person_id = ? AND sport = ? AND measure = ? AND period = ?
           AND id IS NOT ?""",
        (person_id, *values[:3], goal_id),
    ).fetchone():
        raise GoalError("There is already a goal like this")
    if goal_id is not None:
        conn.execute(
            """UPDATE goals SET sport = ?, measure = ?, period = ?, target = ?, monthly = ?
               WHERE id = ? AND person_id = ?""",
            (*values, goal_id, person_id),
        )
        return goal_id
    count = conn.execute("SELECT COUNT(*) FROM goals WHERE person_id = ?", (person_id,))
    if count.fetchone()[0] >= MAX_GOALS:
        raise GoalError(f"At most {MAX_GOALS} goals")
    return conn.execute(
        """INSERT INTO goals (person_id, sport, measure, period, target, monthly, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (person_id, *values, importer.now_iso()),
    ).lastrowid


def span(period: str, today: date) -> tuple[date, date]:
    """First and last day of the week (from Monday), month or year `today` is in."""
    if period == "week":
        first = today - timedelta(days=today.weekday())
        return first, first + timedelta(days=6)
    if period == "month":
        return today.replace(day=1), today.replace(day=monthrange(today.year, today.month)[1])
    return date(today.year, 1, 1), date(today.year, 12, 31)


def progress(conn: sqlite3.Connection, person_id: str, today: date) -> list[dict]:
    """The person's goals in the order they were added, each with what is done in the running
    period, and with `expected`: the target's share of the days that are over (today not yet).
    A yearly goal checked monthly also has `months`: done in each month up to this one."""
    out = []
    for g in conn.execute("SELECT * FROM goals WHERE person_id = ? ORDER BY id", (person_id,)):
        first, last = span(g["period"], today)
        rows = conn.execute(
            f"""SELECT substr(day, 1, 7), SUM(value) FROM (
                    SELECT {analysis.LOCAL_DAY_SQL} AS day, {MEASURES[g["measure"]][2]} AS value
                    FROM activities WHERE person_id = ? AND NOT excluded AND (? IN ('', category)))
                WHERE day BETWEEN ? AND ? GROUP BY 1""",
            (person_id, g["sport"], first.isoformat(), last.isoformat()),
        )
        by_month = {month: value or 0.0 for month, value in rows}
        days = (last - first).days + 1
        item = {
            **{k: g[k] for k in ("id", "sport", "measure", "period", "target")},
            "monthly": bool(g["monthly"]),
            "unit": MEASURES[g["measure"]][1],
            "done": sum(by_month.values()),
            "expected": g["target"] * (today - first).days / days,
            "days": days,
            "days_left": (last - today).days + 1,  # with today
        }
        if g["monthly"]:
            item["months"] = [
                by_month.get(f"{today.year}-{m:02d}", 0.0) for m in range(1, today.month + 1)
            ]
        out.append(item)
    return out
