"""Training load, best efforts, fitness model and the training API."""

from __future__ import annotations

import json
import math
import statistics

import pytest

from trailbook import analysis, db, streams


def test_resample_fills_short_gaps_only():
    out = analysis.resample_1hz([0, 2, 20], [100, 110, 120], max_gap=5)
    assert out[0] == 100 and out[1] == 100 and out[2] == 110
    assert out[3] is None and out[19] is None and out[20] == 120


def test_best_mean_skips_windows_with_gaps():
    series = [100.0] * 10 + [None] + [300.0] * 5
    assert analysis.best_mean(series, 5) == 300.0
    assert analysis.best_mean(series, 6) == 100.0
    assert analysis.best_mean(series, 20) is None


def test_best_time_for_distance_interpolates():
    time = list(range(0, 1001))
    distance = [t * 4.0 for t in time]  # 4 m/s
    assert analysis.best_time_for_distance(time, distance, 1000) == pytest.approx(250, abs=0.01)
    assert analysis.best_time_for_distance(time, distance, 5000) is None


def test_best_stretches_may_end_on_a_sample():
    # the fastest 400 m ends at the last sample and starts between two samples
    time, distance = [0, 10, 50, 51], [0, 100, 500, 550]
    seconds, start = analysis.best_time_for_distance_at(time, distance, 400)
    assert (seconds, start) == (pytest.approx(36), pytest.approx(15))
    # the longest distance within 36 s: the same stretch
    metres, start = analysis.best_distance_in_at(time, distance, 36)
    assert (metres, start) == (pytest.approx(400), pytest.approx(15))


def test_hr_load_counts_the_time_without_samples():
    th = analysis.Thresholds(hr_max=190, hr_rest=50, lthr=170)
    # one measured minute of an hour at threshold heart rate
    assert analysis.hr_tss([170.0] * 60, th, 3600, 170) == pytest.approx(100, abs=0.5)
    assert analysis.hr_tss([170.0] * 60, th, 3600) == pytest.approx(100, abs=0.5)
    assert analysis.hr_tss([170.0] * 1800, th, 3600, 50) == pytest.approx(50, abs=0.5)
    # samples beyond the timer time add nothing
    assert analysis.hr_tss([170.0] * 3600, th, 1800, 170) == pytest.approx(100, abs=0.5)


def test_load_from_power_needs_power_for_most_of_the_activity():
    th = analysis.Thresholds(hr_max=190, hr_rest=50, lthr=170, ftp=200)
    activity = {"time_s": 3600, "timer_s": 3600, "category": "ride", "avg_hr": 170,
                "avg_speed": 8.0, "indoor": 0}  # fmt: skip
    time = list(range(3600))
    hr = [170.0] * 3600
    most = [200.0] * 3000 + [None] * 600
    a = analysis.analyse(activity, {"time": time, "hr": hr, "power": most}, th)
    assert a.method == "power"
    dropped = [200.0] * 600 + [None] * 3000
    a = analysis.analyse(activity, {"time": time, "hr": hr, "power": dropped}, th)
    assert (a.method, a.load) == ("hr", pytest.approx(100, abs=0.5))
    # nothing else to go by: the measured power stands for the whole time
    a = analysis.analyse({**activity, "avg_hr": None}, {"time": time, "power": dropped}, th)
    assert (a.method, a.load) == ("power", pytest.approx(100, abs=0.5))


def test_normalized_power_of_steady_effort_is_the_power():
    assert analysis.normalized_power([200.0] * 600) == pytest.approx(200)


def test_hr_tss_is_100_for_one_hour_at_threshold():
    th = analysis.Thresholds(hr_max=190, hr_rest=50, lthr=170)
    assert analysis.hr_tss([170.0] * 3600, th) == pytest.approx(100, abs=0.5)
    assert analysis.hr_tss([170.0] * 1800, th) == pytest.approx(50, abs=0.5)
    assert analysis.hr_tss([120.0] * 3600, th) < 50


def test_monotony_and_strain():
    loads = [0] * 7 + [100] * 7 + [0]
    days = [{"date": f"2026-01-{k + 1:02d}", "load": v} for k, v in enumerate(loads)]
    analysis.add_monotony(days)
    sd = statistics.pstdev
    assert days[5]["monotony"] is None  # fewer than 7 days
    assert days[6]["monotony"] is None and days[6]["strain"] is None  # 7 days without load
    one = days[7]  # one day of 100 in 7
    assert one["monotony"] == pytest.approx((100 / 7) / sd([0] * 6 + [100]), abs=0.01)
    assert one["strain"] == pytest.approx(100 * one["monotony"], abs=1)
    assert days[13]["monotony"] == analysis.MONOTONY_MAX  # 7 days alike
    assert days[14]["monotony"] == pytest.approx((600 / 7) / sd([100] * 6 + [0]), abs=0.01)
    assert analysis.MONOTONY_MAX > days[14]["monotony"] > 2  # a rest day: under the cap


def test_critical_speed_and_power():
    # a runner with CS 4 m/s and D' 200 m: each best time is (d - 200) / 4
    run = [((d - 200) / 4, d) for d in (400, 1000, 1609.344, 5000)]
    cs, d_prime = analysis.critical_model(run)
    assert cs == pytest.approx(4) and d_prime == pytest.approx(200)
    # a rider with CP 250 W and W' 20 kJ: the best mean power over t is 250 + 20000 / t
    power = [(t, (250 + 20000 / t) * t) for t in (120, 300, 600, 1200)]
    cp, w_prime = analysis.critical_model(power)
    assert cp == pytest.approx(250) and w_prime == pytest.approx(20000)
    assert analysis.critical_model(run[:2]) is None  # too few
    assert analysis.critical_model([(100, 500), (200, 1000), (300, 1500)]) is None  # D' 0


def test_hr_tss_weighs_by_sex():
    # an hour at threshold is 100 for both; women's weights rise less steeply, so easy
    # minutes count more and minutes above threshold less than with the men's
    kw = {"hr_max": 190, "hr_rest": 50, "lthr": 170}
    men, women, unset = (analysis.Thresholds(**kw, sex=s) for s in ("male", "female", None))
    assert analysis.hr_tss([170.0] * 3600, women) == pytest.approx(100, abs=0.5)
    easy = [120.0] * 3600
    assert analysis.hr_tss(easy, women) > analysis.hr_tss(easy, men)
    assert analysis.hr_tss(easy, unset) == analysis.hr_tss(easy, men)
    hard = [185.0] * 3600
    assert analysis.hr_tss(hard, women) < analysis.hr_tss(hard, men)


