"""Export / restore of a whole install."""

from __future__ import annotations

import json
import shutil
import sqlite3
import time
import zipfile
from contextlib import closing

import pytest
from conftest import make_fit

from trailbook import backup, cli, db, icu, importer

T0 = 1_100_000_000


def _write(path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


@pytest.fixture
def source(tmp_path):
    """An install with a watched folder, an upload, activities and a Garmin key."""
    data = tmp_path / "a"
    root = tmp_path / "fit"
    _write(root / "alice" / "one.fit", make_fit(49, serial=1, created=T0))
    _write(root / "bob" / "sub" / "two.fit", make_fit(49, serial=2, created=T0 + 60))
    _write(root / "bob" / "notes.txt", b"not exported")
    path = data / "trailbook.db"
    c = db.connect(path)
    db.set_setting(c, "root", str(root))
    importer.scan(c, root)
    upload = data / "uploads" / "alice" / "up.fit"
    _write(upload, make_fit(49, serial=3, created=T0 + 120))
    importer.register_upload(c, data / "uploads", "alice", upload)
    _write(data / "uploads" / "alice" / "extra.json", b"{}")  # any file of the archive travels
    importer.run_queue(c, root, uploads_dir=data / "uploads")
    c.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, category, activity_type,
                                   importer_version) VALUES ('alice', 'x1', '2026-01-02T08:00:00Z',
                                   'run', 'run', 1)"""
    )
    c.execute(
        "INSERT INTO garmin_accounts (person_id, api_key, token, created_at)"
        " VALUES ('alice', 'secret-key', 'tok', '2026-01-01')"
    )
    db.set_setting(c, "import_progress", json.dumps({"state": "running"}))
    c.close()
    return path, root


def _counts(path):
    with closing(db.connect(path)) as c:
        return (
            c.execute("SELECT COUNT(*) FROM activities").fetchone()[0],
            c.execute("SELECT COUNT(*) FROM files").fetchone()[0],
        )


def test_export_contains_snapshot_files_and_manifest(source, tmp_path):
    path, _ = source
    r = backup.export(path, tmp_path / "out")
    assert r.path.name.startswith("trailbook-export-") and r.files == 4
    with zipfile.ZipFile(r.path) as zf:
        names = set(zf.namelist())
        manifest = json.loads(zf.read("manifest.json"))
        (tmp_path / "snap.db").write_bytes(zf.read("trailbook.db"))
    assert {
        "files/root/alice/one.fit",
        "files/root/bob/sub/two.fit",
        "files/uploads/alice/up.fit",
        "files/uploads/alice/extra.json",
        "trailbook.db",
    } <= names
    assert not any(n.endswith(".txt") for n in names)
    assert manifest["schema_version"] == db.SCHEMA_VERSION
    assert manifest["counts"]["activities"] == 1 and set(manifest["persons"]) >= {"alice", "bob"}
    assert all("sha256" in e for e in manifest["entries"].values())
    with closing(sqlite3.connect(tmp_path / "snap.db")) as c:
        assert c.execute("SELECT api_key, token FROM garmin_accounts").fetchone() == ("", None)
        assert not c.execute("SELECT 1 FROM settings WHERE key = 'import_progress'").fetchone()
    # the live install keeps its key
    with closing(db.connect(path)) as c:
        assert c.execute("SELECT api_key FROM garmin_accounts").fetchone()[0] == "secret-key"
    # database only + secrets
    small = backup.export(path, tmp_path / "out2", include_files=False, include_secrets=True)
    with zipfile.ZipFile(small.path) as zf:
        assert zf.namelist() == ["trailbook.db", "manifest.json"]
        (tmp_path / "snap2.db").write_bytes(zf.read("trailbook.db"))
    with closing(sqlite3.connect(tmp_path / "snap2.db")) as c:
        assert c.execute("SELECT api_key, token FROM garmin_accounts").fetchone() == (
            "secret-key",
            None,
        )


def test_restore_on_a_fresh_install_matches_the_disk(source, tmp_path):
    path, _ = source
    archive = backup.export(path, tmp_path / "out").path
    new_db = tmp_path / "b" / "trailbook.db"
    db.connect(new_db).close()
    r = backup.restore(new_db, archive)
    assert r.files == 4 and r.activities == 1
    assert (new_db.parent / "uploads" / "alice" / "extra.json").is_file()
    # Folder files of the old install land in the archive, not in a folder.
    uploads = new_db.parent / "uploads"
    assert (uploads / "_folder" / "bob" / "sub" / "two.fit").is_file()
    assert (uploads / "alice" / "up.fit").is_file()
    assert _counts(new_db) == _counts(path)
    with closing(db.connect(new_db)) as c:
        assert db.get_setting(c, "root") == str(source[1])  # the folder exists here: kept
        assert db.get_setting(c, "import_progress") is None
        rows = c.execute("SELECT rel_path FROM files WHERE source_rel IS NOT NULL").fetchall()
        assert {r[0] for r in rows} == {
            "@uploads/_folder/alice/one.fit", "@uploads/_folder/bob/sub/two.fit",
        }  # fmt: skip
        # An empty folder here loses nothing: every file is read from the archive.
        (tmp_path / "empty").mkdir()
        s = importer.scan(c, tmp_path / "empty")
        assert (s.new, s.changed, s.missing) == (0, 0, 0)
    # a second restore needs confirmation
    with pytest.raises(backup.BackupError, match="already has data"):
        backup.restore(new_db, archive)
    backup.restore(new_db, archive, replace=True)


def test_restore_forgets_a_folder_missing_on_this_device(source, tmp_path):
    path, root = source
    archive = backup.export(path, tmp_path / "out").path
    for f in root.rglob("*"):
        if f.is_file():
            f.unlink()
    root.rename(tmp_path / "gone")
    new_db = tmp_path / "b" / "trailbook.db"
    db.connect(new_db).close()
    backup.restore(new_db, archive)
    with closing(db.connect(new_db)) as c:
        assert db.get_setting(c, "root") is None


def test_restore_rejects_bad_archives_before_touching_the_db(source, tmp_path):
    path, _ = source
    archive = backup.export(path, tmp_path / "out").path
    target = tmp_path / "b" / "trailbook.db"
    db.connect(target).close()

    def rewrite(name, change):
        out = tmp_path / name
        with zipfile.ZipFile(archive) as src, zipfile.ZipFile(out, "w") as dst:
            manifest = json.loads(src.read("manifest.json"))
            for item in src.infolist():
                if item.filename != "manifest.json":
                    data = src.read(item.filename)
                    data = change(item.filename, data, manifest) or data
                    dst.writestr(item.filename, data)
            change("manifest.json", b"", manifest)
            dst.writestr("manifest.json", json.dumps(manifest))
        return out

    def newer(name, data, manifest):
        manifest["schema_version"] = db.SCHEMA_VERSION + 1

    def damaged(name, data, manifest):
        if name == "files/uploads/alice/up.fit":
            return b"x" + data[1:]

    def escape(name, data, manifest):
        if name == "manifest.json":
            manifest["entries"]["files/root/../../evil.fit"] = {"size": 1, "sha256": "0"}

    with pytest.raises(backup.BackupError, match="newer"):
        backup.restore(target, rewrite("n.zip", newer))
    with pytest.raises(backup.BackupError, match="checksum"):
        backup.restore(target, rewrite("d.zip", damaged))
    with pytest.raises(backup.BackupError):
        backup.restore(target, rewrite("e.zip", escape))
    assert not (tmp_path / "evil.fit").exists()
    not_export = tmp_path / "x.zip"
    with zipfile.ZipFile(not_export, "w") as zf:
        zf.writestr("a.fit", b"1")
    with pytest.raises(backup.BackupError, match="no manifest"):
        backup.read_manifest(not_export)
    assert _counts(target) == (0, 0)


def test_cli_export_and_restore_write_progress(source, tmp_path):
    path, _ = source
    assert cli.main(["--db", str(path), "export", "-q"]) == 0
    p = backup.read_progress(path, "export")
    assert p["state"] == "finished"
    archive = backup.exports_dir(path) / p["name"]
    new_db = tmp_path / "c" / "trailbook.db"
    args = ["--db", str(new_db), "restore", str(archive), "-q"]
    assert cli.main(args) == 0
    assert backup.read_progress(new_db, "restore")["state"] == "finished"
    assert _counts(new_db)[0] == 1
    assert cli.main(args) == 1  # not empty any more
    assert "already has data" in backup.read_progress(new_db, "restore")["error"]


def _wait_idle(client, timeout=60):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        s = client.get("/api/backup").json()
        if s["running"] is None:
            return s
        time.sleep(0.2)
    raise AssertionError("job did not finish")


def test_backup_api(source, tmp_path):
    from starlette.testclient import TestClient

    from trailbook import api

    path, _ = source
    with TestClient(api.create_app(path)) as client:
        s = _wait_idle(client)  # the scheduler may start a scan right away
        assert s["exports"] == [] and s["empty"] is False
        assert client.post("/api/export", json={"files": False}).status_code == 202
        s = _wait_idle(client)
        assert s["export"]["state"] == "finished"
        name = s["exports"][0]["name"]
        assert s["exports"][0]["manifest"]["include_files"] is False
        r = client.get(f"/api/export/{name}")
        assert r.status_code == 200 and r.content[:2] == b"PK"
        assert client.get("/api/export/..%2Ftrailbook.db").status_code == 404
        # restoring over data needs confirmation; bad uploads are refused up front
        assert client.post(f"/api/restore?name={name}").status_code == 409
        bad = client.post("/api/restore?confirm=1", content=b"not a zip")
        assert bad.status_code == 400
        assert not list(backup.exports_dir(path).glob(".restore-upload-*"))
        # upload the archive back: replaces the database, then scans
        r = client.post("/api/restore?confirm=1", content=r.content)
        assert r.status_code == 202 and r.json()["manifest"]["counts"]["activities"] == 1
        s = _wait_idle(client)
        assert s["restore"]["state"] == "finished", s["restore"]
        assert not list(backup.exports_dir(path).glob(".restore-upload-*"))
        assert client.get("/api/activities").json()["total"] == 1
        assert client.delete(f"/api/export/{name}").json() == {"deleted": True}
        assert client.get("/api/backup").json()["exports"] == []


def test_archived_folder_files_are_exported_once(source, tmp_path):
    path, root = source
    with closing(db.connect(path)) as c:
        assert importer.archive_folder(c, root, path.parent / "uploads") == 2
    r = backup.export(path, tmp_path / "out")
    with zipfile.ZipFile(r.path) as zf:
        names = set(zf.namelist())
    assert "files/uploads/_folder/alice/one.fit" in names
    assert not any(n.startswith("files/root/") for n in names)

    # Restored install: everything is read from the archive, the folder may stay empty.
    new_db = tmp_path / "b" / "trailbook.db"
    db.connect(new_db).close()
    backup.restore(new_db, r.path)
    with closing(db.connect(new_db)) as c:
        (tmp_path / "newroot").mkdir(exist_ok=True)
        s = importer.scan(c, tmp_path / "newroot")
        assert (s.new, s.changed, s.missing) == (0, 0, 0)
        data = importer.read_file_bytes(
            None, "@uploads/_folder/bob/sub/two.fit", "", new_db.parent / "uploads"
        )
        assert data == make_fit(49, serial=2, created=T0 + 60)


def test_export_without_secrets_holds_no_key_in_any_byte(source, tmp_path):
    path, _ = source
    with closing(db.connect(path)) as c:
        icu.set_account(c, "alice", "ICU-CURRENT-0123456789abcdef0123456789")
        icu.set_account(c, "bob", "ICU-DELETED-0123456789abcdef0123456789")
        c.execute("DELETE FROM icu_accounts WHERE person_id = 'bob'")  # disconnected earlier

    def export_to(folder, **options):
        r = backup.export(path, tmp_path / folder, **options)
        with zipfile.ZipFile(r.path) as zf:
            return r.path, zf.read("trailbook.db")

    archive, raw = export_to("plain")
    for word in (b"ICU-CURRENT", b"ICU-DELETED", b"secret-key"):
        assert word not in raw
    _, with_keys = export_to("keys", include_secrets=True)
    assert b"ICU-CURRENT" in with_keys and b"secret-key" in with_keys
    assert b"ICU-DELETED" not in with_keys
    # restored: the account is there, waiting for its key, and nothing is asked with an empty one
    new_db = tmp_path / "restored" / "trailbook.db"
    db.connect(new_db).close()
    backup.restore(new_db, archive)
    with closing(db.connect(new_db)) as c:
        row = c.execute("SELECT api_key, key_hint, status FROM icu_accounts").fetchone()
        assert tuple(row) == ("", None, "auth_error")
        assert icu.test_account(c, "alice") == {"ok": False, "error": "no key"}
    with closing(db.connect(path)) as c:  # the live install keeps its key
        assert c.execute("SELECT api_key FROM icu_accounts").fetchone()[0].startswith("ICU-")


def _live_install(tmp_path):
    """An install of its own whose `uploads/` shares one path with the source's."""
    path = tmp_path / "live" / "trailbook.db"
    with closing(db.connect(path)) as c:
        db.set_setting(c, "marker", "live")
    _write(path.parent / "uploads" / "alice" / "up.fit", b"live file")
    _write(path.parent / "health-files" / "alice" / "1" / "1.pdf", b"live doc")
    return path


