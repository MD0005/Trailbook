from trailbook import db, storage


def test_new_records_before_the_first_day_old_snapshot(tmp_path):
    c = db.connect(tmp_path / "t.db")
    c.execute("INSERT INTO persons (id, label) VALUES ('a', 'A')")
    now = 1_000_000.0
    add = (
        "INSERT INTO files (person_id, rel_path, size, mtime, status, first_seen, last_seen) "
        "VALUES ('a', ?, 1, 0, 'ok', 'x', 'x')"
    )

    def new(at):
        counted = storage.with_new(c, storage.records(c), at)
        return counted.get("since"), counted["groups"][0]["rows"][0].get("new")

    storage.snapshot(c, now)  # nothing yet
    c.execute(add, ("1.fit",))
    assert new(now + 3600) == (now, {"a": 1})
    storage.snapshot(c, now + 7200)
    c.execute(add, ("2.fit",))
    # a day later: the newest snapshot a day old, not the oldest one
    assert new(now + 7200 + 86400) == (now + 7200, {"a": 1})
    c.close()
