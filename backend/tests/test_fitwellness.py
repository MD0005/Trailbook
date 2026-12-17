"""Wellness values of skipped FIT files (fitwellness.py) and their storage (importer)."""

import json

import pytest
from test_daily import ENUM, U32, fit_file

from trailbook import export, fitwellness, importer

F32 = (0x88, "f")

T0 = 1_140_000_000  # FIT time, 2026-02-14T10:40Z
UNIX = T0 + fitwellness.FIT_EPOCH_S


def fit(file_type: int, *messages) -> bytes:
    w = export.FitWriter()
    w.write("file_id", {"type": file_type, "manufacturer": "garmin", "time_created": T0})
    w.write("timestamp_correlation", {"timestamp": T0, "local_timestamp": T0 + 3600})  # UTC+1
    for name, values in messages:
        w.write(name, values)
    return w.bytes()


def test_a_night_with_its_stages_and_scores():
    start, end = T0 - 8 * 3600, T0 - 3600  # 01:40 to 08:40 UTC
    data = fit(
        49,
        ("event", {"timestamp": start, "event": 74, "event_type": "start"}),
        ("sleep_level", {"timestamp": start + 600, "sleep_level": "light"}),
        ("sleep_level", {"timestamp": start + 3600, "sleep_level": "deep"}),
        ("sleep_level", {"timestamp": end, "sleep_level": "awake"}),
        ("event", {"timestamp": end, "event": 74, "event_type": "stop"}),
        ("sleep_assessment", {"overall_sleep_score": 81, "deep_sleep_score": 90,
                              "awakenings_count": 2, "average_stress_during_sleep": 18.5}),
    )  # fmt: skip
    [(day, kind, night)] = fitwellness.parse(data)
    assert (day, kind) == ("2026-02-14", "sleep")  # the day of waking, local
    assert night["start"] == start + fitwellness.FIT_EPOCH_S and night["offset"] == 3600
    assert [s[1] for s in night["stages"]] == ["light", "deep", "awake"]
    assert night["scores"] == {"overall": 81, "deep": 90} and night["awakenings"] == 2


def test_hrv_skin_and_vo2max():
    hrv = fit(
        68,
        ("hrv_value", {"timestamp": T0 - 600, "value": 41}),
        ("hrv_value", {"timestamp": T0 - 300, "value": 0}),  # no reading
        ("hrv_status_summary", {"timestamp": T0, "last_night_average": 40,
                                "weekly_average": 38, "status": "balanced"}),
    )  # fmt: skip
    [(day, kind, h)] = fitwellness.parse(hrv)
    assert (day, kind, h["night_avg"], h["status"]) == ("2026-02-14", "hrv", 40, "balanced")
    assert h["values"] == [[UNIX - 600, 41]]
    # skin temperature is float32, which the activity writer has no use for: a raw message
    num, m = export._MESSAGES["skin_temp_overnight"]
    f = {d["name"]: n for n, d in m["fields"].items()}
    skin = fit_file([
        (0, [(0, ENUM, 73), (4, U32, T0)]),  # file_id
        (num, [(f["timestamp"], U32, T0), (f["local_timestamp"], U32, T0 + 3600),
               (f["nightly_value"], F32, 36.4), (f["average_deviation"], F32, -0.3)]),
    ])  # fmt: skip
    [(day, kind, k)] = fitwellness.parse(skin)
    assert (day, kind, k["nightly"]) == ("2026-02-14", "skin", pytest.approx(36.4))
    assert k["deviation"] == pytest.approx(-0.3)
    vo2 = fit(44, ("max_met_data", {"update_time": T0, "vo2_max": 57.0, "sport": "running"}))
    [(_, kind, v)] = fitwellness.parse(vo2)
    assert kind == "vo2max" and v["items"][0]["value"] == 57 and v["items"][0]["sport"] == "running"


def test_monitoring_heart_rate_respiration_and_resting():
    w = export.FitWriter()
    w.write("file_id", {"type": "monitoring_b", "manufacturer": "garmin", "time_created": T0})
    w.write("monitoring_info", {"timestamp": T0, "local_timestamp": T0 + 3600})
    w.write("monitoring", {"timestamp": T0, "heart_rate": 60})
    w.write("monitoring", {"timestamp_16": (T0 + 60) & 0xFFFF, "heart_rate": 62})
    w.write("monitoring", {"timestamp_16": (T0 + 120) & 0xFFFF, "heart_rate": 0})  # off
    w.write("respiration_rate", {"timestamp": T0, "respiration_rate": 13.25})
    w.write("respiration_rate", {"timestamp": T0 + 60, "respiration_rate": -2})  # not valid
    w.write("monitoring_hr_data", {"timestamp": T0, "resting_heart_rate": 54,
                                   "current_day_resting_heart_rate": 52})  # fmt: skip
    rows = {k: v for _, k, v in fitwellness.parse(w.bytes())}
    assert fitwellness.unpack(rows["hr"]) == [[UNIX, 60], [UNIX + 60, 62]]
    assert fitwellness.unpack(rows["resp"]) == [[UNIX, 13.2]]
    assert rows["rhr"]["current_day"] == 52


def test_import_stores_them_apart_and_backfills(conn, tmp_path):
    root = tmp_path / "root"
    (root / "alice").mkdir(parents=True)
    (root / "alice" / "hrv.fit").write_bytes(
        fit(68, ("hrv_status_summary", {"timestamp": T0, "last_night_average": 40}))
    )
    importer.scan(conn, root)
    importer.run_queue(conn, root)
    row = conn.execute("SELECT status, skip_reason, wellness_version FROM files").fetchone()
    assert tuple(row) == ("skipped", "hrv", importer.WELLNESS_VERSION)
    stored = conn.execute("SELECT day, kind, data FROM fit_wellness").fetchone()
    assert stored["kind"] == "hrv" and json.loads(stored["data"])["night_avg"] == 40
    # a file skipped before the values were stored is read by the backfill
    conn.execute("DELETE FROM fit_wellness")
    conn.execute("UPDATE files SET wellness_version = 0")
    assert importer.backfill_wellness(conn, root) == 1
    assert conn.execute("SELECT COUNT(*) FROM fit_wellness").fetchone()[0] == 1


def test_file_types_are_named_after_what_they_hold():
    from trailbook import fitfile  # v71 renamed the stored names the same way

    names = [fitfile.file_type_name(t) for t in (44, 49, 68, 73, 79)]
    assert names == ["metrics", "sleep", "hrv", "skin_temperature", "health_snapshot"]
