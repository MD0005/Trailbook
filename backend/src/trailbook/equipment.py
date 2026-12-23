"""Gear › Equipment (SPEC §12d): shoes, bikes and other equipment, each followed by a Home
Assistant distance sensor (in practice a gear sensor of a Garmin Connect integration), only
when running as an add-on.

A person picks the sensors, names them and may set their type (ui setting `equipment`). The
sensor's state is the
equipment's distance now, its attributes (when it has them) the number of activities, the time,
the limit and whether it is retired. When it was used comes from Home Assistant's long-term
statistics of the sensor: every day its distance grew. A day the distance fell takes earlier
growth back (`corrected`: an activity moved to other gear), and each growth left is paired with
the activities that made it (`match`), all worked out anew on every read.

What Home Assistant gave is kept in the database (equipment_states, equipment_days): it is
asked now and then (`_states`, `_history`) and the pages read the kept data.
How: docs/MANUAL.md › Gear › Equipment.
"""

from __future__ import annotations

import itertools
import json
import logging
import sqlite3
import time
from bisect import bisect_left, bisect_right
from collections import Counter
from datetime import UTC, date, datetime, timedelta

from . import analysis, garminweb, gear, hacards, homeassistant

log = logging.getLogger("trailbook.equipment")

SETTING = "equipment"  # ui setting of a person: [{"entity", "label", "kind"?}]
TO_KM = {"km": 1.0, "m": 0.001, "mi": 1.609344}
MIN_USE_KM = 0.3  # a smaller growth in a day is no use of it (rounding, small corrections)
TOLERANCE, MIN_TOLERANCE_KM = 0.03, 0.2  # activities and growth may differ by this much
EXACT_KM = 0.05  # a gear grows (or falls) by the activity's own distance
LATE_DAYS = 60  # how far back an activity moved to other gear later is followed
# (days back from the growth, several activities together, exact distance): the exact pairings
# first, also of an activity given to this gear weeks later, then the approximate ones; each
# time single activities before sums, and a sensor updated late after one updated in time
PASSES = (
    (3, False, True), (3, True, True), (14, False, True), (14, True, True),
    (LATE_DAYS, False, True),
    (3, False, False), (3, True, False), (14, False, False), (14, True, False),
)  # fmt: skip
MAX_TOGETHER = 4  # activities that can make one growth
POOL = 16  # the newest activities of the window looked at
# what an equipment can be used for: activity groups; the one that explains most of the growth
SPORTS = {
    "foot": ("run", "walk", "hike"),
    "wheel": ("ride",),
    "winter": ("winter",),
    "water": ("water",),
    "swim": ("swim",),
}
# a type set by the person (Options) -> the sport its activities are of (None: found out)
GEAR = "gear:"  # a gear of the Garmin Connect sign-in is picked as `gear:<uuid>`
GARMIN_KINDS = {"shoes": "shoe", "bike": "bike", "other": "equipment"}  # Garmin's gear types
KINDS = {"shoe": "foot", "bike": "wheel", "ebike": "wheel", "trainer": "wheel", "equipment": None}
# How often Home Assistant is asked (nothing while no page asks): the sensors' states and the
# last RECENT_DAYS of their statistics, where new activities and changes show; the whole
# history only of a sensor new here. What is kept is never replaced by nothing (a sensor
# unknown or unavailable, no statistics, no answer).
REFRESH_S = 3 * 3600
RECENT_DAYS = 90  # more than LATE_DAYS: all that a later change can touch
RETRY_S = 120  # after no answer, or for a picked sensor without a value: asked again sooner
# since the start: when the states were asked for and what the answer held, the last failure
_asked: dict = {}


def tracked(c: sqlite3.Connection, person_id: str) -> list[dict]:
    """The person's equipment as picked: [{entity, label, kind}], each sensor once; `kind`:
    the type set by the person, None: found out from its activities."""
    r = c.execute(
        "SELECT value FROM ui_settings WHERE person_id = ? AND key = ?", (person_id, SETTING)
    ).fetchone()
    value = json.loads(r[0]) if r else []
    out: dict[str, dict] = {}
    for x in value if isinstance(value, list) else []:
        entity = x.get("entity") if isinstance(x, dict) else None
        if isinstance(entity, str) and entity.startswith(("sensor.", GEAR)):
            kind = x.get("kind")
            out.setdefault(entity, {
                "entity": entity,
                "label": str(x.get("label") or entity),
                "kind": kind if isinstance(kind, str) and kind in KINDS else None,
            })  # fmt: skip
    return list(out.values())