def test_thresholds_history_and_estimates():
    rows = [
        {"valid_from": "2025-01-01", "hr_max": 190, "hr_rest": None, "lthr": None, "ftp": 250,
         "threshold_pace": None, "swim_css": None, "weight": None},
        {"valid_from": "2026-01-01", "hr_max": None, "hr_rest": 45, "lthr": 172, "ftp": None,
         "threshold_pace": 270, "swim_css": None, "weight": None},
    ]  # fmt: skip
    early = analysis.thresholds_for(rows, "2024-06-01", auto_max=180)
    assert early.hr_max == 180 and early.sources["hr_max"] == "auto"
    assert early.hr_rest == 60 and early.lthr == 162 and early.ftp is None
    mid = analysis.thresholds_for(rows, "2025-06-01", auto_max=180)
    assert (mid.hr_max, mid.ftp, mid.lthr) == (190, 250, 171)
    late = analysis.thresholds_for(rows, "2026-03-01", auto_max=180)
    assert (late.hr_max, late.hr_rest, late.lthr, late.ftp, late.threshold_pace) == (
        190, 45, 172, 250, 270,
    )  # fmt: skip


def test_fitness_series_constant_load_converges():
    loads = {f"2026-01-{d:02d}": 50.0 for d in range(1, 32)}
    s = analysis.fitness_series(loads, until=analysis.date(2026, 1, 31))
    assert len(s) == 31
    k = 1 - math.exp(-1 / 7)
    assert s[0]["atl"] == pytest.approx(50 * k, abs=0.1)
    assert s[-1]["atl"] > s[-1]["ctl"] > 0
    assert s[0]["tsb"] == 0  # form is from yesterday's values


# ---- with a database ---------------------------------------------------------------------


