"""Size and path limits for files read from folders, ZIPs, uploads and restore archives."""

import gzip
import io
import zipfile

import pytest
from starlette.testclient import TestClient

from trailbook import api, backup, db, importer, trackfile
from trailbook.api import create_app


def test_gunzip_stops_at_the_limit(monkeypatch):
    monkeypatch.setattr(trackfile, "MAX_UNPACKED_BYTES", 1000)
    assert trackfile.gunzip(gzip.compress(b"a" * 1000)) == b"a" * 1000
    with pytest.raises(trackfile.TrackFileError, match="too large"):
        trackfile.gunzip(gzip.compress(b"a" * 1001))  # a few bytes packed, a lot unpacked
    with pytest.raises(trackfile.TrackFileError, match="damaged"):
        trackfile.gunzip(gzip.compress(b"abc" * 50)[:-6])  # cut off
    assert trackfile.gunzip(b"plain") == b"plain"
    assert trackfile.gunzip(gzip.compress(b"ab") + gzip.compress(b"cd")) == b"abcd"


def test_read_file_bytes_limits(tmp_path, monkeypatch):
    root = tmp_path / "root"
    root.mkdir()
    (root / "a.fit").write_bytes(b"x" * 10)
    assert importer.read_file_bytes(root, "a.fit", "") == b"x" * 10

    monkeypatch.setattr(trackfile, "MAX_UNPACKED_BYTES", 5)
    with pytest.raises(trackfile.TrackFileError, match="too large"):
        importer.read_file_bytes(root, "a.fit", "")
    with zipfile.ZipFile(root / "z.zip", "w") as z:
        z.writestr("in.fit", b"y" * 10)
    with pytest.raises(trackfile.TrackFileError, match="too large"):
        importer.read_file_bytes(root, "z.zip", "in.fit")


def test_read_file_bytes_stays_in_the_folder(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "secret.fit"
    outside.write_bytes(b"x")
    try:
        (root / "link.fit").symlink_to(outside)
    except OSError:
        pytest.skip("no permission to make symbolic links")
    with pytest.raises(OSError, match="outside"):
        importer.read_file_bytes(root, "link.fit", "")
    with pytest.raises(OSError, match="outside"):
        importer.read_file_bytes(root, "../secret.fit", "")


def test_restore_stops_when_a_file_is_bigger_than_its_manifest(tmp_path, monkeypatch):
    archive = tmp_path / "a.zip"
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("files/uploads/x.fit", b"z" * 5000)
    monkeypatch.setattr(backup, "CHUNK", 1000)
    entry = {"size": 1500, "sha256": "0" * 64}  # the manifest says less than the file holds
    target = tmp_path / "out" / "x.fit"
    with zipfile.ZipFile(archive) as zf, pytest.raises(backup.BackupError, match="damaged"):
        backup._extract(zf, "files/uploads/x.fit", entry, target)
    assert not target.exists() and not list(target.parent.glob("*.part"))


def test_upload_over_the_limit(tmp_path, monkeypatch):
    db_path = tmp_path / "data" / "t.db"
    c = db.connect(db_path)
    c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    c.close()
    client = TestClient(create_app(db_path))
    monkeypatch.setattr(api, "_UPLOAD_MAX", 100)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("a.fit", b"q" * 500)
    r = client.post("/api/uploads?person=alice&name=x.zip", content=buf.getvalue())
    assert r.status_code == 413
    assert not list((tmp_path / "data" / "uploads").rglob("*.zip"))

    part = "cd" * 16
    r = client.post(f"/api/uploads/part?part={part}&offset=0", content=b"x" * 500)
    assert r.status_code == 413
    assert not list((tmp_path / "data" / "upload-parts").glob("*.part"))


def test_upload_needs_free_space(tmp_path, monkeypatch):
    db_path = tmp_path / "data" / "t.db"
    c = db.connect(db_path)
    c.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    c.close()
    client = TestClient(create_app(db_path))
    monkeypatch.setattr(api, "_UPLOAD_FREE_MARGIN", 1 << 60)  # more than any disk has
    r = client.post("/api/uploads?person=alice&name=x.fit", content=b"x" * 50)
    assert r.status_code == 507
