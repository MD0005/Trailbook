"""Tools that work something out over many records: compare_activity_sets, evaluate_goals,
correlate_metrics, analyze_event_response, compare_people."""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta

from .. import geo, together
from . import metrics
from .common import (
    BUCKETS,
    DAY,
    DAY_RULE,
    FILTERS,
    PERIOD,
    PERSON,
    SPORT,
    Ctx,
    ToolError,
    activity,
    boolean,
    bucket_of,
    check,
    choice,
    compact,
    days_of,
    integer,
    listing,
    local_start,
    mean,
    median,
    number,
    obj,
    period,
    person,
    person_row,
    rounded,
    span,
    text,
    tool,
    where,
)

# ---- two sets of activities ------------------------------------------------------------------

CELL_M = 40.0  # route similarity: cells of this size, a point may be one cell off
STEP_M = 20.0
DEFAULT_SIMILARITY = 0.8
SET = obj({**PERIOD, **FILTERS, "activity_ids": listing(integer())}, "Filters of one group.")
CRITERIA = obj(
    {
        "similar_route_to": integer("Only routes like this activity's."),
        "min_similarity": number("Share of both routes that overlaps, 0-1 (default 0.8)."),
        "segment_id": integer("Compare the efforts on this segment."),
        "distance_km_min": number(),
        "distance_km_max": number(),
        "duration_min_min": number(),
        "duration_min_max": number(),
        "ascent_m_min": number(),
        "ascent_m_max": number(),
        "avg_hr_min": number(),
        "avg_hr_max": number(),
        "indoor": boolean(),
    },
    "What both groups must meet to be comparable.",
)
VALUES = (
    "pace_s_per_km", "speed_kmh", "avg_hr", "m_per_beat", "avg_power_w", "watt_per_beat",
    "time_s", "distance_km", "ascent_m", "temperature_c",
)  # fmt: skip
LOWER_BETTER = ("pace_s_per_km", "time_s")