def _activity(c, pid, day, group="run", atype="run", hr=150.0, seconds=3600, speed=3.0, power=None):
    cur = c.execute(
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, category,
                                   activity_type, time_s, timer_s, distance_m, avg_speed,
                                   avg_hr, max_hr, importer_version)
           VALUES (?, ?, ?, 3600, ?, ?, ?, ?, ?, ?, ?, ?, 1)""",
        (
            pid, f"{pid}-{day}-{atype}", f"{day}T08:00:00Z", group, atype, seconds, seconds,
            seconds * speed, speed, hr, hr + 20,
        ),
    )  # fmt: skip
    aid = cur.lastrowid
    time = list(range(0, seconds + 1))
    channels = {
        "time": (time, "f64"),
        "hr": ([hr] * len(time), "f32"),
        "distance": ([t * speed for t in time], "f32"),
    }
    if power:
        channels["power"] = ([power] * len(time), "f32")
    for name, (values, kind) in channels.items():
        enc, blob = streams.encode(values, kind)
        c.execute(
            "INSERT INTO streams (activity_id, channel, encoding, length, data) VALUES (?,?,?,?,?)",
            (aid, name, enc, len(values), blob),
        )
    return aid


@pytest.fixture
def tdb(tmp_path):
    path = tmp_path / "t.db"
    c = db.connect(path)
    c.execute("INSERT INTO persons (id, label) VALUES ('anna', 'Anna')")
    _activity(c, "anna", "2026-01-05")
    _activity(c, "anna", "2026-01-06", speed=3.5)
    _activity(c, "anna", "2026-02-01", group="ride", atype="road_ride", speed=8, power=200)
    yield path, c
    c.close()


def test_backfill_computes_load_and_efforts(tdb):
    _, c = tdb
    assert analysis.backfill(c) == 3
    rows = c.execute("SELECT activity_type, load, load_method FROM activities").fetchall()
    assert all(r["load_method"] == "hr" and r["load"] > 0 for r in rows)
    kinds = {r[0] for r in c.execute("SELECT DISTINCT kind FROM best_efforts")}
    assert kinds == {"hr", "pace", "power", "ride", "speed", "within"}
    # every effort knows where it happened
    assert c.execute("SELECT COUNT(*) FROM best_efforts WHERE end_s <= start_s").fetchone()[0] == 0
    five_k = c.execute(
        "SELECT MIN(value) FROM best_efforts WHERE kind = 'pace' AND key = 5000"
    ).fetchone()[0]
    assert five_k == pytest.approx(5000 / 3.5, abs=1)
    # nothing left to do; thresholds change → everything again, now with FTP for the ride
    assert analysis.backfill(c) == 0
    c.execute(
        "INSERT INTO person_thresholds (person_id, valid_from, ftp)"
        " VALUES ('anna', '2026-01-01', 250)"
    )
    assert analysis.reset_person(c, "anna") == 3
    analysis.backfill(c)
    ride = c.execute("SELECT load, load_method FROM activities WHERE category = 'ride'").fetchone()
    assert ride["load_method"] == "power"
    assert ride["load"] == pytest.approx(100 * (200 / 250) ** 2, abs=0.5)


def test_only_the_chosen_days_and_years(tdb):
    from starlette.testclient import TestClient

    from trailbook import api

    path, c = tdb
    for year in (2024, 2025):
        _activity(c, "anna", f"{year}-06-01")
    fid = c.execute(
        """INSERT INTO files (person_id, rel_path, size, mtime, status, first_seen, last_seen)
           VALUES ('anna', 'm.fit', 1, 1, 'imported', '2026-01-01', '2026-01-01')"""
    ).lastrowid
    for day, steps in (("2024-06-01", 1000), ("2025-06-01", 2000), ("2026-01-04", 3000),
                       ("2026-01-05", 4000)):  # fmt: skip
        c.execute(
            "INSERT INTO daily_parts (file_id, day, metric, value, n) VALUES (?, ?, ?, ?, 1)",
            (fid, day, "steps:walking", steps),
        )
    analysis.backfill(c)
    with TestClient(api.create_app(path)) as client:
        f = client.get("/api/fitness?person=anna&years=2024,2026").json()
        assert {d["date"][:4] for d in f["series"]} == {"2024", "2026"}

        def steps(query):
            r = client.get(f"/api/stats/totals?person=anna&by=month&steps=1&{query}").json()
            return sum(s["steps"] for s in r["steps"])

        assert steps("from=2026-01-05&to=2026-01-05") == 4000
        assert steps("years=2024,2026") == 8000
        acts = client.get(
            "/api/stats/activities?person=anna&years=2024,2026"
            "&steps_from=2024-01-01&steps_to=2026-12-31"
        ).json()
        assert acts["steps"] == 8000


def test_training_api(tdb):
    from starlette.testclient import TestClient

    from trailbook import api

    path, c = tdb
    analysis.backfill(c)
    with TestClient(api.create_app(path)) as client:
        f = client.get("/api/fitness?person=anna").json()
        assert f["series"][0]["date"] == "2026-01-05" and f["methods"]["hr"] == 3
        assert f["thresholds"]["hr_max"] == 170 and f["thresholds"]["sources"]["hr_max"] == "auto"
        assert client.get("/api/fitness?person=nobody").status_code == 400
        assert f["series"][0]["vo2_run"] is None  # no VO2 max from the files yet
    # VO2 max from the FIT files: each day shows the latest estimate of its sport
    c.execute("""UPDATE activities SET fit_metrics = '{"vo2max": 55.4}'
                 WHERE start_time_utc LIKE '2026-01-05%'""")
    c.execute("""UPDATE activities SET fit_metrics = '{"vo2max": 58.0}' WHERE category = 'ride'""")
    c.commit()
    with TestClient(api.create_app(path)) as client:
        days = {d["date"]: d for d in client.get("/api/fitness?person=anna").json()["series"]}
        assert days["2026-01-04" if "2026-01-04" in days else "2026-01-05"]["vo2_ride"] is None
        assert days["2026-01-20"]["vo2_run"] == 55.4 and days["2026-01-20"]["vo2_ride"] is None
        assert days["2026-02-01"]["vo2_ride"] == 58.0
        assert days["2026-01-05"]["drift_run"] is None  # no durability yet
    # Durability: the drift of each Easy / Long session in %, runs and rides apart, the median
    # only from the 5th
    c.execute("UPDATE activities SET workout = 'easy', durability_drift = 0.042")
    c.execute("UPDATE activities SET workout = 'intervals' WHERE category = 'ride'")
    c.commit()
    with TestClient(api.create_app(path)) as client:
        days = {d["date"]: d for d in client.get("/api/fitness?person=anna").json()["series"]}
        run = days["2026-01-05"]
        assert run["drift_run"] == 4.2 and run["drift_run_median"] is None and run["drift_run_id"]
        assert run["drift_ride"] is None  # a run, not a ride
        assert run["drift_run_temp"] is None and run["drift_run_hrv"] is None  # no weather, no HRV
        assert days["2026-02-01"]["drift_ride"] is None  # intervals: not a steady session
        assert days["2026-01-07"]["drift_run"] is None  # no session that day
    c.execute("UPDATE activities SET workout = 'easy' WHERE category = 'ride'")
    c.execute("""UPDATE activities SET weather = '{"version": 1, "temp": 24.46, "points": 1}'""")
    c.commit()
    with TestClient(api.create_app(path)) as client:
        days = {d["date"]: d for d in client.get("/api/fitness?person=anna").json()["series"]}
        assert days["2026-02-01"]["drift_ride"] == 4.2 and days["2026-02-01"]["drift_run"] is None
        assert days["2026-01-05"]["drift_run_temp"] == 24.5  # the air of its weather, in °C
        assert days["2026-01-05"]["drift_run_indoor"] is False

        cal = client.get("/api/calendar?from=2026-01-01&to=2026-01-31&person=anna").json()
        assert [a["day"] for a in cal["activities"]] == ["2026-01-05", "2026-01-06"]

        tot = client.get("/api/stats/totals?person=anna&by=month").json()
        assert [(r["period"], r["count"]) for r in tot["rows"]] == [("2026-01", 2), ("2026-02", 1)]
        runs = client.get("/api/stats/totals?person=anna&type=g:run").json()
        assert sum(r["count"] for r in runs["rows"]) == 2
        parts = client.get("/api/stats/totals?person=anna&by=year&parts=1&steps=1").json()
        assert {(p["part"], p["count"]) for p in parts["parts"]} == {("run", 2), ("ride", 1)}
        assert parts["steps"] == []
        acts = client.get("/api/stats/activities?person=anna").json()
        assert len(acts["items"]) == 3 and acts["fields"][1] == "start"
        assert acts["items"][0][1] == "2026-01-05T09:00:00" and acts["steps"] is None

        rec = client.get("/api/stats/records?person=anna").json()
        assert rec["filtered"] is False
        best5k = next(r for r in rec["run"] if r["kind"] == "pace" and r["key"] == 5000)
        assert best5k["ever"][0]["value"] == pytest.approx(5000 / 3.5, abs=1)
        assert best5k["range"] is None
        assert {r["kind"] for r in rec["ride"]} >= {"ride", "power"}
        assert set(rec["critical"]) == {"run", "power", "min_points"}
        rec = client.get("/api/stats/records?person=anna&years=2025").json()
        assert rec["filtered"] is True and all(r["range"] is None for r in rec["run"])
        assert client.get("/api/stats/records?person=nobody").status_code == 400

        assert client.put("/api/thresholds/anna", json={"hr_max": 400}).status_code == 400
        r = client.put(
            "/api/thresholds/anna", json={"valid_from": "2026-01-01", "lthr": 160, "ftp": 250}
        ).json()
        assert r["rows"][0]["lthr"] == 160 and r["effective"]["sources"]["lthr"] == "set"
        assert r["pending"] == 3  # recomputed by the background job
        r = client.delete("/api/thresholds/anna/2026-01-01").json()
        assert r["rows"] == []
        assert isinstance(r["lthr_by_sport"], dict)  # the watch's, of running and cycling

        detail = client.get("/api/activities/1").json()
        assert detail["best_efforts"] and "load" in detail
        assert all("record" in e and "start_s" in e for e in detail["best_efforts"])
        recs = client.get("/api/activities/1/records?range=all").json()["records"]
        assert any(r["kind"] == "pace" and r["key"] == 5000 for r in recs)
        assert client.get("/api/activities/1/records?range=30d").status_code == 200
        assert client.get("/api/activities/1/records?range=bad").status_code == 400


# ---- thresholds: set in Settings > watch > estimate ------------------------------------------


def test_thresholds_priority_set_watch_estimate():
    rows = [{"valid_from": "2026-01-01", **dict.fromkeys(analysis.THRESHOLD_FIELDS), "ftp": 250}]
    watch = {"hr_max": 190, "hr_rest": 47, "ftp": 200, "lthr": None}
    th = analysis.thresholds_for(rows, "2026-02-01", auto_max=200, watch=watch)
    assert (th.ftp, th.sources["ftp"]) == (250, "set")  # own value replaces the watch
    assert (th.hr_max, th.sources["hr_max"]) == (190, "watch")  # watch beats the estimate
    assert (th.hr_rest, th.sources["hr_rest"]) == (47, "watch")
    assert th.sources["lthr"] == "auto"  # not on the watch: estimated from HR max
    assert th.lthr == round(190 * analysis.LTHR_SHARE_OF_MAX)


def test_watch_on_takes_latest_value_before_the_day():
    history = [
        ("2026-01-10", {"hr_max": 185, "ftp": None}),
        ("2026-03-01", {"hr_max": 190, "ftp": 210}),
    ]
    assert analysis.watch_on(history, "2026-02-01") == ({"hr_max": 185, "ftp": 210}, "2026-01-10")
    assert analysis.watch_on(history, "2026-04-01")[0] == {"hr_max": 190, "ftp": 210}
    assert analysis.watch_on(history, "2025-12-01") == ({"hr_max": 185, "ftp": 210}, None)


def test_threshold_warnings_missing_accepted_and_stale(tdb):
    from starlette.testclient import TestClient

    from trailbook import api

    path, c = tdb
    analysis.backfill(c)
    # No watch values: HR max from recorded HR and resting HR default are warnings.
    w = analysis.threshold_warnings(c, "anna")
    assert {x["field"] for x in w if x["kind"] == "missing"} == {"hr_max", "hr_rest"}
    assert analysis.threshold_warnings(c, "anna", accepted={"hr_max", "hr_rest"}) == []
    # Watch values only from two years later: the 2026 activities borrow them.
    c.execute(
        "UPDATE activities SET watch_hr_max = 190, watch_hr_rest = 48"
        " WHERE start_time_utc > '2026-02'"
    )
    c.execute("UPDATE activities SET start_time_utc = '2028-02-01T08:00:00Z' WHERE watch_hr_max")
    w = analysis.threshold_warnings(c, "anna")
    assert w == [{"kind": "stale", "year": "2026", "from": "2028-02-01"}]

    with TestClient(api.create_app(path)) as client:
        assert client.put("/api/thresholds/anna/accept", json={"field": "ftp"}).status_code == 400
        r = client.put("/api/thresholds/anna/accept", json={"field": "hr_rest"}).json()
        assert r["accepted"] == ["hr_rest"]
        f = client.get("/api/fitness?person=anna&to=2026-12-31").json()
        assert [x["kind"] for x in f["warnings"]] == ["stale"]
        r = client.put(
            "/api/thresholds/anna/accept", json={"field": "hr_rest", "accepted": False}
        ).json()
        assert r["accepted"] == []


def test_ftp_is_taken_from_the_same_sport_and_can_be_corrected(tdb):
    _, c = tdb
    run = _activity(c, "anna", "2026-03-01", power=390)
    ride = _activity(c, "anna", "2026-03-02", group="ride", atype="virtual_ride", speed=8,
                     power=200)  # fmt: skip
    c.execute("UPDATE activities SET watch_ftp = 430 WHERE id = ?", (run,))  # running power FTP
    c.execute("UPDATE activities SET watch_ftp = 260 WHERE id = (SELECT MIN(id) FROM activities"
              " WHERE category = 'ride')")  # fmt: skip

    def ftp(aid):
        a = c.execute("SELECT * FROM activities WHERE id = ?", (aid,)).fetchone()
        return analysis.activity_thresholds(c, a).ftp

    # the ride has no FTP in its file: the nearest ride FTP, not the run's (one day away)
    assert ftp(ride) == 260
    assert ftp(run) == 430
    c.execute("UPDATE activities SET ftp_override = 240 WHERE id = ?", (ride,))
    assert ftp(ride) == 240
    a = c.execute("SELECT * FROM activities WHERE id = ?", (ride,)).fetchone()
    assert analysis.activity_thresholds(c, a).sources["ftp"] == "activity"


def test_default_running_ftp_is_no_threshold(tdb):
    _, c = tdb
    easy = _activity(c, "anna", "2026-03-01", hr=125.0, power=190)
    c.execute("UPDATE activities SET watch_ftp = 200 WHERE id = ?", (easy,))
    ride = c.execute("SELECT id FROM activities WHERE category = 'ride'").fetchone()[0]
    c.execute("UPDATE activities SET watch_ftp = 200 WHERE id = ?", (ride,))

    def result(aid):
        analysis.analyse_one(c, aid)
        a = c.execute("SELECT * FROM activities WHERE id = ?", (aid,)).fetchone()
        return a["load_method"], a["load"], analysis.activity_thresholds(c, a).ftp

    # never another value: the load of the run comes from the heart rate; cycling keeps its FTP
    method, load, ftp = result(easy)
    assert (method, ftp) == ("hr", None) and load < 60
    assert result(ride) == ("power", 100, 200)

    # the watch measures one later: the early run keeps its load, the new ones use the power,
    # 200 W after it is a measured value
    for day, watt in (("2026-04-01", 250), ("2026-05-01", 200)):
        aid = _activity(c, "anna", day, power=200)
        c.execute("UPDATE activities SET watch_ftp = ? WHERE id = ?", (watt, aid))
        assert result(aid) == ("power", pytest.approx((200 / watt) ** 2 * 100, abs=0.1), watt)
    assert result(easy) == ("hr", load, None)

    # the person's own FTP, and the one of this activity, count also when they are 200 W
    c.execute("UPDATE activities SET ftp_override = 200 WHERE id = ?", (easy,))
    assert result(easy)[::2] == ("power", 200)
    c.execute("UPDATE activities SET ftp_override = NULL WHERE id = ?", (easy,))
    c.execute("INSERT INTO person_thresholds (person_id, valid_from, ftp)"
              " VALUES ('anna', '2026-01-01', 200)")  # fmt: skip
    assert result(easy)[::2] == ("power", 200)


def test_running_ftp_that_never_moved_is_no_threshold(tdb):
    _, c = tdb
    c.execute("INSERT INTO persons (id, label) VALUES ('ola', 'Ola')")

    def runs(watts_by_day):
        c.execute("DELETE FROM activities WHERE person_id = 'ola'")
        for i, (day, watt) in enumerate(watts_by_day):
            c.execute(
                """INSERT INTO activities (person_id, fit_uid, start_time_utc, category,
                                           activity_type, watch_ftp, importer_version)
                   VALUES ('ola', ?, ?, 'run', 'run', ?, 1)""",
                (f"ola-{i}", f"{day}T08:00:00Z", watt),
            )
        return analysis.run_default_ftp(c, "ola")

    days = [f"2026-{m:02d}-{d:02d}" for m in range(1, 8) for d in (5, 10, 15)]  # 21 runs, 6 months
    # one value from the first run on, over many runs and months: the watch never measured it
    assert runs([(d, 300) for d in days]) == (300, None)
    # then a measured one: the steady value up to it
    assert runs([*[(d, 300) for d in days], ("2026-08-01", 320)]) == (300, "2026-08-01T08:00:00Z")
    # a measured one moves: the first value kept only a few weeks
    assert runs([(d, 300 if d < "2026-02-01" else 310) for d in days]) is None
    # too few runs or too short to tell: kept
    assert runs([(d, 300) for d in days[:10]]) is None
    # Garmin's 200 W from the first run on
    assert runs([("2026-01-05", 200), ("2026-01-10", 410)]) == (200, "2026-01-10T08:00:00Z")


def test_default_running_ftp_counts_when_there_is_nothing_else(tdb):
    _, c = tdb
    aid = _activity(c, "anna", "2026-03-01", power=200)
    c.execute("DELETE FROM streams WHERE activity_id = ? AND channel = 'hr'", (aid,))
    c.execute("UPDATE activities SET watch_ftp = 200, avg_hr = NULL WHERE id = ?", (aid,))
    analysis.analyse_one(c, aid)
    a = c.execute("SELECT * FROM activities WHERE id = ?", (aid,)).fetchone()
    assert (a["load_method"], a["load"], a["load_estimated"]) == ("power", 100, 1)


def test_heart_rate_load_takes_the_persons_sex(tdb):
    _, c = tdb
    aid = _activity(c, "anna", "2026-03-01")
    a = c.execute("SELECT * FROM activities WHERE id = ?", (aid,)).fetchone()
    assert analysis.activity_thresholds(c, a).sex is None
    c.execute("UPDATE persons SET sex = 'female' WHERE id = 'anna'")
    assert analysis.activity_thresholds(c, a).sex == "female"


def test_time_in_zones_from_the_stream():
    from trailbook.analysis import time_in_stream_zones

    bounds = [100, 120, 140, 160, 180, 200]  # below z1 | z1 … z5
    time = [0, 1, 2, 3, 4, 64, 65]  # a 60 s pause after the 5th sample counts 1 s
    hr = [90, 110, 130, 150, 210, 170, None]
    assert time_in_stream_zones(time, hr, bounds) == [1, 1, 1, 1, 1, 1, 0]


def test_virtual_ride_gets_zones_from_the_nearest_ride(tdb):
    _, c = tdb
    outdoor = _activity(c, "anna", "2026-01-20", group="ride", atype="road_ride", power=200)
    z = {"hr": {"times": [0, 1, 1, 1, 1, 1, 0], "bounds": [100, 120, 140, 160, 180, 200]},
         "power": {"times": [0, 1, 1, 1], "bounds": [0, 150, 250, 4000]}}  # fmt: skip
    c.execute("UPDATE activities SET zones = ? WHERE id = ?", (json.dumps(z), outdoor))
    virtual = _activity(c, "anna", "2026-01-25", group="ride", atype="virtual_ride", hr=150,
                        power=200)  # fmt: skip
    analysis.analyse_one(c, virtual)
    row = c.execute("SELECT zones FROM activities WHERE id = ?", (virtual,)).fetchone()
    got = json.loads(row[0])
    assert got["hr"]["computed"] and got["hr"]["from"] == "2026-01-20T08:00:00Z"
    assert got["hr"]["times"][3] == 3600  # 150 bpm: zone 3
    assert got["power"]["times"][2] == 3600  # 200 W: zone 2
    # computed zones are never borrowed by another activity
    other = _activity(c, "anna", "2026-01-26", group="ride", atype="virtual_ride", power=200)
    c.execute("UPDATE activities SET zones = NULL WHERE id = ?", (outdoor,))
    analysis.analyse_one(c, other)
    assert c.execute("SELECT zones FROM activities WHERE id = ?", (other,)).fetchone()[0] is None


def _ride(seconds: int, speed_at):
    """time, distance, lat, lon, device speed of a ride north at speed_at(t) m/s."""
    t = list(range(seconds))
    d, lat, lon, sp = [], [], [], []
    run = 0.0
    for s in t:
        v = speed_at(s)
        run += v if s else 0.0
        d.append(run)
        lat.append(50.0 + run / 111195.0)
        lon.append(20.0)
        sp.append(v)
    return t, d, lat, lon, sp


def test_top_speed_clean_ride():
    t, d, lat, lon, sp = _ride(600, lambda s: 12.0 if 200 <= s < 300 else 8.0)
    v, start = analysis.top_speed_at(t, d, 60, lat, lon, sp)
    assert v == pytest.approx(12.0, abs=0.05) and 200 <= start <= 240


def test_top_speed_smart_recording():
    # a sample every 8 s at a steady 7 m/s, 1 min at 9 m/s in the middle
    ride = _ride(900, lambda s: 9.0 if 400 <= s < 460 else 7.0)
    t, d, lat, lon, sp = ([x[k] for k in range(0, 900, 8)] for x in ride)
    v, _ = analysis.top_speed_at(t, d, 60, lat, lon, sp)
    assert v == pytest.approx(9.0, abs=0.3)
    # samples 20 s apart: too far to trust
    t, d = ([x[k] for k in range(0, 900, 20)] for x in ride[:2])
    assert analysis.top_speed_at(t, d, 60) is None


def test_top_speed_ignores_gps_jumps():
    t, d, lat, lon, sp = _ride(600, lambda s: 8.0)
    # a jump of the position: 150 m in one second, then back on track
    for k in range(300, 600):
        d[k] += 150
        lat[k] += 150 / 111195.0
    v, _ = analysis.top_speed_at(t, d, 60, lat, lon, sp)
    assert v == pytest.approx(8.0, abs=0.05)
    # a slow drift: the distance says 11 m/s, the device's own speed 8 m/s
    t, d, lat, lon, sp = _ride(300, lambda s: 11.0)
    sp = [8.0] * len(sp)
    assert analysis.top_speed_at(t, d, 60, lat, lon, sp) is None
    # the distance runs on, the track does not (positions frozen)
    t, d, lat, lon, sp = _ride(300, lambda s: 10.0)
    lat = [50.0] * len(lat)
    assert analysis.top_speed_at(t, d, 60, lat, lon, None) is None


def test_virtual_rides_have_own_records(tdb):
    from starlette.testclient import TestClient

    from trailbook import api

    path, c = tdb
    analysis.backfill(c)
    ride = c.execute("SELECT * FROM activities WHERE category = 'ride'").fetchone()
    cols = [k for k in ride.keys() if k not in ("id", "fit_uid")]
    c.execute(
        f"INSERT INTO activities ({', '.join(cols)}, fit_uid) SELECT "
        f"{', '.join(cols)}, 'virtual' FROM activities WHERE id = ?",
        (ride["id"],),
    )
    vid = c.execute("SELECT MAX(id) FROM activities").fetchone()[0]
    c.execute(
        "UPDATE activities SET activity_type = 'virtual_ride', indoor = 1, distance_m = 99000,"
        " start_time_utc = '2026-03-01T08:00:00Z' WHERE id = ?",
        (vid,),
    )
    c.execute(
        """INSERT INTO best_efforts (activity_id, kind, key, value, start_s, end_s)
           SELECT ?, kind, key, value * 0.5, start_s, end_s FROM best_efforts
           WHERE activity_id = ?""",
        (vid, ride["id"]),
    )
    with TestClient(api.create_app(path)) as client:
        rec = client.get("/api/stats/records?person=anna").json()["ride"]
        longest = {r["v"]: r["ever"][0]["activity_id"] for r in rec if r["kind"] == "longest"}
        assert longest == {0: ride["id"], 1: vid}  # each pool its own record
        power = [r for r in rec if r["kind"] == "power"]
        assert power and all(r["v"] == 0 and len(r["ever"]) == 2 for r in power)  # together
        a = client.get(f"/api/activities/{ride['id']}").json()
        lon = next(e for e in a["best_efforts"] if e["kind"] == "longest")
        assert lon["v"] == 0 and lon["record_activity"] == ride["id"]  # not the 99 km virtual


def test_distance_within_12_minutes():
    t = list(range(0, 1800, 2))
    d = [s * (4.0 if 300 <= s < 1020 else 3.0) for s in t]  # 4 m/s for 12 min: 2 880 m
    run = 0.0
    dist = []
    for k, s in enumerate(t):
        run += (4.0 if 300 <= s < 1020 else 3.0) * (2 if k else 0)
        dist.append(run)
    m, start = analysis.best_distance_in_at(t, dist, 720)
    assert m == pytest.approx(2880, abs=10) and 290 <= start <= 310
    assert analysis.best_distance_in_at(t[:100], dist[:100], 720) is None  # shorter than 12 min
    del d


def test_altitude_jumps_are_taken_out():
    t = list(range(10))
    alt = [100, 101, 102, 152, 153, 154, 155, 156, 157, 158]  # 50 m in a second: a jump
    clean = analysis.clean_altitude(t, alt)
    assert clean[3] == pytest.approx(102) and clean[-1] == pytest.approx(108)


def test_biggest_climb_allows_short_dips():
    # 0-2 km up 100 m, a 200 m dip of 10 m, up 60 m more; later a separate 40 m climb
    dist, alt = [], []
    for m in range(0, 2001, 50):
        dist.append(m), alt.append(m / 20)
    for m in range(2050, 2201, 50):
        dist.append(m), alt.append(100 - (m - 2000) / 20)
    for m in range(2250, 3401, 50):
        dist.append(m), alt.append(90 + (m - 2200) / 20)
    for m in range(3450, 6001, 50):
        dist.append(m), alt.append(150 - (m - 3400) / 50)
    gain, i0, i1 = analysis.biggest_climb(dist, alt)
    assert gain == pytest.approx(150, abs=3) and dist[i0] == 0 and dist[i1] == 3400


def test_steepest_km_skips_jumps():
    t = list(range(0, 2000))
    dist = [s * 3.0 for s in t]  # 3 m/s
    alt = [d * 0.05 if d < 3000 else 150 + (d - 3000) * 0.10 for d in dist]  # 5 %, then 10 %
    grade, start, end = analysis.steepest_at(t, dist, alt, 1000)
    assert grade == pytest.approx(10, abs=0.2) and start >= 1000
    # a jump of the altitude (400 m for 20 s) is taken out before, as in analyse()
    alt2 = [a + (400 if 500 <= s < 520 else 0) for s, a in zip(t, alt, strict=True)]
    clean = analysis.clean_altitude(t, alt2)
    assert analysis.steepest_at(t, dist, clean, 1000)[0] == pytest.approx(10, abs=0.2)
    # a distance jump: 1 km in a few seconds would be a climb faster than anyone - not counted
    dist3 = [d + (1000 if s >= 400 else 0) for s, d in zip(t, dist, strict=True)]
    alt3 = [a + (100 if s >= 400 else 0) for s, a in zip(t, alt, strict=True)]
    assert analysis.steepest_at(t, dist3, alt3, 1000)[0] == pytest.approx(10, abs=0.2)


def test_walk_steps_and_climbing():
    # a 20 min walk at 110 steps/min climbing 60 m over 1,5 km, with a 5 min pause (no steps)
    time = [float(t) for t in range(0, 600, 2)] + [float(t) for t in range(900, 1500, 2)]
    dist = [i * 2.5 for i in range(len(time))]
    alt = [100 + d * 0.04 for d in dist]
    cad = [110.0] * len(time)
    a = {"time_s": 1200, "timer_s": 1200, "category": "walk", "avg_hr": None, "avg_power": None}
    ch = {"time": time, "distance": dist, "altitude": alt, "cadence": cad}
    efforts = {(e[0], e[1]): e[2] for e in analysis.analyse(a, ch, analysis.Thresholds()).efforts}
    assert efforts[("steps", 0)] == pytest.approx(2200, abs=10)  # 20 min x 110, the pause left out
    assert efforts[("climb", 0)] > 50 and efforts[("grade", 1000)] == pytest.approx(4, abs=0.5)


def test_session_facts(tdb):
    """The facts under the route: why the type, the usual, the halves (session.py)."""
    from starlette.testclient import TestClient

    from trailbook import api, session, workout

    path, c = tdb
    analysis.backfill(c)
    workout.backfill(c)
    c.commit()
    aid = c.execute("SELECT id FROM activities WHERE start_time_utc LIKE '2026-01-06%'").fetchone()[
        0
    ]
    f = session.facts(c, aid)
    assert f["fam"] == "run" and f["kind"] == f["detected"]
    assert 0 <= f["why"]["z3"] <= 1 and f["why"]["time_s"] == 3600
    assert f["halves"]["second"][0] == f["halves"]["mid"]  # stretches in seconds of the clock
    assert f["conditions"]["indoor"] is False and "temp" not in f["conditions"]  # no weather
    b = f["before"]  # going in: no Garmin data here, so the hour, the earlier sessions, the load
    assert b["day"] == "2026-01-06" and b["clock"] == 9 * 3600  # 08:00 UTC + 1 h
    assert b["earlier"] == [] and b["form"]["yesterday"] > 0 and b["days"]["streak"] == 1
    assert "night" not in b and b["illness"] is None and b["flight_km"] is None
    assert f["plan"] is None  # no workout from a plan on the watch
    af = f["after"]  # what followed: no Garmin data, so the later sessions and the form
    assert (
        af["day"] == "2026-01-06" and af["te"] is None and af["usual"]["n"] == 1
    )  # the run the day before
    assert af["later"] == [] and af["m1"] is None  # the next run is weeks later
    assert af["form"]["after"] is not None and af["pending"] is False
    assert af["illness"] is None and af["flight_km"] is None
    assert f["seq"] == 1  # the second run: neighbours take turns with the wording
    assert f["condition"] is None and f["stamina"] is None and f["route"] is None
    with TestClient(api.create_app(path)) as client:
        assert client.get(f"/api/activities/{aid}/session").json()["kind"] == f["kind"]
        assert client.get("/api/activities/99999/session").status_code == 404


def test_day_before_without_a_load_is_no_rest_day(tdb):
    """An activity without heart rate or power has no load, but its day is a training day."""
    from trailbook import session

    _, c = tdb
    row = dict(c.execute("SELECT * FROM activities LIMIT 1").fetchone())
    del row["id"]

    def add(day, load):
        r = row | {"fit_uid": f"x{day}", "start_time_utc": f"{day}T08:00:00Z", "load": load}
        c.execute(
            f"INSERT INTO activities ({', '.join(r)}) VALUES ({', '.join('?' * len(r))})",
            list(r.values()),
        )

    for day in ("2010-06-21", "2010-06-22", "2010-06-23"):
        add(day, None)

    def days(day):
        a = c.execute("SELECT * FROM activities WHERE start_time_utc LIKE ?", (f"{day}%",))
        return session.before(c, a.fetchone())["days"]

    assert days("2010-06-21") == {"streak": 0, "last": None}
    third = days("2010-06-23")
    assert third["streak"] == 2 and third["last"]["has_load"] == 0
    add("2010-06-24", 50.0)
    add("2010-06-25", None)
    assert days("2010-06-25")["last"]["has_load"] == 1


def test_zero_averages_without_a_sensor():
    from trailbook import fitfile

    ch = {k: [] for k in ("time", "distance", "hr", "speed", "power")} | {"cadence": [None, None]}
    s = {"avg_heart_rate": 0, "total_calories": 0, "avg_cadence": 0, "total_elapsed_time": 60.0}
    out = fitfile._summary([s], ch, False)
    assert out["avg_hr"] is None and out["calories"] is None and out["avg_cadence"] is None
    out = fitfile._summary([s | {"max_cadence": 80}], ch, False)
    assert out["avg_cadence"] == 0  # a sensor was there: hardly any pedalling


def test_session_usual_at_a_similar_heart_rate():
    """The hour of the start and the cadence against the person's own sessions."""
    from trailbook import session

    def run(i, hour, speed, hr=150, cadence=170):
        return {"avg_hr": hr, "avg_speed": speed, "avg_cadence": cadence, "avg_power": None,
                "indoor": 0, "start_time_utc": f"2026-03-{i % 28 + 1:02d}T{hour:02d}:00:00Z",
                "utc_offset_s": 0}  # fmt: skip

    def eff(r):
        return r["avg_speed"] / r["avg_hr"]

    # 1 % faster with every hour of the day, whatever the heart rate
    rows = [run(i, 8 + i % 12, 3.0 * (1 + 0.01 * (i % 12)) + 0.001 * (i % 3)) for i in range(36)]
    late = session._hour(run(1, 20, 3.3), rows, eff)
    assert late["later"] is True and late["gain"] == pytest.approx(0.06, abs=0.02)
    assert session._hour(run(1, 8, 3.0), rows, eff)["gain"] < 0
    assert session._hour(run(1, 14, 3.0), rows, eff) is None  # an average hour: nothing to say
    assert session._hour(run(1, 20, 3.3), rows[:10], eff) is None  # too few
    flat = [run(i, 8 + i % 12, 3.0 + 0.1 * (i * 7 % 5)) for i in range(36)]
    assert session._hour(run(1, 20, 3.3), flat, eff) is None  # no trend

    c = session._usual_cadence(run(1, 18, 3.3, cadence=180), rows)
    assert c["median"] == 170 and c["n"] == 20 and c["speed_ratio"] > 1
    assert session._usual_cadence(run(1, 18, 3.3, cadence=None), rows) is None


