"""Export / restore: move a whole Trailbook install with one ZIP archive.

Layout of an export::

    trailbook-export-<date>-<time>.zip
    ├── manifest.json     format, versions, people, counts, size + sha256 + mtime per file
    ├── trailbook.db      consistent snapshot (SQLite online backup API)
    └── files/
        ├── root/...      watched-folder files not archived yet, same structure
        ├── uploads/...   the whole archive: uploads, Garmin downloads, folder copies (_folder/)
        ├── icu-files/... virtual rides waiting for their download (icufiles.py)
        ├── device-images/...  own device photos
        └── health-files/...   files attached to health entries (health.py)

Settings live in the database, so they travel with it. Garmin access tokens never do; Garmin
API keys only when asked for. The archive is written and read in chunks (ZIP64), never held
in memory. Both directions run in the low-priority job process; progress goes to a small
JSON file next to the database because a restore replaces the database itself.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import sqlite3
import uuid
import zipfile
from collections.abc import Callable
from contextlib import closing, contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath

from . import __version__, db, importer

log = logging.getLogger("trailbook.backup")

FORMAT = "trailbook-export"
FORMAT_VERSION = 1
MANIFEST = "manifest.json"
DB_NAME = "trailbook.db"
CHUNK = 1 << 20
EXPORT_RE = re.compile(r"^trailbook-export-[0-9A-Za-z_.-]+\.zip$")
FILE_SUFFIXES = (".fit", ".zip", ".gz", ".gpx", ".tcx")  # watched folder: these only
PARTIAL_SUFFIXES = (".part", ".tmp")  # unfinished writes, never exported
# Machine-specific or transient settings that must not move with the database.
# garmin.HA_NOTIFIED_SETTING, hasensors.SENT_SETTING
# restore_id: RESTORE_ID
# mcp_token (mcp.access.SETTING_TOKEN): a secret; a new one is made after a restore
TRANSIENT_SETTINGS = (
    "import_progress", "garmin_ha_notified", "ha_sensors_sent", "restore_id", "mcp_token",
)  # fmt: skip
KEY_TABLES = ("garmin_accounts", "icu_accounts")  # every table with a person's API key
# Other folders next to the database with files of the person's own; always exported.
EXTRA_DIRS = ("icu-files", "device-images", "health-files")
# Of these, the folders whose files belong to rows of the database: a restore swaps them whole,
# so nothing of the old install is left at a path a restored row points to.
REPLACED_DIRS = ("icu-files", "health-files")

ProgressFn = Callable[..., None]


class BackupError(Exception):
    """A user-facing problem with an export or restore (bad archive, wrong version...)."""


# ---- paths and progress ------------------------------------------------------------------


def data_dir(db_path: str | Path) -> Path:
    return Path(db_path).resolve().parent


def uploads_dir(db_path: str | Path) -> Path:
    return data_dir(db_path) / "uploads"


def exports_dir(db_path: str | Path) -> Path:
    """Where archives are written; in the add-on a mapped folder (TRAILBOOK_EXPORT_DIR)."""
    env = os.environ.get("TRAILBOOK_EXPORT_DIR")
    return Path(env) if env else data_dir(db_path) / "exports"


def progress_path(db_path: str | Path, kind: str) -> Path:
    return data_dir(db_path) / f"{kind}-progress.json"


def write_progress(db_path: str | Path, kind: str, **progress) -> None:
    path = progress_path(db_path, kind)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(progress), encoding="utf-8")
    os.replace(tmp, path)


def read_progress(db_path: str | Path, kind: str) -> dict:
    try:
        return json.loads(progress_path(db_path, kind).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"state": "idle"}


def now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def list_exports(db_path: str | Path) -> list[dict]:
    folder = exports_dir(db_path)
    if not folder.is_dir():
        return []
    out = []
    for p in folder.iterdir():
        if p.is_file() and EXPORT_RE.match(p.name):
            st = p.stat()
            item = {"name": p.name, "bytes": st.st_size, "modified": st.st_mtime}
            try:
                item["manifest"] = summary(read_manifest(p))
            except BackupError as exc:
                item["error"] = str(exc)
            out.append(item)
    return sorted(out, key=lambda i: i["modified"], reverse=True)


def export_path(db_path: str | Path, name: str) -> Path:
    """Resolve an archive name from the API; only plain export names are allowed."""
    if not EXPORT_RE.match(name):
        raise BackupError("not an export name")
    return exports_dir(db_path) / name


def summary(manifest: dict) -> dict:
    keys = ("created_at", "trailbook_version", "schema_version", "include_files",
            "include_secrets", "persons", "counts")  # fmt: skip
    return {k: manifest.get(k) for k in keys}


# ---- export ------------------------------------------------------------------------------


@dataclass
class ExportResult:
    path: Path
    files: int = 0
    bytes: int = 0


def _collect(base: Path | None, arc_prefix: str, every: bool = False) -> list[tuple[Path, str]]:
    """Files under `base`: the activity kinds (FILE_SUFFIXES: activities, sleep, monitoring
    and every other FIT), or with `every` all of them (the archive is Trailbook's own)."""
    if not base or not base.is_dir():
        return []
    found = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames.sort()
        for name in sorted(filenames):
            low = name.lower()
            if (every and not low.endswith(PARTIAL_SUFFIXES)) or low.endswith(FILE_SUFFIXES):
                p = Path(dirpath) / name
                found.append((p, f"{arc_prefix}/{p.relative_to(base).as_posix()}"))
    return found


def _snapshot(
    db_path: str | Path, target: Path, include_secrets: bool, include_files: bool = True
) -> dict:
    """Consistent copy of the live database, cleaned of secrets and transient state."""
    with closing(db.connect(db_path, apply_migrations=False)) as src:
        with closing(sqlite3.connect(target)) as dst:
            src.backup(dst)
    with closing(sqlite3.connect(target, isolation_level=None)) as c:
        c.execute("PRAGMA journal_mode = DELETE")  # one self-contained file
        c.executemany("DELETE FROM settings WHERE key = ?", [(k,) for k in TRANSIENT_SETTINGS])
        if not include_files:  # an uploaded Timeline file still waiting stays behind
            c.execute("DELETE FROM settings WHERE key LIKE 'travel_pending:%'")
        c.execute("UPDATE garmin_accounts SET token = NULL, token_expires = NULL")
        # the optional sign-in: the tokens never go along, the password only when asked for
        c.execute("UPDATE garmin_web SET token = NULL, refresh_token = NULL, client_id = NULL")
        if not include_secrets:
            c.execute(
                "UPDATE garmin_web SET password = NULL, status = 'auth_error',"
                " last_error = 'The sign-in is not included in the export: sign in again',"
                " error_since = ?",
                (importer.now_iso(),),
            )
            for table in KEY_TABLES:
                c.execute(
                    f"UPDATE {table} SET api_key = '', key_hint = NULL, status = 'auth_error',"
                    " last_error = 'API key not included in the export'"
                )
        # rebuild the file: nothing cleared above, or deleted by the person earlier, stays
        # readable in its unused space
        c.execute("VACUUM")
        persons = [r[0] for r in c.execute("SELECT id FROM persons ORDER BY sort_order, id")]
        counts = {
            "activities": c.execute("SELECT COUNT(*) FROM activities").fetchone()[0],
            "files": c.execute("SELECT COUNT(*) FROM files").fetchone()[0],
        }
        version = c.execute("PRAGMA user_version").fetchone()[0]
        settings = dict(c.execute("SELECT key, value FROM settings").fetchall())
    return {"persons": persons, "counts": counts, "schema_version": version, "settings": settings}


def _add_file(zf: zipfile.ZipFile, src: Path, arcname: str) -> dict:
    st = src.stat()
    info = zipfile.ZipInfo(arcname, date_time=_zip_time(st.st_mtime))
    stored = src.suffix.lower() == ".zip"  # already compressed
    info.compress_type = zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
    h = hashlib.sha256()
    with src.open("rb") as fh, zf.open(info, "w", force_zip64=st.st_size > 1 << 31) as out:
        while chunk := fh.read(CHUNK):
            h.update(chunk)
            out.write(chunk)
    return {"size": st.st_size, "sha256": h.hexdigest(), "mtime_ns": st.st_mtime_ns}


def _zip_time(mtime: float) -> tuple:
    t = datetime.fromtimestamp(max(mtime, 315532800))  # ZIP cannot store dates before 1980
    return (t.year, t.month, t.day, t.hour, t.minute, t.second)


def export(
    db_path: str | Path,
    out_dir: str | Path | None = None,
    *,
    include_files: bool = True,
    include_secrets: bool = False,
    progress: ProgressFn | None = None,
) -> ExportResult:
    out_dir = Path(out_dir) if out_dir else exports_dir(db_path)
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d-%H%M%S")
    final = out_dir / f"trailbook-export-{stamp}.zip"
    part = final.with_suffix(".zip.part")
    snap = out_dir / f".snapshot-{stamp}.db"
    report = progress or (lambda **_: None)

    with closing(db.connect(db_path, apply_migrations=False)) as c:
        root_setting = db.get_setting(c, "root")
        # Folder files already copied into the archive travel as `files/uploads/_folder/…`.
        archived = {
            r[0]
            for r in c.execute(
                "SELECT source_rel FROM files WHERE source_rel IS NOT NULL"
                " AND rel_path LIKE '@uploads/%'"
            )
        }
    root = Path(root_setting) if root_setting else None
    items: list[tuple[Path, str]] = []
    if include_files:
        prefix = "files/root/"
        root_items = [
            (p, arc) for p, arc in _collect(root, "files/root")
            if arc[len(prefix):] not in archived
        ]  # fmt: skip
        items = root_items + _collect(uploads_dir(db_path), "files/uploads", every=True)
    for name in EXTRA_DIRS:
        items += _collect(data_dir(db_path) / name, f"files/{name}", every=True)
    total_bytes = sum(p.stat().st_size for p, _ in items)

    try:
        report(phase="database", done=0, total=len(items))
        meta = _snapshot(db_path, snap, include_secrets, include_files)
        entries: dict[str, dict] = {}
        result = ExportResult(final)
        with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            entries[DB_NAME] = _add_file(zf, snap, DB_NAME)
            snap.unlink()
            for i, (src, arcname) in enumerate(items, start=1):
                entries[arcname] = _add_file(zf, src, arcname)
                result.files += 1
                result.bytes += entries[arcname]["size"]
                if i % 20 == 0 or i == len(items):
                    report(phase="files", done=i, total=len(items),
                           bytes=result.bytes, total_bytes=total_bytes)  # fmt: skip
            manifest = {
                "format": FORMAT,
                "format_version": FORMAT_VERSION,
                "trailbook_version": __version__,
                "schema_version": meta["schema_version"],
                "created_at": now_iso(),
                "include_files": include_files,
                "include_secrets": include_secrets,
                "persons": meta["persons"],
                "counts": {
                    **meta["counts"],
                    "archived_files": result.files,
                    "archived_bytes": result.bytes,
                },  # fmt: skip
                "source": {
                    "root": root_setting,
                    "data_source": meta["settings"].get("data_source"),
                },  # noqa: E501
                "entries": entries,
            }
            zf.writestr(MANIFEST, json.dumps(manifest, indent=1))
        os.replace(part, final)
    finally:
        part.unlink(missing_ok=True)
        snap.unlink(missing_ok=True)
    return result


# ---- restore -----------------------------------------------------------------------------


def read_manifest(archive: str | Path) -> dict:
    try:
        with zipfile.ZipFile(archive) as zf:
            manifest = json.loads(zf.read(MANIFEST))
    except (OSError, zipfile.BadZipFile) as exc:
        raise BackupError("not a readable ZIP archive") from exc
    except KeyError as exc:
        raise BackupError("not a Trailbook export (no manifest.json)") from exc
    except ValueError as exc:
        raise BackupError("manifest.json is not valid JSON") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise BackupError("not a Trailbook export")
    if int(manifest.get("format_version", 0)) > FORMAT_VERSION:
        raise BackupError("the export was made by a newer Trailbook; update first")
    if int(manifest.get("schema_version", 0)) > db.SCHEMA_VERSION:
        raise BackupError(
            f"the export has database schema v{manifest.get('schema_version')}, this Trailbook "
            f"supports up to v{db.SCHEMA_VERSION}; it comes from a newer version, update first"
        )
    if DB_NAME not in manifest.get("entries", {}):
        raise BackupError("the export has no database")
    return manifest


def _safe_rel(arcname: str, prefix: str) -> PurePosixPath | None:
    """Relative path under `prefix`, or None for anything that could leave the target."""
    if not arcname.startswith(prefix + "/"):
        return None
    rel = PurePosixPath(arcname[len(prefix) + 1 :])
    if rel.is_absolute() or not rel.parts or any(p in ("", ".", "..") for p in rel.parts):
        return None
    if ":" in rel.parts[0] or "\\" in arcname:
        return None
    return rel


def _extract(zf: zipfile.ZipFile, arcname: str, entry: dict, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    h = hashlib.sha256()
    size = 0
    try:
        with zf.open(arcname) as src, part.open("wb") as out:
            while chunk := src.read(CHUNK):
                h.update(chunk)
                size += len(chunk)
                if size > entry.get("size", 0):  # more than the manifest says: stop writing
                    raise BackupError(f"checksum mismatch in {arcname}: the archive is damaged")
                out.write(chunk)
        if size != entry.get("size") or h.hexdigest() != entry.get("sha256"):
            raise BackupError(f"checksum mismatch in {arcname}: the archive is damaged")
        if entry.get("mtime_ns"):
            os.utime(part, ns=(entry["mtime_ns"], entry["mtime_ns"]))
        os.replace(part, target)
    finally:
        part.unlink(missing_ok=True)


# A restore replaces the whole database: any of these holding a row counts as data to keep.
DATA_TABLES = ("activities", "files", "health_entries", "travel_segments", "planned_workouts")


def is_empty_install(db_path: str | Path) -> bool:
    with closing(db.connect(db_path, apply_migrations=False)) as c:
        present = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        return not any(
            c.execute(f"SELECT 1 FROM {t} LIMIT 1").fetchone()  # noqa: S608 - fixed names
            for t in DATA_TABLES
            if t in present
        )


# A restore prepares everything in STAGING, then moves the files into place, keeping the ones
# they replace in PREVIOUS, and copies the database. JOURNAL lists the moves while that runs:
# until the live database holds the restore's id, the files are put back.
STAGING = ".restore-staging"
PREVIOUS = ".restore-previous"
PREVIOUS_DIRS = ".restore-previous-dirs"  # the REPLACED_DIRS of the old install, whole
JOURNAL = ".restore-journal.json"
RESTORE_ID = "restore_id"  # setting of a restored database


@contextmanager
def _restore_lock(db_path: str | Path):
    """Held while a restore runs or is undone; the system frees it when the process dies."""
    lock = sqlite3.connect(data_dir(db_path) / ".restore.lock", timeout=0, isolation_level=None)
    try:
        try:
            lock.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError as exc:
            raise BackupError("another restore is running") from exc
        yield
    finally:
        lock.close()


def _settle(db_path: str | Path) -> bool:
    """End whatever a restore left behind: put the files back unless its database arrived,
    then drop the working folders. True when files were put back. Safe to repeat."""
    base = data_dir(db_path)
    journal = base / JOURNAL
    undone = False
    if journal.is_file():
        plan = json.loads(journal.read_text(encoding="utf-8"))
        with closing(db.connect(db_path, apply_migrations=False)) as c:
            arrived = db.get_setting(c, RESTORE_ID) == plan["id"]
        if not arrived:
            up_dir = uploads_dir(db_path)
            for rel, replaced in plan["files"]:
                if not replaced:
                    (up_dir / rel).unlink(missing_ok=True)
                elif (base / PREVIOUS / rel).is_file():  # else not moved yet, or back already
                    os.replace(base / PREVIOUS / rel, up_dir / rel)
            for name, existed in plan.get("dirs", []):
                kept = base / PREVIOUS_DIRS / name
                if kept.is_dir():  # the old folder was moved aside: it comes back
                    shutil.rmtree(base / name, ignore_errors=True)
                    os.replace(kept, base / name)
                elif not existed:  # there was none: whatever is there came with the restore
                    shutil.rmtree(base / name, ignore_errors=True)
            undone = True
        journal.unlink()
    for name in (STAGING, PREVIOUS, PREVIOUS_DIRS):
        shutil.rmtree(base / name, ignore_errors=True)
    return undone


def recover(db_path: str | Path) -> None:
    """At the server's start: undo a restore that was interrupted (power cut, killed)."""
    base = data_dir(db_path)
    if not any((base / name).exists() for name in (JOURNAL, STAGING, PREVIOUS, PREVIOUS_DIRS)):
        return
    try:
        with _restore_lock(db_path):
            if _settle(db_path):
                log.warning("An interrupted restore was undone: the data is as before it")
    except BackupError:
        pass  # it is running right now


def _same_file(path: Path, entry: dict) -> bool:
    if not path.is_file() or path.stat().st_size != entry.get("size"):
        return False
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(CHUNK):
            h.update(chunk)
    return h.hexdigest() == entry.get("sha256")


def _check_space(folder: Path, needed: int) -> None:
    free = shutil.disk_usage(folder).free
    if needed > free:
        mb = [f"{n // 1_000_000 + 1:,}".replace(",", " ") for n in (needed, free)]
        raise BackupError(f"not enough free space: the restore needs {mb[0]} MB, {mb[1]} MB free")


def _prepare_database(path: Path, folder_files: list[str], restore_id: str, base: Path) -> int:
    """Check the database of the export and make it ready to go live: migrated, folder rows
    pointing at the archive, no paths or settings of the old device. Returns its activity count."""
    with closing(sqlite3.connect(path)) as c:
        if c.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise BackupError("the database in the export is damaged")
    with closing(db.connect(path)) as c:  # runs migrations if the export is older
        c.executemany(
            "UPDATE files SET rel_path = ? WHERE source_rel = ? AND rel_path = source_rel",
            [(importer.folder_archive_rel(rel), rel) for rel in folder_files],
        )
        waiting = c.execute(
            "SELECT person_id, icu_id, path FROM icu_files WHERE path IS NOT NULL"
        ).fetchall()
        for pid, aid, old in waiting:  # absolute paths: of the old device
            tail = re.split(r"[\\/]", old)[-2:]
            c.execute(
                "UPDATE icu_files SET path = ? WHERE person_id = ? AND icu_id = ?",
                (str(base.joinpath("icu-files", *tail)), pid, aid),
            )
        root = db.get_setting(c, "root")
        if root and not Path(root).is_dir():
            db.set_setting(c, "root", None)  # a folder of the old device: choose one here
        for key in TRANSIENT_SETTINGS:
            db.set_setting(c, key, None)
        db.set_setting(c, RESTORE_ID, restore_id)
        activities = c.execute("SELECT COUNT(*) FROM activities").fetchone()[0]
        c.execute("PRAGMA journal_mode = DELETE")  # one self-contained file
    return activities


@dataclass
class RestoreResult:
    files: int = 0
    persons: list[str] = field(default_factory=list)
    activities: int = 0


def restore(
    db_path: str | Path,
    archive: str | Path,
    *,
    replace: bool = False,
    progress: ProgressFn | None = None,
) -> RestoreResult:
    """Validate and prepare the whole export, then put its files and its database in place;
    an export that cannot be restored completely changes nothing.

    Every file goes into the archive next to the database (`uploads/`): watched-folder files
    that were not archived yet on the old install (`files/root/…`) land in `uploads/_folder/`
    and their rows point there. So nothing depends on a folder of the old device; the watched
    folder setting is kept only when that folder exists here.
    """
    report = progress or (lambda **_: None)
    manifest = read_manifest(archive)
    data_dir(db_path).mkdir(parents=True, exist_ok=True)
    with _restore_lock(db_path):
        _settle(db_path)
        if not replace and not is_empty_install(db_path):
            raise BackupError("this install already has data; confirm that it may be replaced")
        try:
            return _restore(db_path, archive, manifest, report)
        finally:
            _settle(db_path)  # after a failure: the files put back; the working folders gone


def _restore(
    db_path: str | Path, archive: str | Path, manifest: dict, report: ProgressFn
) -> RestoreResult:
    entries: dict[str, dict] = manifest["entries"]
    base, up_dir = data_dir(db_path), uploads_dir(db_path)
    staging = base / STAGING
    result = RestoreResult(persons=list(manifest.get("persons") or []))

    with zipfile.ZipFile(archive) as zf:
        names = set(zf.namelist())
        missing = [n for n in entries if n not in names]
        if missing:
            raise BackupError(f"the archive is incomplete ({len(missing)} files missing)")
        wanted: dict[str, str] = {}  # path in `uploads/` → its entry
        folder_files: list[str] = []  # watched-folder paths restored into the archive
        extras: dict[str, str] = {}  # path next to the database (EXTRA_DIRS) → its entry
        for arcname in entries:
            if arcname == DB_NAME:
                continue
            if (rel := _safe_rel(arcname, "files/root")) is not None:
                wanted[(PurePosixPath(importer.FOLDER_ARCHIVE) / rel).as_posix()] = arcname
                folder_files.append(rel.as_posix())
            elif (rel := _safe_rel(arcname, "files/uploads")) is not None:
                wanted[rel.as_posix()] = arcname
            elif (rel := _safe_rel(arcname, "files")) is not None and rel.parts[0] in EXTRA_DIRS:
                extras[rel.as_posix()] = arcname
            else:
                raise BackupError(f"unexpected path in the archive: {arcname}")
            result.files += 1

        # 1. Files that are here already, byte for byte, stay; there must be room for the rest
        #    and for the database (its copy, the migrations, the live database's journal).
        report(phase="files", done=0, total=len(wanted))
        new = {r: a for r, a in wanted.items() if not _same_file(up_dir / r, entries[a])}
        size = sum(entries[a].get("size", 0) for a in [*new.values(), *extras.values()])
        _check_space(base, size + 3 * entries[DB_NAME].get("size", 0))

        # 2. Everything is unpacked and checked aside: nothing in use is touched yet.
        for i, (rel, arcname) in enumerate(new.items(), start=1):
            _extract(zf, arcname, entries[arcname], staging / "uploads" / rel)
            if i % 20 == 0 or i == len(new):
                report(phase="files", done=i, total=len(new))
        for rel, arcname in extras.items():
            _extract(zf, arcname, entries[arcname], staging / "extra" / rel)
        report(phase="database", done=len(new), total=len(new))
        database = staging / DB_NAME
        _extract(zf, DB_NAME, entries[DB_NAME], database)
        restore_id = uuid.uuid4().hex
        result.activities = _prepare_database(database, folder_files, restore_id, base)

    # 3. Into place. The journal comes first, so an interruption at any point can be undone.
    plan = {
        "id": restore_id,
        "files": [[rel, (up_dir / rel).is_file()] for rel in new],
        "dirs": [[name, (base / name).is_dir()] for name in REPLACED_DIRS],
    }
    journal = base / JOURNAL
    part = journal.with_name(journal.name + ".part")
    part.write_text(json.dumps(plan), encoding="utf-8")
    if hasattr(os, "sync"):
        os.sync()  # the unpacked files are on the disk before they replace anything
    os.replace(part, journal)
    for rel, replaced in plan["files"]:
        target = up_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if replaced:
            kept = base / PREVIOUS / rel
            kept.parent.mkdir(parents=True, exist_ok=True)
            os.replace(target, kept)
        os.replace(staging / "uploads" / rel, target)
    for name, existed in plan["dirs"]:  # swapped whole: the archive's folder, or none
        if existed:
            (base / PREVIOUS_DIRS).mkdir(exist_ok=True)
            os.replace(base / name, base / PREVIOUS_DIRS / name)
        if (staging / "extra" / name).is_dir():
            os.replace(staging / "extra" / name, base / name)
    # The database last, in one transaction (the backup API is safe with WAL and with other
    # short-lived connections): from here on the restore counts.
    with closing(sqlite3.connect(database)) as src:
        with closing(db.connect(db_path, apply_migrations=False)) as dst:
            src.backup(dst)
    for rel in extras:  # only now: nothing of the old data depends on them
        if rel.split("/", 1)[0] in REPLACED_DIRS:
            continue  # in place already
        (base / rel).parent.mkdir(parents=True, exist_ok=True)
        os.replace(staging / "extra" / rel, base / rel)
    # cached pictures are keyed by activity number: those of the replaced data go
    shutil.rmtree(base / "thumbs", ignore_errors=True)
    for rel, arcname in wanted.items():  # files that stayed get the time they had
        if rel not in new and (mtime := entries[arcname].get("mtime_ns")):
            os.utime(up_dir / rel, ns=(mtime, mtime))
    return result
