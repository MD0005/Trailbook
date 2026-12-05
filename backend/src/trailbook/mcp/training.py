"""Tools about training over time: get_training_summary, get_equipment_usage,
get_training_calendar, suggest_training, get_plan_adherence."""

from __future__ import annotations

import json
from datetime import date, timedelta

from .. import analysis, equipment, gear, icu, planner, suggest
from .common import (
    CURSOR,
    DAY,
    DAY_RULE,
    PERIOD,
    PERSON,
    SPORT,
    Ctx,
    ToolError,
    activity,
    boolean,
    bucket_of,
    choice,
    compact,
    cursor,
    day,
    integer,
    listing,
    local_start,
    median,
    number,
    obj,
    offset_of,
    period,
    person,
    rounded,
    span,
    text,
    tool,
    where,
)

# ---- training summary ------------------------------------------------------------------------

SUMMARY_METRICS = (
    "activities", "time_h", "distance_km", "ascent_m", "load", "longest_km", "longest_min",
    "easy_h", "moderate_h", "hard_h", "fitness_ctl", "fatigue_atl", "form_tsb",
)  # fmt: skip
INTENSITY_RULE = (
    "easy / moderate / hard = the watch's heart rate zones: below zone 1 to zone 2 / zones 3-4 "
    "/ zone 5; activities without heart rate zones are not in them"
)
PERF_COLUMNS = {
    "run": ["bucket_start", "activities", "m_per_beat", "pace_s_per_km", "best_5k_s",
            "best_10k_s"],
    "ride": ["bucket_start", "activities", "watt_per_beat", "speed_kmh", "best_20min_w",
             "best_60min_w"],
}  # fmt: skip
STEADY_MIN_S = 20 * 60
MAX_ROWS = 200


def _totals(rows: list) -> dict:
    easy = moderate = hard = 0.0
    with_zones = 0
    for r in rows:
        split = suggest._split(r["zones"])
        if split:
            with_zones += 1
            easy, moderate, hard = easy + split[0], moderate + split[1], hard + split[2]
    return {
        "activities": len(rows),
        "time_h": rounded(sum(r["time_s"] or 0 for r in rows) / 3600, 2),
        "distance_km": rounded(sum(r["distance_m"] or 0 for r in rows) / 1000, 2),
        "ascent_m": rounded(sum(r["ascent_m"] or 0 for r in rows), 0),
        "load": rounded(sum(r["load"] or 0 for r in rows), 0),
        "longest_km": rounded(max((r["distance_m"] or 0 for r in rows), default=0) / 1000, 2),
        "longest_min": rounded(max((r["time_s"] or 0 for r in rows), default=0) / 60, 0),
        "easy_h": rounded(easy / 3600, 2) if with_zones else None,
        "moderate_h": rounded(moderate / 3600, 2) if with_zones else None,
        "hard_h": rounded(hard / 3600, 2) if with_zones else None,
        "activities_with_zones": with_zones,
    }


def _efforts(ctx: Ctx, pid: str, start: date, end: date) -> dict:
    """{activity id: {(kind, key): value}} of the efforts the performance rows show."""
    out: dict[int, dict] = {}
    for r in ctx.conn.execute(
        f"""SELECT b.activity_id, b.kind, b.key, b.value FROM best_efforts b
            JOIN activities a ON a.id = b.activity_id
            WHERE a.person_id = ? AND NOT a.excluded AND {DAY} BETWEEN ? AND ?
            AND ((b.kind = 'pace' AND b.key IN (5000, 10000) AND NOT a.indoor)
                 OR (b.kind = 'power' AND b.key IN (1200, 3600) AND a.category = 'ride'))""",
        (pid, start.isoformat(), end.isoformat()),
    ):
        out.setdefault(r["activity_id"], {})[(r["kind"], int(r["key"]))] = r["value"]
    return out


