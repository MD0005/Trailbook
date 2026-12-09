"""The stored files: list_source_files, inspect_fit, download_activity (and the download
behind the links)."""

from __future__ import annotations

import contextlib
import hashlib
import json
import sqlite3
import threading
import zipfile
import zlib
from datetime import date, datetime
from pathlib import Path

from garmin_fit_sdk import Decoder, Profile, Stream

from .. import export, health, importer, trackfile
from . import access
from .common import (
    CURSOR,
    DAY,
    PERIOD,
    PERSON,
    Ctx,
    ToolError,
    activity,
    choice,
    compact,
    cursor,
    integer,
    listing,
    may_read_file,
    number,
    obj,
    offset_of,
    period,
    person,
    safe_name,
    span,
    text,
    tool,
)

# the activity of a file, only when it is the same person's: a duplicate of a recording two
# people share is linked to the activity of whoever had it first
OWN_ACTIVITY = (
    "SELECT {what} FROM activities a WHERE a.id = f.activity_id AND a.person_id = f.person_id"
)
# the day a file is about: its activity's, else when the file says it was made, else first seen
RECORDED = (
    f"COALESCE(({OWN_ACTIVITY.format(what=DAY)}),"
    " substr(COALESCE(f.fit_created, f.first_seen), 1, 10))"
)
FILE_ROW = f"f.*, ({OWN_ACTIVITY.format(what='a.id')}) AS own_activity_id"
IMPORT_FAILED = "import failed (details: Trailbook > Settings > Imported)"

MAX_FILE_BYTES = 40_000_000  # of a file's content, also unpacked
HEAD_BYTES = 4096  # enough to tell what a file is
BUSY_WAIT_S = 20.0
# reading and decoding whole files takes memory (a Raspberry Pi): one at a time
_HEAVY = threading.BoundedSemaphore(1)


@contextlib.contextmanager
def _one_at_a_time():
    if not _HEAVY.acquire(timeout=BUSY_WAIT_S):
        raise ToolError("another file is being read: try again in a moment")
    try:
        yield
    finally:
        _HEAVY.release()


def _path(ctx: Ctx, rel: str) -> Path | None:
    """Where a stored file is; None unless it really lies inside the archive or the watched
    folder (links resolved, so none leads out of them)."""
    if rel.startswith(importer.UPLOADS_PREFIX):
        base, rest = ctx.uploads_dir, rel[len(importer.UPLOADS_PREFIX) :]
    else:
        base, rest = ctx.root, rel
    if base is None:
        return None
    try:
        path = (base / rest).resolve()
        return path if path.is_relative_to(base.resolve()) else None
    except (OSError, RuntimeError, ValueError):
        return None


def _available(ctx: Ctx, row) -> bool:
    path = _path(ctx, row["rel_path"])
    return bool(path and path.is_file())


def _file(ctx: Ctx, file_id: int) -> sqlite3.Row:
    row = ctx.conn.execute(f"SELECT {FILE_ROW} FROM files f WHERE f.id = ?", (file_id,)).fetchone()
    if row is None or not may_read_file(
        ctx, row["person_id"], row["fit_type"], row["activity_id"] is not None
    ):
        raise ToolError(f"file {file_id} not found")
    return row


def _read(ctx: Ctx, row, head: bool = False) -> bytes:
    """A stored activity or watch file (unpacked from ZIP / gzip), never more than
    MAX_FILE_BYTES; `head`: only its first bytes. Only FIT, GPX and TCX content is given out,
    whatever the file is called."""
    gone = f"file {row['id']} is not available any more"
    path = _path(ctx, row["rel_path"])
    if path is None or not path.is_file():
        raise ToolError(gone)
    take = HEAD_BYTES if head else MAX_FILE_BYTES + 1
    try:
        if row["zip_member"]:
            with zipfile.ZipFile(path) as zf, zf.open(row["zip_member"]) as f:
                data = f.read(take)
        else:
            with path.open("rb") as f:
                data = f.read(take)
        packed = len(data)
        if data[:2] == bytes((0x1F, 0x8B)):  # gzip
            data = zlib.decompressobj(31).decompress(data, take)
    except (OSError, KeyError, ValueError, RuntimeError, zipfile.BadZipFile, zlib.error) as exc:
        raise ToolError(gone) from exc
    if not head and max(packed, len(data)) > MAX_FILE_BYTES:
        raise ToolError(f"file {row['id']} is too large to be read here")
    if trackfile.kind(data) is None:
        raise ToolError(f"file {row['id']} is not a FIT, GPX or TCX file")
    return data