def test_session_same_route(tdb):
    """Earlier sessions on the same line count, another route from the same start does not."""
    from trailbook import geo, session

    _, c = tdb
    _activity(c, "anna", "2026-01-07", speed=3.2)
    _activity(c, "anna", "2026-01-08", speed=3.2)
    ids = [
        r[0]
        for r in c.execute(
            "SELECT id FROM activities WHERE category = 'run' ORDER BY start_time_utc"
        )
    ]
    north = [(50.0 + i * 0.002, 19.0) for i in range(30)]
    east = [(50.0, 19.0 + i * 0.003) for i in range(30)]
    for aid, line, speed in zip(
        ids, (north, east, north, north), (3.0, 3.0, 3.0, 3.3), strict=True
    ):
        c.execute(
            """UPDATE activities SET start_lat = 50.0, start_lon = 19.0, distance_m = 10000,
                      avg_speed = ?, avg_hr = 150, workout = 'easy' WHERE id = ?""",
            (speed, aid),
        )
        c.execute("DELETE FROM tracks WHERE activity_id = ?", (aid,))
        c.execute(
            "INSERT INTO tracks (activity_id, polyline, point_count) VALUES (?, ?, 30)",
            (aid, geo.encode_polyline(line)),
        )
    a = c.execute("SELECT * FROM activities WHERE id = ?", (ids[-1],)).fetchone()
    r = session._same_route(c, a, "run")
    assert r["n"] == 2 and r["faster"] == 0 and r["usual_speed"] == 3.0
    assert r["last"]["id"] == ids[2]
    first = c.execute("SELECT * FROM activities WHERE id = ?", (ids[0],)).fetchone()
    assert session._same_route(c, first, "run") is None  # nothing before it


