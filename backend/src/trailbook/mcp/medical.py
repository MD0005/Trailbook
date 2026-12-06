"""The medical log (Health) for an assistant: reading, and writing in two steps.

Writing never happens at the first call: it returns a readable preview and a short-lived token
bound to the exact request; the assistant shows the preview to the person, and only after their
OK repeats the call with the token. Nothing is ever deleted; an update replaces values and adds
what is missing. Files for an entry come through a signed upload link (web.py)."""

from __future__ import annotations

import hashlib
import json
from contextlib import closing

from .. import health
from . import access
from .common import (
    PERSON,
    Ctx,
    ToolError,
    day,
    integer,
    listing,
    person,
    text,
    tool,
)

SOURCE = "mcp"
CONFIRM_TTL_S = 15 * 60
MAX_ENTRIES = 50
READ = ("health", "health_write")  # a person who may write may look up the catalog too

ENTRY_HELP = (
    "An entry of the Trailbook health JSON (schema_version 1): type visit | test | vaccination | "
    "illness; date YYYY-MM-DD; title; optional end_date (illness), planned, kind (tests) or area "
    "(visits) as catalog codes, doctor, place, place_address, reason, findings, recommendations, "
    "notes, summary; test: results [{name, code?, printed?, value, unit, ref_low, ref_high, "
    "ref_text, flag, comment}] or exam {modality, region, side, findings}; visit: dental "
    "[{tooth (FDI), surfaces (letters MDOBL), code, material, note, baseline}]; vaccination: "
    "vaccine, disease, dose, batch, next_due; episode {title, date} to pin it to an illness. "
    "Call get_health_catalog for the codes."
)
PREVIEW_RULE = (
    "Nothing is stored yet. Show the person the preview in the chat (what is added, or what "
    "changes from what to what) and wait for their OK. Only then call this tool again with the "
    "same arguments and confirm set to the token."
)

ENTRY = {"type": "object", "description": ENTRY_HELP}


# ---- helpers ---------------------------------------------------------------------------------


def _digest(*parts) -> str:
    return hashlib.sha256(
        json.dumps(parts, sort_keys=True, ensure_ascii=False, default=str).encode()
    ).hexdigest()[:32]


def _token(ctx: Ctx, op: str, pid: str, *payload) -> str:
    return access.ticket(ctx.secret, {"op": op, "p": pid, "h": _digest(*payload)}, CONFIRM_TTL_S)


def _check_token(ctx: Ctx, given: str, op: str, pid: str, *payload) -> None:
    what = access.open_ticket(ctx.secret, given)
    if (
        not what
        or what.get("op") != op
        or what.get("p") != pid
        or what.get("h") != _digest(*payload)
    ):
        raise ToolError(
            "confirm does not match this request, or it has expired: call again without confirm "
            "to get a new preview, show it to the person and wait for their OK"
        )


def _upload_url(ctx: Ctx, pid: str, entry_id: int) -> str:
    what = {"op": "health_upload", "p": pid, "e": entry_id}
    return f"{ctx.base_url}/mcp/upload/{access.ticket(ctx.secret, what)}"


def _writer(ctx: Ctx):
    if ctx.db_path is None:
        raise ToolError("writing is not available here")
    return access.health_writer(ctx.db_path)


def _problem(exc: health.HealthError) -> ToolError:
    return ToolError(str(exc))


def _limits(r: dict) -> str:
    lo, hi = r.get("ref_low"), r.get("ref_high")
    if lo is not None and hi is not None:
        return f" (ref {lo}–{hi})"
    if lo is not None:
        return f" (ref ≥ {lo})"
    if hi is not None:
        return f" (ref ≤ {hi})"
    return f" (ref {r['ref_text']})" if r.get("ref_text") else ""


def _result_line(r: dict) -> str:
    name = r.get("name") or r.get("code")
    code = f" [{r['code']}]" if r.get("code") and r.get("name") else ""
    flag = f" {r['flag']}" if r.get("flag") and r["flag"] != "normal" else ""
    unit = f" {r['unit']}" if r.get("unit") else ""
    return f"{name}{code}: {r['value']}{unit}{_limits(r)}{flag}"


