"""Tools about single activities and rankings: search_activities, get_activity, get_records."""

from __future__ import annotations

import json

from .. import fitfile, garmin, records, streams
from .common import (
    CURSOR,
    DAY,
    FILTERS,
    PERIOD,
    PERSON,
    Ctx,
    ToolError,
    activity,
    boolean,
    brief,
    choice,
    compact,
    cursor,
    equipment_ids,
    integer,
    listing,
    local_start,
    mean,
    median,
    number,
    obj,
    offset_of,
    pace_or_speed,
    period,
    person,
    rounded,
    safe_name,
    span,
    tool,
    where,
)

SORTS = {
    "newest": "start_time_utc DESC",
    "oldest": "start_time_utc",
    "distance": "distance_m DESC NULLS LAST",
    "duration": "time_s DESC NULLS LAST",
    "ascent": "ascent_m DESC NULLS LAST",
    "fastest": "avg_speed DESC NULLS LAST",
    "highest_hr": "avg_hr DESC NULLS LAST",
    "highest_load": "load DESC NULLS LAST",
}


@tool(
    "search_activities",
    "Find activities by period, sport, training type, name, distance, time, ascent or "
    "equipment. Returns totals over all matches and short records, in pages.",
    {
        "person_id": PERSON,
        **PERIOD,
        **FILTERS,
        "include_excluded": boolean("Also activities left out of statistics (default true)."),
        "sort": choice(SORTS, "Default newest."),
        "limit": integer("Per page (default 20).", 1, 100),
        "cursor": CURSOR,
    },
    group="activities",
)
def search_activities(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "all")
    excluded = args.get("include_excluded", True)
    condition, params = where(ctx, pid, args, start, end, excluded)
    total = ctx.conn.execute(
        f"""SELECT COUNT(*) n, SUM(distance_m) distance_m, SUM(time_s) time_s,
                   SUM(ascent_m) ascent_m, MIN({DAY}) first, MAX({DAY}) last
            FROM activities WHERE {condition}""",
        params,
    ).fetchone()
    at, limit = offset_of(args), args.get("limit") or 20
    rows = ctx.conn.execute(
        f"""SELECT * FROM activities WHERE {condition}
            ORDER BY {SORTS[args.get("sort") or "newest"]}, id LIMIT ? OFFSET ?""",
        (*params, limit, at),
    ).fetchall()
    out = {
        "person_id": pid,
        "period": span(start, end),
        "matches": {
            "activities": total["n"],
            "distance_km": rounded((total["distance_m"] or 0) / 1000, 1),
            "time_h": rounded((total["time_s"] or 0) / 3600, 1),
            "ascent_m": rounded(total["ascent_m"] or 0, 0),
            "first_day": total["first"],
            "last_day": total["last"],
        },
        "activities": [brief(r) for r in rows],
        "next_cursor": cursor(at + limit, total["n"]),
    }
    if args.get("equipment_id"):
        out["equipment"] = equipment_ids(ctx, pid, args["equipment_id"])[0]
    return out


# ---- one activity --------------------------------------------------------------------------

CHANNELS = (
    "distance", "lat", "lon", "altitude", "hr", "speed", "power", "cadence", "temperature",
    "respiration", *fitfile.EXTRA_CHANNELS, *garmin.DETAIL_CHANNELS.values(),
)  # fmt: skip
SECTIONS = (
    "laps", "splits", "zones", "intervals", "pauses", "segments", "weather", "surface",
    "garmin", "devices", "equipment", "best_efforts", "streams", "source_files",
)  # fmt: skip
PAUSE_S = 10  # a gap in the recording this long is a pause
UNITS = {
    "time": "s from start", "distance": "m", "altitude": "m", "hr": "bpm", "speed": "m/s",
    "power": "W", "cadence": "steps/min on foot, rpm otherwise", "temperature": "C",
}  # fmt: skip


def _json(value):
    return json.loads(value) if value else None


def channels_of(ctx: Ctx, activity_id: int, wanted: list[str] | None = None) -> dict:
    sql = "SELECT channel, encoding, data FROM {t} WHERE activity_id = ?" + (
        f" AND channel IN ({','.join('?' * len(wanted))})" if wanted else ""
    )
    out = {}
    for table in ("connect_streams", "streams"):  # the file's own streams win
        for r in ctx.conn.execute(sql.format(t=table), (activity_id, *(wanted or []))):
            out[r["channel"]] = streams.decode(r["encoding"], r["data"])
    return out