def test_session_cadence_of_a_ride_at_the_same_power():
    """Cadence slipping while power holds is found; easing off with the power is not it."""
    from trailbook import session, workout

    n = 5400
    f = workout.Features(fam="ride", n=n, spd=[8.0] * n, pw=[200.0] * n, hr=[140] * n,
                         alt=[None] * n, dist=[8.0 * i for i in range(n)], motion=[True] * n,
                         grade=None, epw=None, ll=None, has_power=True)  # fmt: skip
    cad = [90.0] * 3600 + [80.0] * 1800
    out = session._cadence(f, cad, session._Clock(0))
    assert out["early"] == 90 and out["late"] == pytest.approx(80, abs=1) and out["power"] == 200
    f.pw = [200.0] * 3600 + [120.0] * 1800
    assert session._cadence(f, cad, session._Clock(0)) is None


def test_sport_lthr_takes_the_sports_own_value():
    # a ride app writes no threshold HR: the latest ride's, not the run of the day before
    h = [("2026-12-14", "ride", 161), ("2026-12-14", "team", 174), ("2026-12-19", "run", 174)]
    assert analysis.sport_lthr(h, "ride", "2026-12-20") == (161, True)
    assert analysis.sport_lthr(h, "ride", "2026-12-01") == (161, True)  # the earliest after
    # the same value as another sport of that time: the watch's default zones
    assert analysis.sport_lthr(h, "team", "2026-12-20") == (174, False)
    assert analysis.sport_lthr(h, "ride", "2026-12-20", own=174) == (174, False)
    # no value of the sport: none (the caller takes any sport's)
    assert analysis.sport_lthr(h, "row", "2026-12-20") == (None, False)
    # another sport's value from long ago says nothing about the default zones
    old = [("2026-01-05", "hike", 161), ("2026-12-14", "ride", 161)]
    assert analysis.sport_lthr(old, "ride", "2026-12-20") == (161, True)


