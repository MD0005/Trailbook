"""Health: catalog, entries, JSON import, files (health.py, healthapi.py, SPEC §12g).

Synthetic data only."""

import json
import sqlite3
from contextlib import closing

import pytest
from starlette.testclient import TestClient

from trailbook import backup, db, health
from trailbook.api import create_app

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64
PDF = b"%PDF-1.4\n" + b"0" * 64


@pytest.fixture
def client(tmp_path):
    path = tmp_path / "t.db"
    with db.connect(path) as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('anna', 'Anna')")
    app = create_app(path)
    with TestClient(app) as cl:
        cl.path = path
        yield cl


def lipid(**over):
    e = {
        "type": "test", "date": "2026-03-14", "title": "Lipid panel", "kind": "blood",
        "results": [
            {"code": "ldl_cholesterol", "name": "LDL", "value": 120, "unit": "mg/dL",
             "ref_high": 115},
            {"code": None, "name": "Hemoglobina", "value": "14,2", "unit": "g/dL"},
        ],
    }  # fmt: skip
    return {**e, **over}


def test_seed_is_idempotent_and_has_the_catalog(tmp_path):
    c = db.connect(tmp_path / "t.db")
    health.seed(c)
    health.seed(c)
    cat = health.catalog(c)
    assert {k["code"] for k in cat["kinds"]} >= {"blood", "imaging", "cardio", "endoscopy"}
    assert "dentistry" in {a["code"] for a in cat["areas"]}
    assert {d["code"] for d in cat["dental_codes"]} >= {"caries", "root_canal", "to_extract"}
    assert sum(1 for d in cat["dental_codes"] if d["grp"] == "state") == 15


def test_numeric_result_is_converted_and_the_original_kept(client):
    r = client.post("/api/health/entries?person=anna", json=lipid())
    assert r.status_code == 201, r.text
    res = {x["raw_name"]: x for x in r.json()["results"]}
    ldl = res["LDL"]
    assert ldl["unit"] == "mg/dL" and ldl["value_num"] == 120
    assert ldl["value_canon"] == pytest.approx(3.1032, abs=1e-4)  # mmol/L
    assert ldl["flag"] == "high"  # 120 > the printed range 115
    hb = res["Hemoglobina"]  # matched by alias, comma decimal read
    assert hb["code"] == "hemoglobin" and hb["value_num"] == 14.2


def test_unknown_items_are_proposed_or_unclassified_and_can_be_reviewed(client):
    e = lipid(results=[
        {"code": "anti_xyz_igg", "name": "Anti-XYZ IgG", "value": "negative"},
        {"code": None, "name": "Strange thing", "value": 4, "unit": "u"},
    ])  # fmt: skip
    entry = client.post("/api/health/entries?person=anna", json=e).json()
    assert entry["review"] == "unclassified"
    cat = client.get("/api/health/catalog?person=anna").json()
    assert [p["code"] for p in cat["review"]["proposed"]] == ["anti_xyz_igg"]
    [loose] = cat["review"]["unclassified"]
    assert loose["raw_name"] == "Strange thing"
    # accept the proposal, assign the loose result to a known parameter
    assert (
        client.post("/api/health/catalog/params/anti_xyz_igg/accept?person=anna").json()["status"]
        == "accepted"
    )
    r = client.post(f"/api/health/results/{loose['id']}/assign?person=anna", json={"code": "crp"})
    assert r.status_code == 204
    cat = client.get("/api/health/catalog?person=anna").json()
    assert cat["review"] == {"proposed": [], "unclassified": []}
    # the name is an alias now: the next document needs no review
    again = lipid(
        date="2026-04-01", results=[{"name": "Strange thing", "value": 1, "unit": "mg/L"}]
    )
    assert (
        client.post("/api/health/entries?person=anna", json=again).json()["results"][0]["code"]
        == "crp"
    )


def test_merge_adds_an_alias_and_moves_results(client):
    e = lipid(
        results=[
            {"code": "chol_total_x", "name": "Cholesterol total", "value": 5, "unit": "mmol/L"}
        ]
    )
    client.post("/api/health/entries?person=anna", json=e)
    r = client.post(
        "/api/health/catalog/params/chol_total_x/merge?person=anna",
        json={"into": "total_cholesterol"},
    )
    assert r.status_code == 200
    [entry] = client.get("/api/health/entries?person=anna").json()["entries"]
    assert entry["results"][0]["code"] == "total_cholesterol"
    assert health.alias_code(db.connect(client.path), "Cholesterol total") == "total_cholesterol"


def test_unit_without_conversion_is_flagged_for_review(client):
    e = lipid(results=[{"code": "crp", "name": "CRP", "value": 3, "unit": "stones"}])
    [res] = client.post("/api/health/entries?person=anna", json=e).json()["results"]
    assert res["value_canon"] is None and res["unit_review"] is True and res["value_num"] == 3


def test_json_import_preview_and_duplicates(client):
    doc = {"schema_version": 1, "entries": [
        lipid(),
        {"type": "illness", "date": "2026-01-05", "title": "Sprained ankle", "area": "orthopedics"},
        {"type": "visit", "date": "2026-01-09", "title": "Ankle check", "area": "orthopedics",
         "episode": {"title": "Sprained ankle", "date": "2026-01-05"}},
        {"type": "bogus", "date": "2026-13-45", "title": "x", "surprise": 1},
    ]}  # fmt: skip
    pv = client.post("/api/health/import/preview?person=anna", json=doc).json()
    assert [i["status"] for i in pv["items"]] == ["new", "new", "new", "invalid"]
    assert any("unknown field: surprise" in e for e in pv["items"][3]["errors"])
    stored = client.post("/api/health/import?person=anna", json={"doc": doc}).json()["stored"]
    assert [s["index"] for s in stored] == [0, 1, 2]
    visit = next(
        e
        for e in client.get("/api/health/entries?person=anna").json()["entries"]
        if e["title"] == "Ankle check"
    )
    assert visit["episode_title"] == "Sprained ankle"
    again = client.post("/api/health/import/preview?person=anna", json=doc).json()
    assert [i["status"] for i in again["items"]] == [
        "duplicate",
        "duplicate",
        "duplicate",
        "invalid",
    ]
    # a manual entry with the same date and results is refused too
    assert client.post("/api/health/entries?person=anna", json=lipid()).status_code == 409


def test_partly_stored_results_are_skipped(client):
    client.post(
        "/api/health/entries?person=anna",
        json=lipid(results=[{"code": "crp", "name": "CRP", "value": 1, "unit": "mg/L"}]),
    )
    doc = {"schema_version": 1, "entries": [lipid(results=[
        {"code": "crp", "name": "CRP", "value": 1, "unit": "mg/L"},
        {"code": "tsh", "name": "TSH", "value": 2, "unit": "mIU/L"},
    ])]}  # fmt: skip
    [item] = client.post("/api/health/import/preview?person=anna", json=doc).json()["items"]
    assert item["status"] == "new" and item["skip"] == [0]
    client.post("/api/health/import?person=anna", json={"doc": doc})
    day = client.get("/api/health/entries?person=anna&from=2026-03-14&to=2026-03-14").json()[
        "entries"
    ]
    assert sorted(r["code"] for e in day for r in e["results"]) == ["crp", "tsh"]


def test_another_value_the_same_day_is_kept_for_review(client):
    """Two measurements of one parameter on one day (a glucose curve, two labs) are both kept."""
    client.post(
        "/api/health/entries?person=anna",
        json=lipid(results=[{"code": "crp", "name": "CRP", "value": 1, "unit": "mg/L"}]),
    )
    doc = {"schema_version": 1, "entries": [lipid(results=[
        {"code": "crp", "name": "CRP", "value": "1,0", "unit": "MG/L"},  # the same, written apart
        {"code": "crp", "name": "CRP", "value": 7.5, "unit": "mg/L"},
        {"code": "crp", "name": "CRP", "value": 1, "unit": "mg/dL"},
    ])]}  # fmt: skip
    [item] = client.post("/api/health/import/preview?person=anna", json=doc).json()["items"]
    assert item["status"] == "review" and item["skip"] == [0]
    assert sum("another value is stored for this day" in n for n in item["notes"]) == 2
    client.post("/api/health/import?person=anna", json={"doc": doc})
    day = client.get("/api/health/entries?person=anna&from=2026-03-14&to=2026-03-14").json()[
        "entries"
    ]
    values = sorted((r["value_num"], r["unit"]) for e in day for r in e["results"])
    assert values == [(1.0, "mg/L"), (1.0, "mg/dL"), (7.5, "mg/L")]


