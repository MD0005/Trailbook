"""FIT files whose local time is no time zone (the date showed as 31/12/1989)."""

import struct

from conftest import make_fit
from garmin_fit_sdk import CrcCalculator

from trailbook import analysis, fitfile, importer

START = 1_100_000_000  # FIT time


def _activity_fit(local_timestamp: int) -> bytes:
    """An activity with one record and an `activity` message with the given local time."""
    record = bytes([0x41, 0, 0]) + struct.pack("<H", 20) + bytes([1, 253, 4, 0x86])
    record += bytes([0x01]) + struct.pack("<I", START)
    act = bytes([0x42, 0, 0]) + struct.pack("<H", 34) + bytes([2, 253, 4, 0x86, 5, 4, 0x86])
    act += bytes([0x02]) + struct.pack("<II", START, local_timestamp)
    data = make_fit(4, record + act, serial=1, created=START)[:-2]
    crc = CrcCalculator.calculate_crc(bytearray(data), 0, len(data))
    return data + struct.pack("<H", crc)


def test_offset_of_a_file_is_used_only_when_it_is_a_time_zone():
    good = fitfile.parse_activity(_activity_fit(START + 3600))
    assert (good.utc_offset_s, good.bad_offset) == (3600, False)
    bad = fitfile.parse_activity(_activity_fit(0))
    assert (bad.utc_offset_s, bad.bad_offset) == (None, True)


def test_import_never_stores_the_wrong_offset(conn, tmp_path):
    root = tmp_path / "root"
    (root / "alice").mkdir(parents=True)
    (root / "alice" / "a.fit").write_bytes(_activity_fit(0))
    importer.scan(conn, root)
    assert importer.run_queue(conn, root).imported == 1
    assert conn.execute("SELECT utc_offset_s FROM activities").fetchone()[0] is None


def test_stored_wrong_offsets_are_estimated(conn):
    conn.execute("INSERT INTO persons (id, label) VALUES ('alice', 'Alice')")

    def add(uid, start, offset, indoor):
        conn.execute(
            """INSERT INTO activities (person_id, fit_uid, start_time_utc, utc_offset_s, category,
                      activity_type, indoor, importer_version, analysis_version, start_lon)
               VALUES ('alice', ?, ?, ?, 'ride', 'virtual_ride', ?, 1, ?, 166.9)""",
            (uid, start, offset, indoor, analysis.ANALYSIS_VERSION),
        )

    add("near", "2024-03-05T18:00:00Z", -1078596000, 1)
    add("watch", "2024-03-01T08:00:00Z", 3600, 0)
    add("far", "2020-01-05T18:00:00Z", -946000000, 1)

    assert importer.fix_utc_offsets(conn) == 2
    rows = {
        r["fit_uid"]: (r["utc_offset_s"], r["analysis_version"])
        for r in conn.execute("SELECT * FROM activities")
    }
    old = analysis.ANALYSIS_VERSION - 1
    assert rows["near"] == (3600, old)
    # far from any other: the virtual route's longitude is not used
    assert rows["far"] == (3600, old)
    assert rows["watch"] == (3600, analysis.ANALYSIS_VERSION)
    assert importer.fix_utc_offsets(conn) == 0