def test_sport_share_only_for_a_threshold_not_of_the_sport():
    from trailbook import workout

    ride = workout.PROFILES["ride"]
    th = analysis.Thresholds(hr_max=190, lthr=161)
    assert workout.sport_lthr(th, ride) == 161 * ride.lthr_share  # the running or default one
    th.lthr_own_sport = True
    assert workout.sport_lthr(th, ride) == 161  # the ride's own: as it is


def test_hr_sparse_only_for_a_device_that_recorded_seldom():
    full = list(range(0, 3600, 1))
    smart = list(range(0, 3600, 7))  # smart recording: every few seconds
    sparse = [t for t in range(0, 3600, 2) if t % 60 < 20]  # 40 s without a record every minute
    paused = list(range(0, 1200)) + list(range(2400, 3600))  # a 20 min pause
    keys = [10, 30, 60]
    assert analysis.hr_sparse(sparse, 3600, 3600, keys)
    assert not analysis.hr_sparse(full, 3600, 3600, keys)
    assert not analysis.hr_sparse(smart, 3600, 3600, keys)
    assert not analysis.hr_sparse(paused, 2400, 3600, keys)  # the gap is the pause
    assert not analysis.hr_sparse(sparse, 3600, 3600, list(analysis.HR_DURATIONS_S))  # complete
    assert not analysis.hr_sparse(sparse[:30], 50, 50, [10, 30])  # nothing longer fits
    assert not analysis.hr_sparse(sparse, 3600, 3600, [])


