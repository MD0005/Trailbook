"""What every tool shares: the registry, argument checks, access to people and activities,
periods, filters and small helpers."""

from __future__ import annotations

import base64
import json
import re
import sqlite3
import statistics
from calendar import monthrange
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

from .. import analysis, equipment, gear, importer, sports, workout

DAY = analysis.LOCAL_DAY_SQL
DAY_RULE = (
    "Days are local days: an activity belongs to the day it started in its own time zone; "
    "Garmin Connect daily values to Garmin's calendar day; watch monitoring to the watch's "
    "local day; weigh-ins to their UTC day; a night (sleep, HRV, Body Battery at wake-up) to "
    "the day of waking up."
)


class ToolError(Exception):
    """A problem the assistant can act on (bad argument, nothing found, no access)."""


@dataclass
class Ctx:
    conn: sqlite3.Connection  # read-only
    grants: dict[str, list[str]]  # person id -> the data groups shared (access.GROUPS)
    data_dir: Path
    secret: str  # signs download links
    base_url: str  # of this server as the client reached it
    today: date = field(default_factory=date.today)
    cache: dict = field(default_factory=dict)
    group: str | tuple | None = None  # the data group(s) of the tool running; None: it checks
    db_path: Path | None = None  # of the database: the health tools write through it

    @property
    def allowed(self) -> list[str]:
        """The people the running tool may be asked about."""
        return [p for p, g in self.grants.items() if self.group is None or self.has(p, self.group)]

    def has(self, pid: str, group: str | tuple) -> bool:
        """Whether the person shares the group (any of them, for a tuple)."""
        groups = (group,) if isinstance(group, str) else group
        return any(g in self.grants.get(pid, ()) for g in groups)

    def need(self, pid: str, group: str) -> None:
        if not self.has(pid, group):
            raise ToolError(not_shared(pid, group))

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def root(self) -> Path | None:
        row = self.conn.execute("SELECT value FROM settings WHERE key = 'root'").fetchone()
        return Path(row[0]) if row and row[0] else None


# ---- registry ------------------------------------------------------------------------------

TOOLS: dict[str, dict] = {}
CONTENT = "_content"  # a result's key for content blocks sent beside its JSON (a file)


def not_shared(pid: str, group: str | tuple) -> str:
    name = group if isinstance(group, str) else group[0]
    return f"'{pid}' does not share {name.replace('_', ' ')} data (Trailbook > Settings > MCP)"


def tool(
    name: str,
    description: str,
    properties: dict,
    required: tuple[str, ...] = (),
    group: str | tuple | None = None,
):
    """`group`: the data group the whole tool belongs to; without one the tool checks what it
    reads itself."""
    schema = {"type": "object", "properties": properties, "additionalProperties": False}
    if required:
        schema["required"] = list(required)

    def register(fn: Callable[[Ctx, dict], dict]):
        TOOLS[name] = {
            "name": name, "description": description, "schema": schema, "run": fn,
            "group": group,
        }  # fmt: skip
        return fn

    return register


def text(description: str = "") -> dict:
    return {"type": "string", **({"description": description} if description else {})}


def integer(description: str = "", lo: int | None = None, hi: int | None = None) -> dict:
    out: dict = {"type": "integer"}
    if description:
        out["description"] = description
    if lo is not None:
        out["minimum"] = lo
    if hi is not None:
        out["maximum"] = hi
    return out


def number(description: str = "") -> dict:
    return {"type": "number", **({"description": description} if description else {})}


def boolean(description: str = "") -> dict:
    return {"type": "boolean", **({"description": description} if description else {})}


def choice(values, description: str = "") -> dict:
    out: dict = {"type": "string", "enum": list(values)}
    if description:
        out["description"] = description
    return out


def listing(items: dict, description: str = "") -> dict:
    out: dict = {"type": "array", "items": items}
    if description:
        out["description"] = description
    return out


def obj(properties: dict, description: str = "", required: tuple[str, ...] = ()) -> dict:
    out: dict = {"type": "object", "properties": properties, "additionalProperties": False}
    if description:
        out["description"] = description
    if required:
        out["required"] = list(required)
    return out


_TYPES = {
    "string": str,
    "integer": int,
    "number": (int, float),
    "boolean": bool,
    "array": list,
    "object": dict,
}