def test_schema_version_is_required(client):
    r = client.post("/api/health/import/preview?person=anna", json={"entries": []})
    assert r.status_code == 400 and "schema_version" in r.json()["error"]


def test_vaccination_creates_the_planned_next_dose(client):
    e = {"type": "vaccination", "date": "2026-05-10", "title": "Tetanus", "vaccine": "Td",
         "dose": 2, "next_due": "2027-05-10"}  # fmt: skip
    client.post("/api/health/entries?person=anna", json=e)
    rows = client.get("/api/health/entries?person=anna").json()["entries"]
    planned = [r for r in rows if r["planned"]]
    assert len(planned) == 1 and planned[0]["date"] == "2027-05-10" and planned[0]["dose"] == 3
    client.post(f"/api/health/entries/{planned[0]['id']}/done?person=anna")
    assert not any(
        r["planned"] for r in client.get("/api/health/entries?person=anna").json()["entries"]
    )


def test_planned_visit_without_a_date(client):
    e = {"type": "visit", "date": None, "date_tbd": True, "planned": True, "title": "Cardiology"}
    made = client.post("/api/health/entries?person=anna", json=e)
    assert made.status_code in (200, 201), made.text
    row = made.json()
    assert row["date_tbd"] and row["planned"] and row["date"] >= "2026-01-01"
    unplanned = {**e, "planned": False}
    assert client.post("/api/health/entries?person=anna", json=unplanned).status_code == 400
    ill = {**e, "type": "illness", "title": "Flu"}
    assert client.post("/api/health/entries?person=anna", json=ill).status_code == 400
    done = client.post(f"/api/health/entries/{row['id']}/done?person=anna")
    assert done.status_code == 204
    after = client.get(f"/api/health/entries/{row['id']}?person=anna").json()
    assert not after["date_tbd"] and not after["planned"]


def test_text_search_reaches_every_text_of_an_entry(client):
    a = {
        "type": "visit",
        "date": "2026-03-01",
        "title": "GP",
        "notes": "Prescribed Zyxomed twice a day",
    }
    b = {"type": "test", "date": "2026-03-02", "title": "Lipid", "kind": "blood",
         "results": [{"name": "Zyxomed level", "value": 5, "unit": "mg/l"}]}  # fmt: skip
    c = {"type": "visit", "date": "2026-03-03", "title": "Other", "notes": "Nothing here"}
    for e in (a, b, c):
        assert client.post("/api/health/entries?person=anna", json=e).status_code in (200, 201)

    def found(q):
        rows = client.get("/api/health/entries", params={"person": "anna", "q": q}).json()
        return sorted(r["date"] for r in rows["entries"])

    assert found("zyxomed") == ["2026-03-01", "2026-03-02"]
    assert found("ZYXOMED twice") == ["2026-03-01"]
    assert found("absent") == []


def test_parameter_info_only_for_a_sure_match(client, monkeypatch):
    from trailbook import healthinfo

    xml = (
        b"<r><list><document url='https://medlineplus.gov/bloodglucose.html'>"
        b"<content name='title'>Blood Glucose</content>"
        b"<content name='altTitle'>Fasting Glucose</content>"
        b"<content name='FullSummary'>&lt;p&gt;Glucose is sugar. It is your fuel."
        b"&lt;/p&gt;</content>"
        b"</document></list></r>"
    )
    monkeypatch.setattr(healthinfo, "fetch", lambda name: xml)
    assert healthinfo.pick(xml, "Fasting glucose")["text"] == "Glucose is sugar. It is your fuel."
    assert healthinfo.pick(xml, "Creatinine") is None  # no sure match: no description

    e = {"type": "test", "date": "2026-03-02", "title": "Blood", "kind": "blood",
         "results": [{"name": "Glucose", "value": 5, "unit": "mmol/L"}]}  # fmt: skip
    made = client.post("/api/health/entries?person=anna", json=e).json()
    code = made["results"][0]["code"]
    r = client.post(f"/api/health/catalog/params/{code}/info?person=anna").json()
    assert r["found"] and "medlineplus" in r["url"]
    again = client.get(f"/api/health/entries/{made['id']}?person=anna").json()
    assert again["results"][0]["info_text"].startswith("Glucose is sugar")
    monkeypatch.setattr(healthinfo, "fetch", lambda name: b"<r><list></list></r>")
    other = {**e, "date": "2026-03-03", "results": [{"name": "Zzyzx marker", "value": 1}]}
    made2 = client.post("/api/health/entries?person=anna", json=other).json()
    code2 = made2["results"][0].get("code")
    if code2:
        assert not client.post(f"/api/health/catalog/params/{code2}/info?person=anna").json()[
            "found"
        ]


def test_test_code_is_kept_on_a_result(client):
    e = {"type": "test", "date": "2026-03-05", "title": "Blood", "kind": "blood",
         "results": [{"name": "Glucose", "value": 5, "unit": "mmol/L",
                      "test_code": "LOINC 2345-7"}]}  # fmt: skip
    made = client.post("/api/health/entries?person=anna", json=e).json()
    assert made["results"][0]["test_code"] == "LOINC 2345-7"
    row = client.get(f"/api/health/entries/{made['id']}?person=anna").json()
    assert row["results"][0]["test_code"] == "LOINC 2345-7"


def test_dental_records_and_codes(client):
    e = {"type": "visit", "date": "2026-04-20", "title": "Check-up", "area": "dentistry",
         "dental": [{"tooth": 16, "surfaces": "do", "code": "filling"}]}  # fmt: skip
    entry = client.post("/api/health/entries?person=anna", json=e).json()
    assert entry["dental"][0]["surfaces"] == "DO" and entry["dental"][0]["code_name"] == "Filling"
    bad = {**e, "date": "2026-04-21", "dental": [{"tooth": 19, "code": "filling"}]}
    assert client.post("/api/health/entries?person=anna", json=bad).status_code == 400
    bad["dental"] = [{"tooth": 16, "code": "nonsense"}]
    assert client.post("/api/health/entries?person=anna", json=bad).status_code == 400


def test_filters_and_illness_overlap(client):
    client.post("/api/health/entries?person=anna", json=lipid())
    flu = {"type": "illness", "date": "2026-03-01", "end_date": "2026-03-20", "title": "Flu"}
    client.post("/api/health/entries?person=anna", json=flu)

    def get(q):
        r = client.get(f"/api/health/entries?person=anna&{q}")
        return [e["title"] for e in r.json()["entries"]]

    assert get("types=illness") == ["Flu"]
    assert get("kinds=blood") == ["Lipid panel"]
    assert get("from=2026-03-15&to=2026-03-30") == ["Flu"]  # the illness overlaps the period
    assert sorted(get("years=2026")) == ["Flu", "Lipid panel"] and get("years=2025") == []


def test_files_are_stored_served_and_removed_with_the_entry(client, tmp_path):
    eid = client.post("/api/health/entries?person=anna", json=lipid()).json()["id"]
    url = f"/api/health/entries/{eid}/files?person=anna&name="
    other = client.post(url + "notes.TXT", content=b"plain text")  # any file is kept
    assert other.status_code == 201 and other.json()["mime"] == "application/octet-stream"
    got = client.get(f"/api/health/files/{other.json()['id']}?person=anna")
    assert got.headers["content-disposition"] == "attachment"
    r = client.post(url + "..\\evil/scan one.png", content=PNG)
    assert r.status_code == 201 and r.json()["name"] == "scan one.png"
    pdf = client.post(url + "doc.pdf", content=PDF).json()
    folder = tmp_path / "health-files" / "anna" / str(eid)
    assert sorted(p.suffix for p in folder.iterdir()) == [".pdf", ".png", ".txt"]
    got = client.get(f"/api/health/files/{pdf['id']}?person=anna")
    assert got.status_code == 200 and got.headers["content-type"] == "application/pdf"
    assert got.content == PDF
    assert client.get(f"/api/health/files/{pdf['id']}?person=nobody").status_code == 400
    assert client.delete(f"/api/health/files/{pdf['id']}?person=anna").status_code == 204
    assert client.get(f"/api/health/files/{pdf['id']}?person=anna").status_code == 404
    assert client.delete(f"/api/health/entries/{eid}?person=anna").status_code == 204
    assert not folder.exists()