def test_resample_leaves_out_samples_before_the_start():
    assert analysis.resample_1hz([-3600, -3599, 0, 1], [90, 91, 100, 101]) == [100, 101]
    assert analysis.resample_1hz([-2, -1, 0, 1, 2], [90, 91, 100, 101, 102]) == [100, 101, 102]
    assert analysis.resample_1hz([-5, -4], [90, 91]) == []


def test_one_failing_activity_does_not_stop_the_others(conn, monkeypatch):
    conn.execute("INSERT INTO persons (id, label) VALUES ('anna', 'Anna')")
    for n in (1, 2):
        conn.execute(
            """INSERT INTO activities (id, person_id, fit_uid, start_time_utc, category,
                                       activity_type, importer_version)
               VALUES (?, 'anna', ?, ?, 'run', 'run', 1)""",
            (n, f"a-{n}", f"2026-01-0{n}T08:00:00Z"),
        )
    whole = analysis.analyse_one

    def one(conn, activity_id, cache=None):
        if activity_id == 1:
            raise IndexError("broken")
        return whole(conn, activity_id, cache)

    monkeypatch.setattr(analysis, "analyse_one", one)
    assert analysis.backfill(conn) == 1
    done = dict(conn.execute("SELECT id, analysis_version FROM activities").fetchall())
    assert done == {1: 0, 2: analysis.ANALYSIS_VERSION}