def _dental_line(d: dict) -> str:
    where = f"tooth {d['tooth']}" + (f" {d['surfaces']}" if d.get("surfaces") else "")
    extra = ", ".join(x for x in (d.get("material"), d.get("note")) if x)
    return (
        f"{where}: {d['code']}"
        + (f" ({extra})" if extra else "")
        + (" [baseline]" if d.get("baseline") else "")
    )


def _short(v, n: int = 300):
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v if not isinstance(v, str) or len(v) <= n else v[: n - 1] + "…"


FIELDS = (
    "date", "end_date", "planned", "title", "kind", "area", "doctor", "place", "place_address",
    "reason", "findings", "recommendations", "notes", "summary", "vaccine", "disease", "dose",
    "batch", "next_due",
)  # fmt: skip


def _entry_lines(e: dict) -> list[str]:
    """What an entry holds, one readable line each."""
    head = f"{e['type']} {e['date']}" + (f" – {e['end_date']}" if e["end_date"] else "")
    head += f": {e['title']}" + (" (planned)" if e["planned"] else "")
    lines = [head]
    for key in FIELDS[4:]:
        if key in ("title",) or e.get(key) in (None, ""):
            continue
        lines.append(f"  {key}: {_short(e[key])}")
    if e.get("episode"):
        lines.append(f"  pinned to illness: {e['episode']['title']}")
    x = e.get("exam")
    if x:
        lines.append(
            "  exam: " + ", ".join(str(v) for v in (x["modality"], x["region"], x["side"]) if v)
        )
        if x.get("findings"):
            lines.append(f"  findings: {_short(x['findings'])}")
    lines += [f"  result {_result_line(r)}" for r in e["results"]]
    lines += [f"  dental {_dental_line(d)}" for d in e["dental"]]
    return lines


# ---- reading ---------------------------------------------------------------------------------


@tool(
    "get_health_catalog",
    "The vocabulary of the medical log: entry types, test kinds, visit areas (doctors), "
    "measured parameters with their canonical units and aliases, dental codes with meanings. "
    "Use these codes when writing entries.",
    {},
    group=READ,
)
def get_health_catalog(ctx: Ctx, args: dict) -> dict:
    cat = health.catalog(ctx.conn)
    # what only other people's entries brought (new parameters, modalities) stays with them
    people = ctx.allowed
    marks = ",".join("?" * len(people))
    own = {
        r[0]
        for r in ctx.conn.execute(
            "SELECT DISTINCT r.code FROM health_results r JOIN health_entries e"
            f" ON e.id = r.entry_id WHERE e.person_id IN ({marks})",
            people,
        )
    }
    cat["params"] = [p for p in cat["params"] if p["status"] != "proposed" or p["code"] in own]
    cat["modalities"] = [
        r[0]
        for r in ctx.conn.execute(
            "SELECT DISTINCT modality FROM health_entries WHERE modality IS NOT NULL"
            f" AND person_id IN ({marks}) ORDER BY 1",
            people,
        )
    ]
    out = {
        "types": list(health.TYPES),
        "kinds": [{"code": k["code"], "name": k["name"]} for k in cat["kinds"]],
        "areas": [{"code": a["code"], "name": a["name"]} for a in cat["areas"]],
        "parameters": [
            {
                "code": p["code"], "name": p["name"], "kind": p["kind"], "area": p["area"],
                "unit": p["unit"], "value_type": p["value_type"], "status": p["status"],
                "aliases": p["aliases"],
                "other_units": [u["unit"] for u in p["units"]],
            }
            for p in cat["params"]
        ],
        "dental_codes": [
            {"code": d["code"], "name": d["name"], "description": d["description"]}
            for d in cat["dental_codes"]
        ],
        "modalities": cat["modalities"],
    }  # fmt: skip
    if any(ctx.has(p, "health_write") for p in ctx.grants):
        out["entry_format"] = {"schema_version": health.SCHEMA_VERSION, "help": ENTRY_HELP}
        out["example"] = health.EXAMPLE
    return out


