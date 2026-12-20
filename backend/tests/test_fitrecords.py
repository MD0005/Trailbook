"""The watch's own files (fit_wellness) fill the days Garmin Connect has nothing of."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from test_nights import _sleep, _store

from trailbook import fitrecords, fitwellness, garminweb, nights, recovery

DAY = "2026-03-10"


def _unix(text: str) -> int:
    return int(datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp())


START, END = _unix("2026-03-09T22:30:00"), _unix("2026-03-10T06:00:00")  # UTC


def _file(conn, n: int, rows) -> None:
    conn.execute(
        """INSERT INTO files (id, person_id, rel_path, size, mtime, status, first_seen,
                              last_seen) VALUES (?, 'alice', ?, 1, 0, 'skipped', '', '')""",
        (n, f"f{n}.fit"),
    )
    for day, kind, data in rows:
        conn.execute(
            "INSERT INTO fit_wellness (file_id, day, kind, data) VALUES (?, ?, ?, ?)",
            (n, day, kind, json.dumps(data)),
        )


def _watch(conn) -> None:
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")
    night = {  # each level written at the end of its stretch; a sleep file has no offset
        "start": START, "end": END,
        "stages": [[START + 1800, "light"], [START + 5400, "deep"], [START + 5700, "awake"],
                   [END, "rem"]],
        "scores": {"overall": 84, "duration": 70, "deep": 95, "restlessness": 82,
                   "recovery": 55},
        "awakenings": 1, "stress_avg": 17.6,
    }  # fmt: skip
    _file(conn, 1, [(DAY, "sleep", night)])
    hr = [[t, 50 + i % 5] for i, t in enumerate(range(START - 3600, END + 3600, 60))]
    _file(conn, 2, [
        (DAY, "hrv", {"night_avg": 41, "weekly_avg": 39, "status": "balanced",
                      "balanced_lower": 35, "balanced_upper": 45, "low_upper": 33,
                      "values": [[START + 600, 40.5]], "offset": 3600}),
        ("2026-03-09", "hr", fitwellness.pack([p for p in hr if p[0] < START + 5400])),
        (DAY, "hr", fitwellness.pack([p for p in hr if p[0] >= START + 5400])),
        (DAY, "resp", fitwellness.pack([[START + 60, 14.25], [END + 60, 20]], 1)),
        (DAY, "rhr", {"t": END, "resting": 52, "current_day": 49, "offset": 3600}),
    ])  # fmt: skip


def test_a_night_of_the_watch_where_garmin_connect_has_none(conn):
    _watch(conn)
    (n,) = nights.nights(conn, "alice", "2026-03-01", "2026-03-31")
    # the offset comes from the day's other files: 23:30 to 07:00 local
    assert (n["day"], n["start"], n["end"]) == (DAY, -1800, 25200)
    # light 30 min, deep 60, awake 5, REM the rest
    assert (n["light"], n["deep"], n["awake"], n["rem"]) == (1800, 3600, 300, 21300)
    assert n["sleep"] == 1800 + 3600 + 21300 and n["need"] is None
    assert (n["score"], n["rating"], n["stress"], n["resp"]) == (84, "GOOD", 18, 14)
    assert n["parts"]["deep"] == {"level": 4, "value": 13, "lo": None, "hi": None}
    levels = {k: p["level"] for k, p in n["parts"].items()}
    assert levels == {"duration": 2, "deep": 4, "restlessness": 4, "stress": 1}
    page = nights.detail(conn, "alice", DAY)
    assert page["source"] == "fit" and page["hrv"]["night"] == 41 and page["resting"] == 49
    assert page["curves"]["stages"][0] == [-1800, 0, 1] and page["curves"]["hrv"] == [[-1200, 40.5]]
    assert page["curves"]["resp"] == [[-1740, 14.2]] and len(page["curves"]["hr"]) == 451
    (day,) = recovery.days(conn, "alice", DAY, DAY)
    assert (day["hrv"], day["hrv_status"], day["hrv_from"], day["resting_hr"]) == (
        41,
        "BALANCED",
        35,
        49,
    )
    hours = recovery.hours(conn, "alice", DAY, DAY)[DAY]["hr"]
    assert hours[1] is not None and hours[12] is None  # the day's file from 01:00 local
    assert nights.first_day(conn, "alice") == DAY
    assert recovery.first_day(conn, "alice") == "2026-03-09"  # the heart rate of the evening


def test_a_day_garmin_connect_has_keeps_its_values_and_takes_missing_curves(conn):
    _watch(conn)
    _store(conn, DAY, "sleep", _sleep(DAY))  # the same night, 23:30 to 07:00 local
    _store(conn, DAY, "heart_rate", {"restingHeartRate": 51, "heartRateValues": [],
                                     "startTimestampGMT": "2026-03-09T23:00:00.0",
                                     "startTimestampLocal": "2026-03-10T00:00:00.0"})  # fmt: skip
    (n,) = nights.nights(conn, "alice", "2026-03-01", "2026-03-31")
    assert (n["need"], n["score"], n["deep"]) == (28800, 80, 5000)  # Garmin Connect's night
    page = nights.detail(conn, "alice", DAY)
    assert page["source"] == "garmin+fit" and page["hrv"]["night"] is None
    assert page["resting"] == 51
    # its curves are missing: the watch's, cut to Garmin Connect's sleep
    assert page["curves"]["stages"][0] == [-1800, 0, 1] and len(page["curves"]["hr"]) == 451
    assert page["curves"]["hrv"] == [[-1200, 40.5]] and page["curves"]["resp"] == [[-1740, 14.2]]
    (day,) = recovery.days(conn, "alice", DAY, DAY)
    assert (day["hrv"], day["resting_hr"]) == (None, 51)
    hours = recovery.hours(conn, "alice", DAY, DAY)[DAY]["hr"]
    assert hours[1] is not None  # the watch's curve where Garmin Connect's has none


def test_stages_only_from_the_same_night(conn):
    _watch(conn)
    other = _sleep(DAY)
    for key in ("sleepStartTimestampLocal", "sleepStartTimestampGMT"):
        other[key] += 3600_000  # an hour later than the watch's night
    _store(conn, DAY, "sleep", other)
    page = nights.detail(conn, "alice", DAY)
    assert page["curves"]["stages"] == [] and page["curves"]["hrv"] == []
    assert page["curves"]["hr"] and page["source"] == "garmin+fit"  # minutes of its sleep


def test_the_watch_scores_as_garmin_words():
    assert [fitrecords.rating(v) for v in (95, 85, 61, 59, None)] == [
        "EXCELLENT", "GOOD", "FAIR", "POOR", None,
    ]  # fmt: skip
    assert fitrecords.rating(81, fitrecords.RESTLESS_BANDS) == "EXCELLENT"


def test_what_the_hrv_text_reads_of_a_night(conn):
    """recovery.hrv_facts: the night's HRV with what came before it (summaries.js reads it)."""
    _watch(conn)
    conn.execute(  # a ride ending 21:30 local, two hours before falling asleep at 23:30
        """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, elapsed_s,
               category, activity_type, importer_version, load)
           VALUES ('alice', 'u1', '2026-03-09T19:30:00Z', 3600, 3600, 'ride', 'cycling', 1, 80)"""
    )
    conn.execute(
        """INSERT INTO travel_segments (person_id, kind, mode, start_utc, end_utc, day, minute,
               seconds, lat, lon, distance_m)
           VALUES ('alice', 'trip', 'flight', '2026-03-08T10:00Z', '2026-03-08T12:00Z',
                   '2026-03-08', 600, 7200, 0, 0, 1500000)"""
    )
    conn.execute(
        """INSERT INTO health_entries (person_id, type, date, title, created_at, updated_at)
           VALUES ('alice', 'vaccination', '2026-03-09', 'Flu', '', '')"""
    )
    f = recovery.hrv_facts(conn, "alice", "2026-03-01", "2026-03-31")
    (n,) = f["nights"]
    assert (n["day"], n["hrv"], n["from"], n["rhr"]) == (DAY, 41, 35, 49)
    assert n["hard"] == {"at": "21:30", "hour": 21.5, "before_s": 7200}
    assert (n["load1"], n["load2"], n["sleep"]) == (80, 0, 26700)
    assert (n["level1"], n["level2"], n["short"]) == ("heavy", "easy", False)
    assert f["flights"] == {"2026-03-08": 1500} and f["first"] == DAY and f["health_used"]
    assert f["health"] == [
        {"day": "2026-03-09", "end": None, "type": "vaccination", "title": "Flu"}
    ]