def route_cells(points: list, origin: float) -> tuple[list, set]:
    """A route ((lat, lon) pairs) sampled every STEP_M as grid cells: (the samples' cells, the
    set of them). `origin`: the latitude that scales the longitude, one for both routes."""
    kx, ky = 111_320 * math.cos(math.radians(origin)), 110_540
    xy = [(lon * kx, lat * ky) for lat, lon in points]
    samples = []
    for (x0, y0), (x1, y1) in zip(xy, xy[1:], strict=False):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / STEP_M))
        samples += [
            (int((x0 + (x1 - x0) * i / n) // CELL_M), int((y0 + (y1 - y0) * i / n) // CELL_M))
            for i in range(n)
        ]
    return samples, set(samples)


def similarity(a: tuple[list, set], b: tuple[list, set]) -> float:
    """The smaller of the two shares of one route lying on the other (direction ignored)."""

    def covered(samples: list, cells: set) -> float:
        hit = sum(
            1
            for x, y in samples
            if any((x + i, y + j) in cells for i in (-1, 0, 1) for j in (-1, 0, 1))
        )
        return hit / len(samples)

    if not a[0] or not b[0]:
        return 0.0
    return min(covered(a[0], b[1]), covered(b[0], a[1]))


def _route(ctx: Ctx, activity_id: int, origin: float) -> tuple[list, set]:
    row = ctx.conn.execute(
        "SELECT polyline FROM tracks WHERE activity_id = ?", (activity_id,)
    ).fetchone()
    return route_cells(geo.decode_polyline(row[0]), origin) if row else ([], set())


def _values(r, effort=None) -> dict:
    """The compared values of an activity, or of its effort on a segment."""
    if effort is None:
        time, distance, hr, power = r["time_s"], r["distance_m"], r["avg_hr"], r["avg_power"]
    else:
        time, distance = effort["elapsed_s"], effort["segment_m"]
        hr, power = effort["avg_hr"], effort["avg_power"]
    speed = distance / time if time and distance else None
    return {
        "pace_s_per_km": 1000 / speed if speed and r["category"] in ("run", "walk", "hike")
        else None,
        "speed_kmh": speed * 3.6 if speed else None,
        "avg_hr": hr,
        "m_per_beat": speed * 60 / hr if speed and hr else None,
        "avg_power_w": power,
        "watt_per_beat": power / hr if power and hr else None,
        "time_s": time,
        "distance_km": distance / 1000 if distance else None,
        "ascent_m": r["ascent_m"] if effort is None else None,
        "temperature_c": r["temp"],
    }  # fmt: skip


def _reject(r, v: dict, criteria: dict) -> str | None:
    for key, value in (
        ("distance_km", (r["distance_m"] or 0) / 1000),
        ("duration_min", (r["time_s"] or 0) / 60),
        ("ascent_m", r["ascent_m"]),
        ("avg_hr", v["avg_hr"]),
    ):
        low, high = criteria.get(key + "_min"), criteria.get(key + "_max")
        if low is None and high is None:
            continue
        if value is None:
            return f"{key}_missing"
        if (low is not None and value < low) or (high is not None and value > high):
            return f"{key}_out_of_range"
    if criteria.get("indoor") is not None and bool(r["indoor"]) != criteria["indoor"]:
        return "indoor_differs"
    return None


@tool(
    "compare_activity_sets",
    "Compares group a with group b (periods, equipment, types, ids) on comparable activities "
    "only: same route, segment, distance, ascent or heart rate range. Returns counts, medians, "
    "differences (b minus a), why activities were rejected and example ids.",
    {
        "person_id": PERSON,
        "sport": SPORT,
        "a": SET,
        "b": {"type": "object", "description": "Same keys as a."},
        "criteria": CRITERIA,
    },
    required=("a", "b"),
    group="activities",
)
def compare_activity_sets(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    check(SET, args["b"], "b")
    criteria = args.get("criteria") or {}
    c = ctx.conn
    segment = None
    if criteria.get("segment_id") is not None:
        segment = c.execute(
            "SELECT * FROM segments WHERE id = ?", (criteria["segment_id"],)
        ).fetchone()
        if segment is None:
            raise ToolError("criteria.segment_id: segment not found")
    reference = None
    if criteria.get("similar_route_to") is not None:
        ref = activity(ctx, criteria["similar_route_to"])
        if not ref["has_gps"]:
            raise ToolError("criteria.similar_route_to: that activity has no route")
        reference = (ref, _route(ctx, ref["id"], ref["start_lat"]))
    threshold = criteria.get("min_similarity", DEFAULT_SIMILARITY)
    cache: dict[int, float] = {}
    groups = {}
    for name in ("a", "b"):
        f = {**args[name]}
        if args.get("sport") and not f.get("sport"):
            f["sport"] = args["sport"]
        start, end = period(ctx, pid, f, "all")
        condition, params = where(ctx, pid, f, start, end)
        if f.get("activity_ids") is not None:
            ids = f["activity_ids"] or [0]
            condition += f" AND id IN ({','.join('?' * len(ids))})"
            params += ids
        rows = c.execute(
            f"""SELECT *, json_extract(weather, '$.temp') AS temp FROM activities
                WHERE {condition} ORDER BY start_time_utc""",
            params,
        ).fetchall()
        rejected: dict[str, int] = {}
        kept = []
        for r in rows:
            effort = None
            if segment is not None:
                effort = c.execute(
                    """SELECT *, ? AS segment_m FROM segment_efforts WHERE segment_id = ?
                       AND activity_id = ? ORDER BY elapsed_s LIMIT 1""",
                    (segment["distance_m"], segment["id"], r["id"]),
                ).fetchone()
                if effort is None:
                    rejected["not_on_segment"] = rejected.get("not_on_segment", 0) + 1
                    continue
            v = _values(r, effort)
            reason = _reject(r, v, criteria)
            if reason is None and reference is not None:
                ref, route = reference
                if r["id"] not in cache:
                    similar = 0.0
                    # a route 30 % longer or shorter cannot overlap enough
                    if (
                        r["has_gps"]
                        and ref["distance_m"]
                        and r["distance_m"]
                        and (0.7 <= r["distance_m"] / ref["distance_m"] <= 1.43 or threshold < 0.7)
                    ):
                        similar = similarity(route, _route(ctx, r["id"], ref["start_lat"]))
                    cache[r["id"]] = similar
                if cache[r["id"]] < threshold:
                    reason = "different_route"
            if reason:
                rejected[reason] = rejected.get(reason, 0) + 1
                continue
            kept.append((r, v))
        groups[name] = {
            "period": span(start, end), "equipment_id": f.get("equipment_id"),
            "matched_filters": len(rows), "rejected": rejected, "kept": kept,
        }  # fmt: skip
    shared = {r["id"] for r, _ in groups["a"]["kept"]} & {r["id"] for r, _ in groups["b"]["kept"]}
    out: dict = {"person_id": pid}
    medians: dict[str, dict] = {}
    for name, g in groups.items():
        kept = [(r, v) for r, v in g.pop("kept") if r["id"] not in shared]
        medians[name] = {}
        for key in VALUES:
            known = sorted(v[key] for _, v in kept if v[key] is not None)
            if known:
                medians[name][key] = {
                    "median": rounded(median(known), 3), "n": len(known),
                    "lower_quarter": rounded(known[len(known) // 4], 3),
                    "upper_quarter": rounded(known[(3 * len(known)) // 4], 3),
                }  # fmt: skip

        def example(item, why):
            r, v = item
            return compact({
                "why": why, "activity_id": r["id"], "day": local_start(r)[:10],
                "name": r["name"],
                **{k: rounded(v[k], 3) for k in
                   ("time_s", "distance_km", "pace_s_per_km", "speed_kmh", "avg_hr",
                    "m_per_beat", "avg_power_w", "temperature_c") if v[k] is not None},
                "route_similarity": rounded(cache.get(r["id"]), 2),
            })  # fmt: skip

        examples = []
        timed = [i for i in kept if i[1]["speed_kmh"]]
        if timed:
            middle = median([v["speed_kmh"] for _, v in timed])
            examples.append(example(max(timed, key=lambda i: i[1]["speed_kmh"]), "fastest"))
            examples.append(
                example(min(timed, key=lambda i: abs(i[1]["speed_kmh"] - middle)), "typical")
            )
            efficient = [i for i in timed if i[1]["m_per_beat"]]
            if efficient:
                best = max(efficient, key=lambda i: i[1]["m_per_beat"])
                examples.append(example(best, "most_distance_per_heart_beat"))
        g.update(
            comparable=len(kept),
            medians=medians[name],
            examples=examples,
            activity_ids=[r["id"] for r, _ in kept][-40:],
        )
        out[name] = {k: v for k, v in g.items() if v is not None}
    differences = {}
    for key in VALUES:
        if key in medians["a"] and key in medians["b"]:
            a, b = medians["a"][key]["median"], medians["b"][key]["median"]
            differences[key] = compact({
                "b_minus_a": rounded(b - a, 3),
                "change_pct": rounded((b / a - 1) * 100, 1) if a else None,
                "lower_is_better": True if key in LOWER_BETTER else None,
            })  # fmt: skip
    notes = [
        "Medians of whole activities"
        + (" (segment efforts)" if segment is not None else "")
        + "; weather, terrain, wind and the aim of a session are not controlled.",
    ]
    if shared:
        notes.append(f"{len(shared)} activities fell in both groups and were left out.")
    if min(out["a"]["comparable"], out["b"]["comparable"]) < 5:
        notes.append("Fewer than 5 comparable activities in a group: weak evidence.")
    for name in ("a", "b"):
        if str(args[name].get("equipment_id", "")).startswith("sensor."):
            notes.append(f"Group {name}: which activities used that equipment is estimated.")
    if segment is not None:
        out["segment"] = {"segment_id": segment["id"], "name": segment["name"],
                          "distance_m": rounded(segment["distance_m"], 0)}  # fmt: skip
    return {**out, "differences": differences, "notes": notes}


# ---- goals -----------------------------------------------------------------------------------

GOAL = obj(
    {
        "name": text(),
        "metric": text("A metric name (list_people: available_metrics)."),
        "window": choice(("day", "week", "month")),
        "aggregation": choice(
            ("sum", "mean", "min", "max", "days_at_least"),
            "How the days of a window are combined (default: the metric's own).",
        ),
        "day_threshold": number("For days_at_least: a day counts from this value."),
        "op": choice((">=", "<=")),
        "threshold": number(),
        "sport": SPORT,
    },
    required=("metric", "window", "op", "threshold"),
)
MIN_COVERAGE = 0.7


def window_days(key: str, window: str) -> tuple[date, date]:
    if window == "day":
        d = date.fromisoformat(key)
        return d, d
    if window == "week":
        d = date.fromisoformat(key)
        return d, d + timedelta(days=6)
    first = date.fromisoformat(key + "-01")
    return first, (first + timedelta(days=32)).replace(day=1) - timedelta(days=1)


def judge(
    values: list, days: int, goal: dict, how: str, complete: bool
) -> tuple[str, float | None]:
    """('met' | 'not_met' | 'insufficient_data', value) of one window: `values` of the days
    with data, `complete`: the whole window lies in the past and in the period."""
    op, target = goal["op"], goal["threshold"]
    if not values:
        return "insufficient_data", None
    if how == "days_at_least":
        value = sum(1 for v in values if v >= goal.get("day_threshold", 0))
    elif how == "mean":
        value = sum(values) / len(values)
    else:
        value = {"sum": sum, "min": min, "max": max}[how](values)
    met = value >= target if op == ">=" else value <= target
    covered = complete and len(values) >= MIN_COVERAGE * days
    # a total or a count only grows with more days: once reached it is decided
    grows = how in ("sum", "days_at_least", "max")
    if grows and op == ">=" and met:
        return "met", value
    if grows and op == "<=" and not met:
        return "not_met", value
    if not covered or (grows and len(values) < days):
        return "insufficient_data", value
    return ("met" if met else "not_met"), value


@tool(
    "evaluate_goals",
    "Checks goals over every day, week or month of a period, e.g. at least 3 runs a week and "
    "a daily average of 8000 steps. Each window: met, not_met or insufficient_data, with the "
    "value and the days measured. The goals are not saved.",
    {"person_id": PERSON, **PERIOD, "goals": listing(GOAL)},
    required=("goals",),
)
def evaluate_goals(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "12w")
    if not 1 <= len(args["goals"]) <= 8:
        raise ToolError("goals: 1 to 8 of them")
    results = []
    met_by_window: dict[str, dict[str, list]] = {}
    for goal in args["goals"]:
        m = metrics.one(goal["metric"])
        how = goal.get("aggregation") or ("sum" if m.agg == "sum" else "mean")
        if goal.get("sport"):
            values = _sport_days(ctx, pid, goal, start, end)
        else:
            data = metrics.load(ctx, pid, [m.key], start, end)[m.key]
            values = {d: v[0] for d, v in data.items()}
        windows: dict[str, list] = {}
        for d in days_of(start, end):
            windows.setdefault(bucket_of(d, goal["window"]), [])
        rows = []
        counts = {"met": 0, "not_met": 0, "insufficient_data": 0}
        for key in windows:
            first, last = window_days(key, goal["window"])
            inside = first >= start and last <= end and last < ctx.today
            lo, hi = max(first, start), min(last, end)
            found = [values[d] for d in days_of(lo, hi) if d in values]
            days = (last - first).days + 1
            status, value = judge(found, days, goal, how, inside)
            counts[status] += 1
            rows.append([key, status, rounded(value, 2), len(found), days, not inside])
            met_by_window.setdefault(goal["window"], {}).setdefault(key, []).append(status)
        results.append({
            "goal": goal.get("name") or f"{m.key} {how} {goal['op']} {goal['threshold']}",
            "metric": m.key, "window": goal["window"], "aggregation": how,
            "sport": goal.get("sport"), "counts": counts, "rows": rows[-120:],
            **({"rows_note": "only the last 120 windows; counts cover all"}
               if len(rows) > 120 else {}),
        })  # fmt: skip
    combined = {}
    for window, found in met_by_window.items():
        n = sum(1 for g in args["goals"] if g["window"] == window)
        if n > 1:
            both = [k for k, v in found.items() if all(s == "met" for s in v)]
            combined[window] = {
                "all_goals_met": len(both), "windows": len(found), "which": both[-60:],
            }  # fmt: skip
    return {
        "person_id": pid,
        "period": span(start, end),
        "rules": f"A window cut by the period or not over yet is partial. insufficient_data: "
        f"under {MIN_COVERAGE:.0%} of the days measured, unless a total or count is already "
        "decided.",
        "row_columns": ["window_start", "status", "value", "days_with_value", "days", "partial"],
        "goals": results,
        **({"all_goals_together": combined} if combined else {}),
    }


def _sport_days(ctx: Ctx, pid: str, goal: dict, start: date, end: date) -> dict:
    """Training totals per day of some sports, zero on days without one."""
    ctx.need(pid, "activities")
    m = goal["metric"]
    if m not in metrics.ACTIVITY:
        raise ToolError(f"goals: sport applies to training metrics only, not {m}")
    condition, params = where(ctx, pid, {"sport": goal["sport"]}, start, end)
    found = {
        r["day"]: r["v"]
        for r in ctx.conn.execute(
            f"SELECT {DAY} AS day, {metrics.ACTIVITY[m]} AS v FROM activities"
            f" WHERE {condition} GROUP BY day",
            params,
        )
    }
    first = ctx.conn.execute(
        f"SELECT MIN({DAY}) FROM activities WHERE person_id = ?", (pid,)
    ).fetchone()[0]
    if not first:
        return {}
    lo = max(start, date.fromisoformat(first))
    out = {d: found.get(d, 0) for d in days_of(lo, min(end, ctx.today))}
    return {d: v for d, v in out.items() if v is not None}


# ---- correlation -----------------------------------------------------------------------------


def pearson(x: list, y: list) -> float | None:
    n = len(x)
    if n < 3:
        return None
    mx, my = sum(x) / n, sum(y) / n
    sx = math.sqrt(sum((a - mx) ** 2 for a in x))
    sy = math.sqrt(sum((b - my) ** 2 for b in y))
    if not sx or not sy:
        return None
    return sum((a - mx) * (b - my) for a, b in zip(x, y, strict=True)) / (sx * sy)


def ranks(values: list) -> list[float]:
    """Ranks from 1, equal values sharing their mean rank."""
    order = sorted(range(len(values)), key=values.__getitem__)
    out = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        for k in range(i, j + 1):
            out[order[k]] = (i + j) / 2 + 1
        i = j + 1
    return out


def _relation(pairs: list) -> dict:
    x, y = [p[1] for p in pairs], [p[2] for p in pairs]
    r = pearson(x, y)
    rho = pearson(ranks(x), ranks(y))
    strength = None
    if rho is not None:
        a = abs(rho)
        strength = "none" if a < 0.1 else "weak" if a < 0.3 else "moderate" if a < 0.5 else "strong"
    return {
        "pairs": len(pairs),
        "pearson_r": rounded(r, 3),
        "spearman_rho": rounded(rho, 3),
        "direction": None if rho is None else "together" if rho > 0 else "opposite",
        "strength": strength,
        "reliable_enough": len(pairs) >= 10,
    }


PERFORMANCE_FILTER = obj(
    {
        "hr_min": number(),
        "hr_max": number(),
        "training_type": listing(text()),
    },
    "Narrows the activities behind run_/ride_ performance metrics, e.g. similar heart rate.",
)


@tool(
    "correlate_metrics",
    "Relation between two daily metrics, per day, week or month: levels (the values) and "
    "changes (from one bucket to the next), Pearson and Spearman with the number of pairs.",
    {
        "person_id": PERSON,
        **PERIOD,
        "x": text("A metric name (list_people: available_metrics)."),
        "y": text("A metric name."),
        "bucket": choice(BUCKETS[:3], "Default week."),
        "mode": choice(("levels", "changes", "both")),
        "lag": integer("y is taken this many buckets after x (default 0).", 0, 30),
        "activity_filter": PERFORMANCE_FILTER,
    },
    required=("x", "y"),
)
def correlate_metrics(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "1y")
    bucket, mode = args.get("bucket") or "week", args.get("mode") or "both"
    lag = args.get("lag") or 0
    keys = [metrics.one(args["x"]).key, metrics.one(args["y"]).key]
    data = metrics.load(ctx, pid, keys, start, end, args.get("activity_filter"))
    order: list[str] = []
    for d in days_of(start, min(end, ctx.today)):
        k = bucket_of(d, bucket)
        if not order or order[-1] != k:
            order.append(k)
    series = []
    for key in keys:
        rows = metrics.buckets(metrics.METRICS[key], data[key], start, end, bucket)
        series.append({r[0]: r[1] for r in rows})
    x, y = series
    levels, changes = [], []
    for i, k in enumerate(order[: len(order) - lag]):
        other = order[i + lag]
        if k in x and other in y:
            levels.append((k, x[k], y[other]))
        if i and order[i - 1] in x and k in x:
            before = order[i - 1 + lag]
            if before in y and other in y:
                changes.append((k, x[k] - x[order[i - 1]], y[other] - y[before]))
    out: dict = {
        "person_id": pid,
        "period": span(start, end),
        "bucket": bucket,
        "lag_buckets": lag,
        "x": metrics.units([keys[0]]),
        "y": metrics.units([keys[1]]),
        "buckets": len(order),
        "buckets_with_x": len(x),
        "buckets_with_y": len(y),
        "method": "Pearson r on the values, Spearman rho on their ranks; changes are "
        "differences between neighbouring buckets that both have data",
        "caution": "A relation is not a cause; a shared trend alone raises the levels "
        "correlation (compare with changes). Strength is read from rho.",
    }
    if mode in ("levels", "both"):
        out["levels"] = _relation(levels)
    if mode in ("changes", "both"):
        out["changes"] = _relation(changes)
    out["pair_columns"] = ["bucket_start", "x", "y"]
    out["level_pairs"] = [[k, rounded(a, 3), rounded(b, 3)] for k, a, b in levels[-60:]]
    return out


# ---- what follows an event ---------------------------------------------------------------

EVENT = obj(
    {
        "sport": SPORT,
        "training_type": listing(text()),
        "start_hour_from": integer("Local start hour, from.", 0, 23),
        "start_hour_to": integer("Local start hour, up to and including.", 0, 23),
        "distance_km_min": number(),
        "duration_min_min": number(),
        "load_min": number(),
        "metric": text("Instead of activities: days by this daily metric."),
        "op": choice((">=", "<=")),
        "value": number(),
    },
    "Days with a matching activity, or days whose metric passes value.",
)


def _event_days(ctx: Ctx, pid: str, event: dict, start: date, end: date) -> dict:
    """{day: [activity ids]} of the days the event happened."""
    if event.get("metric"):
        metrics.one(event["metric"])
        if event.get("value") is None:
            raise ToolError("event: metric needs op and value")
        data = metrics.load(ctx, pid, [event["metric"]], start, end)[event["metric"]]
        above = event.get("op", ">=") == ">="
        return {
            d: [] for d, v in data.items()
            if (v[0] >= event["value"] if above else v[0] <= event["value"])
        }  # fmt: skip
    ctx.need(pid, "activities")
    condition, params = where(ctx, pid, event, start, end)
    out: dict[str, list] = {}
    for r in ctx.conn.execute(
        f"""SELECT id, start_time_utc, utc_offset_s, load FROM activities WHERE {condition}
            ORDER BY start_time_utc""",
        params,
    ):
        local = datetime.fromisoformat(local_start(r))
        lo, hi = event.get("start_hour_from"), event.get("start_hour_to")
        if (lo is not None and local.hour < lo) or (hi is not None and local.hour > hi):
            continue
        if event.get("load_min") is not None and (r["load"] or 0) < event["load_min"]:
            continue
        out.setdefault(local.date().isoformat(), []).append(r["id"])
    return out


@tool(
    "analyze_event_response",
    "What a metric looks like after (or around) an event, compared with reference days: e.g. "
    "resting HR the day after late intervals vs after morning ones, or vs days without them.",
    {
        "person_id": PERSON,
        **PERIOD,
        "event": EVENT,
        "reference_event": {
            "type": "object",
            "description": "Same keys as event: compare with these; default: every day "
            "without the event.",
        },
        "outcomes": listing(text(), "Metric names, up to 5."),
        "from_day": integer("Window start, days after the event day (default 1).", -14, 30),
        "to_day": integer("Window end (default = from_day).", -14, 30),
    },
    required=("event", "outcomes"),
)
def analyze_event_response(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "1y")
    lo = args.get("from_day", 1)
    hi = args.get("to_day", lo)
    if hi < lo:
        raise ToolError("to_day must not be before from_day")
    outcomes = [metrics.one(k).key for k in args["outcomes"][:5]]
    if not outcomes:
        raise ToolError("outcomes: name at least one metric")
    event = _event_days(ctx, pid, args["event"], start, end)
    if args.get("reference_event"):
        check(EVENT, args["reference_event"], "reference_event")
        reference = _event_days(ctx, pid, args["reference_event"], start, end)
        both = set(event) & set(reference)
        event = {d: v for d, v in event.items() if d not in both}
        reference = {d: v for d, v in reference.items() if d not in both}
    else:
        both = set()
        reference = {d: [] for d in days_of(start, min(end, ctx.today)) if d not in event}
    data = metrics.load(
        ctx, pid, outcomes, start + timedelta(days=min(lo, 0)), end + timedelta(days=max(hi, 0))
    )

    def after(days: dict, key: str) -> list:
        out = []
        for d in sorted(days):
            base = date.fromisoformat(d)
            window = [
                data[key][x][0]
                for x in ((base + timedelta(days=k)).isoformat() for k in range(lo, hi + 1))
                if x in data[key]
            ]
            if window:
                out.append((d, sum(window) / len(window)))
        return out

    results = {}
    for key in outcomes:
        a, b = after(event, key), after(reference, key)
        va, vb = [v for _, v in a], [v for _, v in b]
        results[key] = {
            "unit": metrics.METRICS[key].unit,
            "after_event": {
                "n": len(va), "missing": len(event) - len(va), "mean": rounded(mean(va), 3),
                "median": rounded(median(va), 3),
            },
            "reference": {
                "n": len(vb), "missing": len(reference) - len(vb), "mean": rounded(mean(vb), 3),
                "median": rounded(median(vb), 3),
            },
            "difference_of_medians": rounded(median(va) - median(vb), 3) if va and vb else None,
            "difference_of_means": rounded(mean(va) - mean(vb), 3) if va and vb else None,
            "examples": [[d, rounded(v, 3), event[d]] for d, v in a[-10:]],
        }  # fmt: skip
    return {
        "person_id": pid,
        "period": span(start, end),
        "window": {"from_day": lo, "to_day": hi, "meaning": "days after the event day; each "
                   "event's value is the mean of the measured days in the window"},
        "event_days": len(event),
        "reference_days": len(reference),
        **({"days_in_both_left_out": len(both)} if both else {}),
        "day_rule": DAY_RULE,
        "outcomes": results,
        "example_columns": ["event_day", "value", "activity_ids"],
        "caution": "An observed difference, not a proven effect: the days may differ in other "
        "ways. Under 10 events is weak evidence. Night metrics are on the day of waking: the night "
        "after an event day is from_day 1.",
    }  # fmt: skip


# ---- people side by side ---------------------------------------------------------------------

COMPARE_DEFAULT = ["activities", "training_time_h", "distance_km", "training_load", "steps",
                   "resting_hr"]  # fmt: skip


@tool(
    "compare_people",
    "The same measures for several people over one period (and a reference period), with "
    "coverage, their progress on one segment and how often they trained together.",
    {
        "person_ids": listing(text()),
        **PERIOD,
        "sport": SPORT,
        "metrics": listing(text(), "Daily metric names."),
        "reference": obj({"from": text(), "to": text()}, "Earlier period.", ("from", "to")),
        "segment_id": integer("Progress of each on this segment inside the period."),
        "together": boolean("Count activities done together (default true)."),
    },
    required=("person_ids",),
)
def compare_people(ctx: Ctx, args: dict) -> dict:
    ids = list(dict.fromkeys(args["person_ids"]))
    if not 2 <= len(ids) <= 6:
        raise ToolError("person_ids: 2 to 6 different people")
    people = [person_row(ctx, pid) for pid in ids]
    spans = [period(ctx, pid, args, "12w") for pid in ids]
    start, end = min(s for s, _ in spans), spans[0][1]  # one shared period
    asked = args.get("metrics") or [
        k for k in COMPARE_DEFAULT if all(ctx.has(p, metrics.group_of(k)) for p in ids)
    ]
    keys = [metrics.one(k).key for k in asked]
    sport = args.get("sport")
    active = all(ctx.has(p, "activities") for p in ids)
    if sport or args.get("segment_id") is not None or args.get("together"):
        for pid in ids:
            ctx.need(pid, "activities")
    reference = args.get("reference")
    if reference:
        r_start, r_end = period(ctx, ids[0], reference, "all")

    def measure(pid: str, a: date, b: date) -> dict:
        general = [k for k in keys if not (sport and k in metrics.ACTIVITY)]
        data = metrics.load(ctx, pid, general, a, b)
        for k in keys:
            if k not in general:
                goal = {"metric": k, "sport": sport}
                data[k] = {d: (v, "") for d, v in _sport_days(ctx, pid, goal, a, b).items()}
        days = (min(b, ctx.today) - a).days + 1
        out = {}
        for k in keys:
            m = metrics.METRICS[k]
            v = [data[k][d][0] for d in sorted(data[k])]
            if not v:
                out[k] = {"days_with_value": 0, "days": days}
                continue
            entry = {"days_with_value": len(v), "days": days}
            if m.agg == "sum":
                entry.update(total=rounded(sum(v), m.digits), per_week=rounded(
                    sum(v) / len(v) * 7, m.digits + 1))  # fmt: skip
            elif m.agg == "last":
                entry.update(first=rounded(v[0], 1), last=rounded(v[-1], 1),
                             change=rounded(v[-1] - v[0], 1))  # fmt: skip
            else:
                entry.update(mean=rounded(mean(v), m.digits + 1),
                             median=rounded(median(v), m.digits + 1))  # fmt: skip
            out[k] = entry
        return out

    rows = []
    segment = None
    if args.get("segment_id") is not None:
        segment = ctx.conn.execute(
            "SELECT * FROM segments WHERE id = ?", (args["segment_id"],)
        ).fetchone()
        if segment is None:
            raise ToolError("segment_id: segment not found")
    for p in people:
        entry = {"person_id": p["id"], "name": p["label"], "period": measure(p["id"], start, end)}
        if reference:
            entry["reference"] = measure(p["id"], r_start, r_end)
        if segment is not None:
            condition, params = where(ctx, p["id"], {"sport": sport} if sport else {}, start, end)
            efforts = ctx.conn.execute(
                f"""WITH a AS (SELECT * FROM activities WHERE {condition})
                    SELECT e.elapsed_s, e.activity_id, e.avg_hr FROM segment_efforts e
                    JOIN a ON a.id = e.activity_id WHERE e.segment_id = ?
                    ORDER BY a.start_time_utc, e.start_s""",
                (*params, segment["id"]),
            ).fetchall()
            progress: dict = {"efforts": len(efforts)}
            if len(efforts) >= 4:
                third = max(2, len(efforts) // 3)
                early = median([e["elapsed_s"] for e in efforts[:third]])
                late = median([e["elapsed_s"] for e in efforts[-third:]])
                best = min(efforts, key=lambda e: e["elapsed_s"])
                progress.update(
                    start_median_s=rounded(early, 1), end_median_s=rounded(late, 1),
                    change_pct=rounded((late / early - 1) * 100, 1),
                    best_s=rounded(best["elapsed_s"], 1),
                    best_activity_id=best["activity_id"], efforts_in_each_median=third,
                )  # fmt: skip
            entry["segment"] = progress
        rows.append(entry)
    out: dict = {
        "period": span(start, end),
        **({"reference_period": span(r_start, r_end)} if reference else {}),
        "sport": sport or "all",
        "units": metrics.units(keys),
        "people": rows,
        "day_rule": DAY_RULE,
    }
    if segment is not None:
        out["segment"] = {"segment_id": segment["id"], "name": segment["name"],
                          "progress": "median of the first third of efforts vs the last third; "
                          "negative change = faster"}  # fmt: skip
    if args.get("together", True) and active:
        condition = f"{DAY} BETWEEN ? AND ?"
        pairs = []
        for i, a in enumerate(ids):
            for b in ids[i + 1 :]:
                found = together.between(
                    ctx.conn, a, b, together.DEFAULT_RADIUS_M, condition,
                    (start.isoformat(), end.isoformat()),
                )  # fmt: skip
                share = together.DEFAULT_SHARE
                met = [f for f in found if f[2].share * 100 >= share]
                pairs.append({
                    "people": [a, b], "activities_together": len(met),
                    "distance_together_km": rounded(sum(f[2].together_m for f in met) / 1000, 1),
                    "latest": [[f[0], f[1]] for f in met[-10:]],
                    "rule": f"same place at the same time (GPS), {share} % or more of the route",
                })  # fmt: skip
        out["together"] = pairs
    return out