def check(schema: dict, value, where: str = "arguments") -> None:
    """The part of JSON Schema the tools use; raises ToolError naming the argument."""
    kind = schema.get("type")
    if kind and (
        not isinstance(value, _TYPES[kind])
        or (isinstance(value, bool) and kind in ("integer", "number"))
    ):
        raise ToolError(f"{where}: {kind} expected")
    if "enum" in schema and value not in schema["enum"]:
        raise ToolError(f"{where}: one of {', '.join(map(str, schema['enum']))}")
    if "minimum" in schema and value < schema["minimum"]:
        raise ToolError(f"{where}: at least {schema['minimum']}")
    if "maximum" in schema and value > schema["maximum"]:
        raise ToolError(f"{where}: at most {schema['maximum']}")
    if kind == "array":
        for i, item in enumerate(value):
            check(schema.get("items", {}), item, f"{where}[{i}]")
    if kind == "object":
        properties = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                raise ToolError(f"{where}: '{key}' is required")
        for key, item in value.items():
            if key not in properties:
                if schema.get("additionalProperties") is False:
                    raise ToolError(f"{where}: unknown argument '{key}'")
                continue
            check(properties[key], item, key if where == "arguments" else f"{where}.{key}")


# ---- people and activities -----------------------------------------------------------------

PERSON = text("Person id from list_people; may be left out when only one person is shared.")


def person(ctx: Ctx, args: dict, key: str = "person_id") -> sqlite3.Row:
    pid = args.get(key)
    if not pid:
        if len(ctx.allowed) != 1:
            raise ToolError(f"{key} is required, one of: {', '.join(ctx.allowed) or '(none)'}")
        pid = ctx.allowed[0]
    return person_row(ctx, pid)


def person_row(ctx: Ctx, pid: str) -> sqlite3.Row:
    row = (
        ctx.conn.execute("SELECT * FROM persons WHERE id = ?", (pid,)).fetchone()
        if pid in ctx.allowed
        else None
    )
    if row is None:
        if ctx.group and pid in ctx.grants:
            raise ToolError(not_shared(pid, ctx.group))
        raise ToolError(f"unknown person '{pid}' (shared: {', '.join(ctx.allowed) or 'nobody'})")
    return row


def activity(ctx: Ctx, activity_id: int) -> sqlite3.Row:
    row = ctx.conn.execute("SELECT * FROM activities WHERE id = ?", (activity_id,)).fetchone()
    if row is None or not ctx.has(row["person_id"], "activities"):
        raise ToolError(f"activity {activity_id} not found")
    return row


# ---- periods -------------------------------------------------------------------------------

PERIOD = {
    "from": text("First day, YYYY-MM-DD."),
    "to": text("Last day, YYYY-MM-DD (default today)."),
    "last": text("Instead of from: a span ending today, like 30d, 8w, 6m, 3y, or 'all'."),
}


def day(value: str, name: str) -> date:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ToolError(f"{name}: a date YYYY-MM-DD expected") from exc


def months_back(d: date, months: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 - months, 12)
    return date(y, m + 1, min(d.day, monthrange(y, m + 1)[1]))


def first_day(ctx: Ctx, pid: str) -> date:
    """The first day the person has any data of."""
    key = ("first", pid)
    if key not in ctx.cache:
        found = ctx.conn.execute(
            f"""SELECT MIN(d) FROM (
                SELECT MIN({DAY}) d FROM activities WHERE person_id = :p
                UNION ALL SELECT MIN(day) FROM garmin_days WHERE person_id = :p
                UNION ALL SELECT MIN(day) FROM garmin_sleep WHERE person_id = :p
                UNION ALL SELECT MIN(day) FROM garmin_web_data
                    WHERE person_id = :p AND kind = 'sleep'
                UNION ALL SELECT MIN(w.day) FROM fit_wellness w JOIN files f ON f.id = w.file_id
                    WHERE f.person_id = :p AND w.kind IN ('sleep', 'hrv', 'hr', 'rhr')
                UNION ALL SELECT MIN(substr(ts, 1, 10)) FROM garmin_weights WHERE person_id = :p
                UNION ALL SELECT MIN(q.day) FROM daily_parts q JOIN files f ON f.id = q.file_id
                    WHERE f.person_id = :p
                UNION ALL SELECT MIN(substr(b.ts, 1, 10)) FROM body_parts b
                    JOIN files f ON f.id = b.file_id WHERE f.person_id = :p)""",
            {"p": pid},
        ).fetchone()[0]
        ctx.cache[key] = date.fromisoformat(found) if found else ctx.today
    return ctx.cache[key]