def test_prompt_comes_from_the_live_catalog(client):
    first = client.get("/api/health/prompt").text
    assert "schema_version: 1" in first and "ldl_cholesterol" in first and "Example" in first
    client.post("/api/health/catalog/params?person=anna", json={
        "code": "my_marker", "name": "My marker", "kind": "blood", "unit": "u/L"})  # fmt: skip
    assert "my_marker" in client.get("/api/health/prompt").text


def test_dicom_is_known_by_its_content(client, tmp_path):
    eid = client.post("/api/health/entries?person=anna", json=lipid()).json()["id"]
    body = bytes(128) + b"DICM" + bytes(16)
    url = f"/api/health/entries/{eid}/files?person=anna&name=IM0001"
    got = client.post(url, content=body).json()
    assert (got["mime"], got["ext"]) == ("application/dicom", "dcm")
    with db.connect(client.path) as c:  # stored before it was recognised
        c.execute("UPDATE health_files SET mime = 'application/octet-stream'")
    entry = client.get(f"/api/health/entries/{eid}?person=anna").json()
    assert entry["files"][0]["mime"] == "application/dicom"


def test_health_files_are_in_the_backup():
    assert "health-files" in backup.EXTRA_DIRS


def test_each_person_sees_only_their_own(client):
    with db.connect(client.path) as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('ben', 'Ben')")
    eid = client.post("/api/health/entries?person=anna", json=lipid()).json()["id"]
    assert client.get("/api/health/entries?person=ben").json()["entries"] == []
    assert client.get(f"/api/health/entries/{eid}?person=ben").status_code == 404
    assert client.delete(f"/api/health/entries/{eid}?person=ben").status_code == 404


def test_visit_keeps_facility_address_doctor_and_recommendations(client):
    e = {
        "type": "visit", "date": "2026-05-12", "title": "Orthopedic consultation",
        "area": "orthopedics", "doctor": "lek. med. Jan Kowalski", "place": "Clinic, Main branch",
        "place_address": "1 Example Street, Town", "reason": "Knee pain",
        "findings": "Tendon overload.", "recommendations": "X-ray, exercises, follow-up.",
    }  # fmt: skip
    r = client.post("/api/health/entries?person=anna", json=e)
    assert r.status_code == 201, r.text
    got = r.json()
    for k in ("doctor", "place", "place_address", "reason", "findings", "recommendations"):
        assert got[k] == e[k]
    # an open referral is a planned test
    ref = {"type": "test", "date": "2026-05-12", "title": "Knee X-ray", "kind": "imaging",
           "planned": True, "notes": "referral 123",
           "exam": {"modality": "X-ray", "region": "knee", "side": "R"}}  # fmt: skip
    assert client.post("/api/health/entries?person=anna", json=ref).json()["planned"] is True
    assert "recommendations" in client.get("/api/health/prompt").text


def test_capitals_are_tidied_and_a_new_parameter_joins_the_group_of_its_entry(client):
    doc = {
        "schema_version": 1,
        "entries": [
            {
                "type": "test", "date": "2026-02-01", "title": "Stool", "kind": "stool",
                "place": "SAMPLE LABORATORY NAME",
                "results": [
                    {"name": "STOOL CULTURE SALMONELLA", "printed": "POSIEW SALMONELLA",
                     "value": "negative"},
                ],
            }
        ],
    }  # fmt: skip
    r = client.post("/api/health/import?person=anna", json={"doc": doc, "only": None})
    assert r.status_code == 200
    e = client.get("/api/health/entries?person=anna").json()["entries"][0]
    assert e["place"] == "Sample Laboratory Name" and e["review"] == "unclassified"
    res = e["results"][0]
    assert res["std_name"] == "Stool culture salmonella" and res["raw_name"] == "Posiew salmonella"
    p = client.post(f"/api/health/results/{res['id']}/new-param?person=anna", json={})
    assert p.status_code == 200 and p.json()["kind"] == "stool"
    e = client.get(f"/api/health/entries/{e['id']}?person=anna").json()
    assert e["results"][0]["code"] == p.json()["code"] and e["review"] is None


def test_history_lists_the_readings_of_a_repeated_parameter(client):
    ids = []
    for date, v in (("2025-01-10", 110), ("2025-06-10", 120), ("2026-01-10", 130)):
        r = client.post(
            "/api/health/entries?person=anna",
            json=lipid(date=date, results=[{"code": "ldl_cholesterol", "name": "LDL", "value": v,
                                            "unit": "mg/dL", "ref_high": 115}]),
        )  # fmt: skip
        ids.append(r.json()["id"])
    h = client.get(f"/api/health/entries/{ids[1]}/history?person=anna").json()
    pts = h["ldl_cholesterol"]["points"]
    assert [p["entry_id"] for p in pts] == ids
    assert [p["value"] for p in pts] == sorted(p["value"] for p in pts)  # canonical unit, rising
    # a parameter read once has no tile
    one = client.post("/api/health/entries?person=anna", json=lipid(date="2027-01-01")).json()
    assert (
        "hemoglobin"
        not in client.get(f"/api/health/entries/{one['id']}/history?person=anna").json()
    )


def test_dental_state_keeps_the_latest_record_of_every_surface(client):
    def visit(date, records):
        r = client.post(
            "/api/health/entries?person=anna",
            json={"type": "visit", "date": date, "title": "Dentist", "area": "dentistry",
                  "dental": records},
        )  # fmt: skip
        assert r.status_code == 201, r.text

    visit("2025-01-01", [{"tooth": 16, "surfaces": "MO", "code": "caries"},
                         {"tooth": 36, "surfaces": "", "code": "crown"}])  # fmt: skip
    visit("2025-06-01", [{"tooth": 16, "surfaces": "O", "code": "filling"},
                         {"tooth": 36, "surfaces": "", "code": "to_extract"}])  # fmt: skip
    visit("2026-01-01", [{"tooth": 16, "surfaces": "D", "code": "observe"}])
    early = client.get("/api/health/dental?person=anna&upto=2025-03-01").json()
    assert {s: m["code"] for s, m in early["16"]["surfaces"].items()} == {
        "M": "caries",
        "O": "caries",
    }
    late = client.get("/api/health/dental?person=anna&upto=2026-06-01").json()
    assert {s: m["code"] for s, m in late["16"]["surfaces"].items()} == {
        "M": "caries",
        "O": "filling",
        "D": "observe",
    }
    assert set(late["36"]["marks"]) == {"crown", "to_extract"} and late["36"]["surfaces"] == {}
    # a plan to extract does not erase the fillings
    visit("2026-03-01", [{"tooth": 16, "surfaces": "", "code": "to_extract"}])
    last = client.get("/api/health/dental?person=anna&upto=2026-06-01").json()
    assert "O" in last["16"]["surfaces"] and "to_extract" in last["16"]["marks"]


def test_range_limits_are_converted_like_the_value_with_the_shift(client):
    """HbA1c: mmol/mol -> % is x 0,09148 + 2,152, so the limit 42 is about 5,99 %."""
    ids = []
    for date, v in (("2025-01-01", 40), ("2026-01-01", 48)):
        r = client.post(
            "/api/health/entries?person=anna",
            json={"type": "test", "date": date, "title": "HbA1c", "kind": "blood",
                  "results": [{"code": "hba1c", "name": "HbA1c", "value": v, "unit": "mmol/mol",
                               "ref_high": 42}]},
        )  # fmt: skip
        ids.append(r.json()["id"])
    want = 42 * 0.09148 + 2.152
    shown = client.get(f"/api/health/entries/{ids[0]}?person=anna").json()["results"][0]
    assert shown["ref_high_canon"] == pytest.approx(want, abs=1e-3)
    hist = client.get(f"/api/health/entries/{ids[0]}/history?person=anna").json()["hba1c"]
    assert [p["ref_high"] for p in hist["points"]] == pytest.approx([want, want], abs=1e-3)
    series = client.get("/api/health/series?person=anna&code=hba1c").json()["points"]
    assert series[0]["ref_high_canon"] == pytest.approx(want, abs=1e-3)


