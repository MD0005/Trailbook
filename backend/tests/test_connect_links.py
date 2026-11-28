"""The link between a Garmin Connect activity and the local one (garmin_activities)."""

import json
from contextlib import closing

from trailbook import db, importer


def _activity(c, uid, person="anna", start="2026-01-01T07:00:00Z", name=None, source=None):
    return c.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, category, activity_type,
                                   name, name_source, importer_version)
           VALUES (?, ?, ?, 'run', 'run', ?, ?, 1)""",
        (person, uid, start, name, source),
    ).lastrowid


def _connect(c, gid, local, *, person="anna", start="2026-01-01 07:00:30", status="matched",
             rel=None, name=None):  # fmt: skip
    c.execute(
        """INSERT INTO garmin_activities (person_id, activity_id, start_gmt, name, status,
               file_rel, fetched_at, summary, trailbook_id, details_at)
           VALUES (?, ?, ?, ?, ?, ?, 'x', ?, ?, 'x')""",
        (person, gid, start, name or f"Title {gid}", status, rel,
         json.dumps({"activityId": gid}), local),
    )  # fmt: skip


def _file(c, rel, activity_id, person="anna"):
    return c.execute(
        """INSERT INTO files (person_id, rel_path, size, mtime, status, activity_id,
               first_seen, last_seen) VALUES (?, ?, 1, 0, 'imported', ?, 'x', 'x')""",
        (person, rel, activity_id),
    ).lastrowid


def _link(c, gid):
    return tuple(c.execute(
        "SELECT trailbook_id, details_at FROM garmin_activities WHERE activity_id = ?", (gid,)
    ).fetchone())  # fmt: skip


def _people(c):
    c.execute("INSERT INTO persons (id, label) VALUES ('anna', 'Anna'), ('ben', 'Ben')")


def test_a_deleted_activity_leaves_nothing_to_the_next_one(conn):
    _people(conn)
    old = _activity(conn, "a")
    _connect(conn, 1, old)
    importer.delete_activity(conn, old)
    new = _activity(conn, "b", person="ben", start="2026-06-01T07:00:00Z")
    assert new == old  # SQLite gives the id again
    assert _link(conn, 1)[0] is None
    importer.apply_connect_title(conn, new)
    assert conn.execute("SELECT name FROM activities").fetchone()[0] is None
    # the row stays: Garmin does not deliver the deleted activity again
    assert conn.execute("SELECT COUNT(*) FROM garmin_activities").fetchone()[0] == 1


def test_a_forgotten_and_reimported_activity_finds_its_matched_data(conn):
    _people(conn)
    first = _activity(conn, "a")
    _connect(conn, 1, first)
    _activity(conn, "keeps-the-id-taken", start="2026-02-01T07:00:00Z")
    importer.forget_file(conn, _file(conn, "anna/a.fit", first))
    again = _activity(conn, "a")
    assert again != first
    importer.apply_connect_name(conn, _file(conn, "anna/a.fit", again))
    assert _link(conn, 1) == (again, None)  # its details are asked for again
    name = conn.execute("SELECT name FROM activities WHERE id = ?", (again,)).fetchone()[0]
    assert name == "Title 1"


def test_upgrade_clears_wrong_links_and_takes_their_titles_back(tmp_path, monkeypatch):
    path = tmp_path / "t.db"
    monkeypatch.setattr(db, "MIGRATIONS", db.MIGRATIONS[:49])
    monkeypatch.setattr(db, "SCHEMA_VERSION", 49)
    with closing(db.connect(path)) as c:
        _people(c)
        # right: matched by start; downloaded and linked by its file
        matched = _activity(c, "m", name="Title 1", source="garmin")
        _connect(c, 1, matched)
        downloaded = _activity(c, "d", start="2026-03-01T07:00:00Z", name="Title 2",
                               source="garmin")  # fmt: skip
        _file(c, "@uploads/anna/garmin-2.zip", downloaded)
        _connect(c, 2, downloaded, start=None, status="downloaded",
                 rel="@uploads/anna/garmin-2.zip")  # fmt: skip
        # wrong: the id of a deleted activity is another one's now
        reused = _activity(c, "r", person="ben", start="2026-06-01T07:00:00Z", name="Title 3",
                           source="garmin")  # fmt: skip
        _connect(c, 3, reused, start="2026-05-01 07:00:00")
        # wrong: the activity is gone
        _connect(c, 4, 999, start="2026-07-01 07:00:00")
        # lost: its activity came back under another id
        lost = _activity(c, "l", start="2026-08-01T07:00:20Z")
        _connect(c, 5, None, start="2026-08-01 07:00:00")
        # wrong link, but the person's activity has a name from its file: kept
        own = _activity(c, "o", person="ben", start="2026-09-01T07:00:00Z", name="Mine",
                        source="file")  # fmt: skip
        _connect(c, 6, own, name="Mine", start="2026-05-02 07:00:00")
    monkeypatch.undo()
    with closing(db.connect(path)) as c:
        assert _link(c, 1) == (matched, "x") and _link(c, 2) == (downloaded, "x")
        assert _link(c, 3) == (None, None) and _link(c, 4) == (None, None)
        assert _link(c, 5) == (lost, None) and _link(c, 6) == (None, None)
        names = dict(c.execute("SELECT id, name FROM activities").fetchall())
        assert names == {matched: "Title 1", downloaded: "Title 2", reused: None,
                         lost: "Title 5", own: "Mine"}  # fmt: skip
        assert c.execute("PRAGMA foreign_key_check").fetchall() == []
        # the link is enforced now
        importer.delete_activity(c, matched)
        assert _link(c, 1)[0] is None


def test_lookups_use_indexes(conn):
    for sql in (
        "SELECT id FROM files WHERE activity_id = 1",
        "SELECT summary FROM garmin_activities WHERE summary IS NOT NULL AND (trailbook_id = 1"
        " OR file_rel IN (SELECT rel_path FROM files WHERE activity_id = 1))",
    ):
        plan = " ".join(r[3] for r in conn.execute("EXPLAIN QUERY PLAN " + sql))
        assert "SCAN" not in plan, plan
