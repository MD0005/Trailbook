"""Tools about people and daily data: list_people, get_health_trends, get_daily_context,
get_data_coverage."""

from __future__ import annotations

from datetime import date

from . import garminext, metrics
from .common import (
    BUCKETS,
    CURSOR,
    DAY,
    DAY_RULE,
    PERIOD,
    PERSON,
    Ctx,
    ToolError,
    boolean,
    choice,
    days_of,
    file_group,
    first_day,
    integer,
    listing,
    marks,
    mean,
    median,
    number,
    period,
    person,
    rounded,
    span,
    text,
    tool,
)

MAX_BUCKETS = 400
METRIC_LIST = listing(
    text(), "Metric names (see list_people: available_metrics, e.g. steps, resting_hr, weight_kg)."
)

# metric -> a query giving (first day, last day, days with a value) of a person (?)
_GARMIN_COUNT = (
    "SELECT MIN(day), MAX(day), COUNT(*) FROM garmin_days WHERE person_id = ?"
    " AND json_extract(summary, '{path}') >= {lowest}"
)


def _available(ctx: Ctx, pid: str) -> dict:
    """{metric: [first day, last day, days with a value]} from what is stored."""
    c = ctx.conn
    out: dict[str, list] = {}

    def keep(name: str, row) -> None:
        if not row[2]:
            return
        old = out.get(name)
        out[name] = (
            [min(old[0], row[0]), max(old[1], row[1]), max(old[2], row[2])] if old else list(row)
        )

    for name, (path, positive) in metrics.GARMIN.items():
        sql = _GARMIN_COUNT.format(path="$." + ".".join(path), lowest=1 if positive else 0)
        keep(name, c.execute(sql, (pid,)).fetchone())
    for name, path, like in (
        ("steps", "$.movement.steps.value", "metric LIKE 'steps:%'"),
        ("floors", "$.movement.floorsAscended.value", "metric = 'ascent_mm'"),
        ("daily_ascent_m", "$.movement.floorsAscended.distanceInMeters", "metric = 'ascent_mm'"),
        ("stress", "$.stress.avgLevel", "metric = 'stress'"),
        ("intensity_minutes", "$.intensityMinutes.moderate", None),
    ):
        keep(name, c.execute(_GARMIN_COUNT.format(path=path, lowest=0), (pid,)).fetchone())
        if like:
            keep(name, c.execute(
                f"""SELECT MIN(p.day), MAX(p.day), COUNT(DISTINCT p.day) FROM daily_parts p
                    JOIN files f ON f.id = p.file_id WHERE f.person_id = ? AND {like}""",
                (pid,),
            ).fetchone())  # fmt: skip
    for name, column in metrics.BODY.items():
        keep(name, c.execute(
            f"""SELECT MIN(d), MAX(d), COUNT(DISTINCT d) FROM (
                    SELECT substr(b.ts, 1, 10) d FROM body_parts b
                    JOIN files f ON f.id = b.file_id
                    WHERE f.person_id = ?1 AND b.{column} IS NOT NULL
                    UNION ALL SELECT substr(ts, 1, 10) FROM garmin_weights
                    WHERE person_id = ?1 AND {column} IS NOT NULL)""",
            (pid,),
        ).fetchone())  # fmt: skip
    totals = c.execute(
        f"SELECT MIN({DAY}), MAX({DAY}), COUNT(DISTINCT {DAY}) FROM activities"
        " WHERE person_id = ? AND NOT excluded",
        (pid,),
    ).fetchone()
    for name in (*metrics.ACTIVITY, *metrics.MODEL):
        keep(name, totals)
    for group in ("run", "ride"):
        keep(f"vo2max_{group}", c.execute(
            f"""SELECT MIN({DAY}), MAX({DAY}), COUNT(DISTINCT {DAY}) FROM activities
                WHERE person_id = ? AND category = ?
                AND json_extract(fit_metrics, '$.vo2max') IS NOT NULL""",
            (pid, group),
        ).fetchone())  # fmt: skip
    for name, (category, extra, _, _) in metrics.PERFORMANCE.items():
        keep(name, c.execute(
            f"""SELECT MIN({DAY}), MAX({DAY}), COUNT(DISTINCT {DAY}) FROM activities
                WHERE person_id = ? AND category = ? AND NOT excluded AND distance_m > 0
                AND time_s >= ? AND {extra}""",
            (pid, category, metrics.PERFORMANCE_MIN_S),
        ).fetchone())  # fmt: skip
    wanted = metrics.shared(ctx, pid, [*metrics.NIGHTLY, *garminext.KEYS])
    nightly = metrics.load(ctx, pid, wanted, date.min, ctx.today)
    for name, values in nightly.items():
        if values:
            keep(name, (min(values), max(values), len(values)))
    return {k: out[k] for k in metrics.shared(ctx, pid, metrics.METRICS) if k in out}