def _performance(group: str, rows: list, efforts: dict) -> list:
    """The values of PERF_COLUMNS after the bucket, from the activities of one sport."""
    steady = [r for r in rows if (r["time_s"] or 0) >= STEADY_MIN_S and r["distance_m"]]
    speed = [r["distance_m"] / r["time_s"] for r in steady if group == "run" or not r["indoor"]]
    if group == "run":
        eff = [r["distance_m"] / r["time_s"] * 60 / r["avg_hr"] for r in steady if r["avg_hr"]]
        a = [efforts.get(r["id"], {}).get(("pace", 5000)) for r in rows]
        b = [efforts.get(r["id"], {}).get(("pace", 10000)) for r in rows]
        best_a, best_b = min(filter(None, a), default=None), min(filter(None, b), default=None)
        usual = rounded(1000 / median(speed), 1) if speed else None
    else:
        eff = [r["avg_power"] / r["avg_hr"] for r in steady if r["avg_hr"] and r["avg_power"]]
        a = [efforts.get(r["id"], {}).get(("power", 1200)) for r in rows]
        b = [efforts.get(r["id"], {}).get(("power", 3600)) for r in rows]
        best_a, best_b = max(filter(None, a), default=None), max(filter(None, b), default=None)
        usual = rounded(median(speed) * 3.6, 2) if speed else None
    return [len(rows), rounded(median(eff), 3), usual, rounded(best_a, 0), rounded(best_b, 0)]


def detect_load_periods(weeks: list[tuple[str, float]]) -> list[dict]:
    """Stretches of 3+ weeks in which the weekly fitness kept rising or falling (one week
    against the direction allowed) and moved by 5 or more."""
    out = []
    i = 0
    while i < len(weeks) - 1:
        sign = 1 if weeks[i + 1][1] >= weeks[i][1] else -1
        j, last, against = i + 1, i + 1, 0
        while j + 1 < len(weeks):
            step = (weeks[j + 1][1] - weeks[j][1]) * sign
            against = against + 1 if step < 0 else 0
            if against > 1:
                break
            j += 1
            if step >= 0:
                last = j
        change = weeks[last][1] - weeks[i][1]
        if last - i >= 3 and abs(change) >= 5:
            out.append({
                "type": "fitness_rising" if change > 0 else "fitness_falling",
                "metric": "fitness_ctl", "from_week": weeks[i][0], "to_week": weeks[last][0],
                "from_value": rounded(weeks[i][1], 1), "to_value": rounded(weeks[last][1], 1),
                "change": rounded(change, 1), "weeks_observed": last - i + 1,
            })  # fmt: skip
        i = last
    return out


def detect_weak_weeks(
    values: list[tuple[str, float, int]], metric: str, threshold: float
) -> list[dict]:
    """Weeks (week, value, activities) whose value is `threshold` (a share) or more below the
    median of the up to 8 weeks with data before it (at least 4)."""
    out = []
    for i, (week, value, n) in enumerate(values):
        before = [v for _, v, _ in values[max(0, i - 8) : i]]
        if len(before) < 4:
            continue
        usual = median(before)
        if usual and value < usual * (1 - threshold):
            out.append({
                "type": "below_usual", "metric": metric, "week": week,
                "value": rounded(value, 3), "usual_value": rounded(usual, 3),
                "change_pct": rounded((value / usual - 1) * 100, 1), "activities": n,
                "weeks_compared": len(before),
            })  # fmt: skip
    return out


def _rows(ctx: Ctx, pid: str, args: dict, start: date, end: date) -> list:
    condition, params = where(ctx, pid, args, start, end)
    return ctx.conn.execute(
        f"""SELECT id, {DAY} AS day, category, indoor, time_s, distance_m, ascent_m, load,
                   zones, avg_hr, avg_power FROM activities WHERE {condition}
            ORDER BY start_time_utc""",
        params,
    ).fetchall()