def _file_name(row) -> str:
    return safe_name(row["zip_member"] or row["rel_path"])


@tool(
    "list_source_files",
    "The files Trailbook knows of a person, with type (activity, monitoring, sleep, hrv, "
    "weight, ...), import status and availability, also files that were not imported.",
    {
        "person_id": PERSON,
        **PERIOD,
        "file_type": text("FIT file type, e.g. activity, monitoring_b, sleep, hrv, weight."),
        "import_status": choice(importer.STATUSES),
        "activity_id": integer(),
        "limit": integer("Per page (default 50).", 1, 200),
        "cursor": CURSOR,
    },
)
def list_source_files(ctx: Ctx, args: dict) -> dict:
    if args.get("activity_id") is not None:
        pid = activity(ctx, args["activity_id"])["person_id"]
    else:
        pid = person(ctx, args)["id"]
    start, end = period(ctx, pid, args, "all")
    parts, params = ["f.person_id = ?"], [pid]
    if args.get("from") or args.get("to") or args.get("last") not in (None, "all"):
        parts.append(f"{RECORDED} BETWEEN ? AND ?")
        params += [start.isoformat(), end.isoformat()]
    for key, column in (
        ("file_type", "f.fit_type"),
        ("import_status", "f.status"),
        ("activity_id", "f.activity_id"),
    ):
        if args.get(key) is not None:
            parts.append(f"{column} = ?")
            params.append(args[key])
    # only the kinds of files the person shares
    for kind, linked in ctx.conn.execute(
        "SELECT DISTINCT fit_type, activity_id IS NOT NULL FROM files WHERE person_id = ?", (pid,)
    ).fetchall():
        if not may_read_file(ctx, pid, kind, bool(linked)):
            parts.append("NOT (f.fit_type IS ? AND (f.activity_id IS NOT NULL) = ?)")
            params += [kind, linked]
    condition = " AND ".join(parts)
    by_type = [
        {"file_type": r[0], "import_status": r[1], "files": r[2]}
        for r in ctx.conn.execute(
            f"SELECT f.fit_type, f.status, COUNT(*) FROM files f WHERE {condition}"
            " GROUP BY 1, 2 ORDER BY 3 DESC",
            params,
        )
    ]
    total = sum(x["files"] for x in by_type)
    at, limit = offset_of(args), args.get("limit") or 50
    rows = ctx.conn.execute(
        f"""SELECT {FILE_ROW}, {RECORDED} AS day FROM files f WHERE {condition}
            ORDER BY day DESC, f.id DESC LIMIT ? OFFSET ?""",
        (*params, limit, at),
    ).fetchall()
    return {
        "person_id": pid,
        "period": span(start, end),
        "matching": total,
        "by_type_and_status": by_type,
        "files": [
            compact(
                {
                    "file_id": r["id"],
                    "name": _file_name(r),
                    "day": r["day"],
                    "file_type": r["fit_type"],
                    "import_status": r["status"],
                    # an error text may name server paths: never given out
                    "reason": r["skip_reason"] or (IMPORT_FAILED if r["error"] else None),
                    "bytes": r["size"],
                    "activity_id": r["own_activity_id"],
                    "available": _available(ctx, r),
                }
            )
            for r in rows
        ],  # fmt: skip
        "next_cursor": cursor(at + limit, total),
    }


# ---- the content of a FIT file ----------------------------------------------------------------

_UNITS: dict[str, dict] = {}


def _units(message: str) -> dict:
    if not _UNITS:
        for m in Profile["messages"].values():
            _UNITS[m["name"]] = {
                f["name"]: u[0] if isinstance(u, list) and u else u
                for f in m["fields"].values()
                if (u := f.get("units"))
            }
    return _UNITS.get(message, {})


def _plain(value):
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        return None if value != value else round(value, 6)
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value[:100]]
    if isinstance(value, (bytes, bytearray)):
        return value[:100].hex()
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    return value if isinstance(value, (int, str, bool, type(None))) else str(value)


def _decode(ctx: Ctx, file_id: int) -> tuple[sqlite3.Row, dict, list]:
    row = _file(ctx, file_id)
    with _one_at_a_time():
        data = _read(ctx, row)
        if data[8:12] != b".FIT":
            raise ToolError(f"file {file_id} is not a FIT file ({_file_name(row)})")
        messages, errors = Decoder(Stream.from_byte_array(bytearray(data))).read()
    return row, messages, [str(e) for e in errors]