def _number(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _now() -> datetime:
    return datetime.now(UTC)


def _age_s(stamp: str) -> float:
    return (_now() - datetime.fromisoformat(stamp)).total_seconds()


def _save(c: sqlite3.Connection, writes: list[tuple[str, list]]) -> bool:
    """Run the (statement, rows) in one transaction. False when the database could not take
    them (busy): the page shows what was read, and it is asked for again."""
    try:
        c.execute("BEGIN IMMEDIATE")
        for sql, rows in writes:
            c.executemany(sql, rows)
        c.execute("COMMIT")
    except sqlite3.OperationalError as exc:
        if c.in_transaction:
            c.execute("ROLLBACK")
        log.warning("Keeping the equipment data failed: %s", exc)
        return False
    return True


def _states(c: sqlite3.Connection, wanted: tuple = ()) -> dict[str, dict]:
    """{entity: state} of the distance sensors: the last state with a value Home Assistant gave
    of each (with its attributes). Asked for in one call at most every REFRESH_S, sooner
    (RETRY_S) while one of `wanted` had no value (Home Assistant just started)."""
    kept = {
        r["entity"]: json.loads(r["data"])
        for r in c.execute("SELECT entity, data FROM equipment_states")
    }
    asked, valued, _ = _asked.get("states") or (None, set(), set())
    if asked is not None:
        ttl = REFRESH_S if set(wanted) <= valued else RETRY_S
        if time.monotonic() - asked < ttl:
            return kept
    failed = _asked.get("states_failed")
    if failed is not None and time.monotonic() - failed < RETRY_S:
        return kept  # no answer a moment ago: no request waits for it again yet
    found = homeassistant.get_json("states")
    if found is None:
        _asked["states_failed"] = time.monotonic()
        return kept
    present = {str(s.get("entity_id")) for s in found}
    new = {
        str(s.get("entity_id")): s
        for s in found
        if str(s.get("entity_id")).startswith("sensor.")
        and (s.get("attributes") or {}).get("unit_of_measurement") in TO_KM
        and _number(s.get("state")) is not None
    }
    stamp = _now().isoformat(timespec="seconds")
    rows = [(entity, json.dumps(s), stamp) for entity, s in new.items()]
    if _save(c, [("INSERT OR REPLACE INTO equipment_states VALUES (?, ?, ?)", rows)]):
        _asked["states"] = (time.monotonic(), set(new), present)
    return {**kept, **new}


def sensors(c: sqlite3.Connection) -> list[dict]:
    """The gear sensors Home Assistant has (a distance with a `gear_uuid`, as the Garmin
    Connect integration makes them): {entity, name, km}."""
    states = _states(c)
    present = (_asked.get("states") or (None, None, None))[2]  # None: no answer yet
    out = []
    for entity, s in states.items():
        attrs = s.get("attributes") or {}
        if not attrs.get("gear_uuid") or (present is not None and entity not in present):
            continue
        unit = attrs["unit_of_measurement"]
        out.append({
            "entity": entity,
            "gear_uuid": attrs["gear_uuid"],
            "name": attrs.get("custom_make_model") or attrs.get("friendly_name") or entity,
            "km": round(float(s["state"]) * TO_KM[unit], 1),
        })  # fmt: skip
    return sorted(out, key=lambda x: (str(x["name"]).lower(), x["entity"]))


def garmin_options(c: sqlite3.Connection, person_id: str, taken: set[str]) -> list[dict]:
    """The gear of the sign-in that can be added: {entity: "gear:<uuid>", name, km}; not those
    that a Home Assistant sensor (by `gear_uuid`, `taken`) already brings."""
    return sorted(
        (
            {
                "entity": GEAR + u,
                "name": g["name"],
                "km": None if g["m"] is None else round(g["m"] / 1000, 1),
                "source": "garmin",
            }
            for u, g in garmin_gear(c, person_id).items()
            if u not in taken
        ),
        key=lambda x: (str(x["name"]).lower(), x["entity"]),
    )


def _statistics(entities: list[str], since: str) -> dict[str, list[tuple]]:
    """{entity: [(day, state km, change km)]} of the sensors' daily long-term statistics from
    `since`; days without a value are left out."""
    with hacards.Ws() as ws:
        found = ws.call({
            "type": "recorder/statistics_during_period",
            "start_time": since,
            "statistic_ids": entities,
            "period": "day",
            "types": ["change", "state"],
            "units": {"distance": "km"},
        })  # fmt: skip
    # a day starts at local midnight: noon of it is the same date in UTC
    return {
        entity: [
            (
                datetime.fromtimestamp(r["start"] / 1000 + 43200, UTC).date().isoformat(),
                r.get("state"),
                r.get("change"),
            )
            for r in rows
            if r.get("state") is not None or r.get("change") is not None
        ]
        for entity, rows in (found or {}).items()
    }


def _history(c: sqlite3.Connection, entities: list[str]) -> dict[str, list[tuple[date, float]]]:
    """{entity: [(day, change in km)]} for every day kept of Home Assistant's statistics,
    oldest first. Asked for first when due (after REFRESH_S): the last RECENT_DAYS, further
    back when the last answer is older than that; the whole history of a sensor new here. The
    days read are put over the kept ones, never in place of all of them. The change is the
    difference of the sensor's states: Home Assistant's own `change` takes a fall of over a
    tenth for a new meter and counts the whole state as growth. Raises OSError / ValueError
    when Home Assistant does not answer and nothing is kept."""
    marks = ",".join("?" * len(entities))
    sync = {
        r["entity"]: r
        for r in c.execute(f"SELECT * FROM equipment_sync WHERE entity IN ({marks})", entities)
    }
    kept: dict[str, dict] = {e: {} for e in entities}
    for r in c.execute(f"SELECT * FROM equipment_days WHERE entity IN ({marks})", entities):
        kept[r["entity"]][r["day"]] = (r["state_km"], r["change_km"])
    due = [e for e in entities if e not in sync or _age_s(sync[e]["asked_at"]) >= REFRESH_S]
    failed = _asked.get("failed")
    if due and failed is not None and time.monotonic() - failed < RETRY_S:
        if not any(kept.values()):
            raise OSError("Home Assistant did not answer a moment ago")
        due = []
    whole = [e for e in due if e not in sync or not sync[e]["full_at"]]
    recent = [e for e in due if e not in whole]
    # no gap stays: from the day before the oldest last answer when that is further back
    last = [datetime.fromisoformat(sync[e]["asked_at"]).date() for e in recent]
    since_recent = min(
        [_now().date() - timedelta(days=RECENT_DAYS), *(d - timedelta(days=1) for d in last)]
    ).isoformat()
    for group, since, full in ((whole, "2000-01-01", True), (recent, since_recent, False)):
        if not group:
            continue
        try:
            found = _statistics(group, f"{since}T00:00:00+00:00")
        except (OSError, ValueError) as exc:
            _asked["failed"] = time.monotonic()
            if not any(kept.values()):
                raise
            log.warning("Reading the equipment history from Home Assistant failed: %s", exc)
            continue
        days, asked = [], []
        stamp = _now().isoformat(timespec="seconds")
        for entity in group:
            rows = found.get(entity) or []
            for day, state, change in rows:
                old = kept[entity].get(day, (None, None))
                kept[entity][day] = (
                    old[0] if state is None else state,
                    old[1] if change is None else change,
                )
                days.append((entity, day, *kept[entity][day]))
            # a whole history without a single day is asked for again next time
            full_at = sync[entity]["full_at"] if entity in sync else None
            asked.append((entity, stamp, stamp if full and rows else full_at))
        _save(c, [
            ("INSERT OR REPLACE INTO equipment_days VALUES (?, ?, ?, ?)", days),
            ("INSERT OR REPLACE INTO equipment_sync VALUES (?, ?, ?)", asked),
        ])  # fmt: skip
    return {entity: _changes(by_day) for entity, by_day in kept.items()}


def _changes(by_day: dict) -> list[tuple[date, float]]:
    """[(day, change in km)], oldest first, from the kept {day: (state, change)}."""
    changes, last = [], None
    for day, (state, change) in sorted(by_day.items()):
        both = state is not None and last is not None
        km = state - last if both else change or 0.0
        last = last if state is None else state
        changes.append((date.fromisoformat(day), km))
    return changes


def stored(c: sqlite3.Connection, person_id: str) -> list[tuple[dict, set[int]]]:
    """[(item, paired activity ids)] of the person's equipment from what is kept only: Home
    Assistant is not asked and nothing is written (for read-only connections: MCP)."""
    chosen = tracked(c, person_id)
    if not chosen:
        return []
    by_sport, about = _activities(c, person_id)
    mine = garmin_gear(c, person_id)
    out = []
    for x in chosen:
        if x["entity"].startswith(GEAR):
            out.append(_garmin_only(x, mine, by_sport, about))
            continue
        state = c.execute(
            "SELECT data FROM equipment_states WHERE entity = ?", (x["entity"],)
        ).fetchone()
        days = {
            r["day"]: (r["state_km"], r["change_km"])
            for r in c.execute("SELECT * FROM equipment_days WHERE entity = ?", (x["entity"],))
        }
        data = json.loads(state[0]) if state else None
        item, paired = _item(x, data, _changes(days), by_sport, about)
        item["sources"] = ["ha"]
        uuid = ((data or {}).get("attributes") or {}).get("gear_uuid")
        if uuid in mine:
            _from_garmin(item, mine[uuid], about)
            paired = {i for i in mine[uuid]["ids"] if i in about} or paired
        out.append((item, paired))
    return out


def _combos(km: float, pool: list, together: bool, exact: bool = False) -> list[tuple]:
    """(difference, activities) for the activities of `pool` that add up to `km`: single ones,
    or (`together`) the smallest number of several."""
    allowed = EXACT_KM if exact else max(km * TOLERANCE, MIN_TOLERANCE_KM)
    for n in range(2, MAX_TOGETHER + 1) if together else (1,):
        found = []
        for combo in itertools.combinations(pool, n):
            off = abs(sum(a[2] for a in combo) - km)
            if off <= allowed:
                found.append((off, combo))
        if found:
            return found
    return []


def match(
    events: list[tuple[date, float]], activities: list[tuple[int, date, float]], passes=PASSES
) -> dict[int, list[int]]:
    """{index of an event: ids of its activities}. `events`: (day, km grown); `activities`:
    (id, local day, km), by day. A growth is made by activities of its day or of the days
    before it (a day after: another time zone); each activity once. In every pass the closest
    pairs are taken first."""
    days = [a[1] for a in activities]
    used: set[int] = set()
    out: dict[int, list[int]] = {}
    for back, together, exact in passes:
        found = []
        for i, (day, km) in enumerate(events):
            if i in out:
                continue
            first = bisect_left(days, day - timedelta(days=back))
            last = bisect_right(days, day + timedelta(days=1))
            pool = [a for a in reversed(activities[first:last]) if a[0] not in used]
            pool = pool[:POOL] if together else pool  # a single one: however many are between
            for off, combo in _combos(km, pool, together, exact):
                age = (day - max(a[1] for a in combo)).days
                found.append((off / km, abs(age), i, [a[0] for a in combo]))
        for _, _, i, ids in sorted(found, key=lambda x: x[:3]):
            if i not in out and not used.intersection(ids):
                out[i] = ids
                used.update(ids)
    return out


def corrected(changes: list[tuple[date, float]], activities: list) -> list[tuple[date, float]]:
    """The growths of a sensor, (day, km), with what it lost later taken back. A fall (an
    activity moved to other gear or removed) cancels the growths of the LATE_DAYS before it
    that add up to it exactly; else it is taken off a growth made by several activities, one of
    them of that distance. A fall nothing explains (a distance corrected by hand) is ignored.
    `activities`: (id, local day, km) by day."""
    days = [a[1] for a in activities]
    grown: list[tuple[date, float]] = []
    for day, km in changes:
        if km >= MIN_USE_KM:
            grown.append((day, km))
        if km > -MIN_USE_KM:
            continue
        lost = -km
        # the newest first
        recent = [i for i, (d, _) in enumerate(grown) if (day - d).days <= LATE_DAYS][::-1]
        found = None
        for n in range(1, MAX_TOGETHER + 1):
            fits = [
                (abs(sum(grown[i][1] for i in combo) - lost), combo)
                for combo in itertools.combinations(recent if n == 1 else recent[:POOL], n)
            ]
            fits = [x for x in fits if x[0] <= EXACT_KM]
            if fits:
                found = min(fits, key=lambda x: x[0])[1]
                break
        if found:
            grown = [g for i, g in enumerate(grown) if i not in found]
            continue
        for i in recent:
            at, size = grown[i]
            if size - lost < MIN_USE_KM:
                continue
            first = bisect_left(days, at - timedelta(days=14))
            last = bisect_right(days, at + timedelta(days=1))
            pool = activities[first:last][::-1][:POOL]
            if any(
                abs(a[2] - lost) <= EXACT_KM
                for _, combo in _combos(size, pool, True, exact=True)
                for a in combo
            ):
                grown[i] = (at, size - lost)
                break
    return grown


def _sport(events: list, activities: dict[str, list]) -> tuple[str | None, dict]:
    """The sport whose activities explain the most kilometres, and that pairing."""
    best: tuple[float, str | None, dict] = (0.0, None, {})
    for sport, found in activities.items():
        if not found:
            continue
        single = match(events, found, passes=((14, False, False),))
        km = sum(events[i][1] for i in single)
        if km > best[0]:
            best = (km, sport, single)
    if best[1] is None:
        return None, {}
    return best[1], match(events, activities[best[1]])


def _activities(c: sqlite3.Connection, person_id: str) -> tuple[dict, dict]:
    """{sport: [(id, day, km)]} by day, and {id: (type, day)}. Excluded ones are left out."""
    rows = c.execute(
        f"""SELECT id, {analysis.LOCAL_DAY_SQL} AS day, category, activity_type, distance_m
            FROM activities WHERE person_id = ? AND NOT excluded AND distance_m > 0
            ORDER BY day, start_time_utc, id""",
        (person_id,),
    ).fetchall()
    by_sport: dict[str, list] = {s: [] for s in SPORTS}
    about = {}
    for r in rows:
        day = date.fromisoformat(r["day"])
        about[r["id"]] = (r["activity_type"], day)
        for sport, groups in SPORTS.items():
            if r["category"] in groups:
                by_sport[sport].append((r["id"], day, r["distance_m"] / 1000))
    return by_sport, about


def _picture(sport: str | None, types: Counter, defaults: list) -> str:
    """The drawing of an equipment: from what it was used for, else its Garmin default."""
    total = sum(types.values())
    if sport == "wheel":
        if sum(n for t, n in types.items() if "virtual" in t or "indoor" in t) * 2 > total:
            return "trainer"
        if sum(n for t, n in types.items() if t.startswith("ebike")) * 2 > total:
            return "ebike"
        return "bike"
    if sport == "foot" or (sport is None and "running" in defaults):
        return "shoe"
    return "bike" if sport is None and "cycling" in defaults else "equipment"


def _item(
    person_equipment: dict, state: dict | None, history: list, by_sport: dict, about: dict
) -> tuple[dict, set[int]]:
    attrs = (state or {}).get("attributes") or {}
    unit = TO_KM.get(attrs.get("unit_of_measurement"))
    value = _number((state or {}).get("state"))
    every = sorted({a for found in by_sport.values() for a in found}, key=lambda a: (a[1], a[0]))
    events = corrected(history, every)
    chosen = person_equipment["kind"]
    own = KINDS.get(chosen)
    sport, pairs = _sport(events, by_sport if own is None else {own: by_sport[own]})
    paired = {i for ids in pairs.values() for i in ids}
    types = Counter(about[i][0] for i in paired)

    def use(index: int) -> dict:
        ids = pairs.get(index)
        return {"day": events[index][0].isoformat(), "activity_id": ids[0] if ids else None}

    limit = _number(attrs.get("maximum_meters"))
    count = _number(attrs.get("total_activities"))
    item = {
        "key": person_equipment["entity"],
        "entity": person_equipment["entity"],
        "label": person_equipment["label"],
        "missing": state is None,
        "km": None if value is None or unit is None else round(value * unit, 1),
        "limit_km": round(limit / 1000) if limit else None,
        "activities": None if count is None else int(count),
        "time_s": _number(attrs.get("total_duration_seconds")),
        "retired": attrs.get("gear_status_name") == "retired",
        "data_from": history[0][0].isoformat() if history else None,
        "spans": gear.spans([day for day, _ in events]) if events else [],
        "use_marks": [[use(i)["day"], use(i)["activity_id"]] for i in range(len(events))],
        "first": use(0) if events else None,
        "last": use(len(events) - 1) if events else None,
        "uses": len(events),
        "paired": len(paired),
        "types": [
            {"type": t, "activities": n}
            for t, n in sorted(types.items(), key=lambda x: (-x[1], x[0]))
        ],
        "kind": chosen or _picture(sport, types, attrs.get("default_for_activity") or []),
    }
    return item, paired


def garmin_gear(c: sqlite3.Connection, person_id: str) -> dict[str, dict]:
    """The person's gear from the Garmin Connect sign-in, by uuid: Garmin's list with its own
    distance and activity numbers and the activities given to it (as Trailbook ids)."""
    out = {}
    use = garminweb.gear_use(c, person_id)
    mine = {
        r[0]: r[1]
        for r in c.execute(
            "SELECT activity_id, trailbook_id FROM garmin_activities"
            " WHERE person_id = ? AND trailbook_id IS NOT NULL",
            (person_id,),
        )
    }
    for g in garminweb.gear_list(c, person_id):
        u = use.get(g["uuid"]) or {}
        out[g["uuid"]] = {
            "uuid": g["uuid"],
            "name": g.get("customMakeModel") or g.get("displayName") or g["uuid"],
            "type": str(g.get("gearTypeName") or "").lower(),
            "retired": str(g.get("gearStatusName") or "").lower() == "retired",
            "retired_on": (g.get("dateEnd") or "")[:10] or None,
            "limit_m": _number(g.get("maximumMeters")),
            "m": _number(u.get("distance")),
            "count": u.get("activities"),
            "ids": {mine[i] for i in u.get("ids") or [] if i in mine},
        }
    return out


def _from_garmin(item: dict, g: dict, about: dict) -> dict:
    """`item` with what Garmin gives for its gear: the distance and number of activities, the
    limit, the retirement and the activities given to it (which make its use, from the start)."""
    ids = {i for i in g["ids"] if i in about}
    days: dict[date, int] = {}
    for i in sorted(ids):
        days.setdefault(about[i][1], i)
    order = sorted(days)
    types = Counter(about[i][0] for i in ids)

    def use(day: date) -> dict:
        return {"day": day.isoformat(), "activity_id": days[day]}

    item.update({
        "km": None if g["m"] is None else round(g["m"] / 1000, 1),
        "limit_km": round(g["limit_m"] / 1000) if g["limit_m"] else None,
        "activities": g["count"],
        "retired": g["retired"],
        "retired_on": g["retired_on"] if g["retired"] else None,
        "data_from": order[0].isoformat() if order else item.get("data_from"),
        "spans": gear.spans(order) if order else item.get("spans", []),
        "use_marks": (
            [[d.isoformat(), days[d]] for d in order] if order else item.get("use_marks", [])
        ),
        "first": use(order[0]) if order else item.get("first"),
        "last": use(order[-1]) if order else item.get("last"),
        "uses": len(order) if order else item.get("uses", 0),
        "paired": len(ids) if ids else item.get("paired", 0),
        "types": (
            [{"type": k, "activities": n} for k, n in types.most_common()]
            if ids
            else item.get("types", [])
        ),
        "sources": [*item.get("sources", []), "garmin"],
    })  # fmt: skip
    return item


def _garmin_only(x: dict, mine: dict, by_sport: dict, about: dict) -> tuple[dict, set[int]]:
    """A picked gear of the sign-in (no sensor): Garmin's numbers and activities."""
    g = mine.get(x["entity"][len(GEAR) :])
    item, paired = _item(x, None, [], by_sport, about)
    item["missing"] = g is None
    item["sources"] = []
    if g:
        item["kind"] = x["kind"] or GARMIN_KINDS.get(g["type"], "equipment")
        _from_garmin(item, g, about)
        paired = {i for i in g["ids"] if i in about}
    return item, paired


def _try_history(c: sqlite3.Connection, chosen: list[dict]) -> tuple[dict, bool]:
    """The history of `chosen`, and whether it could be read."""
    chosen = [x for x in chosen if not x["entity"].startswith(GEAR)]
    if not chosen or not homeassistant.available():
        return {}, True
    try:
        return _history(c, [x["entity"] for x in chosen]), True
    except (OSError, ValueError) as exc:
        log.warning("Reading the equipment history from Home Assistant failed: %s", exc)
        return {}, False


def _read(c: sqlite3.Connection, person_id: str, chosen: list[dict], history: dict) -> list:
    """[(item, paired activity ids)] for `chosen`: a Home Assistant sensor (the numbers of its
    Garmin gear replace its own when the sign-in has them) or a gear of the sign-in."""
    if not chosen:
        return []
    by_sport, about = _activities(c, person_id)
    mine = garmin_gear(c, person_id)
    sensors_ = tuple(x["entity"] for x in chosen if not x["entity"].startswith(GEAR))
    states = _states(c, sensors_) if sensors_ and homeassistant.available() else {}
    out = []
    for x in chosen:
        if x["entity"].startswith(GEAR):
            out.append(_garmin_only(x, mine, by_sport, about))
            continue
        state = states.get(x["entity"])
        item, paired = _item(x, state, history.get(x["entity"], []), by_sport, about)
        item["sources"] = ["ha"]
        uuid = ((state or {}).get("attributes") or {}).get("gear_uuid")
        if uuid in mine:
            _from_garmin(item, mine[uuid], about)
            paired = {i for i in mine[uuid]["ids"] if i in about} or paired
        out.append((item, paired))
    return out


def _in_window(c: sqlite3.Connection, item: dict, ids: set[int], start: str, end: str) -> dict:
    """`item` as it was used from `start` to `end` (local days): its paired activities and use
    marks in the period; the limit and the lifetime numbers do not apply to a period."""
    rows = []
    mine = sorted(ids)
    for k in range(0, len(mine), 500):
        part = mine[k : k + 500]
        rows += c.execute(
            f"""SELECT id, activity_type, distance_m, time_s, {analysis.LOCAL_DAY_SQL} AS day
                FROM activities WHERE id IN ({",".join("?" for _ in part)})""",
            part,
        ).fetchall()
    rows = sorted((r for r in rows if start <= r["day"] <= end), key=lambda r: (r["day"], r["id"]))
    marks = [m for m in item.get("use_marks", []) if start <= m[0] <= end]
    types = Counter(r["activity_type"] for r in rows)
    use = lambda m: {"day": m[0], "activity_id": m[1]}  # noqa: E731
    item.update({
        "km": round(sum(r["distance_m"] or 0 for r in rows) / 1000, 1),
        "limit_km": None,
        "activities": len(rows),
        "paired": len(rows),
        "time_s": sum(r["time_s"] or 0 for r in rows),
        "types": [
            {"type": t, "activities": n}
            for t, n in sorted(types.items(), key=lambda x: (-x[1], x[0]))
        ],
        "use_marks": marks,
        "spans": gear.spans([date.fromisoformat(m[0]) for m in marks]) if marks else [],
        "first": use(marks[0]) if marks else None,
        "last": use(marks[-1]) if marks else None,
        "uses": len(marks),
        "data_from": marks[0][0] if marks else None,
    })  # fmt: skip
    return item


def summary(
    c: sqlite3.Connection, person_id: str, start: str | None = None, end: str | None = None
) -> dict:
    """{addon, history, first_day, items}: the person's equipment, the most distance first.
    `start`/`end` (local days): only what was used in that period; equipment not used then is
    left out."""
    chosen = tracked(c, person_id)
    if not homeassistant.available():
        chosen = [x for x in chosen if x["entity"].startswith(GEAR)]
    history, ok = _try_history(c, chosen)
    found = _read(c, person_id, chosen, history)
    if start or end:
        found = [
            (_in_window(c, item, ids, start or "0000-01-01", end or "9999-12-31"), ids)
            for item, ids in found
        ]
        found = [(item, ids) for item, ids in found if item["activities"] or item["uses"]]
    items = [item for item, _ in found]
    for order, item in enumerate(items):
        item["order"] = order  # its colour: the order the equipment was added in
    items.sort(key=lambda x: (-(x["km"] or 0), x["order"]))
    first = min((x["data_from"] for x in items if x["data_from"]), default=None)
    ha = homeassistant.available()
    return {"addon": ha, "history": ok and ha, "first_day": first, "items": items}


def distances(c: sqlite3.Connection, person_id: str) -> dict[str, dict]:
    """{entity: {item, days}} of the person's equipment; `days`: {day: km at its end}. With
    activities given to it in Garmin Connect: its distance now less the activities after that
    day; otherwise the states of its Home Assistant sensor."""
    chosen = tracked(c, person_id)
    if not chosen:
        return {}
    if homeassistant.available():
        found = _read(c, person_id, chosen, _try_history(c, chosen)[0])
    else:
        found = stored(c, person_id)
    sizes = {
        r["id"]: (date.fromisoformat(r["day"]), r["distance_m"] / 1000)
        for r in c.execute(
            f"""SELECT id, distance_m, {analysis.LOCAL_DAY_SQL} AS day FROM activities
                WHERE person_id = ? AND NOT excluded AND distance_m > 0""",
            (person_id,),
        )
    }
    out = {}
    for item, ids in found:
        days: dict[date, float] = {}
        if "garmin" in item["sources"] and ids and item["km"] is not None:
            used: Counter = Counter()
            for i in ids:
                day, km = sizes[i]
                used[day] += km
            left = item["km"]
            for day in sorted(used, reverse=True):
                days[day] = round(max(left, 0.0), 1)
                left -= used[day]
        else:
            for r in c.execute(
                "SELECT day, state_km FROM equipment_days WHERE entity = ?", (item["entity"],)
            ):
                if r["state_km"] is not None:
                    days[date.fromisoformat(r["day"])] = round(r["state_km"], 1)
        out[item["entity"]] = {"item": item, "days": days}
    return out


def activity_ids(c: sqlite3.Connection, person_id: str, entity: str) -> tuple[dict, list[int]]:
    """An equipment ({name}) and the activities paired with it; ({}, []) for an unknown one."""
    chosen = [x for x in tracked(c, person_id) if x["entity"] == entity]
    if not chosen:
        return {}, []
    found = _read(c, person_id, chosen, _try_history(c, chosen)[0])
    return {"name": chosen[0]["label"]}, sorted(found[0][1])


def of_activity(c: sqlite3.Connection, activity_id: int) -> list[dict]:
    """The equipment paired with an activity: [{key, label, kind}]."""
    r = c.execute(
        f"""SELECT person_id, category, {analysis.LOCAL_DAY_SQL} AS day FROM activities
            WHERE id = ? AND NOT excluded AND distance_m > 0""",
        (activity_id,),
    ).fetchone()
    if not r or not any(r["category"] in groups for groups in SPORTS.values()):
        return []
    chosen = tracked(c, r["person_id"])
    history = _try_history(c, chosen)[0]
    # only a growth near the activity's day can be made by it: the others are not worked out
    day = date.fromisoformat(r["day"])
    first, last = day - timedelta(days=1), day + timedelta(days=LATE_DAYS)
    near = [
        x
        for x in chosen
        if x["entity"].startswith(GEAR)
        or any(first <= d <= last and km >= MIN_USE_KM for d, km in history.get(x["entity"], []))
    ]
    return [
        {k: item[k] for k in ("key", "label", "kind")}
        for item, paired in _read(c, r["person_id"], near, history)
        if activity_id in paired
    ]