@tool(
    "get_training_summary",
    "Training per week or month: volume, intensity, load, fitness / fatigue / form (from the "
    "whole load history), and apart from them performance (efficiency, pace, best efforts). "
    "Optionally compares with a reference period and detects rising / falling fitness and weak "
    "weeks. For race preparation give end_activity_id (the race) and weeks.",
    {
        "person_id": PERSON,
        **PERIOD,
        "sport": SPORT,
        "bucket": choice(("week", "month", "year"), "Default week."),
        "metrics": listing(choice(SUMMARY_METRICS), "Columns; default all."),
        "end_activity_id": integer("The period ends the day before this activity."),
        "weeks": integer("With end_activity_id: weeks before it (default 16).", 1, 104),
        "reference": obj(
            {"from": text(), "to": text(), "preset": choice(("previous", "year_before"))},
            "A second period to compare totals with.",
        ),
        "detect_periods": boolean(),
        "performance": boolean("Include performance rows (default true)."),
    },
    group="activities",
)
def get_training_summary(ctx: Ctx, args: dict) -> dict:
    anchor = None
    if args.get("end_activity_id") is not None:
        anchor = activity(ctx, args["end_activity_id"])
        pid = anchor["person_id"]
        if args.get("person_id") not in (None, pid):
            raise ToolError("end_activity_id belongs to another person")
        end = date.fromisoformat(local_start(anchor)[:10]) - timedelta(days=1)
        start = end - timedelta(days=7 * (args.get("weeks") or 16) - 1)
    else:
        pid = person(ctx, args)["id"]
        start, end = period(ctx, pid, args, "12w")
    bucket = args.get("bucket") or "week"
    note = None
    if bucket == "week" and (end - start).days / 7 > MAX_ROWS:
        bucket, note = "month", "too many weeks for one answer: months used"
    rows = _rows(ctx, pid, args, start, end)
    series = analysis.fitness_series(analysis.daily_loads(ctx.conn, pid), until=min(end, ctx.today))
    state = {p["date"]: p for p in series}
    grouped: dict[str, list] = {}
    d = start
    while d <= min(end, ctx.today):
        grouped.setdefault(bucket_of(d.isoformat(), bucket), [])
        d += timedelta(days=1)
    for r in rows:
        grouped.setdefault(bucket_of(r["day"], bucket), []).append(r)
    columns = list(args.get("metrics") or SUMMARY_METRICS)
    table = []
    for key, found in grouped.items():
        totals = _totals(found)
        # the model at the end of the bucket (inside the period)
        last = max(
            (x for x in state if start.isoformat() <= x <= end.isoformat()
             and bucket_of(x, bucket) == key),
            default=None,
        )  # fmt: skip
        point = state.get(last) if last else None
        totals.update(
            fitness_ctl=point["ctl"] if point else None,
            fatigue_atl=point["atl"] if point else None,
            form_tsb=point["tsb"] if point else None,
        )
        table.append([key, *[totals[c] for c in columns]])
    out: dict = {
        "person_id": pid,
        "period": span(start, end),
        "sport": args.get("sport") or "all",
        "bucket": bucket,
        **({"note": note} if note else {}),
        "day_rule": DAY_RULE,
        "rules": {
            "intensity": INTENSITY_RULE,
            "fitness": "fitness_ctl / fatigue_atl / form_tsb come from the load of every sport "
            "over the whole history, at the end of each bucket",
            "excluded": "activities excluded from statistics are not counted in volume",
            "partial": "the first and last bucket may cover only part of a week or month",
        },
        "totals": _totals(rows),
        "load_columns": ["bucket_start", *columns],
        "load_rows": table,
    }
    if anchor is not None:
        point = state.get(local_start(anchor)[:10])
        out["anchor_activity"] = compact({
            "activity_id": anchor["id"], "day": local_start(anchor)[:10],
            "name": anchor["name"],
            "distance_km": rounded((anchor["distance_m"] or 0) / 1000, 2),
            "time_s": rounded(anchor["time_s"], 0), "avg_hr": anchor["avg_hr"],
            "form_going_in": point["tsb"] if point else None,
        })  # fmt: skip
    efforts = _efforts(ctx, pid, start, end)
    perf = {}
    for group in ("run", "ride"):
        found = {k: [r for r in v if r["category"] == group] for k, v in grouped.items()}
        if any(found.values()):
            perf[group] = [[k, *_performance(group, v, efforts)] for k, v in found.items() if v]
    if args.get("performance", True) and perf:
        out["performance"] = {
            group: {"columns": PERF_COLUMNS[group], "rows": v} for group, v in perf.items()
        }
        out["performance_note"] = (
            "m_per_beat / watt_per_beat / pace / speed are medians of activities of 20 min or "
            "more (speed outdoors); heat, terrain and intent change them"
        )
    reference = args.get("reference")
    if reference is not None:
        length = end - start
        preset = reference.get("preset")
        if preset == "previous":
            r_end = start - timedelta(days=1)
            r_start = r_end - length
        elif preset == "year_before":
            r_start, r_end = start - timedelta(days=364), end - timedelta(days=364)
        elif reference.get("from") and reference.get("to"):
            r_start = day(reference["from"], "reference.from")
            r_end = day(reference["to"], "reference.to")
        else:
            raise ToolError("reference: preset, or from and to")
        other = _totals(_rows(ctx, pid, args, r_start, r_end))
        mine = out["totals"]
        weeks_a = ((end - start).days + 1) / 7
        weeks_b = ((r_end - r_start).days + 1) / 7
        per_week = {}
        for k in ("activities", "time_h", "distance_km", "ascent_m", "load"):
            a, b = (mine[k] or 0) / weeks_a, (other[k] or 0) / weeks_b
            per_week[k] = {
                "period": rounded(a, 2), "reference": rounded(b, 2),
                "change_pct": rounded((a / b - 1) * 100, 1) if b else None,
            }  # fmt: skip
        out["reference"] = {
            "period": span(r_start, r_end), "totals": other, "per_week": per_week,
        }  # fmt: skip
    if args.get("detect_periods"):
        weekly: dict[str, float] = {}
        for p in series:
            if start.isoformat() <= p["date"] <= end.isoformat():
                weekly[bucket_of(p["date"], "week")] = p["ctl"]
        found = detect_load_periods(sorted(weekly.items()))
        by_week: dict[str, list] = {}
        for r in rows:
            by_week.setdefault(bucket_of(r["day"], "week"), []).append(r)
        current = bucket_of(ctx.today.isoformat(), "week")
        complete = {k: v for k, v in sorted(by_week.items()) if k != current}
        loads = [(k, sum(r["load"] or 0 for r in v), len(v)) for k, v in complete.items()]
        found += detect_weak_weeks(loads, "weekly_load", 0.4)
        for group, metric in (("run", "run_m_per_beat"), ("ride", "ride_watt_per_beat")):
            values = []
            for k, v in complete.items():
                mine_ = [r for r in v if r["category"] == group]
                result = _performance(group, mine_, efforts)
                if result[1] is not None:
                    values.append((k, result[1], len(mine_)))
            found += detect_weak_weeks(values, metric, 0.05)
        out["detected_periods"] = {
            "rules": "fitness: 3+ weeks in one direction, change of 5 or more; weak weeks: load "
            "40 % or efficiency 5 % below the median of the up to 8 earlier weeks with data; the "
            "current week is left out",
            "found": found[:80],
        }
    return out