@tool(
    "list_people",
    "Start here. The people whose data you may read, their activity history by sport and the "
    "metrics each has data for (first day, last day, days with a value), plus today's date.",
    {"include_archived": boolean("Also people archived in the app.")},
)
def list_people(ctx: Ctx, args: dict) -> dict:
    people = []
    for pid in ctx.allowed:
        p = ctx.conn.execute("SELECT * FROM persons WHERE id = ?", (pid,)).fetchone()
        if p["archived"] and not args.get("include_archived"):
            continue
        sports_ = [
            {"sport": r[0], "activities": r[1], "first": r[2], "last": r[3]}
            for r in ctx.conn.execute(
                f"""SELECT category, COUNT(*), MIN({DAY}), MAX({DAY}) FROM activities
                    WHERE person_id = ? GROUP BY category ORDER BY COUNT(*) DESC""",
                (pid,),
            )
        ]
        if not ctx.has(pid, "activities"):
            sports_ = []
        people.append({
            "person_id": pid, "name": p["label"], "sex": p["sex"], "shares": ctx.grants[pid],
            **({"archived": True} if p["archived"] else {}),
            "activities_by_sport": sports_,
            "available_metrics": _available(ctx, pid),
            "not_available": metrics.UNAVAILABLE,
        })  # fmt: skip
    return {
        "today": ctx.today.isoformat(),
        "available_metrics_columns": ["first_day", "last_day", "days_with_value"],
        "people": people,
    }


def _bucket_for(start: date, end: date, bucket: str) -> tuple[str, str | None]:
    """The bucket to use: a long daily or weekly series is made coarser to stay readable."""
    days = (end - start).days + 1
    asked = bucket
    if bucket == "day" and days > MAX_BUCKETS:
        bucket = "week"
    if bucket == "week" and days / 7 > MAX_BUCKETS:
        bucket = "month"
    note = f"bucket '{asked}' gives too many rows for this period: '{bucket}' used"
    return bucket, note if bucket != asked else None


@tool(
    "get_health_trends",
    "Time series and trends of daily metrics (movement, body, resting HR, stress, training "
    "load, fitness, VO2 max, efficiency) per day, week or month, with sources and coverage.",
    {
        "person_id": PERSON,
        **PERIOD,
        "metrics": METRIC_LIST,
        "bucket": choice(BUCKETS, "Default week."),
    },
    required=("metrics",),
)
def get_health_trends(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "12w")
    keys, missing = metrics.split(args["metrics"])
    bucket, note = _bucket_for(start, end, args.get("bucket") or "week")
    data = metrics.load(ctx, pid, keys, start, end)
    series = {}
    for k in keys:
        m, values = metrics.METRICS[k], data[k]
        ordered = sorted(values)
        v = [values[d][0] for d in ordered]
        days = (end - start).days + 1
        series[k] = {
            "unit": m.unit,
            "kind": m.kind,
            "bucket_value": {"sum": "total", "last": "last day", "mean": "mean of days"}[m.agg],
            "coverage": {"days_with_value": len(v), "days": days},
            "first_value_day": ordered[0] if ordered else None,
            "last_value_day": ordered[-1] if ordered else None,
            "sources": metrics.sources(values),
            "mean_per_day": rounded(mean(v), m.digits + 1),
            "min": rounded(min(v), m.digits) if v else None,
            "max": rounded(max(v), m.digits) if v else None,
            "trend": metrics.trend(
                [(date.fromisoformat(d).toordinal(), values[d][0]) for d in ordered]
            ),  # fmt: skip
            "rows": metrics.buckets(m, values, start, end, bucket),
        }
    return {
        "person_id": pid,
        "period": span(start, end),
        "bucket": bucket,
        **({"note": note} if note else {}),
        "day_rule": DAY_RULE,
        "row_columns": ["bucket_start", "value", "days_with_value", "days_in_bucket"],
        "metrics": series,
        "unavailable": missing,
    }