@tool(
    "inspect_fit",
    "Decodes a stored FIT file (also inside a ZIP). Without message_types: which messages it "
    "holds and their fields. With them: the decoded messages with units, in pages. Fields the "
    "decoder does not know keep their numbers. Positions are semicircles (x 180 / 2^31 = deg).",
    {
        "file_id": integer(),
        "message_types": listing(text(), "E.g. record, lap, event, session, or a number."),
        "fields": listing(text(), "Only these fields."),
        "range": obj(
            {"from_s": number(), "to_s": number()},
            "Seconds from the file's first timestamp.",
        ),
        "limit": integer("Messages per page (default 40).", 1, 300),
        "cursor": CURSOR,
    },
    required=("file_id",),
)
def inspect_fit(ctx: Ctx, args: dict) -> dict:
    row, messages, errors = _decode(ctx, args["file_id"])
    named = {
        (k.removesuffix("_mesgs") if isinstance(k, str) else str(k)): v for k, v in messages.items()
    }
    head = compact({
        "file_id": row["id"], "name": _file_name(row), "file_type": row["fit_type"],
        "activity_id": row["own_activity_id"], "decoder_errors": errors[:5] or None,
    })  # fmt: skip
    wanted = args.get("message_types")
    if not wanted:
        overview = []
        for name, found in named.items():
            fields = list(dict.fromkeys(str(k) for m in found[:200] for k in m))
            overview.append({
                "message_type": name, "count": len(found), "fields": fields[:60],
                **({"not_in_profile": True} if name.isdigit() else {}),
            })  # fmt: skip
        return {**head, "messages": overview}
    unknown = [w for w in wanted if w not in named]
    stamps = [
        m["timestamp"] for found in named.values() for m in found[:1]
        if isinstance(m.get("timestamp"), datetime)
    ]  # fmt: skip
    first = min(stamps, default=None)
    cut = args.get("range") or {}
    selected = []
    for name in wanted:
        for m in named.get(name, []):
            if cut and first and isinstance(m.get("timestamp"), datetime):
                at = (m["timestamp"] - first).total_seconds()
                if at < cut.get("from_s", at) or at > cut.get("to_s", at):
                    continue
            selected.append((name, m))
    only = set(args.get("fields") or [])
    at, limit = offset_of(args), args.get("limit") or 40
    out, units = [], {}
    for name, m in selected[at : at + limit]:
        values = {str(k): _plain(v) for k, v in m.items() if not only or str(k) in only}
        known = _units(name)
        units.update({f"{name}.{k}": known[k] for k in values if k in known})
        out.append({"message_type": name, **values})
    return {
        **head,
        "first_timestamp": _plain(first),
        "matching_messages": len(selected),
        **({"not_in_file": unknown} if unknown else {}),
        "units": units,
        "messages": out,
        "next_cursor": cursor(at + limit, len(selected)),
    }


# ---- downloads --------------------------------------------------------------------------------

VARIANTS = ("original_fit", "export_fit", "gpx")


def _original(ctx: Ctx, a, head: bool = False) -> tuple[sqlite3.Row, bytes] | None:
    """The activity's own FIT file among the files of its person: (row, content); None for an
    activity from another format or when the file is gone."""
    if a["fit_uid"].startswith(importer.COPY_UID_PREFIXES):
        return None
    for row in ctx.conn.execute(
        "SELECT * FROM files WHERE activity_id = ? AND person_id = ? AND status = 'imported'"
        " ORDER BY id",
        (a["id"], a["person_id"]),
    ).fetchall():
        try:
            data = _read(ctx, row, head)
        except ToolError:
            continue
        if data[8:12] == b".FIT":
            return row, data
    return None


def _plan(ctx: Ctx, a, variant: str) -> tuple[str, str, sqlite3.Row | None]:
    """(file name, where the content comes from, the original file used) of an activity's
    download, without reading or building the content."""
    base = export.file_base(a)
    if variant == "gpx":
        if not a["has_gps"]:
            raise ToolError("the activity has no route")
        return base + ".gpx", "route only (positions and altitude), from the data", None
    own = _original(ctx, a, head=True)
    if own and (variant == "original_fit" or not a["fixes"]):
        return base + ".fit", "the original file", own[0]
    if variant == "original_fit":
        raise ToolError(
            "no original FIT: the activity came from another format or its file is gone "
            "(variant export_fit rebuilds one from the stored data)"
        )
    why = "corrected in Trailbook" if a["fixes"] else "no original file"
    origin = f"REBUILT from the stored data ({why}): records, laps and totals only"
    return base + ".fit", origin, None