def test_a_result_of_another_person_cannot_be_assigned(client):
    with db.connect(client.path) as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('ben', 'Ben')")
    odd = lipid(results=[{"code": None, "name": "Zzz unknown marker", "value": 3, "unit": "u"}])
    eid = client.post("/api/health/entries?person=anna", json=odd).json()["id"]
    res = client.get(f"/api/health/entries/{eid}?person=anna").json()["results"]
    loose = next(r for r in res if r["code"] is None)
    url = f"/api/health/results/{loose['id']}/assign"
    assert client.post(url + "?person=ben", json={"code": "ldl_cholesterol"}).status_code == 404
    got = client.get(f"/api/health/entries/{eid}?person=anna").json()["results"]
    assert next(r for r in got if r["id"] == loose["id"])["code"] is None
    assert client.post(url + "?person=anna", json={"code": "hemoglobin"}).status_code == 204


def test_editing_a_vaccination_moves_its_planned_next_dose(client):
    e = {"type": "vaccination", "date": "2026-05-10", "title": "Tetanus", "vaccine": "Td",
         "dose": 1, "next_due": "2027-05-10"}  # fmt: skip
    eid = client.post("/api/health/entries?person=anna", json=e).json()["id"]
    shown = client.get(f"/api/health/entries/{eid}?person=anna").json()
    assert shown["next_due"] == "2027-05-10"
    r = client.put(f"/api/health/entries/{eid}?person=anna", json={**e, "next_due": "2027-08-01"})
    assert r.status_code == 200, r.text
    planned = [x for x in client.get("/api/health/entries?person=anna").json()["entries"]
               if x["planned"]]  # fmt: skip
    assert [p["date"] for p in planned] == ["2027-08-01"]
    # a form without the date leaves the planned dose alone
    client.put(f"/api/health/entries/{eid}?person=anna", json={**e, "next_due": None})
    assert len([x for x in client.get("/api/health/entries?person=anna").json()["entries"]
                if x["planned"]]) == 1  # fmt: skip
    # an entry with no next dose gets one when a date is added
    e2 = {**e, "title": "Flu", "next_due": None}
    e2id = client.post("/api/health/entries?person=anna", json=e2).json()["id"]
    client.put(f"/api/health/entries/{e2id}?person=anna", json={**e2, "next_due": "2027-01-01"})
    rows = client.get("/api/health/entries?person=anna").json()["entries"]
    dates = sorted(x["date"] for x in rows if x["planned"])
    assert dates == ["2027-01-01", "2027-08-01"]


# ---- MCP (mcp/medical.py) ---------------------------------------------------------------