def _tree(folder):
    return {
        p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()
    }


def _untouched(path):
    with closing(db.connect(path)) as c:
        assert db.get_setting(c, "marker") == "live"
    assert _tree(path.parent / "uploads") == {"alice/up.fit": b"live file"}
    assert _tree(path.parent / "health-files") == {"alice/1/1.pdf": b"live doc"}
    for name in (backup.STAGING, backup.PREVIOUS, backup.PREVIOUS_DIRS, backup.JOURNAL):
        assert not (path.parent / name).exists()


@pytest.mark.parametrize("broken", ["files/uploads/alice/up.fit", "trailbook.db"])
def test_a_damaged_archive_changes_nothing(source, tmp_path, broken):
    archive = backup.export(source[0], tmp_path / "out").path
    damaged = tmp_path / "damaged.zip"
    with zipfile.ZipFile(archive) as src, zipfile.ZipFile(damaged, "w") as dst:
        for name in src.namelist():
            data = src.read(name)
            dst.writestr(name, b"x" + data[1:] if name == broken else data)
    path = _live_install(tmp_path)
    with pytest.raises(backup.BackupError, match="checksum"):
        backup.restore(path, damaged, replace=True)
    _untouched(path)


def test_no_room_changes_nothing(source, tmp_path, monkeypatch):
    archive = backup.export(source[0], tmp_path / "out").path
    path = _live_install(tmp_path)
    full = shutil.disk_usage(tmp_path)._replace(free=0)
    monkeypatch.setattr(backup.shutil, "disk_usage", lambda _: full)
    with pytest.raises(backup.BackupError, match="not enough free space"):
        backup.restore(path, archive, replace=True)
    _untouched(path)


