"""get_travel: the trips and stays of Google Maps Timeline (travel.py). Towns and countries only:
no coordinates, routes or place ids leave the server."""

from __future__ import annotations

from .. import countries, travel
from .common import (
    CURSOR,
    PERIOD,
    PERSON,
    Ctx,
    ToolError,
    cursor,
    day,
    integer,
    offset_of,
    period,
    person,
    rounded,
    span,
    text,
    tool,
)

NOTE = (
    "From the person's Google Maps Timeline file, up to the day it was exported. Ways of travel "
    "and distances are Google's estimates (with the person's corrections)."
)


def _clock(minute: int) -> str:
    return f"{minute // 60 % 24:02d}:{minute % 60:02d}"


def _label(semantic: str | None) -> str | None:
    semantic = semantic or ""
    return "home" if semantic.endswith("HOME") else "work" if semantic.endswith("WORK") else None


def _detail(ctx: Ctx, pid: str, wanted: str) -> dict:
    # only the trips and stays: the day page's steps, sleep and activities are other data groups
    segments = travel.day(ctx.conn, pid, wanted)["segments"]
    if not segments:
        raise ToolError(f"no travel data of {wanted} (list the days with from / to / last)")
    return {
        "person_id": pid,
        "day": wanted,
        "columns": ["start", "kind", "way", "km", "minutes", "town", "country", "label"],
        "rows": [
            [
                _clock(s["minute"]),
                s["kind"],
                s["mode"],
                None if s["distance_m"] is None else rounded(s["distance_m"] / 1000, 2),
                rounded(s["seconds"] / 60, 0),
                s["town"],
                s["country_name"],
                _label(s["semantic"]) if s["kind"] == "visit" else None,
            ]
            for s in segments
        ],
        "notes": [NOTE],
    }


@tool(
    "get_travel",
    "Where the person travelled (Google Maps Timeline): a period gives one row per day with "
    "kilometres and minutes per way of travel, the towns of the stays and the countries; day= "
    "gives that day's trips and stays in order, with home and work marked. No coordinates.",
    {
        "person_id": PERSON,
        **PERIOD,
        "day": text("One day in detail, YYYY-MM-DD."),
        "limit": integer("Days per page (default 62).", 1, 366),
        "cursor": CURSOR,
    },
    group="travel",
)
def get_travel(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    if args.get("day"):
        return _detail(ctx, pid, day(args["day"], "day").isoformat())
    have = travel.info(ctx.conn, pid)
    start, end = period(ctx, pid, args, "4w")
    if args.get("last") == "all" and have["first"]:  # travels may be older than all else
        start = day(have["first"], "from")
    found = travel.overview(
        ctx.conn,
        "person_id = ? AND day BETWEEN ? AND ?",
        [pid, start.isoformat(), end.isoformat()],
        raw=True,
    )
    totals: dict[str, list] = {}
    for d in found["days"]:
        for mode, values in d["m"].items():
            total = totals.setdefault(mode, [0, 0, 0])
            for i, v in enumerate(values):
                total[i] += v

    def ways(modes: dict) -> dict:
        return {k: [rounded(m / 1000, 2), rounded(s / 60, 0), n] for k, (m, s, n) in modes.items()}

    names = countries.names()
    at, limit = offset_of(args), args.get("limit") or 62
    return {
        "person_id": pid,
        "period": span(start, end),
        "last_day_with_data": have["last"],
        "way_columns": ["km", "minutes", "trips"],
        "totals": ways(totals),
        "countries": found["visited"]["countries"],
        "days_with_data": len(found["days"]),
        "columns": ["day", "ways", "towns", "countries"],
        "rows": [
            [d["day"], ways(d["m"]), d["towns"], [names.get(c, c) for c in d["c"]]]
            for d in found["days"][at : at + limit]
        ],
        "next_cursor": cursor(at + limit, len(found["days"])),
        "notes": [NOTE],
    }