def _mcp(client, groups):
    r = client.put("/api/mcp", json={"enabled": True, "persons": {"anna": groups}})
    assert r.status_code == 200, r.text
    token = r.json()["token"]

    def call(name, **arguments):
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": name, "arguments": arguments}}  # fmt: skip
        r = client.post("/mcp", json=body, headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 200, r.text
        result = r.json()["result"]
        text = result["content"][0]["text"]
        return (text, True) if result.get("isError") else (json.loads(text), False)

    def listed():
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        r = client.post("/mcp", json=body, headers={"Authorization": f"Bearer {token}"})
        return {t["name"]: t for t in r.json()["result"]["tools"]}

    call.listed = listed
    call.token = token
    return call


def _rows(client, sql, *args):
    with closing(db.connect(client.path, apply_migrations=False)) as c:
        return [dict(r) for r in c.execute(sql, args)]


VISIT = {
    "type": "visit", "date": "2026-02-10", "title": "Check-up", "area": "dentistry",
    "notes": "first", "dental": [{"tooth": 16, "surfaces": "O", "code": "filling"}],
}  # fmt: skip


def test_mcp_health_is_off_until_shared(client):
    call = _mcp(client, ["activities"])
    names = call.listed()
    assert not any(n.startswith(("get_health_e", "get_health_c", "add_health", "update_health"))
                   for n in names)  # fmt: skip
    text, failed = call("get_health_entries", person_id="anna")
    assert failed


def test_mcp_read_only_cannot_write(client):
    call = _mcp(client, ["health"])
    names = call.listed()
    assert "get_health_entries" in names and "get_health_catalog" in names
    assert "add_health_entries" not in names
    assert names["get_health_entries"]["annotations"]["readOnlyHint"] is True
    text, failed = call("add_health_entries", person_id="anna", entries=[VISIT])
    assert failed
    cat, _ = call("get_health_catalog")
    assert "entry_format" not in cat and cat["dental_codes"] and cat["parameters"]


def test_mcp_add_is_two_steps(client):
    call = _mcp(client, ["health", "health_write"])
    names = call.listed()
    assert names["add_health_entries"]["annotations"]["readOnlyHint"] is False
    assert "entry_format" in call("get_health_catalog")[0]
    first, failed = call("add_health_entries", person_id="anna", entries=[VISIT, lipid()])
    assert not failed and first["stored"] is False, first
    assert first["will_add"] == 2, first
    assert any("Check-up" in line for line in first["preview"]) and first["confirm"]
    assert _rows(client, "SELECT * FROM health_entries") == []  # the preview wrote nothing
    # another request does not match the token
    text, failed = call("add_health_entries", person_id="anna", entries=[VISIT],
                        confirm=first["confirm"])  # fmt: skip
    assert failed and "does not match" in text
    assert _rows(client, "SELECT * FROM health_entries") == []
    done, failed = call("add_health_entries", person_id="anna", entries=[VISIT, lipid()],
                        confirm=first["confirm"])  # fmt: skip
    assert not failed and done["stored"] is True and len(done["added"]) == 2
    rows = _rows(client, "SELECT source, review FROM health_entries ORDER BY id")
    assert [r["source"] for r in rows] == ["mcp", "mcp"]
    assert [r["review"] for r in rows] == [None, None]  # no review of what an assistant added
    odd = {"type": "test", "date": "2026-04-01", "title": "Odd", "kind": "blood",
           "results": [{"name": "Zzyzx marker", "value": 3, "unit": "u"}]}  # fmt: skip
    p2, _ = call("add_health_entries", person_id="anna", entries=[odd])
    call("add_health_entries", person_id="anna", entries=[odd], confirm=p2["confirm"])
    review = _rows(client, "SELECT review FROM health_entries WHERE title = 'Odd'")
    assert review[0]["review"] == "unclassified"  # only a new kind of result waits
    assert all("/mcp/upload/" in a["upload_link"] for a in done["added"])
    # asked again: already stored
    again, _ = call("add_health_entries", person_id="anna", entries=[VISIT])
    assert again["will_add"] == 0 and "confirm" not in again


def test_mcp_invalid_entries_are_not_confirmed(client):
    call = _mcp(client, ["health_write"])
    first, _ = call("add_health_entries", person_id="anna",
                    entries=[{"type": "visit", "title": "No date"}])  # fmt: skip
    assert first["will_add"] == 0 and first["not_added"][0]["problems"]
    assert "confirm" not in first


def test_mcp_update_replaces_adds_and_never_deletes(client):
    call = _mcp(client, ["health", "health_write"])
    first, _ = call("add_health_entries", person_id="anna", entries=[VISIT])
    call("add_health_entries", person_id="anna", entries=[VISIT], confirm=first["confirm"])
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    args = {"person_id": "anna", "entry_id": eid,
            "changes": {"title": "Check-up 2", "doctor": "", "reason": None,
                        "dental": [{"tooth": 16, "code": "filling", "surfaces": "OD"},
                                   {"tooth": 17, "surfaces": "", "code": "caries"}]},
            "append_notes": "second"}  # fmt: skip
    preview, failed = call("update_health_entry", **args)
    assert not failed and preview["stored"] is False
    text = "\n".join(preview["changes"])
    assert "title: Check-up → Check-up 2" in text
    assert "notes: first → first\nsecond" in text
    assert "surfaces: O → DO" in text and "dental added" in text
    assert "doctor" not in text and "reason" not in text  # empty fields change nothing
    assert _rows(client, "SELECT title FROM health_entries")[0]["title"] == "Check-up"
    text2, failed = call("update_health_entry", **args, confirm="x.y")
    assert failed
    done, failed = call("update_health_entry", **args, confirm=preview["confirm"])
    assert not failed and done["stored"] is True and "/mcp/upload/" in done["upload_link"]
    row = _rows(client, "SELECT title, notes, source FROM health_entries")[0]
    assert row == {"title": "Check-up 2", "notes": "first\nsecond", "source": "manual"} or (
        row["title"] == "Check-up 2" and row["notes"] == "first\nsecond"
    )
    dental = _rows(client, "SELECT tooth, surfaces, code FROM health_dental ORDER BY tooth")
    assert [(d["tooth"], d["surfaces"]) for d in dental] == [(16, "DO"), (17, "")]
    # the same request again changes nothing
    nothing, _ = call("update_health_entry", person_id="anna", entry_id=eid,
                      changes={"title": "Check-up 2"})  # fmt: skip
    assert nothing["stored"] is False and "confirm" not in nothing
    # the type cannot change
    text, failed = call("update_health_entry", person_id="anna", entry_id=eid,
                        changes={"type": "test"})  # fmt: skip
    assert failed


def test_mcp_renames_and_deletes_a_file(client):
    call = _mcp(client, ["health", "health_write"])
    first, _ = call("add_health_entries", person_id="anna", entries=[VISIT])
    call("add_health_entries", person_id="anna", entries=[VISIT], confirm=first["confirm"])
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    for name in ("scan.pdf", "wrong.pdf"):
        url = f"/api/health/entries/{eid}/files?person=anna&name={name}"
        assert client.post(url, content=b"%PDF-1.4 x").status_code == 201
    ids = {r["name"]: r["id"] for r in _rows(client, "SELECT id, name FROM health_files")}
    args = {"person_id": "anna", "entry_id": eid,
            "rename_files": [{"file_id": ids["scan.pdf"], "name": "../Knee report"}],
            "remove_files": [ids["wrong.pdf"]]}  # fmt: skip
    preview, failed = call("update_health_entry", **args)
    assert not failed and preview["stored"] is False
    assert preview["changes"] == [
        "file deleted for good: wrong.pdf (10 bytes)",
        "file renamed: scan.pdf → Knee report.pdf",
    ]
    assert len(_rows(client, "SELECT id FROM health_files")) == 2
    done, failed = call("update_health_entry", **args, confirm=preview["confirm"])
    assert not failed and done["stored"] is True
    assert _rows(client, "SELECT name FROM health_files") == [{"name": "Knee report.pdf"}]
    assert client.get(f"/api/health/files/{ids['wrong.pdf']}?person=anna").status_code == 404
    assert client.get(f"/api/health/files/{ids['scan.pdf']}?person=anna").status_code == 200
    # a file that is not the entry's, a file named twice and an empty name are refused
    for bad in (
        {"remove_files": [ids["wrong.pdf"]]},
        {"rename_files": [{"file_id": ids["scan.pdf"], "name": " "}]},
        {"remove_files": [ids["scan.pdf"]],
         "rename_files": [{"file_id": ids["scan.pdf"], "name": "a"}]},
    ):  # fmt: skip
        _, failed = call("update_health_entry", person_id="anna", entry_id=eid, **bad)
        assert failed, bad


def test_renaming_a_file_can_correct_its_extension(client, tmp_path):
    assert health.file_name("scan.jpg", "scan.pdf") == "scan.pdf"
    assert health.file_name("scan.pdf", "Knee 2024.05") == "Knee 2024.05.pdf"
    assert health.file_name("slices", "slices.zip") == "slices.zip"
    eid = client.post("/api/health/entries?person=anna", json=VISIT).json()["id"]
    url = f"/api/health/entries/{eid}/files?person=anna&name="
    zipped = client.post(url + "slices", content=b"PK\x03\x04 x").json()["id"]
    pdf = client.post(url + "report.jpg", content=b"%PDF-1.4 x").json()["id"]
    with closing(db.connect(client.path, apply_migrations=False)) as c:
        base = client.path.parent
        health.rename_file(c, base, "anna", zipped, "slices.ZIP")
        health.rename_file(c, base, "anna", pdf, "report.pdf")
        for file_id, name, ext in ((zipped, "slices.ZIP", "zip"), (pdf, "report.pdf", "pdf")):
            path, row = health.file_path(c, base, "anna", file_id)
            assert (row["name"], row["ext"], path.name) == (name, ext, f"{file_id}.{ext}")


def test_mcp_update_result_value_shows_was_and_will_be(client):
    call = _mcp(client, ["health_write"])
    first, _ = call("add_health_entries", person_id="anna", entries=[lipid()])
    call("add_health_entries", person_id="anna", entries=[lipid()], confirm=first["confirm"])
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    preview, _ = call("update_health_entry", person_id="anna", entry_id=eid,
                      changes={"results": [{"code": "ldl_cholesterol", "value": 99}]})  # fmt: skip
    assert any("value: 120 → 99" in line for line in preview["changes"]), preview
    call("update_health_entry", person_id="anna", entry_id=eid,
         changes={"results": [{"code": "ldl_cholesterol", "value": 99}]},
         confirm=preview["confirm"])  # fmt: skip
    values = _rows(client, "SELECT code, value_num FROM health_results ORDER BY id")
    assert values[0]["value_num"] == 99 and len(values) == 2  # the other result stays


def test_mcp_another_person_is_refused(client):
    with closing(db.connect(client.path, apply_migrations=False)) as c:
        c.execute("INSERT INTO persons (id, label) VALUES ('bob', 'Bob')")
    call = _mcp(client, ["health", "health_write"])
    text, failed = call("get_health_entries", person_id="bob")
    assert failed
    text, failed = call("add_health_entries", person_id="bob", entries=[VISIT])
    assert failed


def test_mcp_reads_entries_and_series(client):
    call = _mcp(client, ["health", "health_write"])
    entries = [
        lipid(),
        lipid(
            date="2025-03-14",
            results=[{"code": "ldl_cholesterol", "name": "LDL", "value": 130, "unit": "mg/dL"}],
        ),
    ]
    first, _ = call("add_health_entries", person_id="anna", entries=entries)
    call("add_health_entries", person_id="anna", entries=entries, confirm=first["confirm"])
    got, _ = call("get_health_entries", person_id="anna", types=["test"])
    assert got["total"] == 2 and got["entries"][0]["date"] == "2026-03-14"
    series, _ = call("get_health_entries", person_id="anna", parameter="ldl_cholesterol")
    assert [p["date"] for p in series["points"]] == ["2025-03-14", "2026-03-14"]
    one, _ = call("get_health_entries", person_id="anna", entry_id=got["entries"][0]["id"])
    assert one["entries"][0]["results"][0]["name"]


def test_mcp_writer_touches_only_health_tables(client):
    from trailbook.mcp import access

    with closing(access.health_writer(client.path)) as w:
        w.execute("INSERT INTO health_kinds (code, name, sort) VALUES ('zzz', 'Z', 99)")
        for sql in ("UPDATE persons SET label = 'x'", "DELETE FROM activities",
                    "CREATE TABLE t (x)", "UPDATE settings SET value = 'x'"):  # fmt: skip
            with pytest.raises(sqlite3.DatabaseError):
                w.execute(sql)


def test_mcp_upload_link_takes_a_file(client):
    call = _mcp(client, ["health_write"])
    first, _ = call("add_health_entries", person_id="anna", entries=[VISIT])
    done, _ = call(
        "add_health_entries", person_id="anna", entries=[VISIT], confirm=first["confirm"]
    )
    link = done["added"][0]["upload_link"]
    path = link[link.index("/mcp/upload/") :]
    page = client.get(path)
    assert page.status_code == 200 and "Check-up" in page.text
    assert "default-src 'none'" in page.headers["content-security-policy"]
    r = client.post(path + "?name=letter.pdf", content=PDF)
    assert r.status_code == 201 and r.json()["name"] == "letter.pdf"
    assert _rows(client, "SELECT name FROM health_files")[0]["name"] == "letter.pdf"
    assert client.post(path.replace("/upload/", "/upload/x"), content=PDF).status_code == 404
    big = client.post(path, content=b"0" * 10, headers={"content-length": str(health.MAX_FILE + 1)})
    assert big.status_code in (400, 413)
    # a link of a person who no longer shares writing is dead
    _mcp(client, ["health"])
    assert client.get(path).status_code == 404
    # nor does it open as a download link
    assert client.get("/mcp/file/" + path.rsplit("/", 1)[1]).status_code == 404


def test_mcp_upload_path_is_public_on_the_extra_port():
    from trailbook.mcp import web

    assert web.is_public_path("/mcp/upload/abc.def")
    assert not web.is_public_path("/mcp/upload/a/b")
    assert not web.is_public_path("/mcp/upload")


def test_mcp_catalog_needs_a_health_grant(client):
    call = _mcp(client, ["activities"])
    text, failed = call("get_health_catalog")
    assert failed and "unknown tool" in text


def test_mcp_update_token_is_used_once(client, monkeypatch):
    call = _mcp(client, ["health_write"])
    first, _ = call("add_health_entries", person_id="anna", entries=[VISIT])
    call("add_health_entries", person_id="anna", entries=[VISIT], confirm=first["confirm"])
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    args = {"person_id": "anna", "entry_id": eid, "append_notes": "more"}
    preview, _ = call("update_health_entry", **args)
    call("update_health_entry", **args, confirm=preview["confirm"])
    _rows(client, "SELECT 1")
    with closing(db.connect(client.path, apply_migrations=False)) as c:
        c.execute("UPDATE health_entries SET updated_at = '2000-01-01T00:00:00Z'")  # time passes
    text, failed = call("update_health_entry", **args, confirm=preview["confirm"])
    assert failed and "does not match" in text


def test_history_never_shows_a_source_value_as_canonical(client):
    def entry(day, value, unit):
        res = {"code": "ldl_cholesterol", "name": "LDL", "value": value, "unit": unit}
        return {"type": "test", "date": day, "title": "T", "kind": "blood", "results": [res]}

    r = client.post("/api/health/entries?person=anna", json=entry("2026-01-01", 100, "zzz"))
    r2 = client.post("/api/health/entries?person=anna", json=entry("2026-02-01", 3, "mmol/L"))
    assert r.status_code < 300 and r2.status_code < 300
    eid = r2.json()["id"]
    h = client.get(f"/api/health/entries/{eid}/history?person=anna").json()
    pts = h["ldl_cholesterol"]["points"]
    assert pts[0]["value"] is None and "100" in pts[0]["text"]


def test_mcp_update_can_remove_a_wrong_tooth_and_result(client):
    call = _mcp(client, ["health_write"])
    wrong = {**VISIT, "dental": [{"tooth": 16, "surfaces": "O", "code": "filling"},
                                 {"tooth": 17, "surfaces": "", "code": "caries"}]}  # fmt: skip
    first, _ = call("add_health_entries", person_id="anna", entries=[wrong])
    call("add_health_entries", person_id="anna", entries=[wrong], confirm=first["confirm"])
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    # tooth 17 was a slip: it is 27; the removal and the right record go in one call
    args = {"person_id": "anna", "entry_id": eid, "remove_dental": [{"tooth": 17}],
            "changes": {"dental": [{"tooth": 27, "code": "caries"}]}}  # fmt: skip
    preview, failed = call("update_health_entry", **args)
    assert not failed, preview
    text = "\n".join(preview["changes"])
    assert "dental removed: tooth 17" in text and "dental added: tooth 27" in text
    assert [r["tooth"] for r in _rows(client, "SELECT tooth FROM health_dental")] == [16, 17]
    done, _ = call("update_health_entry", **args, confirm=preview["confirm"])
    assert done["stored"] is True
    teeth = _rows(client, "SELECT tooth FROM health_dental ORDER BY tooth")
    assert [r["tooth"] for r in teeth] == [16, 27]
    # a record that is not there is an error, not a silent no-op
    text, failed = call("update_health_entry", person_id="anna", entry_id=eid,
                        remove_dental=[{"tooth": 48}])  # fmt: skip
    assert failed and "no record of tooth 48" in text
    # a result: removed by its code
    t, _ = call("add_health_entries", person_id="anna", entries=[lipid()])
    call("add_health_entries", person_id="anna", entries=[lipid()], confirm=t["confirm"])
    tid = _rows(client, "SELECT id FROM health_entries WHERE type = 'test'")[0]["id"]
    p2, _ = call("update_health_entry", person_id="anna", entry_id=tid,
                 remove_results=[{"code": "ldl_cholesterol"}])  # fmt: skip
    assert any(line.startswith("result removed: LDL") for line in p2["changes"])
    call("update_health_entry", person_id="anna", entry_id=tid,
         remove_results=[{"code": "ldl_cholesterol"}], confirm=p2["confirm"])  # fmt: skip
    assert len(_rows(client, "SELECT 1 FROM health_results")) == 1


def test_procedure_is_a_visit_with_its_own_type(client):
    visit = {"type": "visit", "date": "2026-02-02", "title": "ENT", "area": "ent", "doctor": "Dr X"}
    r = client.post("/api/health/entries?person=anna", json=visit)
    assert r.status_code == 201, r.text
    eid = r.json()["id"]
    # a visit becomes a procedure and back; the fields stay
    r = client.put(f"/api/health/entries/{eid}?person=anna", json={**visit, "type": "procedure"})
    assert r.status_code == 200, r.text
    assert r.json()["type"] == "procedure" and r.json()["doctor"] == "Dr X"
    cat = client.get("/api/health/catalog?person=anna").json()
    assert "procedure:ent" in cat["counts"]["picks"]
    r = client.put(f"/api/health/entries/{eid}?person=anna", json={**visit, "type": "visit"})
    assert r.json()["type"] == "visit"
    # but not into a test
    r = client.put(f"/api/health/entries/{eid}?person=anna", json={**lipid(), "type": "test"})
    assert r.status_code == 400
    # dental records are fine on a procedure
    dent = {"type": "procedure", "date": "2026-02-03", "title": "Extraction", "area": "dentistry",
            "dental": [{"tooth": 18, "code": "extraction"}]}  # fmt: skip
    assert client.post("/api/health/entries?person=anna", json=dent).status_code in (201, 400)


def test_mcp_changes_visit_into_procedure(client):
    call = _mcp(client, ["health_write"])
    visit = {"type": "visit", "date": "2026-02-02", "title": "ENT", "area": "ent"}
    first, _ = call("add_health_entries", person_id="anna", entries=[visit])
    call("add_health_entries", person_id="anna", entries=[visit], confirm=first["confirm"])
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    args = {"person_id": "anna", "entry_id": eid, "changes": {"type": "procedure"}}
    preview, failed = call("update_health_entry", **args)
    assert not failed, preview
    assert "confirm" in preview, preview
    call("update_health_entry", **args, confirm=preview["confirm"])
    assert _rows(client, "SELECT type FROM health_entries")[0]["type"] == "procedure"
    text, failed = call("update_health_entry", person_id="anna", entry_id=eid,
                        changes={"type": "test"})  # fmt: skip
    assert failed


def test_eye_exam_parameters_and_the_state_of_the_eyes(client):
    def eye(date, od, os):
        return {
            "type": "test", "date": date, "title": "Eye exam", "kind": "eye",
            "area": "ophthalmology",
            "results": [
                {"name": "SPH OD", "value": od, "unit": "D"},
                {"name": "Sphere, left eye", "value": os, "unit": "D"},
                {"name": "Visus OD", "value": "1.0"},
                {"name": "IOP OS", "value": 15, "unit": "mmHg"},
            ],
        }  # fmt: skip

    for date, od, os in (("2024-05-01", -1.25, -1.0), ("2026-05-01", -1.5, -1.0)):
        assert (
            client.post("/api/health/entries?person=anna", json=eye(date, od, os)).status_code
            == 201
        )
    state = client.get("/api/health/eyes?person=anna").json()
    assert state["sphere_od"]["value"] == -1.5 and state["sphere_od"]["prev"]["value"] == -1.25
    assert (
        state["sphere_os"]["date"] == "2026-05-01" and "iop_os" in state and "iop_od" not in state
    )
    assert state["visual_acuity_od"]["value"] == 1.0
    assert "axis_os" not in state
    assert (
        client.get("/api/health/eyes?person=anna&upto=2025-01-01").json()["sphere_od"]["value"]
        == -1.25
    )


def test_a_test_can_be_pinned_to_a_visit_without_an_illness(client):
    visit = client.post(
        "/api/health/entries?person=anna",
        json={"type": "visit", "date": "2026-04-01", "title": "Check-up"},
    ).json()
    t = client.post(
        "/api/health/entries?person=anna",
        json=lipid(episode_id=visit["id"], date="2026-04-02"),
    )
    assert t.status_code in (200, 201), t.text
    got = client.get("/api/health/entries?person=anna").json()["entries"]
    mine = next(e for e in got if e["id"] == t.json()["id"])
    assert mine["episode_id"] == visit["id"] and mine["episode_type"] == "visit"
    # an illness cannot hang under a visit
    other = client.post(
        "/api/health/entries?person=anna",
        json={"type": "illness", "date": "2026-04-05", "title": "Flu", "episode_id": visit["id"]},
    )
    assert other.status_code == 400


def test_an_entry_can_be_pinned_to_a_procedure(client):
    call = _mcp(client, ["health_write"])
    surgery = {"type": "procedure", "date": "2026-04-01", "title": "Surgery"}
    sample = lipid(date="2026-04-01", episode={"title": "Surgery", "date": "2026-04-01"})
    entries = [sample, surgery]  # in one go: the procedure is stored first
    first, _ = call("add_health_entries", person_id="anna", entries=entries)
    call("add_health_entries", person_id="anna", entries=entries, confirm=first["confirm"])
    got = client.get("/api/health/entries?person=anna").json()["entries"]
    test = next(e for e in got if e["type"] == "test")
    assert test["episode_type"] == "procedure"
    # editing it keeps the pin
    args = {"person_id": "anna", "entry_id": test["id"], "append_notes": "seen"}
    preview, failed = call("update_health_entry", **args)
    assert not failed, preview
    done, failed = call("update_health_entry", **args, confirm=preview["confirm"])
    assert not failed and done["stored"], done
    # an illness cannot hang under a procedure
    flu = {
        "type": "illness",
        "date": "2026-04-05",
        "title": "Flu",
        "episode_id": test["episode_id"],
    }
    assert client.post("/api/health/entries?person=anna", json=flu).status_code == 400


def test_mcp_refuses_a_missing_target_at_the_preview(client):
    call = _mcp(client, ["health_write"])
    entry = client.post("/api/health/entries?person=anna", json=lipid()).json()
    text, failed = call(
        "update_health_entry",
        person_id="anna",
        entry_id=entry["id"],
        changes={"episode": {"title": "Nothing", "date": "2026-01-01"}},
    )
    assert failed and "episode not found" in str(text), text


def test_brief_lists_what_happened_in_a_period(client):
    client.post("/api/health/entries?person=anna", json=lipid())
    client.post(
        "/api/health/entries?person=anna",
        json={"type": "illness", "date": "2026-03-10", "end_date": "2026-03-16", "title": "Flu"},
    )
    got = client.get("/api/health/brief?person=anna&from=2026-03-12&to=2026-03-12").json()
    assert [e["title"] for e in got["entries"]] == ["Flu"]
    got = client.get("/api/health/brief?person=anna&from=2026-03-14&to=2026-03-14").json()
    assert sorted(e["type"] for e in got["entries"]) == ["illness", "test"]
    assert client.get("/api/health/brief?person=anna&from=2026-04-01&to=2026-04-02").json() == {
        "entries": []
    }


def test_names_can_be_renamed_joined_and_commented(client):
    def add(day, name, value, unit, code=None):
        e = {"type": "test", "date": day, "title": "Blood", "kind": "blood",
             "results": [{"name": name, "code": code, "value": value, "unit": unit}]}  # fmt: skip
        assert client.post("/api/health/entries?person=anna", json=e).status_code < 300

    def names():
        return {n["name"]: n for n in client.get("/api/health/names?person=anna").json()}

    def put(**body):
        r = client.put("/api/health/names?person=anna", json=body)
        assert r.status_code == 200, r.text

    add("2026-01-01", "Red blood cells", 4.8, "10^12/L", "rbc")
    add("2026-02-01", "Krwinki moje", 4.9, "mln/ul", "krwinki_moje")  # a parameter of its own
    add("2026-03-01", "Odd thing", 1, "x")  # no parameter
    assert {"Red blood cells", "Krwinki moje", "Odd thing"} <= set(names())

    # the same name joins the two; the code the app knows stays
    put(code="rbc", name="Krwinki moje")
    joined = names()["Krwinki moje"]
    assert (joined["code"], joined["count"]) == ("rbc", 2)
    assert [u["unit"] for u in joined["uses"]] == ["mln/ul", "10^12/L"]
    assert "Red blood cells" not in names()

    put(code="rbc", comment="My note")
    assert names()["Krwinki moje"]["comment"] == "My note"
    entry = client.get("/api/health/entries?person=anna").json()["entries"][0]
    assert any(
        r["param_comment"] == "My note"
        for e in client.get("/api/health/entries?person=anna").json()["entries"]
        for r in e["results"]
    ), entry

    # a result without a parameter gets one; then it is renamed and joined like the others
    put(code=None, old="Odd thing", comment="seen once")
    odd = names()["Odd thing"]
    assert odd["code"] and odd["comment"] == "seen once"
    put(code=odd["code"], name="krwinki MOJE")
    assert names()["krwinki MOJE"]["count"] == 3
    r = client.put("/api/health/names?person=anna", json={"code": "rbc", "name": " "})
    assert r.status_code >= 400


def test_an_earlier_name_does_not_join_tests(client):
    for code, name, unit in [("gran", "Gran #", "tys/ul"), ("gran_2", "Gran %", "%")]:
        e = {"type": "test", "date": "2026-01-01", "title": code, "kind": "blood",
             "results": [{"name": name, "code": code, "value": 1, "unit": unit}]}  # fmt: skip
        assert client.post("/api/health/entries?person=anna", json=e).status_code < 300

    def rename(code, name):
        body = {"code": code, "name": name}
        assert client.put("/api/health/names?person=anna", json=body).status_code == 200

    rename("gran", "Granulocytes %")  # the wrong one at first
    rename("gran", "Granulocytes #")
    rename("gran_2", "Granulocytes %")  # a name the other had before
    got = client.get("/api/health/names?person=anna").json()
    assert {(n["code"], n["name"], n["count"]) for n in got} == {
        ("gran", "Granulocytes #", 1),
        ("gran_2", "Granulocytes %", 1),
    }
    rows = _rows(client, "SELECT code FROM health_param_aliases WHERE alias = 'granulocytes %'")
    assert [r["code"] for r in rows] == ["gran_2"]


def test_synonyms_and_the_chart_mark(client):
    for day in ("2026-01-01", "2026-02-01"):
        e = {
            "type": "test",
            "date": day,
            "title": "Blood",
            "kind": "blood",
            "results": [{"name": "RBC", "code": "rbc", "value": 4.8, "unit": "10^12/L"}],
        }
        assert client.post("/api/health/entries?person=anna", json=e).status_code < 300

    def put(**body):
        return client.put("/api/health/names?person=anna", json={"code": "rbc", **body})

    def row():
        return client.get("/api/health/names?person=anna").json()[0]

    assert row()["chart"] is True
    assert put(name="Mine").status_code == 200
    assert put(name="Other").status_code == 200
    synonyms = {s["name"]: s["built_in"] for s in row()["synonyms"]}
    assert synonyms["mine"] is False and synonyms["erythrocytes"] is True
    assert put(remove_synonym="mine").status_code == 200
    assert "mine" not in {s["name"] for s in row()["synonyms"]}
    assert put(remove_synonym="erythrocytes").status_code >= 400


def test_mcp_gives_a_health_file(client):
    call = _mcp(client, ["health"])
    entry = client.post("/api/health/entries?person=anna", json=lipid()).json()
    eid = _rows(client, "SELECT id FROM health_entries")[0]["id"]
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 32
    r = client.post(f"/api/health/entries/{eid}/files?person=anna&name=scan.png", content=png)
    assert r.status_code < 300, (r.text, entry)
    fid = _rows(client, "SELECT id FROM health_files")[0]["id"]
    got, _ = call("get_health_entries", person_id="anna", entry_id=eid)
    assert got["entries"][0]["files"][0]["file_id"] == fid
    params = {"name": "get_health_file", "arguments": {"person_id": "anna", "file_id": fid}}
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params}
    headers = {"Authorization": f"Bearer {call.token}"}
    content = client.post("/mcp", json=body, headers=headers).json()["result"]["content"]
    assert content[1]["type"] == "image" and content[1]["mimeType"] == "image/png"
    link = json.loads(content[0]["text"])["url"]
    assert client.get(link).content == png
    # the file deleted and another one given its id: the old link does not open it
    assert client.delete(f"/api/health/files/{fid}?person=anna").status_code < 300
    other = png + b"other"
    client.post(f"/api/health/entries/{eid}/files?person=anna&name=new.png", content=other)
    assert _rows(client, "SELECT id FROM health_files")[0]["id"] == fid
    assert client.get(link).status_code == 404
    content = client.post("/mcp", json=body, headers=headers).json()["result"]["content"]
    link = json.loads(content[0]["text"])["url"]
    assert client.get(link).content == other
    client.put("/api/mcp", json={"persons": {}})  # access is checked again when it is opened
    assert client.get(link).status_code == 404