def _fail_at_the_database(monkeypatch):
    """The copy into the live database fails, after every file is in place."""
    real = backup.db.connect
    failed = []

    def connect(p, *, apply_migrations=True):
        moved = (backup.data_dir(p) / backup.PREVIOUS).exists()
        if moved and not apply_migrations and not failed:
            failed.append(True)
            raise OSError("disk full")
        return real(p, apply_migrations=apply_migrations)

    monkeypatch.setattr(backup.db, "connect", connect)


def test_a_failure_after_the_files_puts_them_back(source, tmp_path, monkeypatch):
    archive = backup.export(source[0], tmp_path / "out").path
    path = _live_install(tmp_path)
    _fail_at_the_database(monkeypatch)
    with pytest.raises(OSError, match="disk full"):
        backup.restore(path, archive, replace=True)
    _untouched(path)


def test_an_interrupted_restore_is_undone_at_the_next_start(source, tmp_path, monkeypatch):
    archive = backup.export(source[0], tmp_path / "out").path
    path = _live_install(tmp_path)
    real = backup._settle
    monkeypatch.setattr(backup, "_settle", lambda _: False)  # killed: nothing cleans up
    _fail_at_the_database(monkeypatch)
    with pytest.raises(OSError):
        backup.restore(path, archive, replace=True)
    assert (path.parent / "uploads" / "alice" / "up.fit").read_bytes() != b"live file"
    monkeypatch.setattr(backup, "_settle", real)
    backup.recover(path)
    _untouched(path)
    backup.recover(path)  # nothing left to do
    _untouched(path)