def _identity(*values) -> str:
    return hashlib.sha256(json.dumps(values).encode()).hexdigest()[:20]


def _activity_identity(a) -> str:
    return _identity(a["fit_uid"], a["start_time_utc"])


def _file_identity(row) -> str:
    # the content's hash survives the move into the archive; unread files go by their path
    return _identity(row["sha256"] or row["rel_path"], row["zip_member"], row["size"])


def health_file_identity(row) -> str:
    # ids of deleted files are given again: the entry, the time it came and its size tell apart
    return _identity(row["entry_id"], row["created_at"], row["size"], row["ext"])


def fetch(ctx: Ctx, what: dict) -> tuple[bytes, str]:
    """The download a link stands for: (content, file name). Access is checked again, and the
    record must still be the one the link was made for (SQLite may give an id again)."""
    stale = ToolError("the link is not valid any more: ask for a new one")
    if what.get("health_file") is not None:
        pid = what.get("owner")
        if not ctx.has(pid, "health"):
            raise stale
        try:
            path, row = health.file_path(ctx.conn, ctx.data_dir, pid, what["health_file"])
        except health.HealthError as exc:
            raise stale from exc
        if health_file_identity(row) != what.get("of"):
            raise stale
        with _one_at_a_time():
            return path.read_bytes(), row["name"]
    if what.get("activity_id") is not None:
        a = activity(ctx, what["activity_id"])
        if (a["person_id"], _activity_identity(a)) != (what.get("owner"), what.get("of")):
            raise stale
        variant = what.get("variant") or "export_fit"
        name, _, row = _plan(ctx, a, variant)
        with _one_at_a_time():
            if row is not None:
                return _read(ctx, row), name
            if variant == "gpx":
                gpx = export.gpx_text(ctx.conn, a, export.activity_name(a))
                if gpx is None:
                    raise ToolError("the activity has no route")
                return gpx.encode(), name
            return export.write_fit(ctx.conn, a), name
    row = _file(ctx, what.get("file_id"))
    if (row["person_id"], _file_identity(row)) != (what.get("owner"), what.get("of")):
        raise stale
    with _one_at_a_time():
        return _read(ctx, row), _file_name(row).removesuffix(".gz")


@tool(
    "download_activity",
    "A download link (valid 30 minutes) for an activity as original_fit, export_fit (the "
    "original, or rebuilt from the data) or gpx (route), or for one stored file by file_id. "
    "Give the link to the person.",
    {
        "activity_id": integer(),
        "file_id": integer("A specific original file instead of an activity."),
        "variant": choice(VARIANTS, "With activity_id (default original_fit)."),
    },
)
def download_activity(ctx: Ctx, args: dict) -> dict:
    aid, fid = args.get("activity_id"), args.get("file_id")
    if (aid is None) == (fid is None):
        raise ToolError("give activity_id or file_id")
    if aid is not None:
        variant = args.get("variant") or "original_fit"
        a = activity(ctx, aid)
        name, origin, row = _plan(ctx, a, variant)
        what = {
            "activity_id": aid, "variant": variant, "owner": a["person_id"],
            "of": _activity_identity(a),
        }  # fmt: skip
    else:
        row = _file(ctx, fid)
        _read(ctx, row, head=True)  # it is there and may be given out
        name = _file_name(row).removesuffix(".gz")
        origin = "the stored original file"
        what = {"file_id": fid, "owner": row["person_id"], "of": _file_identity(row)}
    size = None  # known without reading only for a file stored as it is
    if row is not None and not row["zip_member"] and not row["rel_path"].endswith(".gz"):
        size = _path(ctx, row["rel_path"]).stat().st_size
    ticket = access.ticket(ctx.secret, what)
    return compact({
        "url": f"{ctx.base_url}/mcp/file/{ticket}",
        "file_name": name,
        "bytes": size,
        "origin": origin,
        "valid_minutes": access.LINK_TTL_S // 60,
        "note": "Opens only where this Trailbook server can be reached.",
    })  # fmt: skip