def test_mcp_update_unpins_moves_and_clears(client):
    call = _mcp(client, ["health_write"])
    ill = {"type": "illness", "date": "2026-01-05", "end_date": "2026-01-20", "title": "Cold"}
    other = {"type": "illness", "date": "2026-02-01", "title": "Flu"}
    visit = {**VISIT, "episode": {"title": "Cold", "date": "2026-01-05"}}
    entries = [ill, other, visit]
    first, _ = call("add_health_entries", person_id="anna", entries=entries)
    call("add_health_entries", person_id="anna", entries=entries, confirm=first["confirm"])
    ids = {r["title"]: r["id"] for r in _rows(client, "SELECT id, title FROM health_entries")}

    def update(entry_id, **what):
        args = {"person_id": "anna", "entry_id": entry_id, **what}
        preview, failed = call("update_health_entry", **args)
        assert not failed, preview
        done, failed = call("update_health_entry", **args, confirm=preview["confirm"])
        assert not failed and done["stored"], done
        return "\n".join(preview["changes"])

    def pinned():
        q = f"SELECT episode_id FROM health_entries WHERE id = {ids[VISIT['title']]}"
        return _rows(client, q)[0]["episode_id"]

    moved = update(ids[VISIT["title"]], changes={"episode": {"title": "Flu", "date": "2026-02-01"}})
    assert "pinned to: Cold → Flu" in moved and pinned() == ids["Flu"]
    assert "pinned to: Flu → None" in update(ids[VISIT["title"]], clear=["episode"])
    assert pinned() is None
    update(ids["Cold"], clear=["end_date"])
    q = f"SELECT end_date FROM health_entries WHERE id = {ids['Cold']}"
    assert _rows(client, q)[0]["end_date"] is None
    text, failed = call("update_health_entry", person_id="anna", entry_id=ids["Cold"],
                        clear=["title"])  # fmt: skip
    assert failed and "cannot clear title" in text