def _range(ch: dict, wanted: dict | None) -> list[int]:
    """Indexes of the samples inside the asked time or distance range."""
    time = ch.get("time") or []
    out = list(range(len(time)))
    for key, channel, factor, lower in (
        ("from_s", "time", 1, True),
        ("to_s", "time", 1, False),
        ("from_km", "distance", 1000, True),
        ("to_km", "distance", 1000, False),
    ):
        if not wanted or wanted.get(key) is None:
            continue
        values = ch.get(channel)
        if not values:
            raise ToolError(f"the activity has no {channel} to cut by")
        limit = wanted[key] * factor
        out = [
            i
            for i in out
            if i < len(values)
            and values[i] is not None
            and (values[i] >= limit if lower else values[i] <= limit)
        ]
    return out


def _at(values: list, index: list[int]) -> list:
    return [values[i] for i in index if i < len(values) and values[i] is not None]


def _range_summary(ch: dict, index: list[int], category: str) -> dict:
    if not index:
        return {"samples": 0}
    out: dict = {"samples": len(index)}
    t, d = _at(ch.get("time") or [], index), _at(ch.get("distance") or [], index)
    if t:
        out["from_s"], out["to_s"] = rounded(t[0], 0), rounded(t[-1], 0)
    if d and t:
        metres = d[-1] - d[0]
        # pauses are not time on the way
        moving = sum(b - a for a, b in zip(t, t[1:], strict=False) if b - a <= PAUSE_S)
        out["distance_km"] = rounded(metres / 1000, 3)
        out.update(pace_or_speed(category, metres, moving))
    for name in ("hr", "power", "cadence", "temperature"):
        v = _at(ch.get(name) or [], index)
        if v:
            out[f"avg_{name}"] = rounded(sum(v) / len(v), 1)
            if name == "hr":
                out["max_hr"] = rounded(max(v), 0)
    alt = _at(ch.get("altitude") or [], index)
    if alt:
        out["altitude_change_m"] = rounded(alt[-1] - alt[0], 1)
    return out


def _samples(ch: dict, index: list[int], names: list[str], points: int) -> dict:
    """The channels on one time axis, at most `points` rows: each row the mean of its stretch
    (time, distance and position: its first sample)."""
    names = ["time", *[n for n in names if n != "time" and n in ch]]
    size = max(1.0, len(index) / points)
    rows = []
    at = 0.0
    while round(at) < len(index):
        part = index[round(at) : max(round(at + size), round(at) + 1)]
        row = []
        for n in names:
            v = _at(ch[n], part)
            if not v:
                row.append(None)
            elif n in ("time", "distance"):
                row.append(rounded(v[0], 1))
            elif n in ("lat", "lon"):
                row.append(round(v[0], 6))
            else:
                row.append(rounded(sum(v) / len(v), 2))
        rows.append(row)
        at += size
    return {
        "columns": names,
        "units": {n: UNITS[n] for n in names if n in UNITS},
        "samples_per_row": rounded(size, 1),
        "rows": rows,
    }