CONTEXT_DEFAULT = ["steps", "resting_hr", "stress", "training_load", "activities",
                   "training_time_h", "sleep_h", "sleep_score", "hrv"]  # fmt: skip


@tool(
    "get_daily_context",
    "One row per day with the chosen metrics and the ids of that day's activities, plus group "
    "statistics (training vs rest days, weekdays, or days above / below a threshold).",
    {
        "person_id": PERSON,
        **PERIOD,
        "metrics": METRIC_LIST,
        "group_by": choice(("none", "training_vs_rest", "weekday", "threshold")),
        "split_metric": text("For group_by=threshold: the metric that splits the days."),
        "split_value": number("Days with split_metric >= this are one group."),
        "limit": integer("Rows per page (default 62).", 1, 366),
        "cursor": CURSOR,
    },
)
def get_daily_context(ctx: Ctx, args: dict) -> dict:
    from .common import cursor, offset_of

    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "8w")
    keys, missing = metrics.split(args.get("metrics") or metrics.shared(ctx, pid, CONTEXT_DEFAULT))
    group_by = args.get("group_by") or "none"
    active = ctx.has(pid, "activities")
    if group_by == "training_vs_rest":
        ctx.need(pid, "activities")
    split_metric = args.get("split_metric")
    if group_by == "threshold":
        if split_metric not in metrics.METRICS or args.get("split_value") is None:
            raise ToolError("group_by=threshold needs split_metric and split_value")
    extra = [split_metric] if group_by == "threshold" else ["activities"] if active else []
    data = metrics.load(ctx, pid, list(dict.fromkeys([*keys, *extra])), start, end)
    ids: dict[str, list] = {}
    for r in (
        ctx.conn.execute(
            f"SELECT {DAY} AS day, id FROM activities WHERE person_id = ?"
            f" AND {DAY} BETWEEN ? AND ? ORDER BY start_time_utc",
            (pid, start.isoformat(), end.isoformat()),
        )
        if active
        else ()
    ):
        ids.setdefault(r["day"], []).append(r["id"])
    days = list(days_of(start, min(end, ctx.today)))
    at = offset_of(args)
    limit = args.get("limit") or 62
    rows = []
    for d in days[at : at + limit]:
        row = [d, date.fromisoformat(d).strftime("%a")]
        for k in keys:
            v = data[k].get(d)
            row.append(rounded(v[0], metrics.METRICS[k].digits) if v else None)
        if active:
            row.append(ids.get(d, []))
        rows.append(row)
    groups = None
    if group_by != "none":
        members: dict[str, list] = {}
        for d in days:
            if group_by == "weekday":
                name = date.fromisoformat(d).strftime("%a")
            elif group_by == "training_vs_rest":
                name = "training" if ids.get(d) else "rest"
            else:
                v = data[split_metric].get(d)
                if v is None:
                    name = "split_metric_missing"
                else:
                    name = "at_or_above" if v[0] >= args["split_value"] else "below"
            members.setdefault(name, []).append(d)
        groups = {}
        for name, found in members.items():
            stats = {}
            for k in keys:
                v = [data[k][d][0] for d in found if d in data[k]]
                stats[k] = {
                    "mean": rounded(mean(v), 2),
                    "median": rounded(median(v), 2),
                    "days_with_value": len(v),
                }
            groups[name] = {"days": len(found), "metrics": stats}
    return {
        "person_id": pid,
        "period": span(start, end),
        "day_rule": DAY_RULE,
        "units": metrics.units(keys),
        "unavailable": missing,
        **({"groups_over_whole_period": groups} if groups else {}),
        "columns": ["day", "weekday", *keys, *(["activity_ids"] if active else [])],
        "rows": rows,
        "total_days": len(days),
        "next_cursor": cursor(at + limit, len(days)),
    }