def test_a_finished_restore_is_not_undone(source, tmp_path, monkeypatch):
    archive = backup.export(source[0], tmp_path / "out").path
    path = _live_install(tmp_path)
    real = backup._settle
    monkeypatch.setattr(backup, "_settle", lambda _: False)  # killed before the clean-up
    backup.restore(path, archive, replace=True)
    restored = _tree(path.parent / "uploads")
    monkeypatch.setattr(backup, "_settle", real)
    backup.recover(path)
    assert _tree(path.parent / "uploads") == restored
    assert _counts(path) == _counts(source[0])
    assert not (path.parent / backup.PREVIOUS).exists()


def test_only_one_restore_at_a_time(source, tmp_path):
    archive = backup.export(source[0], tmp_path / "out").path
    path = _live_install(tmp_path)
    with backup._restore_lock(path):
        with pytest.raises(backup.BackupError, match="running"):
            backup.restore(path, archive, replace=True)
    backup.restore(path, archive, replace=True)


@pytest.mark.parametrize("include_files", [True, False])
def test_waiting_rides_and_device_photos_move_along(source, tmp_path, include_files):
    path, _ = source
    ride = path.parent / "icu-files" / "alice" / "i1.fit"
    _write(ride, b"ride")
    _write(path.parent / "device-images" / "edge_850.png", b"png")
    with closing(db.connect(path)) as c:
        c.execute(
            "INSERT INTO icu_files (person_id, icu_id, state, path, created_at)"
            " VALUES ('alice', 'i1', 'ready', ?, 'x')",
            (str(ride),),
        )
        db.set_setting(c, "travel_pending:alice", "1")
    archive = backup.export(path, tmp_path / "out", include_files=include_files).path
    shutil.rmtree(path.parent)

    new = tmp_path / "b" / "trailbook.db"
    _write(new.parent / "thumbs" / "light" / "old.jpg", b"old")
    db.connect(new).close()
    backup.restore(new, archive)

    restored = new.parent / "icu-files" / "alice" / "i1.fit"
    assert restored.read_bytes() == b"ride"
    assert (new.parent / "device-images" / "edge_850.png").read_bytes() == b"png"
    assert not (new.parent / "thumbs").exists()
    with closing(db.connect(new)) as c:
        assert c.execute("SELECT path FROM icu_files").fetchone()[0] == str(restored)
        assert db.get_setting(c, "travel_pending:alice") == ("1" if include_files else None)