# ---- equipment -------------------------------------------------------------------------------


@tool(
    "get_equipment_usage",
    "Devices recorded in activities (watches, sensors, scales) and shoes / bikes from Home "
    "Assistant: use in a period, last use, distance and activity ids.",
    {
        "person_id": PERSON,
        **PERIOD,
        "kind": choice(("electronics", "equipment"), "Default: both."),
        "equipment_id": text("One item, with its activity ids."),
        "cursor": CURSOR,
    },
    group="activities",
)
def get_equipment_usage(ctx: Ctx, args: dict) -> dict:
    from ..api import activity_filters

    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "all")
    kind, wanted = args.get("kind"), args.get("equipment_id")
    out: dict = {"person_id": pid, "period": span(start, end)}
    ids_of: dict[str, list] = {}
    sensor = str(wanted or "").startswith("sensor.")  # a shoe or bike, not a device
    if kind in (None, "electronics") and not sensor:
        q = {"from": start.isoformat(), "to": end.isoformat()}
        found = gear.summary(ctx.conn, pid, *activity_filters(q, "", person=False))
        items = []
        weighing = ctx.has(pid, "fitness")  # scales and weigh-ins are body data
        for d in found["devices"]:
            if not weighing:
                if d["kind"] == "scale":
                    continue
                d = {**d, "weighins": None}
            if wanted and d["key"] != wanted:
                continue
            if wanted:
                ids_of[d["key"]] = gear.activity_ids(ctx.conn, pid, d["key"])[1]
            items.append(compact({
                "equipment_id": d["key"], "name": d["name"], "kind": d["kind"],
                "serial": d["serial"], "activities": d["activities"], "weigh_ins": d["weighins"],
                "time_h": rounded(d["time_s"] / 3600, 1) if d["time_s"] else None,
                "distance_km": rounded(d["distance_m"] / 1000, 1) if d["distance_m"] else None,
                "first_use": d["first"]["day"], "last_use": d["last"]["day"],
                "last_activity_id": d["last"].get("activity_id", d["last"].get("id")),
                "battery": d["battery"],
            }))  # fmt: skip
        out["electronics"] = {
            "assignment": "recorded in the activity files",
            "activities_without_device_information": found["without"],
            "items": items,
        }
    if kind in (None, "equipment") and (not wanted or sensor):
        items = []
        for item, paired in equipment.stored(ctx.conn, pid):
            if wanted and item["key"] != wanted:
                continue
            rows = ctx.conn.execute(
                f"""SELECT id, {DAY} AS day, distance_m FROM activities
                    WHERE id IN (SELECT value FROM json_each(?)) AND {DAY} BETWEEN ? AND ?
                    ORDER BY start_time_utc""",
                (json.dumps(sorted(paired)), start.isoformat(), end.isoformat()),
            ).fetchall()
            if wanted:
                ids_of[item["key"]] = [r["id"] for r in rows]
            items.append(compact({
                "equipment_id": item["key"], "name": item["label"], "kind": item["kind"],
                "total_km_on_sensor": item["km"], "limit_km": item["limit_km"],
                "retired": item["retired"] or None, "history_from": item["data_from"],
                "use_stretches": item["spans"],
                "last_use_ever": item["last"]["day"] if item["last"] else None,
                "paired_activities_in_period": len(rows),
                "paired_distance_km_in_period":
                    rounded(sum(r["distance_m"] or 0 for r in rows) / 1000, 1),
                "latest_paired_activity_ids": [r["id"] for r in rows[-10:]][::-1],
            }))  # fmt: skip
        out["equipment"] = {
            "assignment": "ESTIMATED: activities are paired with the growth of a Home Assistant "
            "distance sensor; kept data only, Home Assistant is not asked",
            "items": items,
        }
    if wanted:
        if wanted not in ids_of:
            raise ToolError(f"unknown equipment_id '{wanted}'")
        ids = [
            r[0]
            for r in ctx.conn.execute(
                f"""SELECT id FROM activities WHERE id IN (SELECT value FROM json_each(?))
                    AND {DAY} BETWEEN ? AND ? ORDER BY start_time_utc DESC""",
                (json.dumps(ids_of[wanted]), start.isoformat(), end.isoformat()),
            )
        ]
        at = offset_of(args)
        out["activity_ids"] = {
            "newest_first": ids[at : at + 200],
            "total": len(ids),
            "next_cursor": cursor(at + 200, len(ids)),
        }
    return out