@tool(
    "get_data_coverage",
    "What is measured and what is missing: days with a value and gaps per metric, recorded "
    "zeros, sources and when they changed, recording devices and the last import.",
    {"person_id": PERSON, **PERIOD, "metrics": METRIC_LIST},
)
def get_data_coverage(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "all")
    end = min(end, ctx.today)
    asked = args.get("metrics") or [
        "steps", "stress", "resting_hr", "body_battery_max", "respiration", "spo2",
        "weight_kg", "vo2max_run", "vo2max_ride", "training_load", "sleep_h", "sleep_score",
        "hrv",
    ]  # fmt: skip
    if not args.get("metrics"):
        asked = metrics.shared(ctx, pid, asked)
    keys, missing = metrics.split(asked)
    data = metrics.load(ctx, pid, keys, start, end)
    days = max(0, (end - start).days + 1)
    out = {}
    for k in keys:
        values = data[k]
        ordered = sorted(values)
        zero = sum(1 for v in values.values() if v[0] == 0 and v[1] != "no activity recorded")
        out[k] = {
            "days_with_value": len(values),
            "days": days,
            "share": rounded(len(values) / days, 3) if days else None,
            "first": ordered[0] if ordered else None,
            "last": ordered[-1] if ordered else None,
            "recorded_zero_days": zero,
            "sources": metrics.sources(values),
            "longest_gaps": metrics.gaps(values, start, end),
        }
    c = ctx.conn
    a, b = start.isoformat(), end.isoformat()
    recorders = [
        {"device": r[0], "activities": r[1], "first": r[2], "last": r[3]}
        for r in c.execute(
            f"""SELECT COALESCE(device, 'unknown'), COUNT(*), MIN({DAY}), MAX({DAY})
                FROM activities WHERE person_id = ? AND {DAY} BETWEEN ? AND ?
                GROUP BY 1 ORDER BY 3""",
            (pid, a, b),
        )
    ]
    watches = [
        {"device": r[0], "serial": r[1], "days": r[2], "first": r[3], "last": r[4]}
        for r in c.execute(
            """SELECT COALESCE(d.product, 'unknown'), f.device_serial, COUNT(DISTINCT p.day),
                      MIN(p.day), MAX(p.day)
               FROM daily_parts p JOIN files f ON f.id = p.file_id
               LEFT JOIN devices d ON d.serial = f.device_serial
               WHERE f.person_id = ? AND p.day BETWEEN ? AND ?
               GROUP BY f.device_serial ORDER BY 4""",
            (pid, a, b),
        )
    ]
    last = {
        "file_import": c.execute(
            "SELECT MAX(imported_at) FROM files WHERE person_id = ?", (pid,)
        ).fetchone()[0],
        "garmin_daily_summary": c.execute(
            "SELECT MAX(fetched_at) FROM garmin_days WHERE person_id = ?", (pid,)
        ).fetchone()[0],
        "garmin_sleep_change": c.execute(
            "SELECT MAX(fetched_at) FROM garmin_sleep WHERE person_id = ?", (pid,)
        ).fetchone()[0],
        "garmin_sleep_sign_in": c.execute(
            "SELECT MAX(fetched_at) FROM garmin_web_data WHERE person_id = ? AND kind = 'sleep'",
            (pid,),
        ).fetchone()[0],
        "garmin_weigh_in": c.execute(
            "SELECT MAX(fetched_at) FROM garmin_weights WHERE person_id = ?", (pid,)
        ).fetchone()[0],
    }
    skipped = {
        r[0]: r[1]
        for r in c.execute(
            f"""SELECT fit_type, COUNT(*) FROM files WHERE person_id = ? AND status = 'skipped'
                AND fit_type IN ({marks(_WELLNESS)}) GROUP BY fit_type""",
            (pid, *_WELLNESS),
        )
    }
    # what belongs to a data group not shared is left out
    if not ctx.has(pid, "activities"):
        recorders = []
        del last["file_import"]
    if not ctx.has(pid, "fitness"):
        watches = []
        del last["garmin_daily_summary"], last["garmin_weigh_in"]
    if not ctx.has(pid, "sleep"):
        del last["garmin_sleep_change"], last["garmin_sleep_sign_in"]
    skipped = {k: v for k, v in skipped.items() if ctx.has(pid, file_group(k))}
    return {
        "person_id": pid,
        "period": span(start, end),
        "history_starts": first_day(ctx, pid).isoformat(),
        "day_rule": DAY_RULE,
        "zero_rule": (
            "A day without a value is a missing measurement, not zero. Training totals are the "
            "exception: a day without an activity counts as 0 from the first activity on "
            "(source 'no activity recorded')."
        ),
        "metrics": out,
        "unavailable": missing,
        "files_kept_but_not_read": skipped,
        "activity_devices": recorders,
        "monitoring_devices": watches,
        "last_import": last,
    }


_WELLNESS = ("sleep", "hrv", "health_snapshot", "skin_temperature", "respiration")