def period(ctx: Ctx, pid: str, args: dict, default: str = "12w") -> tuple[date, date]:
    """(first day, last day) asked for by from / to / last."""
    end = day(args["to"], "to") if args.get("to") else ctx.today
    if args.get("from"):
        start = day(args["from"], "from")
    else:
        last = args.get("last") or ("all" if args.get("to") else default)
        if last == "all":
            start = min(first_day(ctx, pid), end)
        else:
            m = re.fullmatch(r"(\d{1,4})([dwmy])", last)
            if not m or not int(m[1]):
                raise ToolError("last: like 30d, 8w, 6m, 3y or all")
            n, unit = int(m[1]), m[2]
            if unit in "dw":
                start = end - timedelta(days=n * (7 if unit == "w" else 1) - 1)
            else:
                start = months_back(end, n * (12 if unit == "y" else 1)) + timedelta(days=1)
    if start > end:
        raise ToolError("the period starts after it ends")
    return start, end


def span(start: date, end: date) -> dict:
    return {"from": start.isoformat(), "to": end.isoformat(), "days": (end - start).days + 1}


def days_of(start: date, end: date):
    d = start
    while d <= end:
        yield d.isoformat()
        d += timedelta(days=1)


BUCKETS = ("day", "week", "month", "year")


def bucket_of(iso: str, bucket: str) -> str:
    """The bucket a day belongs to: the day, the week's Monday, YYYY-MM or YYYY."""
    if bucket == "week":
        d = date.fromisoformat(iso)
        return (d - timedelta(days=d.weekday())).isoformat()
    return iso if bucket == "day" else iso[:7] if bucket == "month" else iso[:4]


# ---- activity filters ----------------------------------------------------------------------

SPORT = listing(
    text(),
    "Sport groups (run, ride, swim, walk, hike, fitness, ...) or types (trail_run, "
    "road_ride, ...). Empty = every sport.",
)
FILTERS = {
    "sport": SPORT,
    "training_type": listing(text(), "Training types: " + ", ".join(workout.KINDS) + "."),
    "name_contains": text("Part of the activity name."),
    "distance_km_min": number(),
    "distance_km_max": number(),
    "duration_min_min": number("Shortest time in minutes (pauses left out)."),
    "duration_min_max": number(),
    "ascent_m_min": number(),
    "ascent_m_max": number(),
    "indoor": boolean(),
    "equipment_id": text("A shoe, bike or device id from get_equipment_usage."),
}


def sport_where(values: list[str]) -> tuple[str, list] | None:
    if not values:
        return None
    unknown = [v for v in values if v not in sports.GROUPS and v not in sports.TYPES]
    if unknown:
        raise ToolError(
            f"unknown sport {', '.join(unknown)}; groups: {', '.join(sports.GROUPS)}, "
            "or a type like trail_run"
        )
    groups = [v for v in values if v in sports.GROUPS]
    types = [v for v in values if v not in sports.GROUPS]
    parts = []
    if groups:
        parts.append(f"category IN ({marks(groups)})")
    if types:
        parts.append(f"activity_type IN ({marks(types)})")
    return "(" + " OR ".join(parts) + ")", groups + types


def marks(values) -> str:
    return ",".join("?" * len(values))


def equipment_ids(ctx: Ctx, pid: str, key: str) -> tuple[dict, list[int]]:
    """({id, name, assignment}, activity ids) of a device or of paired equipment."""
    if key.startswith("sensor."):
        for item, paired in equipment.stored(ctx.conn, pid):
            if item["key"] == key:
                about = {"id": key, "name": item["label"], "assignment": "estimated"}
                return about, sorted(paired)
    else:
        device, ids = gear.activity_ids(ctx.conn, pid, key)
        if device:
            return {"id": key, "name": device["name"], "assignment": "recorded"}, ids
    raise ToolError(
        f"no activities with equipment_id '{key}' (see get_equipment_usage; a scale has only "
        "weigh-ins)"
    )


def where(
    ctx: Ctx,
    pid: str,
    args: dict,
    start: date | None = None,
    end: date | None = None,
    excluded: bool = False,
) -> tuple[str, list]:
    """The SQL condition on `activities` for the shared filters; activities the person excluded
    from statistics are left out unless `excluded`."""
    parts, params = ["person_id = ?"], [pid]
    if not excluded:
        parts.append("NOT excluded")
    if start:
        parts.append(f"{DAY} >= ?")
        params.append(start.isoformat())
    if end:
        parts.append(f"{DAY} <= ?")
        params.append(end.isoformat())
    sport = sport_where(args.get("sport") or [])
    if sport:
        parts.append(sport[0])
        params += sport[1]
    kinds = args.get("training_type") or []
    if kinds:
        parts.append(f"COALESCE(workout_override, workout) IN ({marks(kinds)})")
        params += kinds
    if args.get("name_contains"):
        parts.append("instr(lower(COALESCE(name, '')), lower(?)) > 0")
        params.append(args["name_contains"])
    for key, column, factor in (
        ("distance_km", "distance_m", 1000),
        ("duration_min", "time_s", 60),
        ("ascent_m", "ascent_m", 1),
    ):
        for suffix, op in (("_min", ">="), ("_max", "<=")):
            if args.get(key + suffix) is not None:
                parts.append(f"{column} {op} ?")
                params.append(args[key + suffix] * factor)
    if args.get("indoor") is not None:
        parts.append("indoor = ?")
        params.append(int(args["indoor"]))
    if args.get("equipment_id"):
        _, ids = equipment_ids(ctx, pid, args["equipment_id"])
        parts.append("id IN (SELECT value FROM json_each(?))")
        params.append(json.dumps(ids))
    return " AND ".join(parts), params