def _health_entry(c, person="alice"):
    c.execute("INSERT OR IGNORE INTO persons (id, label) VALUES (?, ?)", (person, person))
    c.execute(
        "INSERT INTO health_entries (person_id, type, date, title, created_at, updated_at)"
        " VALUES (?, 'visit', '2026-01-02', 'Check-up', 'x', 'x')",
        (person,),
    )


def test_an_install_with_health_entries_only_is_not_empty(source, tmp_path):
    archive = backup.export(source[0], tmp_path / "out").path
    path = tmp_path / "h" / "trailbook.db"
    with closing(db.connect(path)) as c:
        assert backup.is_empty_install(path)
        _health_entry(c)
    assert not backup.is_empty_install(path)
    with pytest.raises(backup.BackupError, match="already has data"):
        backup.restore(path, archive)


def test_health_files_of_the_old_install_do_not_outlive_a_restore(source, tmp_path):
    path, _ = source
    _write(path.parent / "health-files" / "alice" / "2" / "3.pdf", b"exported doc")
    archive = backup.export(path, tmp_path / "out").path
    live = _live_install(tmp_path)  # holds health-files/alice/1/1.pdf
    backup.restore(live, archive, replace=True)
    assert _tree(live.parent / "health-files") == {"alice/2/3.pdf": b"exported doc"}
    assert not (live.parent / backup.PREVIOUS_DIRS).exists()
    # an archive without any: the folder goes
    shutil.rmtree(path.parent / "health-files")
    bare = backup.export(path, tmp_path / "out2").path
    backup.restore(live, bare, replace=True)
    assert not (live.parent / "health-files").exists()