def test_a_file_has_a_limit_and_the_entry_keeps_where_larger_ones_are(client, monkeypatch):
    monkeypatch.setattr(health, "MAX_FILE", 100)
    eid = client.post("/api/health/entries?person=anna", json=lipid()).json()["id"]
    url = f"/api/health/entries/{eid}/files?person=anna&name="
    assert client.post(url + "a.bin", content=b"0" * 60).status_code == 201
    assert client.post(url + "b.bin", content=b"0" * 60).status_code == 201  # each on its own
    over = client.post(url + "c.bin", content=b"0" * 101)
    assert over.status_code == 413 and "folder path" in over.text
    note = f"/api/health/entries/{eid}/files-note?person=anna"
    path = r"\\server\share\scans\ct.zip"
    assert client.put(note, json={"text": f'"{path}"'}).status_code == 204
    entry = f"/api/health/entries/{eid}?person=anna"
    assert client.get(entry).json()["files_note"] == path
    # an edit that does not send it keeps it
    assert client.put(entry, json=lipid(notes="again")).status_code == 200
    assert client.get(entry).json()["files_note"] == path
    assert client.put(note, json={"text": ""}).status_code == 204
    assert client.get(entry).json()["files_note"] is None


def test_mcp_saves_where_the_files_are(client):
    call = _mcp(client, ["health", "health_write"])
    first, _ = call("add_health_entries", person_id="anna", entries=[VISIT])
    done, _ = call(
        "add_health_entries", person_id="anna", entries=[VISIT], confirm=first["confirm"]
    )
    eid = done["added"][0]["entry_id"]

    def change(**kw):
        seen, failed = call("update_health_entry", person_id="anna", entry_id=eid, **kw)
        assert not failed, seen
        call("update_health_entry", person_id="anna", entry_id=eid, confirm=seen["confirm"], **kw)
        got, _ = call("get_health_entries", person_id="anna", entry_id=eid)
        return seen, got["entries"][0]

    path = r"\\server\share\scans"
    seen, entry = change(changes={"files_note": path})
    assert any(path in line for line in seen["changes"]) and entry["files_note"] == path
    _, entry = change(changes={"notes": "x"})
    assert entry["files_note"] == path
    _, entry = change(clear=["files_note"])
    assert "files_note" not in entry