def _entry_out(e: dict) -> dict:
    results = []
    for r in e["results"]:
        results.append(
            {
                "name": r["param_name"] or r["std_name"] or r["raw_name"],
                "code": r["code"],
                "value": r["value_num"] if r["value_num"] is not None else r["value_text"],
                "unit": r["unit"],
                "value_canonical": r["value_canon"],
                "canonical_unit": r["canon_unit"] if r["value_canon"] is not None else None,
                "ref_low": r["ref_low"],
                "ref_high": r["ref_high"],
                "ref_text": r["ref_text"],
                "flag": r["flag"],
                "comment": r["comment"],
            }
        )
    dental = [
        {
            "tooth": d["tooth"], "surfaces": d["surfaces"] or None, "code": d["code"],
            "meaning": d["code_name"], "material": d["material"], "note": d["note"],
            "baseline": True if d["baseline"] else None,
        }
        for d in e["dental"]
    ]  # fmt: skip
    keep = ("id", "type", "date", "end_date", "planned", "title", "kind", "area", "doctor",
            "place", "place_address", "reason", "findings", "recommendations", "notes",
            "summary", "modality", "region", "side", "vaccine", "disease", "dose", "batch",
            "next_due", "episode_id", "episode_title")  # fmt: skip
    out = {k: e[k] for k in keep if e.get(k) not in (None, "", False)}
    out["review"] = e["review"] or None
    out["results"] = [{k: v for k, v in r.items() if v is not None} for r in results]
    out["dental"] = [{k: v for k, v in d.items() if v is not None} for d in dental]
    out["files"] = [{"name": f["name"], "mime": f["mime"], "size": f["size"]} for f in e["files"]]
    out["pinned"] = e["pinned"]
    return {k: v for k, v in out.items() if v not in (None, [])}


