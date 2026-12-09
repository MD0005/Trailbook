"""Health: a personal medical log (SPEC §12g).

Entries (doctor visits, procedures, tests, vaccinations, illnesses) with their results, dental
records and files, over an open catalog kept in the database (kinds, areas, parameters with
aliases and unit conversions, dental codes). The catalog is seeded by `seed` and grows: a name
the catalog does not know becomes a *proposed* parameter or an *unclassified* result, to
review. Nothing here interprets a result. Files live in
`<data>/health-files/<person>/<entry id>/<file id>.<ext>`.
"""

from __future__ import annotations

import json
import re
import shutil
import sqlite3
import unicodedata
from datetime import UTC, date, datetime
from pathlib import Path

SCHEMA_VERSION = 1
FILES_DIR = "health-files"
MAX_FILE = 50 * 1024 * 1024  # of one file
TOO_BIG = (
    "A file may be at most 50 MB. Keep larger ones on your own disk and save their folder "
    "path with Add files."
)
NOTE_MAX = 1000  # files_note
TYPES = ("visit", "procedure", "test", "vaccination", "illness")
SWAPPABLE = ("visit", "procedure")  # the same fields: one can become the other
# what an entry can be pinned to; the order decides between two of the same title
PARENTS = ("illness", "visit", "procedure")
SIDES = ("L", "R", "both")
FLAGS = ("low", "high", "normal")
VALUE_TYPES = ("numeric", "text", "qualitative")
SURFACES = "MDOBL"
CODE_RE = re.compile(r"^[a-z][a-z0-9_]{1,47}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TEXT_MAX = 4000

ENTRY_KEYS = {
    "type", "date", "date_tbd", "end_date", "planned", "title", "kind", "area", "doctor", "place",
    "place_address", "reason", "findings", "recommendations", "notes", "summary", "episode",
    "episode_id",
    "results", "exam", "dental", "vaccine", "disease", "dose", "batch", "next_due", "files",
    "files_note",
}  # fmt: skip
RESULT_KEYS = {
    "code", "name", "printed", "value", "unit", "ref_low", "ref_high", "ref_text",
    "flag", "comment", "test_code",
}  # fmt: skip
EXAM_KEYS = {"modality", "region", "side", "findings"}
DENTAL_KEYS = {"tooth", "surfaces", "code", "material", "note", "baseline"}
FDI = {u * 10 + n for u in (1, 2, 3, 4) for n in range(1, 9)}


class HealthError(Exception):
    """A problem with the request, worded for the person (HTTP 400, 404 or 409)."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---- the seed catalog --------------------------------------------------------------------

KINDS = [
    ("blood", "Blood"),
    ("hormones", "Hormones"),
    ("urine", "Urine"),
    ("imaging", "Imaging"),
    ("cardio", "ECG / cardio"),
    ("functional", "Functional"),
    ("endoscopy", "Endoscopy"),
    ("microbiology", "Microbiology"),
    ("serology", "Serology"),
    ("stool", "Stool"),
    ("eye", "Eye exam"),
    ("other", "Other"),
]
AREAS = [
    ("general", "General practice"),
    ("orthopedics", "Orthopedics"),
    ("cardiology", "Cardiology"),
    ("neurology", "Neurology"),
    ("endocrinology", "Endocrinology"),
    ("dentistry", "Dentistry"),
    ("dermatology", "Dermatology"),
    ("gastroenterology", "Gastroenterology"),
    ("ophthalmology", "Ophthalmology"),
    ("ent", "Otolaryngology"),
    ("gynecology", "Gynecology"),
    ("urology", "Urology"),
    ("pulmonology", "Pulmonology"),
    ("psychiatry", "Psychiatry"),
    ("rheumatology", "Rheumatology"),
    ("nephrology", "Nephrology"),
    ("oncology", "Oncology"),
    ("physiotherapy", "Physiotherapy"),
    ("other", "Other"),
]
# code | name | kind | area | canonical unit | aliases | unit:factor[:shift] conversions
# `canonical = value * factor + shift`; no reference ranges: they come with each result.
PARAMS_SPEC = """
hemoglobin|Hemoglobin|blood|general|g/dL|hgb,hb,hemoglobina|g/L:0.1
rbc|Red blood cells|blood|general|10^12/L|erythrocytes,erytrocyty,czerwone krwinki|M/uL:1
wbc|White blood cells|blood|general|10^9/L|leukocytes,leukocyty,biale krwinki|K/uL:1
platelets|Platelets|blood|general|10^9/L|plt,plytki krwi,trombocyty|K/uL:1
hematocrit|Hematocrit|blood|general|%|hct,hematokryt|
mcv|Mean corpuscular volume|blood|general|fL|mcv|
glucose_fasting|Fasting glucose|blood|endocrinology|mmol/L|glucose,glukoza|mg/dL:0.0555
hba1c|Glycated hemoglobin|blood|endocrinology|%|hba1c,hemoglobina glikowana|mmol/mol:0.09148:2.152
total_cholesterol|Total cholesterol|blood|cardiology|mmol/L|cholesterol|mg/dL:0.02586
ldl_cholesterol|LDL cholesterol|blood|cardiology|mmol/L|ldl,cholesterol ldl|mg/dL:0.02586
hdl_cholesterol|HDL cholesterol|blood|cardiology|mmol/L|hdl,cholesterol hdl|mg/dL:0.02586
triglycerides|Triglycerides|blood|cardiology|mmol/L|tg,trojglicerydy|mg/dL:0.01129
alt|ALT|blood|gastroenterology|U/L|alat,alanine aminotransferase|
ast|AST|blood|gastroenterology|U/L|aspat,aspartate aminotransferase|
ggt|GGT|blood|gastroenterology|U/L|gamma-gt,ggtp|
creatinine|Creatinine|blood|nephrology|umol/L|kreatynina|mg/dL:88.4
urea|Urea|blood|nephrology|mmol/L|mocznik|mg/dL:0.1665
egfr|eGFR|blood|nephrology|mL/min/1.73m2|gfr,egfr|
uric_acid|Uric acid|blood|rheumatology|umol/L|kwas moczowy|mg/dL:59.48
crp|C-reactive protein|blood|general|mg/L|crp,bialko c-reaktywne|mg/dL:10
sodium|Sodium|blood|general|mmol/L|sod|mEq/L:1
potassium|Potassium|blood|general|mmol/L|potas|mEq/L:1
calcium|Calcium|blood|endocrinology|mmol/L|wapn|mg/dL:0.2495
ferritin|Ferritin|blood|general|ng/mL|ferrytyna|ug/L:1
iron|Iron|blood|general|umol/L|zelazo|ug/dL:0.1791
vitamin_d_25oh|Vitamin D (25-OH)|blood|endocrinology|ng/mL|25-oh vitamin d,witamina d|nmol/L:0.4006
vitamin_b12|Vitamin B12|blood|general|pg/mL|b12,witamina b12|pmol/L:1.355
tsh|TSH|hormones|endocrinology|mIU/L|tsh|uIU/mL:1,mU/L:1
ft4|Free T4|hormones|endocrinology|pmol/L|ft4,free thyroxine|ng/dL:12.87
ft3|Free T3|hormones|endocrinology|pmol/L|ft3,free triiodothyronine|pg/mL:1.536
testosterone_total|Total testosterone|hormones|endocrinology|nmol/L|testosteron|ng/dL:0.0347
cortisol|Cortisol|hormones|endocrinology|nmol/L|kortyzol|ug/dL:27.59
estradiol|Estradiol|hormones|gynecology|pmol/L|e2,estradiol|pg/mL:3.671
urine_ph|Urine pH|urine|urology|pH|ph moczu|
urine_specific_gravity|Urine specific gravity|urine|urology|g/mL|ciezar wlasciwy moczu|
urine_protein|Urine protein|urine|nephrology||bialko w moczu|
urine_glucose|Urine glucose|urine|endocrinology||glukoza w moczu|
"""
PARAMS = []
for _line in PARAMS_SPEC.strip().splitlines():
    _code, _name, _kind, _area, _unit, _aliases, _conv = _line.split("|")
    PARAMS.append((
        _code, _name, _kind, _area, _unit, [a for a in _aliases.split(",") if a],
        [(u, float(f), float(sh[0]) if sh else 0.0)
         for u, f, *sh in (x.split(":") for x in _conv.split(",") if x)],
    ))  # fmt: skip

# Eye exam: one parameter per measure and eye (OD right, OS left), so each gets its own chart.
_EYE = [  # measure, name, unit, aliases of the measure (+ " od" / " os" / " right" / " left")
    ("sphere", "Sphere", "D", ["sph", "sphere", "sfera"]),
    ("cylinder", "Cylinder", "D", ["cyl", "cylinder", "cylindr"]),
    ("axis", "Axis", "deg", ["ax", "axis", "os"]),
    ("visual_acuity", "Visual acuity", "", ["va", "visus", "ostrosc wzroku"]),
    ("iop", "Intraocular pressure", "mmHg", ["iop", "tio", "cisnienie wewnatrzgalkowe"]),
]
for _m, _n, _u, _al in _EYE:
    for _s, _side, _pl in (("od", "right", "prawe"), ("os", "left", "lewe")):
        PARAMS.append((
            f"{_m}_{_s}", f"{_n}, {_side} eye", "eye", "ophthalmology", _u,
            [f"{x} {w}" for x in _al for w in (_s, _side, f"{_pl} oko", _pl)],
            [("kPa", 7.5006, 0.0)] if _m == "iop" else [],
        ))  # fmt: skip

QUALITATIVE = {"urine_protein", "urine_glucose"}

NOT_ON_CARD = " (not on the card)"  # a default name once its test was taken off

# The fields of the Eyes card. Each reads one parameter; its tag is a built-in synonym that the
# person sees in Test names and can move to the test that should feed the field.
EYE_TAGS = {
    f"{short} {side}": f"{measure}_{side}"
    for side in ("od", "os")
    for measure, short in zip((m[0] for m in _EYE), ("sph", "cyl", "ax", "va", "iop"), strict=True)
}

# code, scope, group, name, colour (CSS token the UI maps; the owner's legend, SPEC §12g)
DENTAL_CODES = [
    ("caries", "surface", "state", "Caries", "red"),
    ("filling", "surface", "state", "Filling", "green"),
    ("needs_endo", "tooth", "state", "Needs root canal treatment", "beige"),
    ("root_canal", "tooth", "state", "Root canal treated", "yellow-green"),
    ("resected", "tooth", "state", "After resection", "grey-blue"),
    ("in_treatment", "surface", "state", "Treatment in progress", "pink-violet"),
    ("sealant", "surface", "state", "Fissure sealant", "yellow"),
    ("observe", "surface", "state", "To observe", "orange"),
    ("non_carious_defect", "surface", "state", "Non-carious defect", "blue"),
    ("missing_fragment", "surface", "state", "Missing tooth fragment", "brown"),
    ("secondary_caries", "surface", "state", "Secondary caries", "magenta"),
    ("to_treat", "tooth", "state", "Tooth to treat", "mint"),
    ("crown", "tooth", "mark", "Crown", "grey"),
    ("bridge_pontic", "tooth", "mark", "Bridge pontic", "grey"),
    ("implant", "tooth", "mark", "Implant", "grey"),
    ("denture", "tooth", "mark", "Denture", "grey"),
    ("cast_post", "tooth", "mark", "Cast post and core", "grey"),
    ("missing", "tooth", "mark", "Missing tooth", None),
    ("missing_bud", "tooth", "mark", "Missing tooth bud", "grey"),
    ("temp_crown", "tooth", "mark", "Temporary crown", "pink"),
    ("standard_post", "tooth", "mark", "Standard post", "grey"),
    ("veneer", "tooth", "mark", "Veneer", "grey"),
    ("fibre_post", "tooth", "mark", "Fibreglass post", "grey"),
    ("impacted", "tooth", "mark", "Impacted tooth", "grey"),
    ("periapical_lesion", "tooth", "mark", "Periapical lesion", "red"),
    ("to_extract", "tooth", "mark", "Tooth to extract", "red"),
    ("calculus", "tooth", "mark", "Calculus and plaque", "blue"),
    ("inlay_onlay", "surface", "state", "Inlay or onlay", "teal"),
    ("cracked", "surface", "state", "Cracked or chipped", "rust"),
    ("wear", "surface", "state", "Wear, erosion or abrasion", "sand"),
    ("periodontal_pocket", "tooth", "mark", "Periodontal pocket", "red"),
    ("recession", "tooth", "mark", "Gum recession", "red"),
    ("mobility", "tooth", "mark", "Tooth mobility", "orange"),
    ("retained_root", "tooth", "mark", "Retained root", "grey"),
    ("orthodontic_bracket", "tooth", "mark", "Orthodontic bracket", "grey"),
    ("retainer", "tooth", "mark", "Retainer wire", "grey"),
    ("bone_graft", "tooth", "mark", "Bone graft", "beige"),
]

# What every dental code means (a tip in the UI; the AI prompt gets the names only)
DENTAL_DESCRIPTIONS = {
    "caries": "Tooth decay: a cavity or soft spot made by bacteria acids.",
    "filling": "A cavity was cleaned and filled (composite, amalgam, glass ionomer).",
    "needs_endo": "The pulp (nerve) is inflamed or dead: root canal treatment is needed.",
    "root_canal": "Root canal treatment done: the pulp was removed and the canals filled.",
    "resected": "The tip of the root was removed in surgery (apicoectomy).",
    "in_treatment": "Treatment of this surface has started and is not finished.",
    "sealant": "A thin protective coating on the chewing surface against decay.",
    "observe": "A change that is only watched: no treatment yet.",
    "non_carious_defect": "A loss of tooth tissue not caused by decay (wedge defect, abfraction).",
    "missing_fragment": "A piece of the tooth is broken off.",
    "secondary_caries": "New decay at the edge of an existing filling or crown.",
    "to_treat": "The tooth needs treatment, planned but not done.",
    "crown": "A cap covering the whole crown of the tooth (metal, ceramic, zirconia).",
    "bridge_pontic": "An artificial tooth hanging between two supporting teeth of a bridge.",
    "implant": "A titanium screw in the jaw bone replacing the root.",
    "denture": "A removable or fixed denture replacing the tooth.",
    "cast_post": "A cast metal post and core anchored in the root under a crown.",
    "missing": "The tooth is absent (extracted, lost or never formed).",
    "missing_bud": "The tooth never developed (congenital absence).",
    "temp_crown": "A temporary crown worn until the final one is ready.",
    "standard_post": "A prefabricated metal post anchored in the root.",
    "veneer": "A thin shell glued on the front surface of the tooth.",
    "fibre_post": "A fibreglass post anchored in the root under a filling or crown.",
    "impacted": "The tooth did not erupt and stays under the gum or bone.",
    "periapical_lesion": "An inflammation around the root tip, seen on an X-ray.",
    "to_extract": "The tooth is to be removed.",
    "calculus": "Plaque (soft bacterial film) and calculus (hardened plaque, removed by scaling).",
    "inlay_onlay": "A solid restoration made in a lab and cemented into the tooth.",
    "cracked": "A crack or a chipped edge of the tooth.",
    "wear": "Tooth tissue lost to grinding, acid (erosion) or brushing (abrasion).",
    "periodontal_pocket": "The gum has detached from the tooth, forming a deepened pocket.",
    "recession": "The gum has receded and the root surface is exposed.",
    "mobility": "The tooth is loose in its socket.",
    "retained_root": "Only the root is left in the jaw, the crown is lost.",
    "orthodontic_bracket": "A bracket of a fixed brace glued on the tooth.",
    "retainer": "A wire glued behind the teeth to keep them in place.",
    "bone_graft": "Bone material added around the tooth or the implant.",
}


def fold(text: str | None) -> str:
    """A name as it is compared: lower case, single spaces."""
    text = unicodedata.normalize("NFKD", str(text or "").lower().replace("ł", "l"))
    return " ".join("".join(ch for ch in text if not unicodedata.combining(ch)).split())


def ufold(unit: str | None) -> str:
    """A unit as it is compared: micro signs as `u`, no spaces, lower case."""
    return str(unit or "").replace("µ", "u").replace("μ", "u").replace(" ", "").lower()


def seed(c: sqlite3.Connection) -> None:
    """Fill the catalog with what the app knows (idempotent: nothing existing is changed)."""
    now = now_iso()
    c.execute("BEGIN")
    try:
        for i, (code, name) in enumerate(KINDS):
            c.execute("INSERT OR IGNORE INTO health_kinds VALUES (?, ?, ?)", (code, name, i))
        for i, (code, name) in enumerate(AREAS):
            c.execute("INSERT OR IGNORE INTO health_areas VALUES (?, ?, ?)", (code, name, i))
        c.execute(
            "UPDATE health_areas SET name = ? WHERE code = 'ent' AND name = 'ENT'",
            (dict(AREAS)["ent"],),
        )
        for i, (code, scope, grp, name, color) in enumerate(DENTAL_CODES):
            c.execute(
                "INSERT OR IGNORE INTO health_dental_codes (code, scope, grp, name, color, sort)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (code, scope, grp, name, color, i),
            )
            c.execute(
                "UPDATE health_dental_codes SET description = ?"
                " WHERE code = ? AND description IS NULL",
                (DENTAL_DESCRIPTIONS.get(code), code),
            )
        for code, name, kind, area, unit, aliases, conv in PARAMS:
            vt = "qualitative" if code in QUALITATIVE else "numeric"
            c.execute(
                "INSERT OR IGNORE INTO health_params (code, name, kind, area, unit, value_type,"
                " status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'accepted', ?)",
                (code, name, kind, area, unit, vt, now),
            )
            for alias in {fold(name), fold(code.replace("_", " ")), *map(fold, aliases)}:
                c.execute("INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)", (alias, code))
            for u, factor, shift in conv:
                c.execute(
                    "INSERT OR IGNORE INTO health_param_units VALUES (?, ?, ?, ?)",
                    (code, ufold(u), factor, shift),
                )
        _return_synonyms(c)
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise


def _return_synonyms(c: sqlite3.Connection) -> None:
    """A built-in synonym held by another parameter the app knows goes back to its own. That
    happens when two of them were joined: the one that comes back must not stay without names,
    or a new "VA left" would be filed as a sphere."""
    own: dict[str, set[str]] = {}
    for code, name, _kind, _area, _unit, aliases, _conv in PARAMS:
        for alias in {fold(name), fold(code.replace("_", " ")), *map(fold, aliases)}:
            own.setdefault(alias, set()).add(code)
    known = {p[0] for p in PARAMS}
    for r in c.execute("SELECT alias, code FROM health_param_aliases").fetchall():
        codes = own.get(r["alias"], set())
        if len(codes) == 1 and r["code"] in known and r["code"] not in codes:
            c.execute(
                "UPDATE health_param_aliases SET code = ? WHERE alias = ?",
                (next(iter(codes)), r["alias"]),
            )


# ---- validation of an entry (JSON schema v1) ---------------------------------------------


def _text(v, field: str, errors: list[str], limit: int = TEXT_MAX) -> str | None:
    if v is None:
        return None
    if not isinstance(v, str):
        errors.append(f"{field} must be text")
        return None
    v = v.strip()
    return v[:limit] if v else None


def tidy(v: str | None, *, title: bool = False) -> str | None:
    """A name printed in capitals becomes normal text (Capitalised, or Title Case for people
    and places); short acronyms (CRP, HDL) stay as they are."""
    if not v or not v.isupper() or len(v) <= 5:
        return v
    return v.title() if title else v.capitalize()


def _files_note(v, errors: list[str]) -> str | None:
    """A folder path or a note on where files are kept; the quotes Windows puts around a
    copied path are taken off."""
    text = _text(v, "files_note", errors, NOTE_MAX)
    if text and len(text) > 1 and text[0] == text[-1] == '"':
        text = text[1:-1].strip() or None
    return text


def _day(v, field: str, errors: list[str]) -> str | None:
    if v is None:
        return None
    if not isinstance(v, str) or not DATE_RE.match(v):
        errors.append(f"{field} must be a date (YYYY-MM-DD)")
        return None
    try:
        date.fromisoformat(v)
    except ValueError:
        errors.append(f"{field} is not a real date")
        return None
    return v


def _number(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, int | float):
        return float(v)
    if isinstance(v, str) and re.fullmatch(r"\s*-?\d+([.,]\d+)?\s*", v):
        return float(v.replace(",", "."))
    return None


def normalize(raw: object) -> tuple[dict, list[str]]:
    """One entry of schema v1 → (clean entry, errors). An entry with errors is not stored."""
    errors: list[str] = []
    if not isinstance(raw, dict):
        return {}, ["an entry must be an object"]
    for k in sorted(set(raw) - ENTRY_KEYS):
        errors.append(f"unknown field: {k}")
    e: dict = {}
    e["type"] = raw.get("type")
    if e["type"] not in TYPES:
        errors.append(f"type must be one of {', '.join(TYPES)}")
    e["date"] = _day(raw.get("date"), "date", errors)
    tbd = raw.get("date_tbd", False)
    if not isinstance(tbd, bool):
        errors.append("date_tbd must be true or false")
        tbd = False
    e["date_tbd"] = False
    if raw.get("date") is None:
        if tbd and raw.get("planned") is True and e["type"] != "illness":
            e["date"], e["date_tbd"] = date.today().isoformat(), True
        else:
            errors.append("date is required")
    e["end_date"] = _day(raw.get("end_date"), "end_date", errors)
    if e["end_date"] and e["date"] and e["end_date"] < e["date"]:
        errors.append("end_date is before date")
    planned = raw.get("planned", False)
    if not isinstance(planned, bool | int) or planned not in (0, 1, True, False):
        errors.append("planned must be true or false")
        planned = False
    e["planned"] = bool(planned)
    if e["type"] == "illness":
        e["planned"] = False
    for k in (
        "title",
        "kind",
        "area",
        "doctor",
        "place",
        "place_address",
        "reason",
        "findings",
        "recommendations",
        "notes",
        "summary",
    ):
        short = k in ("title", "doctor", "place", "place_address", "summary")
        e[k] = _text(raw.get(k), k, errors, 200 if short else TEXT_MAX)
        if k in ("doctor", "place"):
            e[k] = tidy(e[k], title=True)
    for k in ("kind", "area"):
        if e[k] and not CODE_RE.match(e[k]):
            errors.append(f"{k} must be a catalog code (a-z, 0-9, _)")
    ep = raw.get("episode")
    e["episode"] = None
    if isinstance(ep, dict):
        t = _text(ep.get("title"), "episode.title", errors)
        d = _day(ep.get("date"), "episode.date", errors)
        e["episode"] = {"title": t, "date": d} if t else None
    elif ep is not None:
        errors.append("episode must be {title, date} or null")
    e["episode_id"] = raw.get("episode_id") if isinstance(raw.get("episode_id"), int) else None
    exam = raw.get("exam")
    e["exam"] = None
    if exam is not None:
        if not isinstance(exam, dict):
            errors.append("exam must be an object")
        else:
            for k in sorted(set(exam) - EXAM_KEYS):
                errors.append(f"unknown field in exam: {k}")
            side = exam.get("side")
            if side not in (None, *SIDES):
                errors.append("exam.side must be L, R, both or null")
                side = None
            e["exam"] = {
                "modality": _text(exam.get("modality"), "exam.modality", errors, 80),
                "region": _text(exam.get("region"), "exam.region", errors, 80),
                "side": side,
                "findings": _text(exam.get("findings"), "exam.findings", errors),
            }
            if not e["exam"]["modality"]:
                errors.append("exam.modality is required")
    e["results"] = []
    results = raw.get("results") or []
    if not isinstance(results, list):
        errors.append("results must be a list")
        results = []
    for i, r in enumerate(results):
        e["results"].append(_normalize_result(r, i, errors))
    e["dental"] = []
    dental = raw.get("dental") or []
    if not isinstance(dental, list):
        errors.append("dental must be a list")
        dental = []
    for i, d in enumerate(dental):
        e["dental"].append(_normalize_dental(d, i, errors))
    e["vaccine"] = _text(raw.get("vaccine"), "vaccine", errors, 120)
    e["disease"] = _text(raw.get("disease"), "disease", errors, 120)
    dose = raw.get("dose")
    if dose is not None and (isinstance(dose, bool) or not isinstance(dose, int) or dose < 1):
        errors.append("dose must be a whole number from 1")
        dose = None
    e["dose"] = dose
    e["batch"] = _text(raw.get("batch"), "batch", errors, 80)
    e["next_due"] = _day(raw.get("next_due"), "next_due", errors)
    files = raw.get("files") or []
    if not isinstance(files, list) or not all(isinstance(f, str) for f in files):
        errors.append("files must be a list of file names")
        files = []
    e["files"] = [f[:200] for f in files]
    # left out is not the same as emptied: an edit that does not send it keeps the stored one
    if "files_note" in raw:
        e["files_note"] = _files_note(raw["files_note"], errors)
        if e["files_note"] and e["type"] == "illness":
            errors.append("an illness has no attachments: files_note belongs to another entry")
    if e["type"] == "vaccination" and not e["title"]:
        e["title"] = e["vaccine"]
    if not e["title"]:
        errors.append("title is required")
    if e["type"] == "vaccination" and not e["vaccine"]:
        e["vaccine"] = e["title"]
    if e["type"] == "test" and not (e["results"] or e["exam"] or e["findings"] or e["notes"]):
        errors.append("a test needs results, an exam or findings")
    if e["type"] != "test" and (e["results"] or e["exam"]):
        errors.append("results and exam belong to a test")
    if e["type"] not in SWAPPABLE and e["dental"]:
        errors.append("dental records belong to a visit or a procedure")
    if e["type"] != "vaccination" and (e["next_due"] or e["dose"] or e["batch"]):
        errors.append("dose, batch and next_due belong to a vaccination")
    if e["type"] != "illness" and e["end_date"]:
        errors.append("end_date belongs to an illness")
    return e, errors


def _normalize_result(r: object, i: int, errors: list[str]) -> dict:
    at = f"results[{i}]"
    out = {
        "code": None, "name": None, "printed": None, "value": None,
        "unit": None, "ref_low": None, "ref_high": None, "ref_text": None, "flag": None,
        "comment": None, "test_code": None,
    }  # fmt: skip
    if not isinstance(r, dict):
        errors.append(f"{at} must be an object")
        return out
    for k in sorted(set(r) - RESULT_KEYS):
        errors.append(f"unknown field in {at}: {k}")
    out["code"] = _text(r.get("code"), f"{at}.code", errors, 60)
    out["name"] = tidy(_text(r.get("name"), f"{at}.name", errors, 160))
    out["printed"] = tidy(_text(r.get("printed"), f"{at}.printed", errors, 160))
    if not out["code"] and not out["name"]:
        errors.append(f"{at} needs a code or a name")
    v = r.get("value")
    if v is None or isinstance(v, bool) or not isinstance(v, int | float | str):
        if v is not None:
            errors.append(f"{at}.value must be a number or text")
        out["value"] = None
    else:
        out["value"] = v.strip() if isinstance(v, str) else v
        if out["value"] == "":
            out["value"] = None
    if out["value"] is None:
        errors.append(f"{at}.value is required")
    out["unit"] = _text(r.get("unit"), f"{at}.unit", errors, 40)
    for k in ("ref_low", "ref_high"):
        if r.get(k) is not None:
            n = _number(r[k])
            if n is None:
                errors.append(f"{at}.{k} must be a number")
            out[k] = n
    out["ref_text"] = _text(r.get("ref_text"), f"{at}.ref_text", errors, 120)
    out["test_code"] = _text(r.get("test_code"), f"{at}.test_code", errors, 60)
    flag = r.get("flag")
    if flag not in (None, *FLAGS):
        errors.append(f"{at}.flag must be low, high, normal or null")
        flag = None
    out["flag"] = flag
    out["comment"] = _text(r.get("comment"), f"{at}.comment", errors)
    return out


def _normalize_dental(d: object, i: int, errors: list[str]) -> dict:
    at = f"dental[{i}]"
    out = {
        "tooth": None,
        "surfaces": "",
        "code": None,
        "material": None,
        "note": None,
        "baseline": False,
    }
    if not isinstance(d, dict):
        errors.append(f"{at} must be an object")
        return out
    for k in sorted(set(d) - DENTAL_KEYS):
        errors.append(f"unknown field in {at}: {k}")
    tooth = d.get("tooth")
    if isinstance(tooth, bool) or tooth not in FDI:
        errors.append(f"{at}.tooth must be an FDI number (11–18, 21–28, 31–38, 41–48)")
    else:
        out["tooth"] = tooth
    surfaces = d.get("surfaces") or ""
    if not isinstance(surfaces, str) or not set(surfaces.upper()) <= set(SURFACES):
        errors.append(f"{at}.surfaces may hold only the letters M D O B L")
        surfaces = ""
    out["surfaces"] = "".join(s for s in SURFACES if s in surfaces.upper())
    out["code"] = _text(d.get("code"), f"{at}.code", errors, 60)
    if not out["code"]:
        errors.append(f"{at}.code is required")
    out["material"] = _text(d.get("material"), f"{at}.material", errors, 80)
    out["note"] = _text(d.get("note"), f"{at}.note", errors)
    out["baseline"] = bool(d.get("baseline"))
    return out


# ---- the catalog -------------------------------------------------------------------------


def _row(r: sqlite3.Row | None) -> dict | None:
    return dict(r) if r is not None else None


def param(c: sqlite3.Connection, code: str) -> dict | None:
    return _row(c.execute("SELECT * FROM health_params WHERE code = ?", (code,)).fetchone())


def set_info(c: sqlite3.Connection, code: str, info: dict | None) -> None:
    """Keep what was found; no sure match is kept as an empty text (asked once, not again)."""
    info = info or {"title": None, "text": "", "url": None}
    c.execute(
        "UPDATE health_params SET info_title = ?, info_text = ?, info_url = ? WHERE code = ?",
        (info["title"], info["text"], info["url"], code),
    )


def alias_code(c: sqlite3.Connection, name: str | None) -> str | None:
    if not name:
        return None
    r = c.execute("SELECT code FROM health_param_aliases WHERE alias = ?", (fold(name),)).fetchone()
    return r["code"] if r else None


def convert(c: sqlite3.Connection, code: str, value: float, unit: str | None) -> float | None:
    """The value in the parameter's canonical unit; None when the unit is unknown."""
    p = param(c, code)
    if p is None:
        return None
    if not unit or ufold(unit) == ufold(p["unit"]) or not p["unit"]:
        return value
    r = c.execute(
        "SELECT factor, shift FROM health_param_units WHERE code = ? AND unit = ?",
        (code, ufold(unit)),
    ).fetchone()
    return None if r is None else round(value * r["factor"] + r["shift"], 6)


def catalog(c: sqlite3.Connection) -> dict:
    params = [dict(r) for r in c.execute("SELECT * FROM health_params ORDER BY name")]
    aliases: dict[str, list[str]] = {}
    for r in c.execute("SELECT alias, code FROM health_param_aliases ORDER BY alias"):
        aliases.setdefault(r["code"], []).append(r["alias"])
    units: dict[str, list[dict]] = {}
    for r in c.execute("SELECT * FROM health_param_units ORDER BY unit"):
        units.setdefault(r["code"], []).append(
            {"unit": r["unit"], "factor": r["factor"], "shift": r["shift"]}
        )
    for p in params:
        p["aliases"] = aliases.get(p["code"], [])
        p["units"] = units.get(p["code"], [])
    return {
        "schema_version": SCHEMA_VERSION,
        "kinds": [dict(r) for r in c.execute("SELECT * FROM health_kinds ORDER BY sort")],
        "areas": [dict(r) for r in c.execute("SELECT * FROM health_areas ORDER BY sort, name")],
        "params": params,
        "dental_codes": [
            dict(r) for r in c.execute("SELECT * FROM health_dental_codes ORDER BY sort")
        ],
        "modalities": [r[0] for r in c.execute(
            "SELECT DISTINCT modality FROM health_entries WHERE modality IS NOT NULL ORDER BY 1")],
    }  # fmt: skip


def review_list(c: sqlite3.Connection, person: str) -> dict:
    """What waits for a look: proposed parameters and unclassified results."""
    proposed = [
        dict(r)
        for r in c.execute(
            """SELECT p.*, (SELECT COUNT(*) FROM health_results r JOIN health_entries e
                            ON e.id = r.entry_id WHERE r.code = p.code AND e.person_id = ?) AS used
               FROM health_params p WHERE p.status = 'proposed' ORDER BY p.created_at""",
            (person,),
        )
    ]
    unclassified = [
        dict(r)
        for r in c.execute(
            """SELECT r.id, r.raw_name, r.std_name, r.value_num, r.value_text, r.unit,
                      e.id AS entry_id,
                      e.date, e.title FROM health_results r
                      JOIN health_entries e ON e.id = r.entry_id
               WHERE e.person_id = ? AND r.code IS NULL ORDER BY e.date DESC, r.id""",
            (person,),
        )
    ]
    return {"proposed": proposed, "unclassified": unclassified}


def save_param(c: sqlite3.Connection, code: str | None, body: dict) -> dict:
    """Add a parameter (`code` None) or edit one. Aliases are added, never dropped here."""
    if not isinstance(body, dict):
        raise HealthError("send an object")
    name = (body.get("name") or "").strip()
    if not name:
        raise HealthError("name is required")
    errors: list[str] = []
    kind = _text(body.get("kind"), "kind", errors, 40)
    area = _text(body.get("area"), "area", errors, 40)
    unit = _text(body.get("unit"), "unit", errors, 40) or ""
    vt = body.get("value_type") or "numeric"
    if vt not in VALUE_TYPES:
        errors.append(f"value_type must be one of {', '.join(VALUE_TYPES)}")
    if errors:
        raise HealthError("; ".join(errors))
    if code is None:
        code = (body.get("code") or "").strip()
        if not CODE_RE.match(code):
            raise HealthError("code: a-z, 0-9 and _, starting with a letter")
        if param(c, code):
            raise HealthError("that code exists", 409)
        c.execute(
            "INSERT INTO health_params (code, name, kind, area, unit, value_type,"
            " status, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, 'accepted', ?)",
            (code, name, kind, area, unit, vt, now_iso()),
        )
    else:
        if not param(c, code):
            raise HealthError("parameter not found", 404)
        c.execute(
            "UPDATE health_params SET name = ?, kind = ?, area = ?, unit = ?, value_type = ?"
            " WHERE code = ?",
            (name, kind, area, unit, vt, code),
        )
    for a in [name, *(body.get("aliases") or [])]:
        if isinstance(a, str) and fold(a):
            c.execute("INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)", (fold(a), code))
    for u in body.get("units") or []:
        try:
            c.execute(
                "INSERT OR REPLACE INTO health_param_units VALUES (?, ?, ?, ?)",
                (code, ufold(u["unit"]), float(u["factor"]), float(u.get("shift") or 0)),
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise HealthError("units: {unit, factor, shift}") from exc
    _reconvert(c, code)
    return param(c, code)


def accept(c: sqlite3.Connection, code: str, body: dict | None = None) -> dict:
    p = param(c, code)
    if p is None:
        raise HealthError("parameter not found", 404)
    if body:
        merged = {**p, **{k: v for k, v in body.items() if k != "code"}}
        save_param(c, code, merged)
    c.execute("UPDATE health_params SET status = 'accepted' WHERE code = ?", (code,))
    return param(c, code)


def merge(c: sqlite3.Connection, code: str, into: str) -> dict:
    """A proposed parameter becomes an alias of an existing one; its results move over."""
    p, target = param(c, code), param(c, into)
    if p is None or target is None:
        raise HealthError("parameter not found", 404)
    if code == into:
        raise HealthError("choose another parameter")
    c.execute("BEGIN")
    try:
        for r in c.execute(
            "SELECT alias FROM health_param_aliases WHERE code = ?", (code,)
        ).fetchall():
            c.execute(
                "UPDATE OR IGNORE health_param_aliases SET code = ? WHERE alias = ?",
                (into, r["alias"]),
            )
        c.execute(
            "INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)", (fold(p["name"]), into)
        )
        c.execute("UPDATE health_results SET code = ? WHERE code = ?", (into, code))
        c.execute("DELETE FROM health_params WHERE code = ?", (code,))
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise
    _reconvert(c, into)
    return param(c, into)


# ---- the names of the tests: one list to tidy them up -----------------------------------------


def names(c: sqlite3.Connection, person: str) -> list[dict]:
    """Every measured name of a person with all its results: {code, name, comment, count,
    uses: [{entry_id, date, value_num, value_text, unit}] (newest first)}, in the order of the
    names. A result without a parameter is listed under its own name (`code` None)."""
    out: dict[str, dict] = {}
    for r in c.execute(
        """SELECT r.code, r.std_name, r.raw_name, r.value_num, r.value_text, r.unit,
                  r.value_canon, p.name AS param_name, p.comment AS param_comment,
                  p.kind AS param_kind, e.kind AS entry_kind,
                  e.id AS entry_id, e.date
           FROM health_results r
           JOIN health_entries e ON e.id = r.entry_id
           LEFT JOIN health_params p ON p.code = r.code
           WHERE e.person_id = ? ORDER BY e.date DESC, e.id DESC, r.id""",
        (person,),
    ):
        name = r["param_name"] or r["std_name"] or r["raw_name"] or r["code"] or "?"
        key = r["code"] or " " + fold(name)  # a code has no space: the two never meet
        row = out.setdefault(
            key,
            {"code": r["code"], "name": name, "comment": r["param_comment"], "uses": [],
             "points": 0},
        )  # fmt: skip
        row["eye"] = row.get("eye", False) or "eye" in (r["param_kind"], r["entry_kind"])
        row["points"] += r["code"] is not None and r["value_canon"] is not None
        row["uses"].append(
            {k: r[k] for k in ("entry_id", "date", "value_num", "value_text", "unit")}
        )
    aliases: dict[str, list[str]] = {}
    for r in c.execute("SELECT alias, code FROM health_param_aliases ORDER BY alias"):
        aliases.setdefault(r["code"], []).append(r["alias"])
    for row in out.values():
        row["count"] = len(row["uses"])
        row["chart"] = row.pop("points") > 1  # the Test results chart needs two numbers
        own = _built_in(row["code"])
        row["tag"] = next((t for t, code in EYE_TAGS.items() if code == row["code"]), None)
        row["synonyms"] = [
            {"name": a, "built_in": a in own}
            for a in aliases.get(row["code"], [])
            if a not in (fold(row["name"]), row["tag"])
        ]
    return sorted(out.values(), key=lambda x: (fold(x["name"]), x["code"] or ""))


def _built_in(code: str | None) -> set[str]:
    """The synonyms the app itself gives a parameter (`seed` keeps them there)."""
    for known, name, _kind, _area, _unit, aliases, _conv in PARAMS:
        if known == code:
            return {fold(name), fold(known.replace("_", " ")), *map(fold, aliases)}
    return set()


def remove_synonym(c: sqlite3.Connection, code: str, alias: str) -> None:
    """Take a synonym away from a test. One the app knows for another parameter goes back to it."""
    if fold(alias) in _built_in(code):
        raise HealthError("a built-in synonym of this test stays")
    c.execute("DELETE FROM health_param_aliases WHERE alias = ? AND code = ?", (fold(alias), code))
    seed(c)


def _used_by(c: sqlite3.Connection, code: str, person: str, *, others: bool = False) -> bool:
    """Whether the person (`others`: anyone else) has results of the parameter."""
    return bool(
        c.execute(
            "SELECT 1 FROM health_results r JOIN health_entries e ON e.id = r.entry_id"
            f" WHERE r.code = ? AND e.person_id {'<>' if others else '='} ?",
            (code, person),
        ).fetchone()
    )


def _move_results(c: sqlite3.Connection, person: str, code: str, into: str) -> None:
    c.execute(
        "UPDATE health_results SET code = ? WHERE code = ?"
        " AND entry_id IN (SELECT id FROM health_entries WHERE person_id = ?)",
        (into, code, person),
    )


def set_tag(c: sqlite3.Connection, person: str, code: str, tag: str) -> str:
    """Let a test feed a field of the Eyes card: the person's results move to the field's
    parameter. Refused while another test of theirs holds the field, so two are never mixed.
    The catalog is shared: a name changes only when nobody else uses what it belongs to."""
    slot = EYE_TAGS.get(tag)
    if slot is None:
        raise HealthError("unknown tag")
    if code == slot:
        return code
    if (
        code in {p[0] for p in PARAMS}
        or not c.execute(
            "SELECT 1 FROM health_results r JOIN health_entries e ON e.id = r.entry_id"
            " LEFT JOIN health_params p ON p.code = r.code"
            " WHERE r.code = ? AND e.person_id = ? AND (e.kind = 'eye' OR p.kind = 'eye')",
            (code, person),
        ).fetchone()
    ):
        raise HealthError("only an eye measurement of your own can take a tag")
    if _used_by(c, slot, person):
        raise HealthError(f"{tag} is used by {param(c, slot)['name']}: remove it there first")
    moved = param(c, code)
    if _used_by(c, code, person, others=True):  # their test stays as it is
        _move_results(c, person, code, slot)
        _reconvert(c, slot)
        return slot
    free = not _used_by(c, slot, person, others=True)
    merge(c, code, slot)
    if free:
        name = moved["name"].removesuffix(NOT_ON_CARD)
        c.execute(
            "UPDATE health_params SET name = ?, comment = ?, info_title = NULL, info_text = NULL,"
            " info_url = NULL WHERE code = ?",
            (name, moved["comment"], slot),
        )
        c.execute("INSERT OR REPLACE INTO health_param_aliases VALUES (?, ?)", (fold(name), slot))
    return slot


def remove_tag(c: sqlite3.Connection, person: str, code: str, tag: str) -> str:
    """Take a test off its field of the Eyes card: the person's results become a test of their
    own. When nobody else uses the field, its name, comment and own synonyms go with them and
    the field's parameter is again as the app knows it."""
    if EYE_TAGS.get(tag) != code:
        raise HealthError("this test does not have that tag")
    old = param(c, code)
    default = next(p[1] for p in PARAMS if p[0] == code)
    shared = _used_by(c, code, person, others=True)
    name = old["name"]
    if shared or fold(name) == fold(default):
        name += NOT_ON_CARD
    base = re.sub(r"[^a-z0-9]+", "_", fold(name)).strip("_")[:44] or "parameter"
    new, n = base, 1
    while param(c, new):
        n += 1
        new = f"{base}_{n}"
    built_in = _built_in(code)
    c.execute("BEGIN")
    try:
        c.execute(
            "INSERT INTO health_params (code, name, kind, area, unit, value_type, status,"
            " created_at, comment) VALUES (?, ?, ?, ?, ?, ?, 'accepted', ?, ?)",
            (new, name, old["kind"], old["area"], old["unit"], old["value_type"], now_iso(),
             old["comment"]),
        )  # fmt: skip
        c.execute("INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)", (fold(name), new))
        c.execute(
            "INSERT OR IGNORE INTO health_param_units SELECT ?, unit, factor, shift"
            " FROM health_param_units WHERE code = ?",
            (new, code),
        )
        _move_results(c, person, code, new)
        if not shared:
            for r in c.execute(
                "SELECT alias FROM health_param_aliases WHERE code = ?", (code,)
            ).fetchall():
                if r["alias"] not in built_in:
                    c.execute(
                        "UPDATE health_param_aliases SET code = ? WHERE alias = ?",
                        (new, r["alias"]),
                    )
            c.execute(
                "UPDATE health_params SET name = ?, comment = NULL, info_title = NULL,"
                " info_text = NULL, info_url = NULL WHERE code = ?",
                (default, code),
            )
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise
    _reconvert(c, new)
    return new


def _named(c: sqlite3.Connection, name: str, but: str | None) -> str | None:
    """The parameter other than `but` that is called this now. Aliases do not count: they keep
    earlier names, and two tests must not be put together because of a name one no longer has."""
    return next(
        (
            r["code"]
            for r in c.execute("SELECT code, name FROM health_params ORDER BY created_at")
            if r["code"] != but and fold(r["name"]) == fold(name)
        ),
        None,
    )


def edit_name(c: sqlite3.Connection, person: str, body: object) -> None:
    """Change the name or the comment of a test: {code} or {code: None, old: its name}, then
    `name` and / or `comment`. A new name changes every result of the parameter; a name another
    parameter already goes by puts the two together. The catalog is shared by everyone."""
    if not isinstance(body, dict):
        raise HealthError("send an object")
    errors: list[str] = []
    new = _text(body.get("name"), "name", errors, 200)
    comment = _text(body.get("comment"), "comment", errors)
    if errors:
        raise HealthError("; ".join(errors))
    if "name" in body and not new:
        raise HealthError("name is required")
    code = body.get("code")
    if code:
        if param(c, code) is None:
            raise HealthError("parameter not found", 404)
    else:
        code, new = _classify(c, person, str(body.get("old") or ""), new), None
    if body.get("tag"):
        code = set_tag(c, person, code, str(body["tag"]))
    if body.get("remove_tag"):
        code = remove_tag(c, person, code, str(body["remove_tag"]))
    if body.get("remove_synonym"):
        remove_synonym(c, code, str(body["remove_synonym"]))
    if new and new != param(c, code)["name"]:
        code = _rename(c, code, new)
    if "comment" in body:
        c.execute("UPDATE health_params SET comment = ? WHERE code = ?", (comment, code))


def _classify(c: sqlite3.Connection, person: str, old: str, new: str | None) -> str:
    """Give the person's results without a parameter that are called `old` one: the parameter
    going by `new` (or `old`), else a new one."""
    ids = [
        r["id"]
        for r in c.execute(
            """SELECT r.id, r.std_name, r.raw_name FROM health_results r
               JOIN health_entries e ON e.id = r.entry_id
               WHERE e.person_id = ? AND r.code IS NULL ORDER BY r.id""",
            (person,),
        )
        if fold(r["std_name"] or r["raw_name"] or "?") == fold(old)
    ]
    if not ids:
        raise HealthError("result not found", 404)
    code = _named(c, new or old, None) or alias_code(c, new or old)
    if code is None:
        code = new_param_for_result(c, person, ids[0], new or old)["code"]
    for result_id in ids:
        assign_result(c, result_id, code, person)
    return code


def _rename(c: sqlite3.Connection, code: str, new: str) -> str:
    """The parameter's new name; returns its code (another one when two were put together)."""
    old, other = param(c, code), _named(c, new, code)
    known = {p[0] for p in PARAMS}
    if other and code in known and other in known:
        # joining two of them cannot be undone and leaves one without its results
        raise HealthError(f"{new} is another test the app knows: the two cannot be joined")
    if other:
        # the code the app itself knows stays (the Eyes card and the conversions use it)
        keep, drop = (code, other) if code in known and other not in known else (other, code)
        gone = param(c, drop)
        merge(c, drop, keep)
        c.execute(
            "UPDATE health_params SET comment = COALESCE(comment, ?),"
            " unit = CASE WHEN COALESCE(unit, '') = '' THEN ? ELSE unit END WHERE code = ?",
            (gone["comment"], gone["unit"], keep),
        )
        _reconvert(c, keep)
        code = keep
    elif fold(new) != fold(old["name"]):
        # another name: the description is looked up again
        c.execute(
            "UPDATE health_params SET info_title = NULL, info_text = NULL, info_url = NULL"
            " WHERE code = ?",
            (code,),
        )
    c.execute("UPDATE health_params SET name = ?, status = 'accepted' WHERE code = ?", (new, code))
    # the name is this parameter's from now on, also for the results that come later
    c.execute("INSERT OR REPLACE INTO health_param_aliases VALUES (?, ?)", (fold(new), code))
    return code


def _resolved(c: sqlite3.Connection, entry_id: int) -> None:
    """An entry that waited only for unclassified results is reviewed once none is left."""
    if not c.execute(
        "SELECT 1 FROM health_results WHERE entry_id = ? AND code IS NULL", (entry_id,)
    ).fetchone():
        c.execute(
            "UPDATE health_entries SET review = NULL WHERE id = ? AND review = 'unclassified'",
            (entry_id,),
        )


def assign_result(
    c: sqlite3.Connection, result_id: int, code: str, person: str | None = None
) -> None:
    """An unclassified result gets a parameter; its names become aliases of it. With `person`,
    the result must belong to that person's entries."""
    r = c.execute(
        """SELECT r.raw_name, r.std_name, r.entry_id FROM health_results r
           JOIN health_entries e ON e.id = r.entry_id
           WHERE r.id = ? AND (? IS NULL OR e.person_id = ?)""",
        (result_id, person, person),
    ).fetchone()
    if r is None:
        raise HealthError("result not found", 404)
    if param(c, code) is None:
        raise HealthError("parameter not found", 404)
    c.execute("UPDATE health_results SET code = ? WHERE id = ?", (code, result_id))
    for nm in (r["raw_name"], r["std_name"]):
        if nm:
            c.execute("INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)", (fold(nm), code))
    _reconvert(c, code)
    _resolved(c, r["entry_id"])


def new_param_for_result(
    c: sqlite3.Connection, person: str, result_id: int, name: str | None = None
) -> dict:
    """Add the parameter of an unclassified result to the catalog, in the group (kind) of its
    entry, and assign the result to it. The name defaults to the standard one."""
    r = c.execute(
        """SELECT r.*, e.kind, e.area FROM health_results r
           JOIN health_entries e ON e.id = r.entry_id WHERE r.id = ? AND e.person_id = ?""",
        (result_id, person),
    ).fetchone()
    if r is None:
        raise HealthError("result not found", 404)
    label = tidy((name or r["std_name"] or r["raw_name"] or "").strip())
    if not label:
        raise HealthError("name is required")
    existing = alias_code(c, label)
    if existing:
        assign_result(c, result_id, existing)
        return param(c, existing)
    base = re.sub(r"[^a-z0-9]+", "_", fold(label)).strip("_")[:44] or "parameter"
    if not base[0].isalpha():
        base = "p_" + base
    code, n = base, 1
    while param(c, code):
        n += 1
        code = f"{base}_{n}"
    kind = r["kind"] if r["kind"] and r["kind"] != "other" else None
    c.execute(
        "INSERT INTO health_params (code, name, kind, area, unit, value_type, status, created_at"
        ") VALUES (?, ?, ?, ?, ?, ?, 'accepted', ?)",
        (
            code, label, kind, r["area"], r["unit"] or "",
            "numeric" if r["value_num"] is not None else "qualitative", now_iso(),
        ),
    )  # fmt: skip
    c.execute("INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)", (fold(label), code))
    assign_result(c, result_id, code)
    return param(c, code)


def _reconvert(c: sqlite3.Connection, code: str) -> None:
    """Results with a number are put into the canonical unit again (after a unit was added)."""
    for r in c.execute(
        "SELECT id, value_num, unit FROM health_results WHERE code = ? AND value_num IS NOT NULL",
        (code,),
    ).fetchall():
        c.execute(
            "UPDATE health_results SET value_canon = ? WHERE id = ?",
            (convert(c, code, r["value_num"], r["unit"]), r["id"]),
        )


# ---- storing entries ---------------------------------------------------------------------


def _flag(low, high, value, given):
    if given in FLAGS:
        return given
    if value is None or (low is None and high is None):
        return None
    if low is not None and value < low:
        return "low"
    if high is not None and value > high:
        return "high"
    return "normal"


def resolve_result(c: sqlite3.Connection, r: dict, entry: dict) -> dict:
    """Decide the parameter of a result: `known` (code), `proposed` (a new catalog item),
    `unclassified`. Adds `note` where it is not `known`."""
    code, name = r["code"], r["name"]
    if code and param(c, code):
        return {"state": "known", "code": code}
    if code and CODE_RE.match(code):
        if alias := alias_code(c, name) or alias_code(c, r.get("printed")):
            return {"state": "known", "code": alias}
        return {"state": "proposed", "code": code, "note": f"new parameter {code}"}
    if (alias := alias_code(c, name) or alias_code(c, r.get("printed"))) is not None:
        return {"state": "known", "code": alias}
    note = f"unknown name {name!r}" if name else "no name"
    if code:
        note = f"invalid code {code!r}"
    return {"state": "unclassified", "code": None, "note": note}


def find_episode(
    c: sqlite3.Connection, person: str, e: dict, made: dict, entry_id: int | None = None
) -> int | None:
    """The entry this one is pinned to: an illness, a doctor visit or a procedure (an illness
    only to another illness). Pinning to itself, or round in a circle, is refused."""
    if e.get("episode_id"):
        r = c.execute(
            "SELECT id, type FROM health_entries WHERE id = ? AND person_id = ?"
            f" AND type IN {PARENTS}",
            (e["episode_id"], person),
        ).fetchone()
        if r is None:
            raise HealthError("episode not found")
        return _checked_parent(c, e, r, entry_id)
    ep = e.get("episode")
    if not ep:
        return None
    if (ep["title"], ep["date"]) in made:
        return made[(ep["title"], ep["date"])]
    r = c.execute(
        f"SELECT id, type FROM health_entries WHERE person_id = ? AND type IN {PARENTS}"
        " AND title = ? AND (? IS NULL OR date = ?)"
        " ORDER BY type = 'illness' DESC, type = 'visit' DESC, date DESC",
        (person, ep["title"], ep["date"], ep["date"]),
    ).fetchone()
    if r is None:
        raise HealthError(f"episode not found: {ep['title']}")
    return _checked_parent(c, e, r, entry_id)


def _checked_parent(c: sqlite3.Connection, e: dict, parent, entry_id: int | None) -> int:
    if parent["type"] != "illness" and e.get("type") == "illness":
        raise HealthError("an illness can be pinned to an illness only")
    here, seen = parent["id"], 0
    while entry_id and here and seen < 20:  # up the chain: never back to this entry
        if here == entry_id:
            raise HealthError("an entry cannot be pinned to itself or to what is pinned to it")
        row = c.execute("SELECT episode_id FROM health_entries WHERE id = ?", (here,)).fetchone()
        here, seen = row[0] if row else None, seen + 1
    return parent["id"]


def duplicate_of(c: sqlite3.Connection, person: str, e: dict) -> dict:
    """What of the entry is stored already (person + date + code + the same value and unit;
    other types: date + type + title). `entry_id` set = the whole entry; `results` = indexes of
    results already there; `differs` = indexes of results whose parameter has another value
    stored that day (a second measurement, or a correction: stored, but for review)."""
    if e["type"] != "test" or not (e["results"] or e["exam"]):
        r = c.execute(
            "SELECT id FROM health_entries WHERE person_id = ? AND type = ? AND date = ?"
            " AND title = ?",
            (person, e["type"], e["date"], e["title"]),
        ).fetchone()
        return {"entry_id": r["id"] if r else None, "results": [], "differs": []}
    seen: list[int] = []
    differs: list[int] = []
    for i, res in enumerate(e["results"]):
        code = (
            res["code"]
            if res["code"] and param(c, res["code"])
            else alias_code(c, res["name"]) or alias_code(c, res.get("printed"))
        )
        if not code:
            continue
        stored = c.execute(
            "SELECT r.value_num, r.value_text, r.unit FROM health_results r"
            " JOIN health_entries x ON x.id = r.entry_id"
            " WHERE x.person_id = ? AND x.date = ? AND r.code = ?",
            (person, e["date"], code),
        ).fetchall()
        if any(_same_value(res, s) for s in stored):
            seen.append(i)
        elif stored:
            differs.append(i)
    if e["exam"]:
        x = e["exam"]
        r = c.execute(
            "SELECT id FROM health_entries WHERE person_id = ? AND date = ? AND type = 'test'"
            " AND modality IS ? AND region IS ? AND side IS ?",
            (person, e["date"], x["modality"], x["region"], x["side"]),
        ).fetchone()
        if r and not e["results"]:
            return {"entry_id": r["id"], "results": []}
    whole = bool(e["results"]) and len(seen) == len(e["results"])
    first = None
    if whole:
        first = c.execute(
            "SELECT x.id FROM health_entries x WHERE x.person_id = ? AND x.date = ?"
            " AND x.type = 'test' LIMIT 1",
            (person, e["date"]),
        ).fetchone()
    return {"entry_id": first["id"] if first else None, "results": seen, "differs": differs}


def _same_value(res: dict, stored) -> bool:
    """A result as imported against a stored one: the same value in the same unit."""
    unit = (res["unit"] or "").strip().casefold()
    if unit != (stored["unit"] or "").strip().casefold():
        return False
    num = _number(res["value"])
    if num is not None and stored["value_num"] is not None:
        return abs(num - stored["value_num"]) < 1e-9
    text = str(res["value"]).strip().casefold()
    return text == (stored["value_text"] or "").strip().casefold()


def preview(c: sqlite3.Connection, person: str, doc: object) -> dict:
    """Check a JSON document (nothing is stored): per entry `new`, `duplicate`, `review` or
    `invalid`, with the reasons."""
    if not isinstance(doc, dict):
        raise HealthError("the JSON must be an object with schema_version and entries")
    if doc.get("schema_version") != SCHEMA_VERSION:
        raise HealthError(f"schema_version must be {SCHEMA_VERSION}")
    for k in sorted(set(doc) - {"schema_version", "entries"}):
        raise HealthError(f"unknown field: {k}")
    entries = doc.get("entries")
    if not isinstance(entries, list) or not entries:
        raise HealthError("entries must be a list with at least one entry")
    if len(entries) > 200:
        raise HealthError("at most 200 entries at once")
    out = []
    for i, raw in enumerate(entries):
        e, errors = normalize(raw)
        item = {"index": i, "entry": e, "status": "new", "notes": [], "errors": errors, "skip": []}
        if errors:
            item["status"] = "invalid"
        else:
            dup = duplicate_of(c, person, e)
            if dup["entry_id"]:
                item["status"], item["duplicate_of"] = "duplicate", dup["entry_id"]
                item["notes"].append("already stored")
            else:
                item["skip"] = dup["results"]
                if dup["results"]:
                    item["notes"].append(f"{len(dup['results'])} result(s) already stored: skipped")
                for j, res in enumerate(e["results"]):
                    if j in dup["results"]:
                        continue
                    if j in dup["differs"]:
                        item["status"] = "review"
                        item["notes"].append(
                            f"{res['name'] or res['code']}: another value is stored for this day"
                        )
                    r = resolve_result(c, res, e)
                    if r["state"] != "known":
                        item["status"] = "review"
                        item["notes"].append(f"{res['name'] or res['code']}: {r['note']}")
                for d in e["dental"]:
                    if not c.execute(
                        "SELECT 1 FROM health_dental_codes WHERE code = ?", (d["code"],)
                    ).fetchone():
                        item["status"] = "invalid"
                        item["errors"].append(f"unknown dental code: {d['code']}")
                if e["episode"] and not any(
                    (x.get("type") in PARENTS and x.get("title") == e["episode"]["title"])
                    for x in entries
                    if isinstance(x, dict)
                ):
                    try:
                        find_episode(c, person, e, {})
                    except HealthError as exc:
                        item["status"] = "invalid"
                        item["errors"].append(str(exc))
        out.append(item)
    return {"schema_version": SCHEMA_VERSION, "items": out}


def _store_results(c: sqlite3.Connection, entry_id: int, e: dict, skip: list[int]) -> None:
    for j, res in enumerate(e["results"]):
        if j in skip:
            continue
        r = resolve_result(c, res, e)
        code = r["code"]
        if r["state"] == "proposed":
            num = _number(res["value"])
            c.execute(
                "INSERT OR IGNORE INTO health_params (code, name, kind, area, unit, value_type,"
                " status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?)",
                (code, res["name"] or code, e["kind"], e["area"], res["unit"] or "",
                 "numeric" if num is not None else "qualitative", now_iso()),
            )  # fmt: skip
            for nm in (res["name"], res.get("printed")):
                if nm:
                    c.execute(
                        "INSERT OR IGNORE INTO health_param_aliases VALUES (?, ?)",
                        (fold(nm), code),
                    )
        p = param(c, code) if code else None
        num = _number(res["value"]) if not (p and p["value_type"] != "numeric") else None
        text = None if num is not None else str(res["value"])
        canon = convert(c, code, num, res["unit"]) if code and num is not None else None
        c.execute(
            """INSERT INTO health_results (entry_id, code, raw_name, std_name, value_num,
                 value_text, unit, value_canon, ref_low, ref_high, ref_text, flag, comment,
                 test_code)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                entry_id, code, res.get("printed") or res["name"],
                res["name"] if res.get("printed") else None, num, text, res["unit"], canon,
                res["ref_low"],
                res["ref_high"], res["ref_text"],
                _flag(res["ref_low"], res["ref_high"], num, res["flag"]), res["comment"],
                res["test_code"],
            ),
        )  # fmt: skip


def _store_dental(c: sqlite3.Connection, entry_id: int, e: dict) -> None:
    for d in e["dental"]:
        if not c.execute(
            "SELECT 1 FROM health_dental_codes WHERE code = ?", (d["code"],)
        ).fetchone():
            raise HealthError(f"unknown dental code: {d['code']}")
        c.execute(
            "INSERT INTO health_dental (entry_id, tooth, surfaces, code, material, note, baseline)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                entry_id,
                d["tooth"],
                d["surfaces"],
                d["code"],
                d["material"],
                d["note"],
                int(d["baseline"]),
            ),
        )


def _columns(e: dict) -> dict:
    x = e["exam"] or {}
    return {
        "type": e["type"], "date": e["date"], "end_date": e["end_date"],
        "planned": int(e["planned"]), "date_tbd": int(e["date_tbd"]),
        "area": e["area"], "kind": e["kind"], "title": e["title"], "doctor": e["doctor"],
        "place": e["place"],
        "place_address": e["place_address"],
        "recommendations": e["recommendations"], "reason": e["reason"],
        "findings": x.get("findings") or e["findings"],
        "notes": e["notes"], "summary": e["summary"], "modality": x.get("modality"),
        "region": x.get("region"),
        "side": x.get("side"), "vaccine": e["vaccine"], "disease": e["disease"], "dose": e["dose"],
        "batch": e["batch"],
        **({"files_note": e["files_note"]} if "files_note" in e else {}),
    }  # fmt: skip


def store(
    c: sqlite3.Connection, person: str, e: dict, *, source: str = "manual", skip=(), made=None
) -> int:
    """Store one normalized entry (in its own transaction) and return its id."""
    made = made if made is not None else {}
    episode = find_episode(c, person, e, made)
    cols = _columns(e)
    review = None
    c.execute("BEGIN")
    try:
        names = ", ".join(cols)
        marks = ", ".join("?" for _ in cols)
        cur = c.execute(
            f"INSERT INTO health_entries (person_id, {names}, episode_id, source, created_at,"
            f" updated_at) VALUES (?, {marks}, ?, ?, ?, ?)",
            (person, *cols.values(), episode, source, (stamp := now_iso()), stamp),
        )
        eid = cur.lastrowid
        _store_results(c, eid, e, list(skip))
        _store_dental(c, eid, e)
        if c.execute(
            "SELECT 1 FROM health_results WHERE entry_id = ? AND code IS NULL", (eid,)
        ).fetchone():
            review = "unclassified"
        if review:
            c.execute("UPDATE health_entries SET review = ? WHERE id = ?", (review, eid))
        _sync_due(c, person, eid, e, source)
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise
    made[(e["title"], e["date"])] = eid
    return eid


def import_doc(
    c: sqlite3.Connection,
    person: str,
    doc: object,
    only: list[int] | None = None,
    source: str = "json",
) -> list[dict]:
    """Store the entries of a JSON document the preview did not mark duplicate or invalid
    (`only`: just these indexes). Illnesses first, so episodes can be found."""
    checked = preview(c, person, doc)["items"]
    made: dict = {}
    chosen = [
        it for it in checked
        if it["status"] in ("new", "review") and (only is None or it["index"] in only)
    ]  # fmt: skip
    chosen.sort(
        key=lambda it: (
            PARENTS.index(it["entry"]["type"]) if it["entry"]["type"] in PARENTS else len(PARENTS)
        )
    )
    done = []
    for it in chosen:
        eid = store(c, person, it["entry"], source=source, skip=it["skip"], made=made)
        done.append({"index": it["index"], "id": eid})
    return sorted(done, key=lambda d: d["index"])


def _sync_due(c: sqlite3.Connection, person: str, eid: int, e: dict, source: str) -> None:
    """The planned next dose of a vaccination: created with a `next_due`, moved when the
    date changes (the entry linked through `due_entry_id`, while still planned). No date
    changes nothing."""
    if e["type"] != "vaccination":
        return
    link = c.execute("SELECT due_entry_id FROM health_entries WHERE id = ?", (eid,)).fetchone()[0]
    due = None
    if link:
        due = c.execute(
            "SELECT id FROM health_entries WHERE id = ? AND planned = 1", (link,)
        ).fetchone()
    if not e["next_due"]:
        return  # a form that does not carry the date must not remove the planned dose
    dose = (e["dose"] or 1) + 1
    if due:
        c.execute(
            """UPDATE health_entries SET date = ?, title = ?, vaccine = ?, disease = ?, dose = ?,
                      updated_at = ? WHERE id = ?""",
            (e["next_due"], e["title"], e["vaccine"], e["disease"], dose, now_iso(), due[0]),
        )
        return
    made = c.execute(
        """INSERT INTO health_entries (person_id, type, date, planned, title, vaccine,
             disease, dose, source, created_at, updated_at)
           VALUES (?, 'vaccination', ?, 1, ?, ?, ?, ?, ?, ?, ?)""",
        (person, e["next_due"], e["title"], e["vaccine"], e["disease"], dose, source,
         now_iso(), now_iso()),
    )  # fmt: skip
    c.execute("UPDATE health_entries SET due_entry_id = ? WHERE id = ?", (made.lastrowid, eid))


def update(c: sqlite3.Connection, person: str, entry_id: int, e: dict) -> None:
    """Replace the content of an entry (its files stay)."""
    old = get_row(c, person, entry_id)
    if old["type"] != e["type"] and not {old["type"], e["type"]} <= set(SWAPPABLE):
        raise HealthError("only a visit and a procedure can change into each other")
    episode = find_episode(c, person, e, {}, entry_id)
    cols = _columns(e)
    c.execute("BEGIN")
    try:
        sets = ", ".join(f"{k} = ?" for k in cols)
        c.execute(
            f"UPDATE health_entries SET {sets}, episode_id = ?, review = NULL, updated_at = ?"
            " WHERE id = ?",
            (*cols.values(), episode, now_iso(), entry_id),
        )
        c.execute("DELETE FROM health_results WHERE entry_id = ?", (entry_id,))
        c.execute("DELETE FROM health_dental WHERE entry_id = ?", (entry_id,))
        _store_results(c, entry_id, e, [])
        _store_dental(c, entry_id, e)
        if c.execute(
            "SELECT 1 FROM health_results WHERE entry_id = ? AND code IS NULL", (entry_id,)
        ).fetchone():
            c.execute("UPDATE health_entries SET review = 'unclassified' WHERE id = ?", (entry_id,))
        _sync_due(c, person, entry_id, e, old["source"])
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise


def set_files_note(c: sqlite3.Connection, person: str, entry_id: int, value: object) -> None:
    """Save (or, empty, remove) where the entry's files are kept. Only the text: nothing on
    any disk is read, moved or deleted."""
    row = get_row(c, person, entry_id)
    errors: list[str] = []
    note = _files_note(value, errors)
    if note and row["type"] == "illness":
        errors.append("an illness has no attachments")
    if errors:
        raise HealthError("; ".join(errors))
    c.execute(
        "UPDATE health_entries SET files_note = ?, updated_at = ? WHERE id = ?",
        (note, now_iso(), entry_id),
    )


def get_row(c: sqlite3.Connection, person: str, entry_id: int) -> sqlite3.Row:
    r = c.execute(
        "SELECT * FROM health_entries WHERE id = ? AND person_id = ?", (entry_id, person)
    ).fetchone()
    if r is None:
        raise HealthError("entry not found", 404)
    return r


def neighbours(c: sqlite3.Connection, person: str, entry_id: int) -> dict:
    """The entries before and after this one (newest first order) and, for a visit, which visit
    it is with its doctor."""
    r = get_row(c, person, entry_id)
    older = c.execute(
        "SELECT id FROM health_entries WHERE person_id = ? AND (date < ? OR (date = ? AND id < ?))"
        " ORDER BY date DESC, id DESC LIMIT 1",
        (person, r["date"], r["date"], r["id"]),
    ).fetchone()
    newer = c.execute(
        "SELECT id FROM health_entries WHERE person_id = ? AND (date > ? OR (date = ? AND id > ?))"
        " ORDER BY date, id LIMIT 1",
        (person, r["date"], r["date"], r["id"]),
    ).fetchone()
    out = {"prev_id": older["id"] if older else None, "next_id": newer["id"] if newer else None}
    for key, col in (("doctor_visits", "doctor"), ("place_visits", "place")):
        if r[col] and r["type"] == "visit":
            rows = c.execute(
                f"SELECT id, date FROM health_entries WHERE person_id = ? AND type = 'visit'"
                f" AND {col} = ? AND planned = 0 ORDER BY date, id",
                (person, r[col]),
            ).fetchall()
            ids = [x["id"] for x in rows]
            out[key] = {
                "n": ids.index(r["id"]) + 1 if r["id"] in ids else None,
                "total": len(ids),
                "first": rows[0]["date"] if rows else None,
            }
    return out


def mark_done(c: sqlite3.Connection, person: str, entry_id: int) -> None:
    get_row(c, person, entry_id)
    c.execute(
        "UPDATE health_entries SET planned = 0, updated_at = ?,"
        " date = CASE WHEN date_tbd = 1 THEN ? ELSE date END, date_tbd = 0 WHERE id = ?",
        (now_iso(), date.today().isoformat(), entry_id),
    )


def confirm(c: sqlite3.Connection, person: str, entry_id: int) -> None:
    """The owner looked at an entry flagged `review`."""
    get_row(c, person, entry_id)
    c.execute("UPDATE health_entries SET review = NULL WHERE id = ?", (entry_id,))


# ---- reading entries ---------------------------------------------------------------------

LIST_SQL = "SELECT * FROM health_entries WHERE person_id = ?"


def _canon_limits(c: sqlite3.Connection, code: str | None, unit: str | None, lo, hi) -> tuple:
    """The printed limits of a range in the canonical unit, converted like the value
    (factor and shift); None where there is no limit or no conversion."""
    if not code:
        return None, None
    return tuple(None if v is None else convert(c, code, v, unit) for v in (lo, hi))


def _result_out(c: sqlite3.Connection, r: sqlite3.Row) -> dict:
    d = dict(r)
    d["unit_review"] = bool(d["code"] and d["value_num"] is not None and d["value_canon"] is None)
    d["ref_low_canon"], d["ref_high_canon"] = _canon_limits(
        c, d["code"], d["unit"], d["ref_low"], d["ref_high"]
    )
    return d


def brief(c: sqlite3.Connection, person: str, since: str, until: str) -> list[dict]:
    """What happened in a period, for the other modules (charts, a day of Travels): every done
    entry that overlaps it, an illness over its whole duration; no results or files."""
    rows = c.execute(
        """SELECT e.id, e.type, e.kind, e.area, e.date, e.end_date, e.title, e.summary, e.doctor,
                  k.name AS kind_name, a.name AS area_name
           FROM health_entries e
           LEFT JOIN health_kinds k ON k.code = e.kind
           LEFT JOIN health_areas a ON a.code = e.area
           WHERE e.person_id = ? AND e.planned = 0 AND e.date_tbd = 0
             AND e.date <= ? AND COALESCE(e.end_date, e.date) >= ?
           ORDER BY e.date, e.id""",
        (person, until, since),
    )
    return [dict(r) for r in rows]


def entries(
    c: sqlite3.Connection,
    person: str,
    *,
    types: list[str] | None = None,
    kinds: list[str] | None = None,
    picks: list[str] | None = None,
    since: str | None = None,
    until: str | None = None,
    years: list[str] | None = None,
    entry_id: int | None = None,
    text: str | None = None,
) -> list[dict]:
    """Entries with results, dental records, files and the entries pinned to an episode.
    A period shows what overlaps it (an illness by its whole duration)."""
    where, args = ["e.person_id = ?"], [person]
    if entry_id is not None:
        where.append("e.id = ?")
        args.append(entry_id)
    if types:
        where.append(f"e.type IN ({','.join('?' for _ in types)})")
        args += types
    if kinds:
        where.append(f"e.kind IN ({','.join('?' for _ in kinds)})")
        args += kinds
    if picks:
        ors = []
        for pick in picks:
            kind_of, _, sub = pick.partition(":")
            if not sub:
                ors.append("e.type = ?")
                args.append(kind_of)
                continue
            col = "kind" if kind_of == "test" else "area"
            if sub == "none":
                ors.append(f"(e.type = ? AND COALESCE(e.{col}, '') = '')")
                args.append(kind_of)
            else:
                ors.append(f"(e.type = ? AND e.{col} = ?)")
                args += [kind_of, sub]
        where.append("(" + " OR ".join(ors) + ")")
    if since:
        where.append(
            "(CASE WHEN e.type = 'illness' THEN COALESCE(e.end_date, e.date) ELSE e.date END) >= ?"
        )
        args.append(since)
    if until:
        where.append("e.date <= ?")
        args.append(until)
    if years:
        marks = ",".join("?" for _ in years)
        where.append(
            f"(substr(e.date, 1, 4) IN ({marks})"
            f" OR substr(COALESCE(e.end_date, e.date), 1, 4) IN ({marks}))"
        )
        args += years + years
    rows = [
        dict(r)
        for r in c.execute(
            f"SELECT e.*, ep.title AS episode_title, ep.date AS episode_date,"
            f" ep.type AS episode_type FROM health_entries e"
            f" LEFT JOIN health_entries ep ON ep.id = e.episode_id WHERE {' AND '.join(where)}"
            " ORDER BY e.date DESC, e.id DESC",
            args,
        )
    ]
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    marks = ",".join("?" for _ in ids)
    by: dict[str, dict[int, list]] = {"results": {}, "dental": {}, "files": {}}
    for r in c.execute(
        f"""SELECT r.*, p.name AS param_name, p.unit AS canon_unit, p.status AS param_status,
                   p.info_title, p.info_text, p.info_url, p.comment AS param_comment
            FROM health_results r
            LEFT JOIN health_params p ON p.code = r.code
            WHERE r.entry_id IN ({marks}) ORDER BY r.id""",
        ids,
    ):
        by["results"].setdefault(r["entry_id"], []).append(_result_out(c, r))
    for r in c.execute(
        f"""SELECT d.*, k.name AS code_name, k.description AS code_description FROM health_dental d
            JOIN health_dental_codes k ON k.code = d.code
            WHERE d.entry_id IN ({marks}) ORDER BY d.id""",
        ids,
    ):
        by["dental"].setdefault(r["entry_id"], []).append(dict(r))
    for r in c.execute(f"SELECT * FROM health_files WHERE entry_id IN ({marks}) ORDER BY id", ids):
        by["files"].setdefault(r["entry_id"], []).append(dict(r))
    pinned: dict[int, list[dict]] = {}
    for r in c.execute(
        f"SELECT id, episode_id, title, date, type FROM health_entries"
        f" WHERE episode_id IN ({marks})"
        " ORDER BY date DESC",
        ids,
    ):
        pinned.setdefault(r["episode_id"], []).append(
            {"id": r["id"], "title": r["title"], "date": r["date"], "type": r["type"]}
        )
    today = date.today().isoformat()
    for r in rows:
        r["planned"] = bool(r["planned"])
        r["date_tbd"] = bool(r["date_tbd"]) and r["planned"]
        if r["date_tbd"] and r["date"] < today:
            r["date"] = today  # still to be scheduled: not in the past
        r["results"] = by["results"].get(r["id"], [])
        due = (
            r.get("due_entry_id")
            and c.execute(
                "SELECT date FROM health_entries WHERE id = ? AND planned = 1", (r["due_entry_id"],)
            ).fetchone()
        )
        r["next_due"] = due[0] if due else None
        r["dental"] = by["dental"].get(r["id"], [])
        r["files"] = by["files"].get(r["id"], [])
        r["pinned"] = pinned.get(r["id"], [])
    words = fold(text).split()
    if words:  # every word must occur somewhere in the entry (any text, result, dental, file)
        rows = [r for r in rows if all(w in _haystack(r) for w in words)]
    return rows


def _haystack(r: dict) -> str:
    """All the text of a loaded entry, folded (no case, no accents)."""
    parts: list[str] = []

    def walk(v) -> None:
        if isinstance(v, dict):
            for k, x in v.items():
                if k not in ("created_at", "updated_at", "review", "mime"):
                    walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
        elif isinstance(v, str | int | float) and not isinstance(v, bool):
            parts.append(str(v))

    walk(r)
    return fold(" ".join(parts))


def span(c: sqlite3.Connection, person: str) -> dict:
    """First day, last day and years of the person's entries (for the Time filter)."""
    r = c.execute(
        "SELECT MIN(date) AS first, MAX(COALESCE(end_date, date)) AS last FROM health_entries"
        " WHERE person_id = ?",
        (person,),
    ).fetchone()
    years = sorted(
        {y[0] for y in c.execute(
            "SELECT DISTINCT substr(date, 1, 4) FROM health_entries WHERE person_id = ?", (person,)
        )},
        reverse=True,
    )  # fmt: skip
    return {"first": r["first"], "last": r["last"], "years": years}


def pick_key(kind_of: str, kind: str | None, area: str | None) -> str:
    """The Type filter's leaf an entry belongs to: visits by area, tests by kind."""
    if kind_of == "test":
        return f"test:{kind or 'none'}"
    if kind_of in SWAPPABLE:
        return f"{kind_of}:{area or 'none'}"
    return kind_of


def counts(c: sqlite3.Connection, person: str) -> dict:
    """Entries per type, per test kind and per Type-filter leaf (for the Type panel)."""
    out: dict = {"types": {}, "kinds": {}, "picks": {}}
    for r in c.execute(
        "SELECT type, kind, area, COUNT(*) AS n FROM health_entries WHERE person_id = ?"
        " GROUP BY type, kind, area",
        (person,),
    ):
        out["types"][r["type"]] = out["types"].get(r["type"], 0) + r["n"]
        if r["type"] == "test":
            out["kinds"][r["kind"] or "other"] = out["kinds"].get(r["kind"] or "other", 0) + r["n"]
        key = pick_key(r["type"], r["kind"], r["area"])
        out["picks"][key] = out["picks"].get(key, 0) + r["n"]
    return out


def series(c: sqlite3.Connection, person: str, code: str) -> dict:
    """The results of one parameter over time, in its canonical unit."""
    p = param(c, code)
    if p is None:
        raise HealthError("parameter not found", 404)
    rows = [
        dict(r)
        for r in c.execute(
            """SELECT e.id AS entry_id, e.date, r.value_num, r.unit, r.value_canon, r.value_text,
                      r.ref_low, r.ref_high, r.flag FROM health_results r
               JOIN health_entries e ON e.id = r.entry_id
               WHERE e.person_id = ? AND r.code = ? ORDER BY e.date, e.id""",
            (person, code),
        )
    ]
    for r in rows:
        r["ref_low_canon"], r["ref_high_canon"] = _canon_limits(
            c, code, r["unit"], r["ref_low"], r["ref_high"]
        )
    return {"param": p, "points": rows}


def history(c: sqlite3.Connection, person: str, entry_id: int) -> dict:
    """Every reading of the parameters measured in an entry (repeated-parameter tiles):
    {code: {param, points: [{entry_id, date, value (canonical), num, text, unit, ref_low,
    ref_high, flag}]}}. Only parameters read at least twice; ranges in the canonical unit."""
    get_row(c, person, entry_id)
    codes = [
        r[0]
        for r in c.execute(
            "SELECT DISTINCT code FROM health_results WHERE entry_id = ? AND code IS NOT NULL",
            (entry_id,),
        )
    ]
    out: dict[str, dict] = {}
    for code in codes:
        pts = []
        for r in c.execute(
            """SELECT e.id AS entry_id, e.date, r.value_num, r.value_canon, r.value_text, r.unit,
                      r.ref_low, r.ref_high, r.flag FROM health_results r
               JOIN health_entries e ON e.id = r.entry_id
               WHERE e.person_id = ? AND r.code = ? ORDER BY e.date, e.id""",
            (person, code),
        ):
            d = dict(r)
            lo, hi = _canon_limits(c, code, d["unit"], d["ref_low"], d["ref_high"])
            pts.append(
                {
                    "entry_id": d["entry_id"], "date": d["date"],
                    "value": d["value_canon"],  # never the source value under the canonical unit
                    "num": d["value_num"],  # as printed, in `unit`
                    "text": d["value_text"]
                    or (f"{d['value_num']:g} {d['unit'] or ''}".strip()
                        if d["value_canon"] is None and d["value_num"] is not None else None),
                    "unit": d["unit"], "flag": d["flag"],
                    "ref_low": lo, "ref_high": hi,
                }
            )  # fmt: skip
        if len(pts) > 1:
            out[code] = {"param": param(c, code), "points": pts}
    return out


# marks that replace what was recorded on the tooth before (a crown covers its fillings)
CLEARING_ALL = ("missing", "implant")  # surfaces and marks (to_extract is only a plan)
CLEARING_SURFACES = ("crown", "bridge_pontic", "denture")  # the natural surfaces are covered


EYE_MEASURES = ("sphere", "cylinder", "axis", "visual_acuity", "iop")


def eyes_state(c: sqlite3.Connection, person: str, upto: str) -> dict:
    """The latest reading of each eye measure up to a date, with the one before it:
    {code: {value, unit, date, entry_id, prev: {value, date} | None}} for codes like sphere_od."""
    out: dict[str, dict] = {}
    for measure in EYE_MEASURES:
        for side in ("od", "os"):
            code = f"{measure}_{side}"
            rows = c.execute(
                """SELECT e.id AS entry_id, e.date, r.value_num, r.value_canon, r.unit
                   FROM health_results r JOIN health_entries e ON e.id = r.entry_id
                   WHERE e.person_id = ? AND r.code = ? AND e.date <= ? AND e.planned = 0
                     AND (r.value_num IS NOT NULL OR r.value_canon IS NOT NULL)
                   ORDER BY e.date DESC, e.id DESC LIMIT 2""",
                (person, code, upto),
            ).fetchall()
            if not rows:
                continue

            def val(r):
                return r["value_canon"] if r["value_canon"] is not None else r["value_num"]

            out[code] = {
                "value": val(rows[0]), "unit": rows[0]["unit"], "date": rows[0]["date"],
                "entry_id": rows[0]["entry_id"],
                "prev": {"value": val(rows[1]), "date": rows[1]["date"]} if len(rows) > 1 else None,
            }  # fmt: skip
    return out


def dental_state(c: sqlite3.Connection, person: str, upto: str) -> dict:
    """The teeth as of a date: per tooth the code of every surface (M D O B L; a record
    without surfaces covers the whole tooth) and the marks of the whole tooth. A later record of
    the same surface replaces the earlier one (a filling replaces the caries under it); a
    missing, crowned or implanted tooth clears what was recorded before."""
    teeth: dict[int, dict] = {}
    rows = c.execute(
        """SELECT d.tooth, d.surfaces, d.code, d.material, k.scope, k.color, k.name,
                  e.id AS entry_id, e.date FROM health_dental d
           JOIN health_dental_codes k ON k.code = d.code
           JOIN health_entries e ON e.id = d.entry_id
           WHERE e.person_id = ? AND e.date <= ? AND e.planned = 0
           ORDER BY e.date, e.id, d.id""",
        (person, upto),
    )
    for r in rows:
        t = teeth.setdefault(r["tooth"], {"surfaces": {}, "marks": {}, "history": []})
        t["history"].append(
            {"date": r["date"], "entry_id": r["entry_id"], "name": r["name"],
             "surfaces": r["surfaces"] or "", "material": r["material"]}
        )  # fmt: skip
        info = {
            "code": r["code"], "name": r["name"], "color": r["color"],
            "material": r["material"], "date": r["date"], "entry_id": r["entry_id"],
        }  # fmt: skip
        if r["scope"] == "surface":
            for ch in (r["surfaces"] or "MDOBL").upper():
                if ch in "MDOBL":
                    t["surfaces"][ch] = info
        else:
            if r["code"] in CLEARING_ALL:
                t["surfaces"].clear()
                t["marks"].clear()
            elif r["code"] in CLEARING_SURFACES:
                t["surfaces"].clear()
            t["marks"][r["code"]] = info
    return {str(k): v for k, v in sorted(teeth.items())}


def review_count(c: sqlite3.Connection, person: str) -> int:
    r = review_list(c, person)
    return len(r["proposed"]) + len(r["unclassified"])


# ---- deleting ----------------------------------------------------------------------------


def delete_entry(c: sqlite3.Connection, base: Path, person: str, entry_id: int) -> None:
    get_row(c, person, entry_id)
    c.execute("DELETE FROM health_entries WHERE id = ?", (entry_id,))
    shutil.rmtree(entry_dir(base, person, entry_id), ignore_errors=True)


# ---- files -------------------------------------------------------------------------------


def entry_dir(base: Path, person: str, entry_id: int) -> Path:
    return base / FILES_DIR / person / str(entry_id)


def sniff(head: bytes) -> tuple[str, str] | None:
    """(extension, content type) from the first bytes of an image, PDF or DICOM; None otherwise
    (any other file is kept too, but only ever downloaded)."""
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg", "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png", "image/png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp", "image/webp"
    if head.startswith(b"%PDF-"):
        return "pdf", "application/pdf"
    if head[4:8] == b"ftyp" and head[8:12] in (
        b"heic",
        b"heix",
        b"mif1",
        b"msf1",
        b"heim",
        b"heis",
    ):
        return "heic", "image/heic"
    if head[128:132] == b"DICM":  # often a name without an extension: only the content tells
        return "dcm", "application/dicom"
    return None


def add_file(
    c: sqlite3.Connection, base: Path, person: str, entry_id: int, name: str, tmp: Path
) -> dict:
    """Take an uploaded file (already written to `tmp`, at most MAX_FILE) into the entry."""
    get_row(c, person, entry_id)
    with tmp.open("rb") as f:
        kind = sniff(f.read(132))
    size = tmp.stat().st_size
    if size > MAX_FILE:
        raise HealthError(TOO_BIG, 413)
    name = (Path(name.replace("\\", "/")).name or "file")[:200]
    if kind is None:  # not an image or PDF: kept as it is, always downloaded, never shown
        ext = re.sub(r"[^a-z0-9]", "", Path(name).suffix.lower())[:8] or "bin"
        kind = (ext, "application/octet-stream")
    ext, mime = kind
    cur = c.execute(
        "INSERT INTO health_files (entry_id, name, ext, size, mime, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?)",
        (entry_id, name, ext, size, mime, now_iso()),
    )
    folder = entry_dir(base, person, entry_id)
    folder.mkdir(parents=True, exist_ok=True)
    try:
        shutil.move(str(tmp), folder / f"{cur.lastrowid}.{ext}")
    except OSError:
        c.execute("DELETE FROM health_files WHERE id = ?", (cur.lastrowid,))
        raise
    return {"id": cur.lastrowid, "name": name, "ext": ext, "size": size, "mime": mime}


def file_path(c: sqlite3.Connection, base: Path, person: str, file_id: int) -> tuple[Path, dict]:
    r = c.execute(
        "SELECT f.*, e.person_id FROM health_files f JOIN health_entries e ON e.id = f.entry_id"
        " WHERE f.id = ?",
        (file_id,),
    ).fetchone()
    if r is None or r["person_id"] != person:
        raise HealthError("file not found", 404)
    path = entry_dir(base, person, r["entry_id"]) / f"{r['id']}.{r['ext']}"
    if not path.is_file():
        raise HealthError("file not found", 404)
    return path, dict(r)


def spot_dicom(c: sqlite3.Connection, base: Path, person: str, entry_id: int) -> None:
    """Files stored before DICOM was recognised get their content type, once looked at."""
    rows = c.execute(
        "SELECT f.id, f.ext FROM health_files f JOIN health_entries e ON e.id = f.entry_id"
        " WHERE e.id = ? AND e.person_id = ? AND f.mime = 'application/octet-stream'",
        (entry_id, person),
    ).fetchall()
    for r in rows:
        path = entry_dir(base, person, entry_id) / f"{r['id']}.{r['ext']}"
        if not path.is_file():
            continue
        with path.open("rb") as f:
            if f.read(132)[128:] == b"DICM":
                c.execute(
                    "UPDATE health_files SET mime = 'application/dicom' WHERE id = ?", (r["id"],)
                )


def name_ext(name: str) -> str:
    """The extension a name ends with (".zip"), or "": a few letters and digits, not only
    digits, so a date like "scan 2024.05" has none."""
    ext = Path(name).suffix
    return ext if re.fullmatch(r"\.(?=\d*[A-Za-z])[A-Za-z0-9]{1,5}", ext) else ""


def file_name(old: str, new: str) -> str:
    """The name a file gets when renamed: no folders; a new name without an extension keeps
    the one it had."""
    name = Path(str(new).replace("\\", "/")).name.strip()
    if not name:
        raise HealthError("a file needs a name")
    ext = name_ext(name) or name_ext(old)
    stem = name[: len(name) - len(name_ext(name))]
    return stem[: 200 - len(ext)] + ext


def rename_file(c: sqlite3.Connection, base: Path, person: str, file_id: int, new: str) -> None:
    """The new name; for a file kept only to be downloaded its extension on disk follows, so a
    ZIP that came without one is opened. What was recognised by content keeps its own."""
    path, row = file_path(c, base, person, file_id)
    name = file_name(row["name"], new)
    ext = row["ext"]
    if row["mime"] == "application/octet-stream" and name_ext(name) != name_ext(row["name"]):
        ext = name_ext(name)[1:].lower() or "bin"
    if ext != row["ext"]:
        path.rename(path.with_name(f"{file_id}.{ext}"))
    c.execute("UPDATE health_files SET name = ?, ext = ? WHERE id = ?", (name, ext, file_id))


def delete_file(c: sqlite3.Connection, base: Path, person: str, file_id: int) -> None:
    path, _ = file_path(c, base, person, file_id)
    c.execute("DELETE FROM health_files WHERE id = ?", (file_id,))
    path.unlink(missing_ok=True)


def files_stats(base: Path) -> tuple[int, int]:
    """(files, bytes) in the health files folder."""
    n = size = 0
    for p in (base / FILES_DIR).rglob("*"):
        if p.is_file():
            n += 1
            size += p.stat().st_size
    return n, size


# ---- the prompt for an AI assistant ------------------------------------------------------

EXAMPLE = {
    "schema_version": SCHEMA_VERSION,
    "entries": [
        {
            "type": "test",
            "date": "2026-03-14",
            "planned": False,
            "title": "Lipid panel",
            "summary": "Lipid panel, cholesterol slightly high",
            "kind": "blood",
            "area": "cardiology",
            "doctor": None,
            "place": None,
            "episode": None,
            "notes": None,
            "results": [
                {
                    "code": "ldl_cholesterol",
                    "name": "LDL cholesterol",
                    "printed": "Cholesterol LDL",
                    "value": 3.1,
                    "unit": "mmol/L",
                    "ref_low": None,
                    "ref_high": 3.0,
                    "ref_text": "< 3,0",
                    "flag": "high",
                    "comment": None,
                },
                {
                    "code": None,
                    "name": "Anti-XYZ",
                    "value": "negative",
                    "unit": None,
                    "ref_low": None,
                    "ref_high": None,
                    "ref_text": None,
                    "flag": None,
                    "comment": None,
                },
            ],
            "exam": None,
            "files": ["lipid-panel.pdf"],
        },  # fmt: skip
        {
            "type": "test",
            "date": "2026-02-02",
            "title": "Knee MRI",
            "kind": "imaging",
            "area": "orthopedics",
            "exam": {"modality": "MRI", "region": "knee", "side": "L", "findings": "…"},
            "results": [],
        },  # fmt: skip
        {
            "type": "visit",
            "date": "2026-04-20",
            "title": "Check-up",
            "area": "dentistry",
            "doctor": "lek. stom. Jan Kowalski",
            "place": "Dental clinic, branch name",
            "place_address": "1 Example Street, Town",
            "recommendations": "Replace the filling in 47 at the next visit.",
            "dental": [
                {"tooth": 16, "surfaces": "OD", "code": "filling", "material": "composite"},
                {"tooth": 26, "surfaces": "", "code": "crown"},
            ],
        },  # fmt: skip
        {
            "type": "vaccination",
            "date": "2026-05-10",
            "title": "Tetanus",
            "vaccine": "Td",
            "disease": "tetanus",
            "dose": 2,
            "batch": None,
            "next_due": "2027-05-10",
        },  # fmt: skip
        {
            "type": "illness",
            "date": "2026-01-05",
            "end_date": None,
            "title": "Sprained ankle",
            "area": "orthopedics",
            "notes": None,
        },  # fmt: skip
    ],
}


def prompt(c: sqlite3.Connection) -> str:
    """Instructions for an AI assistant that turns documents into JSON schema v1, from the
    live catalog (it changes when the catalog does)."""
    cat = catalog(c)
    lines = [
        "You turn medical documents (lab results, visit notes, imaging reports, vaccination",
        "cards, dental charts) into JSON for a personal health log. You only extract what the",
        "document says. Never interpret, diagnose, advise or invent a value.",
        "",
        "Return ONLY one JSON object, no text around it, no comments, no extra fields. Use null",
        "for what the document does not say. Dates are YYYY-MM-DD.",
        "",
        f"schema_version: {SCHEMA_VERSION}",
        "",
        "Never copy personal data of the patient (name, ID or insurance numbers, birth date,",
        "home address, phone) or the doctor's licence number. Facility and doctor are wanted.",
        "",
        "Entry types and their fields:",
        '- "visit": type, date, title, area, doctor, place, place_address, reason, findings,'
        " recommendations, notes, planned, episode, dental (dentistry only). reason: why the"
        " patient came, only when the document states it or it is plain from the text, else null."
        " recommendations: what the doctor advises or orders (exercises, follow-up, medicines,"
        " referrals), as written.",
        '- "procedure": a surgery or other procedure (septum, mole or tonsil removal, appendix):'
        ' the same fields as "visit"; title = what was done; findings = the course or the'
        " result; recommendations = care after it.",
        '- "test": type, date, title, kind, area, doctor, place, place_address, notes, planned,'
        " episode, and results (measured values) and / or exam (imaging, ultrasound, scopes:"
        " modality, region, side L/R/both, findings = the conclusions of the report). Measurements"
        " printed in an imaging report go to results, one per value. An eye exam is a test of"
        " kind eye: sphere, cylinder, axis, visual acuity and intraocular pressure are results"
        " with a code per eye (sphere_od for the right eye, sphere_os for the left; the same for"
        " cylinder, axis, visual_acuity, iop); visual acuity as printed, as a decimal (1.0).",
        '- "vaccination": type, date, title, vaccine, disease, dose (1, 2, …), batch,'
        " next_due, doctor, place, place_address, notes.",
        '- "illness" (infection, illness, injury): type, date (start), end_date (optional),'
        " title (the symptoms), area, notes. Without an end_date the entry is one occurrence",
        " (e.g. a flu from that day), not a lasting illness.",
        '- An open referral for a test (e.g. an e-referral) is also a "test" entry with planned'
        " true, the date of the referral, and its code or validity in notes. In addition, every"
        " referral the document lists (to a test, a specialist, a procedure) is written as one"
        " line at the very bottom of recommendations of that visit or test, after everything"
        ' else, each starting with "Referral: ". Leave them out only when there are none.',
        '- Every entry has "summary": what it is about in at most 6 words, e.g. "Knee pain,'
        ' MRI referral" or "Lipid panel, cholesterol slightly high". Plain words from the'
        " document, no personal data.",
        "- date is the day the examination was done or the sample taken (or the visit took"
        " place), not the day the report was printed or signed. Phone and online visits are"
        ' visits too: write "phone" or "online" in notes. Prescriptions go into recommendations'
        " (medicine, dose, how long) as written.",
        "- A qualitative result is the printed word normalised to negative, positive or trace"
        " (or kept as text if it is none of these); the value of a culture or swab is the"
        " finding, e.g. the organism named, or negative.",
        '- doctor: the title and the full name as printed, e.g. "lek. med. Jan Kowalski".'
        " place: the name of the facility (the branch, not the owner company); place_address:"
        " its address when the document gives one, else null.",
        '- A result: {"code", "name", "printed", "value", "unit", "ref_low", "ref_high",'
        ' "ref_text", "flag", "comment", "test_code"}. test_code: the code of the test when the'
        ' document prints one, with its system as printed (e.g. "LOINC 718-7" or a national'
        " procedure code); null when there is none, never invent it. name: the STANDARD"
        " international name of the parameter in English (the name a laboratory dictionary such"
        " as LOINC uses as the component;"
        ' Latin for organisms and species, e.g. "Salmonella"), never in the language of the'
        " document. printed: the name exactly as the document prints it (any language). Write"
        ' every name in normal capitalisation, never in capital letters ("Hemoglobin", not'
        ' "HEMOGLOBIN"); acronyms (CRP, HDL, TSH) stay. The same applies to doctors, facilities'
        " and titles. value is a number (a dot as the decimal separator) or text for a"
        ' qualitative result (e.g. "negative"). Keep the value and the unit exactly as printed;'
        " do not convert units. flag is low, high, normal or null, only if the document marks it.",
        "- Groups first: choose the test group (kind, list below) for the whole test, then name"
        " every parameter within that group. A parameter that is not in the catalog is fine: give"
        " its standard name; the person adds it to the group with one click.",
        '- "code": use a code from the list below when the parameter is there; else null (or a new'
        " code of your own: lower case a-z, 0-9 and _, starting with a letter, stable, specific).",
        '- "episode": {"title", "date"} of an illness entry or a visit (an illness only'
        " to an illness) in the same JSON (or stored) that this entry belongs to, else null.",
        '- "files": the file names of the documents this entry comes from.',
        '- A dental record: {"tooth" (FDI 11–48), "surfaces" (letters M D O B L, "" for the whole'
        ' tooth), "code", "material", "note"}.',
        "",
        "Test kinds (kind): " + ", ".join(f"{k['code']} ({k['name']})" for k in cat["kinds"]),
        "Areas (area): " + ", ".join(f"{a['code']}" for a in cat["areas"]),
        "Dental codes (code): " + ", ".join(d["code"] for d in cat["dental_codes"]),
        "",
        "Known parameters (code — name — canonical unit — other names):",
    ]
    for p in cat["params"]:
        if p["status"] != "accepted":
            continue
        other = [a for a in p["aliases"] if a != fold(p["name"])][:4]
        lines.append(
            f"- {p['code']} — {p['name']} — {p['unit'] or '-'}"
            + (f" — {', '.join(other)}" if other else "")
        )
    lines += ["", "Example of the whole output:", json.dumps(EXAMPLE, indent=2, ensure_ascii=False)]
    return "\n".join(lines)