# ---- values --------------------------------------------------------------------------------


def rounded(value, digits: int = 1):
    if value is None:
        return None
    out = round(float(value), digits)
    return int(out) if digits == 0 or out.is_integer() else out


def median(values: list) -> float | None:
    known = [v for v in values if v is not None]
    return statistics.median(known) if known else None


def mean(values: list) -> float | None:
    known = [v for v in values if v is not None]
    return sum(known) / len(known) if known else None


def local_start(row) -> str:
    t = datetime.strptime(row["start_time_utc"][:19], "%Y-%m-%dT%H:%M:%S")
    return (t + timedelta(seconds=row["utc_offset_s"] or 0)).strftime("%Y-%m-%dT%H:%M:%S")


ON_FOOT = ("run", "walk", "hike")


def pace_or_speed(category: str, distance_m, time_s) -> dict:
    """Pace (s/km) on foot, speed (km/h) otherwise."""
    if not distance_m or not time_s:
        return {}
    if category in ON_FOOT:
        return {"pace_s_per_km": rounded(time_s / distance_m * 1000, 1)}
    return {"speed_kmh": rounded(distance_m / time_s * 3.6, 2)}


def compact(row: dict) -> dict:
    return {k: v for k, v in row.items() if v is not None}


def brief(a) -> dict:
    """The short record of an activity."""
    return compact(
        {
            "activity_id": a["id"],
            "start": local_start(a),
            "sport": a["category"],
            "type": a["activity_type"],
            "training_type": a["workout_override"] or a["workout"],
            "name": a["name"],
            "distance_km": rounded((a["distance_m"] or 0) / 1000, 2) if a["distance_m"] else None,
            "time_s": rounded(a["time_s"], 0),
            "elapsed_s": rounded(a["elapsed_s"], 0),
            "ascent_m": rounded(a["ascent_m"], 0),
            "avg_hr": a["avg_hr"],
            **pace_or_speed(a["category"], a["distance_m"], a["time_s"]),
            "avg_power_w": a["avg_power"],
            "training_load": rounded(a["load"], 0),
            "indoor": True if a["indoor"] else None,
            "excluded_from_statistics": True if a["excluded"] else None,
        }
    )


# ---- pages ---------------------------------------------------------------------------------

CURSOR = text("From the previous answer's next_cursor, for the next page.")


def offset_of(args: dict) -> int:
    raw = args.get("cursor")
    if not raw:
        return 0
    try:
        return max(0, int(base64.urlsafe_b64decode(raw.encode()).decode()))
    except ValueError as exc:
        raise ToolError("cursor: not from a previous answer") from exc


def cursor(offset: int, total: int) -> str | None:
    return base64.urlsafe_b64encode(str(offset).encode()).decode() if offset < total else None


def file_group(fit_type: str | None) -> str | None:
    """The data group of a stored file by its FIT type; None: not known."""
    if fit_type in ("activity", "course", "workout"):
        return "activities"
    if fit_type in ("sleep", "hrv", "skin_temperature", "health_snapshot"):
        return "sleep"
    if fit_type and (fit_type.startswith("monitoring") or fit_type in ("weight", "metrics")):
        return "fitness"
    return None


def may_read_file(ctx: Ctx, pid: str, fit_type: str | None, linked: bool) -> bool:
    """Whether a file may be given out; `linked`: it belongs to an activity. A file of an
    unknown kind may hold anything kept in files, so it takes all those groups."""
    group = file_group(fit_type) or ("activities" if linked and not fit_type else None)
    return all(ctx.has(pid, g) for g in ([group] if group else ("activities", "sleep", "fitness")))


def safe_name(rel: str) -> str:
    """A file's name without its folders (server paths are never given out)."""
    return rel.removeprefix(importer.UPLOADS_PREFIX).replace("\\", "/").rsplit("/", 1)[-1]