# ---- calendar and suggestions ----------------------------------------------------------------


def _planned(ctx: Ctx, pid: str, start: date, end: date) -> list[dict]:
    found = icu.planned(ctx.conn, pid, start.isoformat(), end.isoformat())
    state = {
        r["id"]: r
        for r in ctx.conn.execute(
            "SELECT id, sync_state, sent_at, sync_error FROM planned_workouts WHERE person_id = ?",
            (pid,),
        )
    }
    out = []
    for w in found:
        e, s = w["estimate"], state[w["id"]]
        out.append(compact({
            "planned_id": w["id"], "day": w["day"], "name": w["name"], "sport": w["sport"],
            "target_by": w["target"], "steps": w["steps"], "kind": e["kind"],
            "estimated": {
                "duration_s": e["duration_s"], "distance_km": rounded(e["distance_m"] / 1000, 1),
                "load": e["load"],
                "easy_moderate_hard_s": e["intensity"],
            },
            "sync_state": s["sync_state"], "sent_to_intervals_icu_at": s["sent_at"],
            "sync_problem": s["sync_error"] or w["sync"],
        }))  # fmt: skip
    return out


@tool(
    "get_training_calendar",
    "Planned workouts of a period (default: today and 14 days on) with steps, targets, "
    "estimated time and load, and whether each was sent to intervals.icu.",
    {"person_id": PERSON, "from": PERIOD["from"], "to": PERIOD["to"], "sport": SPORT},
    group="activities",
)
def get_training_calendar(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start = day(args["from"], "from") if args.get("from") else ctx.today
    end = day(args["to"], "to") if args.get("to") else start + timedelta(days=14)
    if start > end:
        raise ToolError("the period starts after it ends")
    items = _planned(ctx, pid, start, end)
    if args.get("sport"):
        items = [i for i in items if i["sport"] in args["sport"]]
    return {
        "person_id": pid,
        "period": span(start, end),
        "estimates": "time, distance and load of planned workouts are estimates",
        "sync_states": "pending = waiting to be sent, sent = in intervals.icu, error",
        "planned": items,
    }


def _scenario(raw: dict, index: int) -> dict:
    """A workout for planner.estimate from a scenario entry (full steps or time and zone)."""
    sport = raw.get("sport")
    steps = raw.get("steps")
    if not steps:
        if not raw.get("minutes"):
            raise ToolError(f"scenario_workouts[{index}]: minutes or steps required")
        zone = raw.get("hr_zone") or 2
        steps = [{"type": "active", "length": {"kind": "time", "value": raw["minutes"] * 60},
                  "target": {"zone": [zone, zone]}}]  # fmt: skip
    try:
        return planner.clean({
            "name": raw.get("name") or "Scenario", "sport": sport,
            "target": raw.get("target") or "hr", "steps": steps,
        })  # fmt: skip
    except planner.PlanError as exc:
        raise ToolError(f"scenario_workouts[{index}]: {exc}") from exc


@tool(
    "suggest_training",
    "What the next session could be by Trailbook's rules, and how fitness and form would go "
    "with the plan and with extra scenario workouts (computed, nothing is saved).",
    {
        "person_id": PERSON,
        "as_of_date": text("The day to look from (default today)."),
        "model": choice(suggest.MODELS, "Intensity model (default polarized)."),
        "scenario_workouts": listing(
            obj(
                {
                    "day": text("YYYY-MM-DD"),
                    "sport": choice(planner.SPORTS),
                    "name": text(),
                    "minutes": number("A steady session of this length."),
                    "hr_zone": integer("Its heart rate zone (default 2).", 1, 5),
                    "target": choice(("hr", "pace", "power")),
                    "steps": listing(
                        {"type": "object"},
                        "Full steps instead: {type: warmup|active|recovery|rest|cooldown, "
                        "length: {kind: time|distance, value: s|m}, target: {zone: [a, b]}} or "
                        "{repeat: n, steps: [...]}.",
                    ),
                },
                required=("day", "sport"),
            )
        ),
        "horizon_days": integer("Days forecast ahead (default 14).", 1, 60),
    },
    group="activities",
)
def suggest_training(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    as_of = day(args["as_of_date"], "as_of_date") if args.get("as_of_date") else ctx.today
    horizon = as_of + timedelta(days=args.get("horizon_days") or 14)
    proposal = suggest.suggest(ctx.conn, pid, as_of, args.get("model") or "")
    loads = {d: v for d, v in analysis.daily_loads(ctx.conn, pid).items() if d <= as_of.isoformat()}
    context = planner.context(ctx.conn, pid)
    # the day's own plan counts while no activity of its sport was done that day
    done = {
        r[0]
        for r in ctx.conn.execute(
            f"SELECT category FROM activities WHERE person_id = ? AND {DAY} = ?",
            (pid, as_of.isoformat()),
        )
    }
    planned = [
        p
        for p in _planned(ctx, pid, as_of, horizon)
        if p["day"] > as_of.isoformat() or p["sport"] not in done
    ]
    extra = []
    for i, raw in enumerate(args.get("scenario_workouts") or []):
        d = day(raw["day"], f"scenario_workouts[{i}].day")
        if not as_of <= d <= horizon:
            raise ToolError(f"scenario_workouts[{i}].day: between as_of_date and {horizon}")
        w = _scenario(raw, i)
        e = planner.estimate(w, context)
        extra.append({"day": d.isoformat(), "name": w["name"], "sport": w["sport"],
                      "duration_s": e["duration_s"], "load": e["load"]})  # fmt: skip

    def project(additions: list[tuple[str, float]]) -> list:
        ahead = dict(loads)
        for d, value in additions:
            ahead[d] = ahead.get(d, 0.0) + value
        if not ahead:
            return []
        # one day past the horizon: form is yesterday's fitness minus fatigue
        series = analysis.fitness_series(ahead, until=horizon)
        return [
            [p["date"], p["load"], p["ctl"], p["atl"], p["tsb"]]
            for p in series
            if as_of.isoformat() <= p["date"] <= horizon.isoformat()
        ]

    plan = [(p["day"], p["estimated"]["load"]) for p in planned]
    history = analysis.fitness_series(loads, until=as_of) if loads else []
    columns = ["day", "load", "fitness_ctl", "fatigue_atl", "form_tsb"]
    return {
        "person_id": pid,
        "as_of_date": as_of.isoformat(),
        "model": proposal["model"],
        "suggestion": proposal["next"],
        "plan_notes": proposal["notes"],
        "basis": {
            "form_tsb": proposal["form"], "fatigue": proposal["fatigue"],
            "target_share": proposal["target"], "done_s_last_7_days": proposal["done"],
            "planned_s": proposal["planned"], "heart_rate_limits": proposal["limits"],
        },
        "history_columns": columns,
        "history_last_28_days": [
            [p["date"], p["load"], p["ctl"], p["atl"], p["tsb"]]
            for p in history[-28:]
        ],
        "planned_workouts": [
            {"planned_id": p["planned_id"], "day": p["day"], "name": p["name"],
             "load": p["estimated"]["load"]}
            for p in planned
        ],
        "scenario_workouts": extra,
        "forecast_with_plan": project(plan),
        **({"forecast_with_plan_and_scenario":
            project(plan + [(x["day"], x["load"]) for x in extra])} if extra else {}),
        "limits_of_this": [
            "Rules, not medical advice: it uses training load and heart rate only, not sleep, "
            "HRV, illness or goals (see get_sleep for the last nights).",
            "Forecast loads are estimates from the workout steps; days without a plan count as "
            "rest.",
            "For a past as_of_date the planned workouts are the ones stored now.",
        ],
    }  # fmt: skip


# ---- plan against what was done --------------------------------------------------------------

LIKELY = (0.6, 1.5)  # done time ÷ planned time of a likely match


def _step_check(ctx: Ctx, w: dict, activity_id: int, context: dict) -> dict:
    """Laps against the workout's steps: the watch's own lap targets when the file has them,
    else laps in order when there is one per step."""
    laps = ctx.conn.execute(
        "SELECT * FROM laps WHERE activity_id = ? ORDER BY idx", (activity_id,)
    ).fetchall()
    targeted = [x for x in laps if x["target"]]
    column = {"hr": "avg_hr", "power": "avg_power", "speed": "avg_speed", "cadence": "avg_cadence"}
    if targeted:
        rows = []
        for x in targeted:
            value = x[column[x["target"]]]
            rows.append([
                x["idx"] + 1, x["intensity"], x["target"], rounded(x["target_low"], 3),
                rounded(x["target_high"], 3), rounded(value, 3),
                None if value is None
                else x["target_low"] <= value <= x["target_high"],
            ])  # fmt: skip
        judged = [r for r in rows if r[-1] is not None]
        return {
            "assigned_by": "lap targets recorded by the watch",
            "columns": ["lap", "step", "channel", "low", "high", "lap_average", "on_target"],
            "rows": rows,
            "on_target": sum(1 for r in judged if r[-1]),
            "judged": len(judged),
        }
    steps = planner.flat(w)
    if len(steps) != len(laps) or not laps:
        return {"assigned_by": None, "reason": "the laps cannot be matched to the steps"}
    bounds = (context.get(w["sport"]) or {}).get(w["target"])
    rows = []
    for s, x in zip(steps, laps, strict=True):
        target, ok, value, low, high = s["target"], None, None, None, None
        if target and "bpm" in target:
            (low, high), value = target["bpm"], x["avg_hr"]
        elif target and "watts" in target:
            (low, high), value = target["watts"], x["avg_power"]
        elif target and "pace" in target:
            (low, high) = target["pace"]
            value = rounded(1000 / x["avg_speed"], 1) if x["avg_speed"] else None
        elif target and "zone" in target and bounds:
            low, high = bounds[target["zone"][0] - 1], bounds[target["zone"][1]]
            value = x["avg_hr"] if w["target"] == "hr" else x["avg_power"]
        if value is not None and low is not None:
            ok = low <= value <= high
        rows.append([x["idx"] + 1, s["type"], s["length"], rounded(x["timer_s"], 0),
                     rounded((x["distance_m"] or 0), 0), low, high, value, ok])  # fmt: skip
    judged = [r for r in rows if r[-1] is not None]
    return {
        "assigned_by": "one lap per step, in order (assumed)",
        "columns": [
            "lap",
            "step",
            "planned_length",
            "done_s",
            "done_m",
            "low",
            "high",
            "lap_average",
            "on_target",
        ],  # fmt: skip
        "rows": rows,
        "on_target": sum(1 for r in judged if r[-1]),
        "judged": len(judged),
    }


@tool(
    "get_plan_adherence",
    "Which planned workouts were probably done and how close: planned workouts are matched with "
    "activities of the same day and sport (likely_match, ambiguous, no_match) and, where laps "
    "can be assigned, interval targets are checked.",
    {
        "person_id": PERSON,
        **PERIOD,
        "planned_id": integer("One planned workout, with its step check."),
        "step_details": boolean("Check the steps of every match (default only with planned_id)."),
    },
    group="activities",
)
def get_plan_adherence(ctx: Ctx, args: dict) -> dict:
    c = ctx.conn
    wanted = args.get("planned_id")
    if wanted is not None:
        row = c.execute("SELECT * FROM planned_workouts WHERE id = ?", (wanted,)).fetchone()
        if row is None or row["person_id"] not in ctx.allowed:
            raise ToolError(f"planned workout {wanted} not found")
        pid = row["person_id"]
        start = end = date.fromisoformat(row["day"])
    else:
        pid = person(ctx, args)["id"]
        start, end = period(ctx, pid, args, "8w")
    plans = _planned(ctx, pid, start, end)
    context = planner.context(c, pid)
    acts: dict[str, list] = {}
    for r in c.execute(
        f"""SELECT *, {DAY} AS day FROM activities WHERE person_id = ?
            AND {DAY} BETWEEN ? AND ? AND category IN ('run', 'ride')
            ORDER BY start_time_utc""",
        (pid, start.isoformat(), end.isoformat()),
    ):
        acts.setdefault(r["day"], []).append(r)
    taken: set[int] = set()
    out = []
    for p in plans:
        planned_s = p["estimated"]["duration_s"] or 1
        found = [
            a
            for a in acts.get(p["day"], [])
            if a["category"] == p["sport"] and a["id"] not in taken
        ]
        # closest in time first, then in distance
        planned_m = p["estimated"]["distance_km"] * 1000 or 1
        found.sort(
            key=lambda a: (
                abs((a["time_s"] or 0) / planned_s - 1),
                abs((a["distance_m"] or 0) / planned_m - 1),
            )
        )
        likely = [a for a in found if LIKELY[0] <= (a["time_s"] or 0) / planned_s <= LIKELY[1]]
        if p["day"] > ctx.today.isoformat():
            status = "upcoming"
        elif len(likely) == 1:
            status = "likely_match"
        elif found:
            status = "ambiguous"
        else:
            status = "no_match"
        entry = {
            "planned_id": p["planned_id"], "day": p["day"], "name": p["name"],
            "sport": p["sport"], "kind": p.get("kind"), "status": status,
            "planned": p["estimated"],
        }  # fmt: skip
        if wanted is not None and p["planned_id"] != wanted:
            if status == "likely_match":
                taken.add(likely[0]["id"])
            continue
        if status == "likely_match":
            a = likely[0]
            taken.add(a["id"])
            entry["done"] = compact({
                "activity_id": a["id"], "name": a["name"], "duration_s": rounded(a["time_s"], 0),
                "distance_km": rounded((a["distance_m"] or 0) / 1000, 2),
                "load": rounded(a["load"], 0),
                "training_type": a["workout_override"] or a["workout"],
            })  # fmt: skip
            entry["done_minus_planned"] = {
                "duration_s": rounded((a["time_s"] or 0) - p["estimated"]["duration_s"], 0),
                "distance_km": rounded(
                    (a["distance_m"] or 0) / 1000 - p["estimated"]["distance_km"], 2
                ),
                "load": rounded((a["load"] or 0) - p["estimated"]["load"], 0)
                if a["load"] is not None
                else None,
            }
            if args.get("step_details", wanted is not None):
                w = {"name": p["name"], "sport": p["sport"], "target": p["target_by"],
                     "steps": p["steps"]}  # fmt: skip
                entry["steps"] = _step_check(ctx, w, a["id"], context)
        elif status == "ambiguous":
            entry["candidates"] = [
                {"activity_id": a["id"], "name": a["name"],
                 "duration_s": rounded(a["time_s"], 0),
                 "distance_km": rounded((a["distance_m"] or 0) / 1000, 2)}
                for a in found
            ]  # fmt: skip
        out.append(entry)
    counts: dict[str, int] = {}
    for e in out:
        counts[e["status"]] = counts.get(e["status"], 0) + 1
    return {
        "person_id": pid,
        "period": span(start, end),
        "matching": "Trailbook stores no link between a plan and an activity: matches are "
        "worked out from the local day, sport, time and distance. Removed plans are not seen.",
        "counts": counts,
        "workouts": out,
    }
