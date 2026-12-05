"""Road surface along an activity route, from OpenStreetMap.

FIT files carry no road surface, so (like other services) the route is matched to map data:
the ways near the route are fetched once from an Overpass API server (OpenStreetMap data,
in small boxes along the route),
every track point takes the surface of the nearest way within MATCH_M metres, and the result
is stored with the activity as runs along the distance:

    {"version": 1, "runs": [[from_m, to_m, kind], ...], "shares": {kind: metres}}

kinds: paved, gravel, dirt, unknown. Requests send the simplified route (~every 100 m) and
the activity owner's profile name in the User-Agent. Pure standard library.
"""

from __future__ import annotations

import json
import logging
import math
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from urllib.parse import urlsplit

from . import db, streams

SURFACE_VERSION = 1
# Public servers of the same map data, asked in this order; the others when the first does not
# answer. The French one comes first: it answers a route's query several times faster than the
# main one, which is often full (502). Setting "overpass_url" replaces them all.
OVERPASS_URL = "https://overpass.openstreetmap.fr/api/interpreter"
OVERPASS_MIRRORS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)
GOOD_FOR_S = 3600.0  # the server that answered last is asked first for this long
MATCH_M = 25  # a way further away than this does not count
QUERY_STEP_M = 100  # route points sent to the server: one every this many metres
SAMPLE_STEP_M = 20  # track points matched: one every this many metres
BOX_POINTS = 10  # route points per box (about 1 km)
CHUNK = 30  # boxes per server request (~30 km: a long route in one query times out, HTTP 502/504)
CHUNK_GAP_S = 2.0  # pause between the requests of one route
TIMEOUT_S = 120
# Being kind to the public server: the background run fetches BATCH activities STEP_S apart,
# then pauses BATCH_PAUSE_S (an import that finishes starts the next batch at once). A server
# that refuses (429, 5xx, no answer) is left alone for COOLDOWN_S, doubled with every further
# refusal in a row up to COOLDOWN_MAX_S (longer when its Retry-After says, up to
# RETRY_AFTER_MAX_S); a success starts over (every server failed to get here, so the next
# answer means the trouble is over). An activity that
# failed waits ACTIVITY_RETRY_S (1 h, 4 h, then a day) so the others go on, and is asked in
# smaller requests (CHUNK halved per failure).
BATCH = 10
STEP_S = 20.0
BATCH_PAUSE_S = 600.0
COOLDOWN_S = 600.0
COOLDOWN_MAX_S = 3600.0
RETRY_AFTER_MAX_S = 6 * 3600.0
ACTIVITY_RETRY_S = (3600.0, 4 * 3600.0, 24 * 3600.0)

PAVED = {"asphalt", "paved", "concrete", "concrete:plates", "concrete:lanes", "paving_stones",
         "sett", "cobblestone", "unhewn_cobblestone", "metal", "wood", "chipseal", "bricks",
         "rubber", "tartan"}  # fmt: skip
GRAVEL = {"gravel", "fine_gravel", "compacted", "pebblestone", "rock", "shells"}
DIRT = {"unpaved", "dirt", "ground", "earth", "mud", "grass", "sand", "woodchips", "soil",
        "grass_paver"}  # fmt: skip
# Without a surface tag: roads are paved, tracks follow their grade, paths stay unknown.
PAVED_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
               "residential", "living_street", "service", "pedestrian", "motorway_link",
               "trunk_link", "primary_link", "secondary_link", "tertiary_link",
               "busway"}  # fmt: skip
TRACK_GRADE = {"grade1": "paved", "grade2": "gravel", "grade3": "gravel", "grade4": "dirt",
               "grade5": "dirt"}  # fmt: skip


def classify(tags: dict) -> str:
    """paved | gravel | dirt | unknown from a way's OSM tags."""
    s = (tags.get("surface") or "").lower()
    if s in PAVED or s.startswith("concrete"):
        return "paved"
    if s in GRAVEL:
        return "gravel"
    if s in DIRT:
        return "dirt"
    hw = tags.get("highway") or ""
    if hw in PAVED_ROADS:
        return "paved"
    if hw == "track":
        return TRACK_GRADE.get(tags.get("tracktype") or "", "gravel")
    if hw == "cycleway":
        return "paved"
    return "unknown"


# ---- geometry (local metres around the route) ----------------------------------------------


class _Plane:
    def __init__(self, lat0: float):
        self.kx = 111_320.0 * math.cos(math.radians(lat0))
        self.ky = 110_540.0

    def xy(self, lat: float, lon: float) -> tuple[float, float]:
        return lon * self.kx, lat * self.ky