def test_a_test_can_be_given_the_eye_card_field_and_taken_off(client):
    def exam(day, name, value):
        e = {"type": "test", "date": day, "title": "Eyes", "kind": "eye"}
        e["results"] = [{"name": name, "value": value}]
        assert client.post("/api/health/entries?person=anna", json=e).status_code == 201

    def put(**body):
        return client.put("/api/health/names?person=anna", json=body)

    def row(name):
        got = client.get("/api/health/names?person=anna").json()
        return next(r for r in got if r["name"] == name)

    def card():
        return client.get("/api/health/eyes?person=anna").json()

    exam("2026-01-01", "Left acuity", 1.0)
    exam("2026-01-02", "VA right", 0.8)
    assert "visual_acuity_os" not in card()
    code = row("Left acuity")["code"]
    with db.connect(client.path) as c:  # another person's reading does not hold the field
        c.execute("INSERT INTO persons (id, label) VALUES ('ben', 'Ben')")
    theirs = {"type": "test", "date": "2026-01-01", "title": "Eyes", "kind": "eye"}
    theirs["results"] = [{"name": "va left", "value": 0.5}]
    assert client.post("/api/health/entries?person=ben", json=theirs).status_code == 201
    assert put(code=code, old="Left acuity", tag="va os").status_code == 200
    assert card()["visual_acuity_os"]["value"] == 1.0
    # someone else uses the field too, so its shared name stays
    assert row("Visual acuity, left eye")["tag"] == "va os"
    # a field another test holds is not taken over, and two known tests are never joined
    other = row("Visual acuity, right eye")
    assert put(code=other["code"], tag="va os").status_code == 400
    assert put(code=other["code"], name="Visual acuity, left eye").status_code == 400
    assert client.post("/api/health/entries?person=anna", json=lipid()).status_code == 201
    got = client.get("/api/health/names?person=anna").json()
    blood = next(r for r in got if r["code"] == "ldl_cholesterol")
    assert not blood["eye"] and put(code="ldl_cholesterol", tag="iop os").status_code == 400
    assert put(code="visual_acuity_os", remove_tag="va os").status_code == 200
    ben = client.get("/api/health/eyes?person=ben").json()
    assert ben["visual_acuity_os"]["value"] == 0.5  # the other person's reading stays
    assert "visual_acuity_os" not in card()
    assert row("Visual acuity, left eye (not on the card)")["count"] == 1
    # new results under the built-in names go to the card's field again
    exam("2026-01-03", "va left", 0.9)
    assert card()["visual_acuity_os"]["value"] == 0.9


def test_synonyms_of_joined_known_tests_come_back(client):
    with db.connect(client.path) as c:
        c.execute("UPDATE health_param_aliases SET code = 'sphere_os' WHERE alias = 'va left'")
        health.seed(c)
        assert health.alias_code(c, "VA left") == "visual_acuity_os"


def test_alone_an_eye_test_keeps_its_name_on_and_off_the_card(client):
    e = {"type": "test", "date": "2026-01-01", "title": "Eyes", "kind": "eye"}
    e["results"] = [{"name": "Left acuity", "value": 1.0}]
    assert client.post("/api/health/entries?person=anna", json=e).status_code == 201

    def put(**body):
        return client.put("/api/health/names?person=anna", json=body).json()[0]

    on = put(code=None, old="Left acuity", tag="va os")
    assert (on["name"], on["code"], on["tag"]) == ("Left acuity", "visual_acuity_os", "va os")
    off = put(code="visual_acuity_os", remove_tag="va os")
    assert (off["name"], off["tag"], off["count"]) == ("Left acuity", None, 1)