def _watch_stress(conn) -> None:
    """Stress 20 and Body Battery 60 of the watch, from the evening to 08:00 local."""
    _watch(conn)
    times = range(START - 1800, END + 3600, 180)
    for n, kind, value in ((3, "stress", 20), (4, "bb", 60)):
        _file(conn, n, [
            ("2026-03-09", kind, fitwellness.pack([[t, value] for t in times if t < START + 1800])),
            (DAY, kind, fitwellness.pack([[t, value] for t in times if t >= START + 1800])),
        ])  # fmt: skip


def test_stress_and_body_battery_of_the_watch_fill_a_day_without_them(conn):
    _watch_stress(conn)
    _store(conn, DAY, "sleep", _sleep(DAY))  # Garmin Connect's night, its curves gone
    tables = ("garmin_sleep", "garmin_web_data", "garmin_days")
    before = [[tuple(r) for r in conn.execute(f"SELECT * FROM {t}")] for t in tables]
    hours = recovery.hours(conn, "alice", "2026-03-09", DAY)
    assert hours[DAY]["st"][3] == 20 and hours[DAY]["bb"][3] == 60
    assert hours[DAY]["st"][12] is None and hours[DAY]["hr"][3] is not None
    page = nights.detail(conn, "alice", DAY)
    assert page["source"] == "garmin+fit" and page["score"] == 80
    assert {v for _, v in page["curves"]["stress"]} == {20}
    battery = page["curves"]["battery"]
    assert (battery[0], battery[-1]) == ([-1800, 60], [25200, 60])  # over the whole night
    assert [[tuple(r) for r in conn.execute(f"SELECT * FROM {t}")] for t in tables] == before


def test_garmin_connects_stress_and_body_battery_win(conn):
    _watch_stress(conn)
    noon = _unix("2026-03-10T11:00:00") * 1000  # 12:00 local, the only reading of the day
    frame = {"startTimestampGMT": "2026-03-09T23:00:00.0",
             "startTimestampLocal": "2026-03-10T00:00:00.0"}  # fmt: skip
    _store(conn, DAY, "body_battery", {**frame, "bodyBatteryValuesArray": [[noon, 33]]})
    garminweb._store(conn, "alice", DAY, "stress", {**frame, "stressValuesArray": [[noon, 44]]})
    day = recovery.hours(conn, "alice", DAY, DAY)[DAY]
    # whole days of one source: the watch's night hours are not mixed in
    assert [(h, v) for h, v in enumerate(day["st"]) if v is not None] == [(12, 44)]
    assert [(h, v) for h, v in enumerate(day["bb"]) if v is not None] == [(12, 33)]


def test_a_night_of_the_watch_alone_has_stress_and_body_battery(conn):
    _watch_stress(conn)
    curves = nights.detail(conn, "alice", DAY)["curves"]
    assert {v for _, v in curves["stress"]} == {20} and {v for _, v in curves["battery"]} == {60}