def _seg_dist(px, py, ax, ay, bx, by) -> float:
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0.0 if L == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def match(points: list[tuple[float, float, float]], ways: list[dict]) -> list[list]:
    """Runs [from_m, to_m, kind] for track points (lat, lon, distance_m) and ways
    ({"tags": {...}, "geometry": [{"lat", "lon"}, ...]})."""
    if not points:
        return []
    plane = _Plane(sum(p[0] for p in points) / len(points))
    cell = MATCH_M * 2
    grid: dict[tuple[int, int], list] = {}
    for w in ways:
        kind = classify(w.get("tags") or {})
        geom = [plane.xy(g["lat"], g["lon"]) for g in w.get("geometry") or [] if g]
        for (ax, ay), (bx, by) in zip(geom, geom[1:], strict=False):
            seg = (ax, ay, bx, by, kind)
            for cx in range(int(min(ax, bx) // cell), int(max(ax, bx) // cell) + 1):
                for cy in range(int(min(ay, by) // cell), int(max(ay, by) // cell) + 1):
                    grid.setdefault((cx, cy), []).append(seg)
    runs: list[list] = []
    for lat, lon, d in points:
        px, py = plane.xy(lat, lon)
        cx, cy = int(px // cell), int(py // cell)
        best, kind = MATCH_M, "unknown"
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for ax, ay, bx, by, k in grid.get((cx + dx, cy + dy), ()):
                    dist = _seg_dist(px, py, ax, ay, bx, by)
                    if dist < best:
                        best, kind = dist, k
        if runs and runs[-1][2] == kind:
            runs[-1][1] = d
        else:
            if runs:
                runs[-1][1] = d
            runs.append([d, d, kind])
    return [r for r in runs if r[1] > r[0]] or runs


MIN_RUN_M = 80  # the surface does not switch for less than this


def smooth(runs: list[list], min_m: float = MIN_RUN_M) -> list[list]:
    """Runs of at least `min_m`: a shorter run (a few points caught by a road beside a gravel
    path, GPS noise) joins its neighbours - both sides when they are the same kind, else the
    longer one. A real stretch shorter than `min_m` is lost too (the price of no flicker)."""
    out = [list(r) for r in runs]
    while len(out) > 1:
        k = min(range(len(out)), key=lambda i: out[i][1] - out[i][0])
        if out[k][1] - out[k][0] >= min_m:
            break
        prev = out[k - 1] if k > 0 else None
        nxt = out[k + 1] if k + 1 < len(out) else None
        if prev and nxt and prev[2] == nxt[2]:
            prev[1] = nxt[1]
            del out[k : k + 2]
        elif prev and (not nxt or prev[1] - prev[0] >= nxt[1] - nxt[0]):
            prev[1] = out[k][1]
            del out[k]
        else:
            nxt[0] = out[k][0]
            del out[k]
    return out


def shares(runs: list[list]) -> dict[str, float]:
    out: dict[str, float] = {}
    for a, b, k in runs:
        out[k] = out.get(k, 0.0) + (b - a)
    return {k: round(v) for k, v in out.items()}


# ---- data ----------------------------------------------------------------------------------


def _route(conn: sqlite3.Connection, activity_id: int) -> list[tuple[float, float, float]]:
    ch = {
        r["channel"]: streams.decode(r["encoding"], r["data"])
        for r in conn.execute(
            """SELECT channel, encoding, data FROM streams
               WHERE activity_id = ? AND channel IN ('lat', 'lon', 'distance')""",
            (activity_id,),
        )
    }
    lat, lon, dist = ch.get("lat") or [], ch.get("lon") or [], ch.get("distance") or []
    out: list[tuple[float, float, float]] = []
    last_d = -1e9
    for i in range(min(len(lat), len(lon))):
        if lat[i] is None or lon[i] is None:
            continue
        d = dist[i] if i < len(dist) and dist[i] is not None else (out[-1][2] if out else 0.0)
        if d - last_d >= SAMPLE_STEP_M or not out:
            out.append((lat[i], lon[i], d))
            last_d = d
    return out


class Refused(OSError):
    """The map data server refused or did not answer; `retry_after` in s when it said."""

    def __init__(self, msg: str, retry_after: float | None = None):
        super().__init__(msg)
        self.retry_after = retry_after


_cool = {"until": 0.0, "fails": 0}  # one cooldown for all callers: all servers failed
_good = {"url": None, "at": 0.0}  # the server that answered last
_failed: dict[int, tuple[int, float]] = {}  # activity id -> (failures, not before) (this run)


def _activity_failed(activity_id: int, now: float | None = None) -> None:
    n = _failed.get(activity_id, (0, 0.0))[0] + 1
    wait = ACTIVITY_RETRY_S[min(n, len(ACTIVITY_RETRY_S)) - 1]
    _failed[activity_id] = (n, (time.time() if now is None else now) + wait)


def waiting(now: float | None = None) -> list[int]:
    """Activities that failed lately and wait for their next try."""
    t = time.time() if now is None else now
    return [a for a, (_, until) in _failed.items() if until > t]


def cooldown_left(now: float | None = None) -> float:
    """Seconds until the map data server may be asked again (0: now)."""
    return max(0.0, _cool["until"] - (time.time() if now is None else now))


def _refused(retry_after: float | None, now: float | None = None) -> float:
    _cool["fails"] += 1
    wait = min(COOLDOWN_S * 2 ** (_cool["fails"] - 1), COOLDOWN_MAX_S)
    wait = max(wait, min(retry_after or 0.0, RETRY_AFTER_MAX_S))
    _cool["until"] = (time.time() if now is None else now) + wait
    return wait


def _answered() -> None:
    _cool["until"], _cool["fails"] = 0.0, 0


def _retry_after(exc: urllib.error.HTTPError) -> float | None:
    try:
        return float(exc.headers.get("Retry-After") or "")
    except (TypeError, ValueError, AttributeError):
        return None


def servers(conn: sqlite3.Connection) -> list[str]:
    """The map data servers in the order they are asked: the person's own, or the main one and
    its mirrors, the one that answered last (within GOOD_FOR_S) first."""
    own = db.get_setting(conn, "overpass_url")
    if own:
        return [own]
    urls = [OVERPASS_URL, *OVERPASS_MIRRORS]
    first = _good["url"] if time.time() - _good["at"] < GOOD_FOR_S else None
    return [first, *(u for u in urls if u != first)] if first in urls else urls


def _post(urls: list[str], query: str, user_agent: str) -> dict:
    """The answer of the first server that gives one; the last refusal when none does. A lone
    server busy with 502 / 503 / 504 is asked once more after a few seconds."""
    last: Refused | None = None
    failed: list[str] = []  # what each server said, for the log
    for url in urls:
        req = urllib.request.Request(
            url, data=("data=" + urllib.parse.quote(query)).encode(),
            headers={"User-Agent": user_agent, "Content-Type": "application/x-www-form-urlencoded"},
        )  # fmt: skip
        for attempt in range(2 if len(urls) == 1 else 1):
            try:
                with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
                    data = json.loads(resp.read())
            except urllib.error.HTTPError as exc:
                if exc.code in (502, 503, 504) and not attempt and len(urls) == 1:
                    time.sleep(5)
                    continue
                last = Refused(f"HTTP {exc.code} {exc.reason}", _retry_after(exc))
                failed.append(f"{urlsplit(url).hostname}: {last}")
                break
            except json.JSONDecodeError:  # an error page where the data should be
                last = Refused("answered with an error page")
                failed.append(f"{urlsplit(url).hostname}: {last}")
                break
            except (urllib.error.URLError, TimeoutError) as exc:
                last = Refused(str(getattr(exc, "reason", exc) or exc))
                failed.append(f"{urlsplit(url).hostname}: {last}")
                break
            _good["url"], _good["at"] = url, time.time()
            return data
    if last is None:
        raise Refused("no map data server")
    raise Refused("; ".join(failed), last.retry_after)


def fetch_ways(
    points: list[tuple[float, float, float]],
    url: str | list[str],
    chunk: int = CHUNK,
    *,
    user_agent: str,
) -> list[dict]:
    """Ways with a highway tag near the route, from an Overpass server.

    The route is cut into ~1 km pieces; each piece is a small box (padded by MATCH_M) and one
    request asks for the ways in all boxes of up to `chunk` pieces at once.
    """
    route, last = [], -1e9
    for lat, lon, d in points:
        if d - last >= QUERY_STEP_M:
            route.append((lat, lon))
            last = d
    if points and route[-1] != points[-1][:2]:
        route.append(points[-1][:2])
    pad_lat = MATCH_M / 110_540
    pad_lon = MATCH_M / (111_320 * max(0.2, math.cos(math.radians(route[0][0]))))
    boxes = []
    for k in range(0, max(1, len(route) - 1), BOX_POINTS):
        part = route[k : k + BOX_POINTS + 1]
        lats, lons = [p[0] for p in part], [p[1] for p in part]
        boxes.append(f"{min(lats) - pad_lat:.5f},{min(lons) - pad_lon:.5f},"
                     f"{max(lats) + pad_lat:.5f},{max(lons) + pad_lon:.5f}")  # fmt: skip
    ways: dict[int, dict] = {}
    urls = [url] if isinstance(url, str) else list(url)
    for k in range(0, len(boxes), chunk):
        if k:
            time.sleep(CHUNK_GAP_S)
        union = "".join(f"way[highway]({b});" for b in boxes[k : k + chunk])
        query = f"[out:json][timeout:90];({union});out tags geom;"
        data = _post(urls, query, user_agent)
        for el in data.get("elements", []):
            if el.get("type") == "way":
                ways[el["id"]] = el
    return list(ways.values())


def compute(conn: sqlite3.Connection, activity_id: int) -> dict | None:
    """Surface of an activity (cached in activities.surface). None without a route and for
    virtual activities.

    Raises OSError when the map server cannot be reached (nothing is cached then).
    """
    row = conn.execute(
        """SELECT a.surface, a.activity_type, p.label AS profile_label
           FROM activities a LEFT JOIN persons p ON p.id = a.person_id
           WHERE a.id = ?""",
        (activity_id,),
    ).fetchone()
    if row is None or (row["activity_type"] or "").startswith("virtual"):
        return None
    if row["surface"]:
        cached = json.loads(row["surface"])
        if cached.get("version") == SURFACE_VERSION:
            return _shown(cached)
    points = _route(conn, activity_id)
    if len(points) < 2:  # no route: remember that, so the background run skips it
        conn.execute(
            "UPDATE activities SET surface = ? WHERE id = ?",
            (json.dumps({"version": SURFACE_VERSION, "runs": [], "shares": {}}), activity_id),
        )
        return None
    left = cooldown_left()
    if left:  # the server refused lately: not asked again before the cooldown ends
        raise OSError(f"map data server busy, next try in {math.ceil(left / 60)} min")
    url = servers(conn)
    fails = _failed.get(activity_id, (0, 0.0))[0]
    label = " ".join((row["profile_label"] or "").split()) or "Unassigned"
    user_agent = urllib.parse.quote(label, safe=" ")
    try:
        ways = fetch_ways(points, url, max(5, CHUNK >> fails), user_agent=user_agent)
    except (Refused, json.JSONDecodeError) as exc:
        wait = _refused(getattr(exc, "retry_after", None))
        _activity_failed(activity_id)
        logging.getLogger("trailbook.surface").warning(
            "Road surface of activity %s: map data server not available (%s), next try in %d min",
            activity_id, exc, math.ceil(wait / 60),
        )  # fmt: skip
        raise OSError(f"map data server: {exc}") from exc
    _answered()
    _failed.pop(activity_id, None)
    runs = match(points, ways)
    result = {"version": SURFACE_VERSION, "runs": runs, "shares": shares(runs)}
    conn.execute(
        "UPDATE activities SET surface = ? WHERE id = ?",
        (json.dumps(result, separators=(",", ":")), activity_id),
    )
    conn.commit()
    return _shown(result)


def _shown(stored: dict) -> dict | None:
    """What the page gets: the stored point-by-point runs, smoothed (see `smooth`)."""
    if not stored.get("runs"):
        return None
    runs = smooth(stored["runs"])
    return {"version": stored["version"], "runs": runs, "shares": shares(runs)}


# Virtual rides and runs: the route is an app's world, there is no road under it.
OUTDOORS = "has_gps = 1 AND COALESCE(activity_type, '') NOT LIKE 'virtual%'"


def next_missing(conn: sqlite3.Connection) -> int | None:
    """The newest activity with a route outdoors whose surface is not known yet (one that
    failed lately waits for its next try)."""
    skip = waiting()
    row = conn.execute(
        f"""SELECT id FROM activities WHERE {OUTDOORS} AND surface IS NULL
           AND id NOT IN ({",".join("?" * len(skip))})
           ORDER BY start_time_utc DESC LIMIT 1""",
        skip,
    ).fetchone()
    return row["id"] if row else None


def progress(conn: sqlite3.Connection) -> dict:
    total, done = conn.execute(
        f"SELECT COUNT(*), COUNT(surface) FROM activities WHERE {OUTDOORS}"
    ).fetchone()
    return {"total": total, "done": done}