def _splits(ch: dict, category: str) -> dict:
    """Every full kilometre: time, pace or speed, average heart rate and power."""
    time, dist = ch.get("time") or [], ch.get("distance") or []
    rows = []
    start_i, mark = 0, 1000.0
    n = min(len(time), len(dist))
    for i in range(n):
        if dist[i] is None or (dist[i] < mark and i < n - 1):
            continue
        part = list(range(start_i, i + 1))
        s = _range_summary(ch, part, category)
        rows.append([
            len(rows) + 1, s.get("distance_km"),
            rounded((time[i] or 0) - (time[start_i] or 0), 0),
            s.get("pace_s_per_km", s.get("speed_kmh")), s.get("avg_hr"), s.get("avg_power"),
        ])  # fmt: skip
        start_i = i
        mark = (int(dist[i] // 1000) + 1) * 1000.0
    pace = "pace_s_per_km" if category in ("run", "walk", "hike") else "speed_kmh"
    return {
        "columns": ["km", "distance_km", "elapsed_s", pace, "avg_hr", "avg_power"],
        "rows": rows,
    }


def effort_name(kind: str, key: float) -> dict:
    """What a best effort measures: unit, whether lower is better and its distance / time."""
    unit, about = {
        "pace": ("s", "distance_m"), "ride": ("s", "distance_m"), "power": ("W", "duration_s"),
        "hr": ("bpm", "duration_s"), "speed": ("m/s", "duration_s"),
        "within": ("m", "duration_s"), "climb": ("m gained", None),
        "grade": ("% grade", "distance_m"), "steps": ("steps", None), "longest": ("m", None),
        "ascent": ("m", None),
    }.get(kind, ("", None))  # fmt: skip
    return compact({
        "metric": kind, about or "-": rounded(key, 1) if about else None, "unit": unit,
        "lower_is_better": True if kind in records.LOWER_IS_BETTER else None,
    })  # fmt: skip


@tool(
    "get_activity",
    "One activity: the summary, plus the sections asked for in include (laps with targets, "
    "kilometre splits, zones, intervals, pauses, segments, weather, devices, equipment, best "
    "efforts, source files) and streams on a common time axis, cut by time or distance.",
    {
        "activity_id": integer(),
        "include": listing(choice(SECTIONS), "Default: laps."),
        "channels": listing(choice(CHANNELS), "For streams (default hr, speed, distance)."),
        "range": obj(
            {"from_s": number(), "to_s": number(), "from_km": number(), "to_km": number()},
            "Part of the activity; also returns its averages.",
        ),
        "max_points": integer("Stream rows (default 120).", 10, 1500),
    },
    required=("activity_id",),
    group="activities",
)
def get_activity(ctx: Ctx, args: dict) -> dict:
    a = activity(ctx, args["activity_id"])
    aid, c = a["id"], ctx.conn
    include = args.get("include")
    include = ["laps"] if include is None else include
    out: dict = {
        "person_id": a["person_id"],
        "activity": compact(
            {
                **brief(a),
                "description": a["description"],
                "device": a["device"],
                "country": a["country"],
                "max_hr": a["max_hr"],
                "max_speed_kmh": rounded(a["max_speed"] * 3.6, 2) if a["max_speed"] else None,
                "max_power_w": a["max_power"],
                "normalized_power_w": a["np_power"],
                "avg_cadence": rounded(a["avg_cadence"], 1),
                "descent_m": rounded(a["descent_m"], 0),
                "calories": a["calories"],
                "load_method": a["load_method"],
                "load_uses_estimated_thresholds": True if a["load_estimated"] else None,
                "corrections": _json(a["fixes"]),
                "has_route": bool(a["has_gps"]),
            }
        ),  # fmt: skip
    }
    wanted_range = args.get("range")
    ch: dict = {}
    if wanted_range or {"splits", "pauses", "streams", "intervals"} & set(include):
        ch = channels_of(ctx, aid)
        out["recorded_channels"] = sorted(ch)
    if wanted_range:
        out["range_summary"] = _range_summary(ch, _range(ch, wanted_range), a["category"])
    if "laps" in include:
        laps = []
        for r in c.execute("SELECT * FROM laps WHERE activity_id = ? ORDER BY idx", (aid,)):
            laps.append(compact({
                "lap": r["idx"] + 1, "start_s": rounded(r["start_offset_s"], 0),
                "time_s": rounded(r["timer_s"], 1), "elapsed_s": rounded(r["elapsed_s"], 1),
                "distance_km": rounded((r["distance_m"] or 0) / 1000, 3),
                **pace_or_speed(a["category"], r["distance_m"], r["timer_s"]),
                "avg_hr": r["avg_hr"], "max_hr": r["max_hr"], "avg_power_w": r["avg_power"],
                "avg_cadence": rounded(r["avg_cadence"], 1),
                "ascent_m": rounded(r["ascent_m"], 0), "step": r["intensity"],
                "target": {"channel": r["target"], "low": rounded(r["target_low"], 3),
                           "high": rounded(r["target_high"], 3)} if r["target"] else None,
            }))  # fmt: skip
        out["laps"] = laps
    if "splits" in include:
        out["km_splits"] = _splits(ch, a["category"])
    if "zones" in include:
        out["zones"] = {
            "source": "the watch's time in zones",
            "note": "bounds are the zone limits (bpm / W), times the seconds per zone, the "
            "first below zone 1",
            **(_json(a["zones"]) or {}),
        }
    if "intervals" in include:
        detail = _json(a["workout_detail"]) or {}
        out["intervals"] = {
            "training_type": a["workout_override"] or a["workout"],
            "detected_because": detail.get("why"),
            "bouts": [
                _range_summary(ch, _range(ch, {"from_s": s, "to_s": e}), a["category"])
                for s, e in detail.get("bouts") or []
            ],
        }
    if "pauses" in include:
        t = [v for v in ch.get("time") or [] if v is not None]
        out["pauses"] = {
            "columns": ["at_s", "length_s"],
            "rows": [
                [rounded(x, 0), rounded(y - x, 0)]
                for x, y in zip(t, t[1:], strict=False)
                if y - x > PAUSE_S
            ],
            "elapsed_minus_time_s": rounded((a["elapsed_s"] or 0) - (a["time_s"] or 0), 0),
        }
    if "segments" in include:
        out["segments"] = [
            compact({
                "segment_id": r["segment_id"], "name": r["name"],
                "distance_m": rounded(r["distance_m"], 0), "start_s": rounded(r["start_s"], 0),
                "elapsed_s": rounded(r["elapsed_s"], 1), "avg_hr": rounded(r["avg_hr"], 0),
                "avg_power_w": rounded(r["avg_power"], 0),
                "opposite_direction": True if r["reverse"] else None,
            })
            for r in c.execute(
                """SELECT e.*, s.name, s.distance_m FROM segment_efforts e
                   JOIN segments s ON s.id = e.segment_id WHERE e.activity_id = ?
                   ORDER BY e.start_s""",
                (aid,),
            )
        ]  # fmt: skip
    if "weather" in include:
        w = _json(a["weather"]) or {}
        w.pop("version", None)
        out["weather"] = (
            {"source": "Open-Meteo", "units": "C, km/h, mm", **w} if w.get("points") else None
        )
    if "surface" in include:
        s = _json(a["surface"]) or {}
        out["surface_share_pct"] = s.get("shares")
    if "garmin" in include:
        # the activity's person only: another account may have a file linked to it (a
        # duplicate of a shared recording)
        g = c.execute(
            """SELECT summary FROM garmin_activities WHERE summary IS NOT NULL
               AND person_id = ? AND (trailbook_id = ? OR file_rel IN (
                    SELECT rel_path FROM files WHERE activity_id = ? AND person_id = ?))
               LIMIT 1""",
            (a["person_id"], aid, aid, a["person_id"]),
        ).fetchone()
        out["garmin"] = {
            "from_file": _json(a["fit_metrics"]),
            "from_garmin_connect": _json(g["summary"]) if g else None,
        }
    if "devices" in include:
        out["devices"] = [compact(d) for d in _json(a["devices"]) or []]
    if "equipment" in include:
        from .. import equipment

        out["equipment"] = {
            "assignment": "estimated from Home Assistant distance sensors",
            "items": [
                {"id": item["key"], "name": item["label"], "kind": item["kind"]}
                for item, paired in equipment.stored(c, a["person_id"])
                if aid in paired
            ],
        }
    if "best_efforts" in include:
        out["best_efforts"] = [
            {**effort_name(r["kind"], r["key"]), "value": rounded(r["value"], 2),
             "start_s": rounded(r["start_s"], 0), "end_s": rounded(r["end_s"], 0)}
            for r in c.execute(
                f"""SELECT * FROM {records.EFFORTS_SQL} b WHERE b.activity_id = ?
                    ORDER BY b.kind, b.key""",
                (aid,),
            )
        ]  # fmt: skip
    if "source_files" in include:
        out["source_files"] = [
            compact({
                "file_id": r["id"], "name": safe_name(r["zip_member"] or r["rel_path"]),
                "type": r["fit_type"], "status": r["status"],
                "missing_since": r["missing_since"],
            })
            for r in c.execute(
                "SELECT * FROM files WHERE activity_id = ? AND person_id = ? ORDER BY id",
                (aid, a["person_id"]),
            )
        ]  # fmt: skip
    if "streams" in include:
        names = args.get("channels") or ["hr", "speed", "distance"]
        out["streams"] = _samples(
            ch, _range(ch, wanted_range), names, args.get("max_points") or 120
        )
        absent = [n for n in names if n not in ch]
        if absent:
            out["streams"]["not_recorded"] = absent
    return out


# ---- records -------------------------------------------------------------------------------

RECORD_METRICS = (
    "pace", "ride", "power", "speed", "within", "longest", "ascent", "climb", "grade", "steps",
    "hr", "segment",
)  # fmt: skip


@tool(
    "get_records",
    "Best results ranked inside a period and sport: pace (fastest time over distance_m, "
    "running), ride (fastest time over distance_m, cycling), power (over duration_s), longest, "
    "ascent, climb, ... or one segment (segment_id). Without metric: the best of each.",
    {
        "person_id": PERSON,
        **PERIOD,
        "sport": FILTERS["sport"],
        "metric": choice(RECORD_METRICS),
        "distance_m": number("E.g. 5000, 10000, 21097.5, 42195 (pace); 40000 (ride)."),
        "duration_s": integer("E.g. 1200 for 20-minute power."),
        "segment_id": integer("With metric=segment; without it segments are listed."),
        "equipment_id": FILTERS["equipment_id"],
        "top_n": integer("Places per ranking (default 3, without metric 1).", 1, 50),
    },
    group="activities",
)
def get_records(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "all")
    condition, params = where(ctx, pid, args, start, end)
    metric = args.get("metric") or ("segment" if args.get("segment_id") else None)
    top = args.get("top_n") or (3 if metric else 1)
    head = {
        "person_id": pid,
        "period": span(start, end),
        "note": "Activities excluded from statistics are left out; filters apply before ranking.",
    }
    if metric == "segment":
        return {**head, **_segment_records(ctx, args, condition, params, top)}
    inner = ["1"]
    values: list = []
    if metric:
        inner.append("o.kind = ?")
        values.append(metric)
    else:
        inner.append("o.kind != 'hr'")
    key = args.get("distance_m") if args.get("distance_m") is not None else args.get("duration_s")
    if key is not None:
        inner.append("ABS(o.key - ?) < 1")
        values.append(key)
    rows = ctx.conn.execute(
        f"""WITH a AS (SELECT * FROM activities WHERE {condition}),
            r AS (
                SELECT a.category, o.kind, o.key, o.v, o.value, a.id, a.name,
                       a.start_time_utc, a.utc_offset_s,
                       ROW_NUMBER() OVER (PARTITION BY a.category, o.kind, o.key, o.v
                           ORDER BY CASE WHEN o.kind IN ('pace', 'ride') THEN o.value
                                         ELSE -o.value END, a.start_time_utc) AS place
                FROM {records.EFFORTS_SQL} o JOIN a ON a.id = o.activity_id
                WHERE {" AND ".join(inner)})
            SELECT * FROM r WHERE place <= ? ORDER BY category, kind, v, key, place""",
        (*params, *values, top),
    ).fetchall()
    rankings: dict[tuple, dict] = {}
    for r in rows:
        k = (r["category"], r["kind"], r["key"], r["v"])
        ranking = rankings.setdefault(k, {
            "sport": r["category"], **effort_name(r["kind"], r["key"]),
            **({"virtual_or_indoor": True} if r["v"] else {}), "places": [],
        })  # fmt: skip
        ranking["places"].append(compact({
            "place": r["place"], "value": rounded(r["value"], 2), "day": local_start(r)[:10],
            "activity_id": r["id"], "name": r["name"],
        }))  # fmt: skip
    return {**head, "rankings": list(rankings.values())}


def _segment_records(ctx: Ctx, args: dict, condition: str, params: list, top: int) -> dict:
    sid = args.get("segment_id")
    c = ctx.conn
    if sid is None:
        rows = c.execute(
            f"""WITH a AS (SELECT * FROM activities WHERE {condition})
                SELECT s.id, s.name, s.distance_m, COUNT(*) n, MIN(e.elapsed_s) best
                FROM segment_efforts e JOIN a ON a.id = e.activity_id
                JOIN segments s ON s.id = e.segment_id GROUP BY s.id ORDER BY n DESC""",
            params,
        ).fetchall()
        return {
            "segments": [
                {
                    "segment_id": r["id"],
                    "name": r["name"],
                    "distance_m": rounded(r["distance_m"], 0),
                    "efforts": r["n"],
                    "best_s": rounded(r["best"], 1),
                }
                for r in rows
            ]  # fmt: skip
        }
    s = c.execute("SELECT * FROM segments WHERE id = ?", (sid,)).fetchone()
    if s is None:
        raise ToolError(f"segment {sid} not found")
    rows = c.execute(
        f"""WITH a AS (SELECT * FROM activities WHERE {condition})
            SELECT e.*, a.start_time_utc AS started, a.utc_offset_s, a.name
            FROM segment_efforts e JOIN a ON a.id = e.activity_id
            WHERE e.segment_id = ? ORDER BY e.elapsed_s, a.start_time_utc""",
        (*params, sid),
    ).fetchall()
    return {
        "segment": {
            "segment_id": sid,
            "name": s["name"],
            "distance_m": rounded(s["distance_m"], 0),
        },  # fmt: skip
        "efforts_matching": len(rows),
        "median_s": rounded(median([r["elapsed_s"] for r in rows]), 1),
        "mean_hr": rounded(mean([r["avg_hr"] for r in rows]), 0),
        "places": [
            compact(
                {
                    "place": i + 1,
                    "elapsed_s": rounded(r["elapsed_s"], 1),
                    "day": local_start(
                        {"start_time_utc": r["started"], "utc_offset_s": r["utc_offset_s"]}
                    )[:10],
                    "activity_id": r["activity_id"],
                    "name": r["name"],
                    "avg_hr": rounded(r["avg_hr"], 0),
                    "avg_power_w": rounded(r["avg_power"], 0),
                    "opposite_direction": True if r["reverse"] else None,
                }
            )
            for i, r in enumerate(rows[:top])
        ],  # fmt: skip
    }