@tool(
    "get_health_entries",
    "A person's medical log: visits, tests (results with units and reference ranges), "
    "vaccinations, illnesses, dental records. Filter by period, type, kind or area; or give "
    "`parameter` (a code from get_health_catalog) for one measurement over time, in its "
    "canonical unit with the reference range of each reading. Entries are newest first.",
    {
        "person_id": PERSON,
        "from": text("First day, YYYY-MM-DD."),
        "to": text("Last day, YYYY-MM-DD."),
        "types": listing(text(), "visit, test, vaccination, illness."),
        "kinds": listing(text(), "Test kinds (blood, urine, ...)."),
        "area": text("Visit area (dentist, ...)."),
        "entry_id": integer("One entry by id."),
        "parameter": text("A parameter code: its readings over time instead of entries."),
        "limit": integer("Entries per answer (default 30).", 1, 100),
    },
    group="health",
)
def get_health_entries(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    if args.get("parameter"):
        try:
            found = health.series(ctx.conn, pid, args["parameter"])
        except health.HealthError as exc:
            raise _problem(exc) from exc
        p = found["param"]
        return {
            "person_id": pid,
            "parameter": {k: p[k] for k in ("code", "name", "unit", "value_type")},
            "points": [{k: v for k, v in pt.items() if v is not None} for pt in found["points"]],
        }
    for key in ("from", "to"):
        if args.get(key):
            day(args[key], key)
    rows = health.entries(
        ctx.conn,
        pid,
        types=args.get("types") or None,
        kinds=args.get("kinds") or None,
        since=args.get("from"),
        until=args.get("to"),
        entry_id=args.get("entry_id"),
    )
    if args.get("area"):
        rows = [r for r in rows if r["area"] == args["area"]]
    limit = args.get("limit") or 30
    return {
        "person_id": pid,
        "total": len(rows),
        "entries": [_entry_out(r) for r in rows[:limit]],
        "more": len(rows) > limit or None,
    }


# ---- writing: add ----------------------------------------------------------------------------


def _doc(entries: list) -> dict:
    return {"schema_version": health.SCHEMA_VERSION, "entries": entries}


@tool(
    "add_health_entries",
    "Add entries to a person's medical log, in two steps. First call WITHOUT confirm: nothing is "
    "stored; you get a preview and a token. Show the preview to the person in the chat and wait "
    "for their OK; then call again with the same entries and confirm = the token. Entries "
    "already stored are skipped; nothing is deleted. After it is stored you get an upload link "
    "for each entry: give it to the person to attach the original file (PDF, photo). " + ENTRY_HELP,
    {
        "person_id": PERSON,
        "entries": listing(ENTRY, f"1 to {MAX_ENTRIES} entries."),
        "confirm": text("The token of the preview the person approved."),
    },
    required=("entries",),
    group="health_write",
)
def add_health_entries(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    entries = args["entries"]
    if not 1 <= len(entries) <= MAX_ENTRIES:
        raise ToolError(f"entries: 1 to {MAX_ENTRIES} at once")
    try:
        items = health.preview(ctx.conn, pid, _doc(entries))["items"]
    except health.HealthError as exc:
        raise _problem(exc) from exc
    storable = [it for it in items if it["status"] in ("new", "review")]
    if not args.get("confirm"):
        lines, skipped = [], []
        for it in items:
            if it["status"] == "invalid":
                skipped.append({"index": it["index"], "problems": it["errors"]})
                continue
            if it["status"] == "duplicate":
                skipped.append({"index": it["index"], "problems": ["already stored"]})
                continue
            lines += _entry_lines(it["entry"])
            lines += [f"  note: {n}" for n in it["notes"]]
        out: dict = {
            "stored": False,
            "person_id": pid,
            "will_add": len(storable),
            "preview": lines,
            "not_added": skipped or None,
            "next_step": PREVIEW_RULE if storable else "Nothing to add: fix the problems.",
        }
        if storable:
            out["confirm"] = _token(ctx, "health_add", pid, entries)
        return {k: v for k, v in out.items() if v is not None}
    _check_token(ctx, args["confirm"], "health_add", pid, entries)
    with closing(_writer(ctx)) as w:
        try:
            done = health.import_doc(w, pid, _doc(entries), source=SOURCE)
        except health.HealthError as exc:
            raise _problem(exc) from exc
        made = []
        for d in done:
            row = w.execute("SELECT type, date, title FROM health_entries WHERE id = ?", (d["id"],))
            r = row.fetchone()
            made.append(
                {
                    "entry_id": d["id"], "type": r["type"], "date": r["date"],
                    "title": r["title"], "upload_link": _upload_url(ctx, pid, d["id"]),
                }
            )  # fmt: skip
    return {
        "stored": True,
        "person_id": pid,
        "added": made,
        "next_step": (
            "Tell the person what was added. For each entry give the upload link (valid about "
            "30 minutes): they open it and drop the original file (PDF or photo) there."
        ),
    }


# ---- writing: update -------------------------------------------------------------------------

EMPTY = (None, "")


def _raw_of(row: dict) -> dict:
    """The JSON form of a stored entry (what the edit form of the app works on)."""
    raw: dict = {
        k: row[k]
        for k in (
            "type",
            "date",
            "end_date",
            "title",
            "kind",
            "area",
            "doctor",
            "place",
            "place_address",
            "reason",
            "findings",
            "recommendations",
            "notes",
            "summary",
            "vaccine",
            "disease",
            "dose",
            "batch",
            "next_due",
        )  # fmt: skip
        if row.get(k) not in EMPTY
    }
    raw["planned"] = bool(row["planned"])
    if row.get("episode_id"):
        raw["episode_id"] = row["episode_id"]
    if row.get("modality") or row.get("region") or row.get("side"):
        raw["exam"] = {
            "modality": row.get("modality"), "region": row.get("region"),
            "side": row.get("side"), "findings": raw.pop("findings", None),
        }  # fmt: skip
    raw["results"] = []
    for r in row["results"]:
        res = {
            "name": r["std_name"] or r["raw_name"],
            "printed": r["raw_name"] if r["std_name"] else None,
            "code": r["code"],
            "value": r["value_num"] if r["value_num"] is not None else r["value_text"],
            "unit": r["unit"],
            "ref_low": r["ref_low"], "ref_high": r["ref_high"], "ref_text": r["ref_text"],
            "flag": r["flag"], "comment": r["comment"],
        }  # fmt: skip
        raw["results"].append({k: v for k, v in res.items() if v is not None})
    raw["dental"] = [
        {
            k: v
            for k, v in {
                "tooth": d["tooth"],
                "surfaces": d["surfaces"] or None,
                "code": d["code"],
                "material": d["material"],
                "note": d["note"],
                "baseline": True if d["baseline"] else None,
            }.items()  # fmt: skip
            if v is not None
        }
        for d in row["dental"]
    ]
    return raw


def _result_key(c, r: dict) -> str:
    return (
        r.get("code")
        or health.alias_code(c, r.get("name"))
        or health.alias_code(c, r.get("printed"))
        or health.fold(r.get("name") or r.get("printed") or "")
    )


def _merge(c, raw: dict, changes: dict, append: str | None) -> dict:
    """The entry with the changes laid over it: a given value replaces, an empty one changes
    nothing, results and dental records are matched and the unmatched ones are added; nothing
    is removed."""
    out = json.loads(json.dumps(raw))
    for key, value in changes.items():
        if key in ("results", "dental", "exam", "episode", "files"):
            continue
        if value in EMPTY:
            continue
        out[key] = value
    if isinstance(changes.get("exam"), dict):
        out["exam"] = {
            **(out.get("exam") or {}),
            **{k: v for k, v in changes["exam"].items() if v not in EMPTY},
        }
    if isinstance(changes.get("episode"), dict) and changes["episode"].get("title"):
        out["episode"] = changes["episode"]
        out.pop("episode_id", None)
    if append and append.strip():
        out["notes"] = f"{out['notes']}\n{append.strip()}" if out.get("notes") else append.strip()
    given = changes.get("results") or []
    index = {_result_key(c, r): i for i, r in enumerate(out["results"])}
    for item in given:
        if not isinstance(item, dict):
            raise ToolError("results: objects expected")
        key = _result_key(c, item)
        if key and key in index:
            old = out["results"][index[key]]
            for k, v in item.items():
                if v not in EMPTY:
                    old[k] = v
            if "flag" not in item and any(k in item for k in ("value", "ref_low", "ref_high")):
                old.pop("flag", None)  # computed again from the new value and range
                flag = health._flag(
                    old.get("ref_low"), old.get("ref_high"), health._number(old.get("value")), None
                )
                if flag:
                    old["flag"] = flag
        else:
            out["results"].append(item)
            index[key] = len(out["results"]) - 1
    dindex = {(d.get("tooth"), d.get("code")): i for i, d in enumerate(out["dental"])}
    for item in changes.get("dental") or []:
        if not isinstance(item, dict):
            raise ToolError("dental: objects expected")
        key = (item.get("tooth"), item.get("code"))
        if key in dindex:
            old = out["dental"][dindex[key]]
            for k, v in item.items():
                if v not in EMPTY:
                    old[k] = v
        else:
            out["dental"].append(item)
            dindex[key] = len(out["dental"]) - 1
    return out


RESULT_FIELDS = ("code", "value", "unit", "ref_low", "ref_high", "ref_text", "flag", "comment")
DENTAL_FIELDS = ("surfaces", "material", "note", "baseline")


def _diff(old: dict, new: dict) -> tuple[list[str], list[dict]]:
    """(readable lines, changes as data) between two normalized entries."""
    lines, data = [], []

    def note(label: str, before, after) -> None:
        lines.append(f"{label}: {_short(before)!s} → {_short(after)!s}")
        data.append({"field": label, "was": before, "will_be": after})

    for k in FIELDS:
        if old.get(k) != new.get(k):
            note(k, old.get(k), new.get(k))
    ox, nx = old.get("exam") or {}, new.get("exam") or {}
    for k in ("modality", "region", "side", "findings"):
        if ox.get(k) != nx.get(k):
            note(f"exam {k}", ox.get(k), nx.get(k))
    if new["episode"] and new["episode"] != old.get("episode"):
        note("pinned to illness", old.get("episode"), new["episode"]["title"])
    for i, r in enumerate(new["results"]):
        if i >= len(old["results"]):
            lines.append(f"result added: {_result_line(r)}")
            data.append({"field": "result added", "will_be": _result_line(r)})
            continue
        o = old["results"][i]
        for k in RESULT_FIELDS:
            if o.get(k) != r.get(k):
                note(f"result {r.get('name') or r.get('code')} {k}", o.get(k), r.get(k))
    for i, d in enumerate(new["dental"]):
        if i >= len(old["dental"]):
            lines.append(f"dental added: {_dental_line(d)}")
            data.append({"field": "dental added", "will_be": _dental_line(d)})
            continue
        o = old["dental"][i]
        for k in DENTAL_FIELDS:
            if o.get(k) != d.get(k):
                note(f"dental {d['tooth']} {d['code']} {k}", o.get(k), d.get(k))
    return lines, data


@tool(
    "update_health_entry",
    "Change an entry of the medical log, in two steps. First call WITHOUT confirm: nothing is "
    "changed; you get a preview of what changes from what to what, and a token. Show it to the "
    "person in the chat and wait for their OK; then call again with the same arguments and "
    "confirm = the token. A given value replaces the stored one; a field you leave out or send "
    "empty stays as it is; results and dental records are matched (by parameter, by tooth and "
    "code) and the new ones are added. Nothing is deleted. `notes` replaces the notes, "
    "`append_notes` adds to them. The type cannot change. Fields: " + ENTRY_HELP,
    {
        "person_id": PERSON,
        "entry_id": integer("The entry (get_health_entries).", 1),
        "changes": {"type": "object", "description": "Only the fields to change."},
        "append_notes": text("Text added to the end of the notes."),
        "confirm": text("The token of the preview the person approved."),
    },
    required=("entry_id",),
    group="health_write",
)
def update_health_entry(ctx: Ctx, args: dict) -> dict:
    pid = person(ctx, args)["id"]
    eid = args["entry_id"]
    changes = args.get("changes") or {}
    if "type" in changes and changes["type"] not in EMPTY:
        raise ToolError("the type of an entry cannot change")
    unknown = sorted(set(changes) - health.ENTRY_KEYS)
    if unknown:
        raise ToolError(f"changes: unknown field {', '.join(unknown)}")
    found = health.entries(ctx.conn, pid, entry_id=eid)
    if not found:
        raise ToolError(f"entry {eid} not found")
    old_raw = _raw_of(found[0])
    old, _ = health.normalize(old_raw)
    new_raw = _merge(ctx.conn, old_raw, changes, args.get("append_notes"))
    new, errors = health.normalize(new_raw)
    if errors:
        raise ToolError("the change is not valid: " + "; ".join(errors))
    lines, data = _diff(old, new)
    title = f"{found[0]['type']} {found[0]['date']}: {found[0]['title']}"
    # bound to the stored version: once applied (or edited meanwhile) the token is dead
    payload = (eid, changes, args.get("append_notes") or "", found[0]["updated_at"])
    if not args.get("confirm"):
        out: dict = {
            "stored": False,
            "person_id": pid,
            "entry": title,
            "changes": lines or None,
            "next_step": PREVIEW_RULE if lines else "Nothing would change.",
        }
        if lines:
            out["confirm"] = _token(ctx, "health_update", pid, *payload)
        return {k: v for k, v in out.items() if v is not None}
    _check_token(ctx, args["confirm"], "health_update", pid, *payload)
    if not lines:
        return {"stored": False, "person_id": pid, "entry": title, "changes": None}
    with closing(_writer(ctx)) as w:
        try:
            health.update(w, pid, eid, new)
        except health.HealthError as exc:
            raise _problem(exc) from exc
    return {
        "stored": True,
        "person_id": pid,
        "entry": title,
        "changed": lines,
        "upload_link": _upload_url(ctx, pid, eid),
        "next_step": "Tell the person what was changed; the upload link attaches a file.",
    }
