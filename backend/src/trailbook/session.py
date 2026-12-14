"""Facts about one activity for the text under its route (the columns Before, The session and
After; the text is written in the browser, summaries.js › beforeSummary, sessionSummary and
afterSummary). Numbers only, no wording. Before: the hour, the day so far (stress, Body Battery,
earlier sessions), the night before, the morning's HRV, resting heart rate and readiness, the
load of the days before, a recent illness or flight. After: the effort and effect against the
usual of the type, the rest of the day, the night after and the next two mornings, the watch's
recovery time, form, what came next. The session: why the training type is what it is and how
near the next one was, the conditions and whether they helped, and what the charts show — each
stretch as [start s, end s] of the activity's clock (seconds from its first sample, as the
charts and the map use them).

Everything is relative to the person: heart rate as a share of the sport's threshold HR (as
the type detection, workout.py), the usual = the median of their own earlier sessions. Pure
Python over the 1 Hz streams of this activity and a few earlier ones (the durability limit):
some tens of ms.
"""

from __future__ import annotations

import json
import math
import sqlite3
import statistics as stx
from datetime import date, datetime, timedelta

from . import analysis, garminweb, nights, recovery, streams, workout

STEADY = ("easy", "long", "tempo", "race", "hills", "commute")
SIMILAR_DAYS = 365  # earlier sessions compared with
SIMILAR_TIME = 0.25  # "similar": timer time within +-25 %
SIMILAR_MIN = 3
LIMIT_MIN_S = 60 * 60  # the durability limit: sessions of an hour or more ...
LIMIT_WARMUP_S = 10 * 60  # ... after the warm-up ...
LIMIT_BASE_S = 20 * 60  # ... against the efficiency of the 20 min after it
LIMIT_DROP = 0.05  # 5 % less efficiency ...
LIMIT_HOLD = 0.8  # ... for 80 % of the rest of the session
LIMIT_REST_MIN_S = 15 * 60  # with at least 15 min left
LIMIT_PREV_N = 5  # earlier sessions it is compared with
LIMIT_PREV_DAYS = 180


# ---- small helpers -----------------------------------------------------------------------


def _mean(xs: list) -> float | None:
    xs = [x for x in xs if x is not None]
    return sum(xs) / len(xs) if xs else None


def _median(xs: list) -> float | None:
    xs = [x for x in xs if x is not None]
    return stx.median(xs) if xs else None


def _runs(flags: list, min_len: int, gap: int = 0) -> list[tuple[int, int]]:
    """Stretches (first index, index after the last) where flags is true, gaps of up to `gap`
    joined, at least `min_len` long."""
    out: list[list[int]] = []
    for i, v in enumerate(flags):
        if not v:
            continue
        if out and i - out[-1][1] <= gap:
            out[-1][1] = i + 1
        else:
            out.append([i, i + 1])
    return [(a, b) for a, b in out if b - a >= min_len]


def _bearing(p: tuple, q: tuple) -> float:
    """Direction from p to q, degrees from north."""
    la1, lo1, la2, lo2 = map(math.radians, (*p, *q))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


class _Clock:
    """Feature index (second of the stream) -> the activity's clock (seconds from the first
    sample), and a stretch to [start, end] of it."""

    def __init__(self, t0: float):
        self.t0 = int(t0)

    def s(self, i: int) -> int:
        return max(0, int(i) - self.t0)

    def span(self, a: int, b: int) -> list[int]:
        return [self.s(a), self.s(b)]


# ---- why this type -----------------------------------------------------------------------


def _why(a, f: workout.Features, lt: float, h: workout.History, clock: _Clock) -> dict:
    """The measures the type detection uses, with its thresholds, so the text can say why the
    type is what it is and how near the others were."""
    R = workout.RULES
    prof = workout.PROFILES.get(f.fam or "")
    every = [True] * len(f.hr)
    has_hr = any(v for v in f.hr)
    out: dict = {"rules": {k: R[k] for k in ("tempo_hr", "tempo_share", "tempo_block_min",
                                             "tempo_share_any", "race_hr", "race_share",
                                             "long_median")}}  # fmt: skip
    if has_hr:
        z3 = workout.zone_share(f.hr, every, lt, R["tempo_hr"])
        z4 = workout.zone_share(f.hr, every, lt, R["race_hr"])
        blk, b0, b1 = workout.longest_block_at(f.hr, every, lt, R["tempo_hr"])
        out.update(z3=z3, z4=z4, block_s=blk, block=clock.span(b0, b1) if blk else None)
    mv = a["time_s"] or 0
    if prof:
        long_at = max(prof.long_min * 60, R["long_median"] * (h.time or 0))
        out.update(time_s=mv, usual_time_s=h.time, long_at_s=long_at)
        if prof.hills:
            dist, asc = a["distance_m"] or 0, a["ascent_m"] or 0
            out.update(m_per_km=asc / (dist / 1000) if dist > 500 else None,
                       hills_at=prof.hills[0], hills_min_m=prof.hills[1], ascent_m=asc)  # fmt: skip
    detail = json.loads(a["workout_detail"]) if a["workout_detail"] else {}
    out["detail"] = detail.get("why")
    return out


def _game(f: workout.Features, th) -> dict | None:
    """Team and racket sports, as the type detection sees them (workout._game): the share of
    the time hard and the average, both against threshold heart rate, pauses included."""
    lt = th.lthr or (th.hr_max or 190) * analysis.LTHR_SHARE_OF_MAX
    hr = [v / lt for v in f.hr if v]
    if len(hr) < 600:
        return None
    r = workout.RULES
    return {
        "hard": round(sum(1 for v in hr if v >= r["game_hard_hr"]) / len(hr), 3),
        "avg": round(sum(hr) / len(hr), 3),
        "hard_hr": r["game_hard_hr"],
        "match_share": r["game_match_share"],
        "easy_avg": r["game_easy_avg"],
    }


# ---- conditions --------------------------------------------------------------------------


def _conditions(a, f: workout.Features, clock: _Clock) -> dict:
    """Weather of the activity (its hour and place) and, with a route, the stretches ridden
    or run into the wind and with it."""
    w = json.loads(a["weather"]) if a["weather"] else None
    out: dict = {"indoor": bool(a["indoor"])}
    if w and w.get("points") and not a["indoor"]:
        out.update({k: w.get(k) for k in ("temp", "wind_speed", "wind_dir", "rain", "precip",
                                          "code", "temp_min", "temp_max")})  # fmt: skip
    alts = [v for v, m in zip(f.alt, f.motion, strict=False) if v is not None and m]
    out["altitude"] = _median(alts) if alts and not a["indoor"] else None
    ws, wd = out.get("wind_speed"), out.get("wind_dir")
    if f.ll and ws and wd is not None and ws >= 10:
        out["wind"] = _wind(f, ws, wd, clock)
    return out


def _wind(f: workout.Features, ws: float, wd: float, clock: _Clock) -> dict | None:
    """Into the wind: moving towards where it comes from (head component at least half its
    speed), the same with it. Over 30 s steps of the route."""
    head: list[bool] = [False] * f.n
    tail: list[bool] = [False] * f.n
    step = 30
    for i in range(0, f.n - step, step):
        p, q = f.ll[i], f.ll[i + step]
        if not p or not q or not f.motion[i]:
            continue
        if workout.haversine(p, q) < 20:
            continue
        comp = math.cos(math.radians(_bearing(p, q) - wd))  # 1: straight into the wind
        for k in range(i, i + step):
            head[k], tail[k] = comp >= 0.5, comp <= -0.5
    hs, ts = _runs(head, 120, 30), _runs(tail, 120, 30)
    if not hs or not ts:
        return None

    def avg(sig: list, spans: list) -> float | None:
        return _mean([v for a, b in spans for v, m in zip(sig[a:b], f.motion[a:b], strict=False)
                      if m and v is not None])  # fmt: skip

    return {
        "head": [clock.span(a, b) for a, b in hs], "tail": [clock.span(a, b) for a, b in ts],
        "head_s": sum(b - a for a, b in hs), "tail_s": sum(b - a for a, b in ts),
        "speed_head": avg(f.spd, hs), "speed_tail": avg(f.spd, ts),
        "power_head": avg(f.pw, hs) if _by_power(f) else None,
        "power_tail": avg(f.pw, ts) if _by_power(f) else None,
        "hr_head": avg(f.hr, hs), "hr_tail": avg(f.hr, ts),
    }  # fmt: skip


# ---- the person's usual ------------------------------------------------------------------


def _usual(conn: sqlite3.Connection, a, kind: str | None) -> dict:
    """Load and efficiency of this session against the person's earlier ones of the same sport
    and type (the last SIMILAR_DAYS days); efficiency only of similar length."""
    fam = workout.family(a["activity_type"])
    types = workout.PROFILES[fam].types if fam in workout.PROFILES else (a["activity_type"],)
    since = datetime.fromisoformat(a["start_time_utc"][:10]) - timedelta(days=SIMILAR_DAYS)
    rows = conn.execute(
        f"""SELECT id, time_s, load, avg_hr, avg_speed, avg_power, np_power, ascent_m,
                   distance_m, json_extract(weather, '$.temp') AS temp, indoor
            FROM activities
            WHERE person_id = ? AND id != ? AND start_time_utc < ? AND start_time_utc >= ?
              AND activity_type IN ({",".join("?" * len(types))})
              AND COALESCE(workout_override, workout) IS ?""",
        (a["person_id"], a["id"], a["start_time_utc"], since.date().isoformat(), *types, kind),
    ).fetchall()
    out: dict = {"n": len(rows)}
    loads = sorted(r["load"] for r in rows if r["load"] is not None)
    if len(loads) >= SIMILAR_MIN and a["load"] is not None:
        out["load"] = {"value": a["load"], "median": stx.median(loads), "n": len(loads),
                       "rank": sum(1 for x in loads if x < a["load"]) / len(loads)}  # fmt: skip
    power = fam == "ride" and a["avg_power"] and a["avg_hr"]

    def eff(r) -> float | None:
        if not r["avg_hr"]:
            return None
        if power:
            return r["avg_power"] / r["avg_hr"] if r["avg_power"] else None
        return r["avg_speed"] / r["avg_hr"] if r["avg_speed"] else None

    mv = a["time_s"] or 0
    alike = [
        r for r in rows
        if r["time_s"] and abs(r["time_s"] - mv) <= SIMILAR_TIME * mv and eff(r)
        and bool(r["indoor"]) == bool(a["indoor"])
    ]  # fmt: skip
    me = eff(a)
    if me and len(alike) >= SIMILAR_MIN:
        temps = [r["temp"] for r in alike if r["temp"] is not None]
        apk = [(r["ascent_m"] or 0) / (r["distance_m"] / 1000) for r in alike if r["distance_m"]]
        out["eff"] = {
            "value": me, "median": stx.median(eff(r) for r in alike), "n": len(alike),
            "by": "power" if power else "speed",
            "temp": _median(temps), "m_per_km": _median(apk),
        }  # fmt: skip
    if fam == "ride" and a["np_power"] and a["avg_power"]:
        vis = [r["np_power"] / r["avg_power"] for r in rows if r["np_power"] and r["avg_power"]]
        out["vi"] = {"value": a["np_power"] / a["avg_power"],
                     "median": _median(vis) if len(vis) >= SIMILAR_MIN else None}  # fmt: skip
    return out


# ---- the charts --------------------------------------------------------------------------


def _by_power(f: workout.Features) -> bool:
    """Rides with a power meter are judged by power; runs by (grade-adjusted) speed, what a
    runner reads as pace, even with running power."""
    return f.has_power and f.fam == "ride"


def _efficiency(f: workout.Features) -> list:
    """Per second: power (rides with power) or grade-adjusted speed per heartbeat, while
    moving; None elsewhere."""
    g = workout.grade_series(f.dist, f.alt, span=100.0) if f.fam == "run" and f.grade else None
    out = []
    for i in range(f.n):
        h = f.hr[i]
        if not h or not f.motion[i]:
            out.append(None)
            continue
        if _by_power(f):
            v = f.pw[i]
        else:
            v = f.spd[i]
            if v is not None and g and g[i] is not None:
                v *= workout.minetti(g[i])
        out.append(v / h if v else None)
    return out


def _limit(eff: list) -> int | None:
    """Second from which the efficiency stays LIMIT_DROP under that of the 20 min after the
    warm-up (10-min means, for LIMIT_HOLD of the rest), or None when it holds."""
    if len(eff) < LIMIT_MIN_S:
        return None
    base = _median(eff[LIMIT_WARMUP_S : LIMIT_WARMUP_S + LIMIT_BASE_S])
    if not base:
        return None
    roll = workout.rolling_mean(eff, 600)
    low = [r is not None and r < base * (1 - LIMIT_DROP) for r in roll]
    start = LIMIT_WARMUP_S + LIMIT_BASE_S
    for i in range(start, len(eff) - LIMIT_REST_MIN_S, 60):
        if low[i]:
            rest = low[i:]
            if sum(rest) >= LIMIT_HOLD * len(rest):
                return max(start, i - 300)  # the 10-min mean lags: its centre
    return None


def _halves(f: workout.Features, eff: list, clock: _Clock) -> dict | None:
    moving = [i for i in range(f.n) if f.motion[i]]
    if len(moving) < 20 * 60:
        return None
    mid = moving[len(moving) // 2]
    first = [i for i in moving if i < mid and i >= min(moving) + 300]
    second = [i for i in moving if i >= mid]

    def m(sig: list, ix: list) -> float | None:
        return _mean([sig[i] for i in ix])

    return {
        "mid": clock.s(mid),
        "first": clock.span(moving[0], mid), "second": clock.span(mid, moving[-1]),
        "hr": [m(f.hr, first), m(f.hr, second)], "speed": [m(f.spd, first), m(f.spd, second)],
        "power": [m(f.pw, first), m(f.pw, second)] if _by_power(f) else None,
        "eff": [m(eff, first), m(eff, second)],
    }  # fmt: skip


def _fast_start(f: workout.Features, lt: float, clock: _Clock) -> dict | None:
    """Heart rate at the threshold in the first 10 min of a steady session (1 min or more)."""
    hr = f.hr[:600]
    hot = [v is not None and v >= lt * 0.97 for v in hr]
    runs = _runs(hot, 30, 10)
    secs = sum(b - a for a, b in runs)
    if secs < 60:
        return None
    first = next(i for i, v in enumerate(hot) if v)
    return {"at": clock.s(first), "secs": secs, "spans": [clock.span(a, b) for a, b in runs]}


def _climbs(f: workout.Features, lt: float, clock: _Clock) -> dict | None:
    """Climbs (grade 3 % or more) on which the heart rate went over the tempo line."""
    if not f.grade:
        return None
    hard = [
        g is not None and g >= 0.03 and h is not None and h >= lt * workout.RULES["tempo_hr"]
        for g, h in zip(f.grade, f.hr, strict=False)
    ]
    runs = _runs(hard, 30, 20)
    if not runs:
        return None
    secs = sum(b - a for a, b in runs)
    tempo = [h is not None and h >= lt * workout.RULES["tempo_hr"] for h in f.hr]
    return {"spans": [clock.span(a, b) for a, b in runs], "secs": secs, "n": len(runs),
            "share_of_tempo": secs / max(1, sum(tempo))}  # fmt: skip


def _cadence(f: workout.Features, cad: list, clock: _Clock) -> dict | None:
    """Running: cadence and speed of the last 20 min against minutes 10-30."""
    if f.fam != "run" or len(cad) < 50 * 60:
        return None
    n = min(len(cad), f.n)
    a = [i for i in range(600, 1800) if f.motion[i] and cad[i]]
    b = [i for i in range(n - 1200, n) if f.motion[i] and cad[i]]
    if len(a) < 600 or len(b) < 600:
        return None
    return {"early": _mean([cad[i] for i in a]), "late": _mean([cad[i] for i in b]),
            "speed_early": _mean([f.spd[i] for i in a]), "speed_late": _mean([f.spd[i] for i in b]),
            "span": clock.span(n - 1200, n)}  # fmt: skip


def _surges(f: workout.Features, ftp: float | None, clock: _Clock) -> dict | None:
    """Rides with power: 10-s power over 120 % of FTP, apart by 30 s or more."""
    if not f.has_power or not ftp:
        return None
    p10 = workout.rolling_mean(f.pw, 10)
    runs = _runs([v is not None and v >= 1.2 * ftp for v in p10], 5, 30)
    return {"n": len(runs), "spans": [clock.span(a, b) for a, b in runs]} if runs else None


def _stops(f: workout.Features, clock: _Clock) -> dict | None:
    """Stops of 30 s or more after the first minute (no motion or no samples), the heart rate
    in the minute before and after each."""
    still = [not m for m in f.motion]
    runs = [(a, b) for a, b in _runs(still, 30, 3) if a > 60 and b < f.n - 30]
    if not runs:
        return None
    drops = []
    for a, b in runs:
        before, after = _mean(f.hr[max(0, a - 60) : a]), _mean(f.hr[b : b + 20])
        if before and after:
            drops.append(before - after)
    return {"n": len(runs), "secs": sum(b - a for a, b in runs),
            "spans": [clock.span(a, b) for a, b in runs], "hr_drop": _median(drops)}  # fmt: skip


def _tempo_block(f: workout.Features, span: tuple[int, int], clock: _Clock) -> dict | None:
    a, b = span
    if b - a < 10 * 60:
        return None
    sig = f.pw if _by_power(f) else f.spd
    # the spread of 30-s means: single seconds of power swing with every pedal stroke
    smooth = workout.rolling_mean(sig, 30)
    vals = [v for v, m in zip(smooth[a:b], f.motion[a:b], strict=False) if v and m]
    if len(vals) < 300:
        return None
    first5 = _mean([v for v, m in zip(sig[a : a + 300], f.motion[a : a + 300], strict=False)
                    if v and m])  # fmt: skip
    rest = _mean([v for v, m in zip(sig[a + 300 : b], f.motion[a + 300 : b], strict=False)
                  if v and m])  # fmt: skip
    h0 = _mean(f.hr[a + 180 : a + 480])
    h1 = _mean(f.hr[b - 300 : b])
    return {
        "span": clock.span(a, b), "secs": b - a,
        "cv": stx.pstdev(vals) / stx.mean(vals), "by": "power" if _by_power(f) else "speed",
        "start": clock.span(a, a + 300), "start_ratio": first5 / rest if first5 and rest else None,
        "hr_creep": h1 - h0 if h0 and h1 else None,
    }  # fmt: skip


def _intervals(a, f: workout.Features, lt: float, clock: _Clock) -> dict | None:
    """The work bouts the detection found, each with its recovery: length, mean power or
    speed, the heart rate peak and how far it fell before the next bout."""
    detail = json.loads(a["workout_detail"]) if a["workout_detail"] else {}
    bouts = [tuple(b) for b in detail.get("bouts") or []]
    if len(bouts) < 2:
        return None
    sig = f.pw if _by_power(f) else f.spd
    rows = []
    for k, (s, e) in enumerate(bouts):
        nxt = bouts[k + 1][0] if k + 1 < len(bouts) else None
        peak = max([v for v in f.hr[s : e + 15] if v] or [0]) or None
        low = min([v for v in f.hr[e : nxt + 10] if v] or [0]) or None if nxt else None
        rows.append({
            "span": clock.span(s, e), "secs": e - s,
            "work": _mean([v for v in sig[s:e] if v]), "hr_peak": peak,
            "rec": clock.span(e, nxt) if nxt else None, "rec_s": nxt - e if nxt else None,
            "drop": peak - low if peak and low and nxt else None,
        })  # fmt: skip
    works = [r["work"] for r in rows if r["work"]]
    return {
        "bouts": rows, "by": "power" if _by_power(f) else "speed", "lt": lt,
        "cv": stx.pstdev(works) / stx.mean(works) if len(works) >= 3 else None,
        "hrr": a["hrr_drop"],
    }  # fmt: skip


# ---- the plan ----------------------------------------------------------------------------

PLAN_HR_LAG_S = 60  # heart rate lags a step's start: its first minute is left out of a work step
PLAN_CHANNELS = {"hr": "hr", "speed": "speed", "power": "power", "cadence": "cadence"}


def _plan(conn, activity_id: int, ch: dict, clock: _Clock) -> dict | None:
    """A workout run from a plan on the watch: each step with a target range (laps.target),
    against what was done. Work steps: the band with the highest target; recoveries: the
    lower ones. Per step the shares of the time in, over and under the range and the average;
    for a recovery also the lowest value and when it first came under the ceiling."""
    rows = conn.execute(
        """SELECT idx, intensity, start_offset_s, elapsed_s, target, target_low, target_high
           FROM laps WHERE activity_id = ? AND target IS NOT NULL
             AND COALESCE(intensity, '') NOT IN ('warmup', 'cooldown') ORDER BY idx""",
        (activity_id,),
    ).fetchall()
    rows = [r for r in rows if r["start_offset_s"] is not None and (r["elapsed_s"] or 0) >= 20]
    if len(rows) < 2 or len({r["target"] for r in rows}) != 1:
        return None
    by = rows[0]["target"]
    raw = ch.get(PLAN_CHANNELS.get(by, ""))
    if not raw:
        return None
    series = analysis.resample_1hz(ch.get("time") or [], raw)
    if by != "hr":  # as the watch shows them: power and speed over 10 s, not single seconds
        series = workout.rolling_mean(series, 10)
    top = max(r["target_high"] for r in rows)
    out: dict = {"by": by, "work": [], "rec": []}
    for r in rows:
        s0, e0 = int(r["start_offset_s"]), int(r["start_offset_s"] + r["elapsed_s"])
        lo, hi = r["target_low"], r["target_high"]
        work = hi >= top - 1e-6 and r["intensity"] not in ("recovery", "rest")
        skip = PLAN_HR_LAG_S if by == "hr" and work and e0 - s0 >= 2 * PLAN_HR_LAG_S else 0
        vals = [v for v in series[s0 + skip : e0] if v is not None and v > 0]
        if not vals:
            continue
        n = len(vals)
        step = {
            "span": clock.span(s0, e0), "secs": e0 - s0, "lo": round(lo, 2), "hi": round(hi, 2),
            "avg": round(sum(vals) / n, 2),
            "in": round(sum(1 for v in vals if lo <= v <= hi) / n, 2),
            "over": round(sum(1 for v in vals if v > hi) / n, 2),
            "under": round(sum(1 for v in vals if v < lo) / n, 2),
        }  # fmt: skip
        if not work:
            step["low"] = round(min(vals), 2)
            step["reach_s"] = next((i for i, v in enumerate(vals) if v <= hi), None)
        out["work" if work else "rec"].append(step)
    if not out["work"]:
        return None
    first = out["work"][0]["span"][0]  # steps before the first work step warm up
    out["rec"] = [r for r in out["rec"] if r["span"][0] >= first]
    return out


# ---- before ------------------------------------------------------------------------------

BEFORE_DAYS = 28  # the usual (sleep, resting heart rate, stress at those hours): the 28 days before
ILLNESS_DAYS = 14  # an illness that ended this many days before still counts
FLIGHT_DAYS = 2  # a flight in the 2 days before the start


def _morning_recovery(conn, pid: str, day: str) -> dict:
    """Readiness of the morning: the score and the recovery time left (h) at waking."""
    for _, answer in garminweb.records(conn, pid, "readiness", day, day):
        es = [e for e in answer.get("list") or [] if isinstance(e, dict)]
        wake = next((e for e in es if e.get("inputContext") == "AFTER_WAKEUP_RESET"), None)
        e = wake or (min(es, key=lambda e: str(e.get("timestamp") or "")) if es else None)
        if e:
            mins = e.get("recoveryTime")
            return {
                "ready": e.get("score") if isinstance(e.get("score"), (int, float)) else None,
                "level": e.get("level") if isinstance(e.get("level"), str) else None,
                "recovery_h": round(mins / 60, 1) if isinstance(mins, (int, float)) else None,
            }
    return {}


def before(conn: sqlite3.Connection, a) -> dict:
    """What was true going into the session. A night belongs to the day of waking up; hours
    are those of the local day (recovery.hours)."""
    pid = a["person_id"]
    t0 = datetime.fromisoformat(a["start_time_utc"].replace("Z", "")) + timedelta(
        seconds=a["utc_offset_s"] or 0
    )
    day, sec = t0.date().isoformat(), t0.hour * 3600 + t0.minute * 60
    lo = (t0.date() - timedelta(days=BEFORE_DAYS)).isoformat()
    prev = (t0.date() - timedelta(days=1)).isoformat()
    out: dict = {"day": day, "clock": sec}
    # the night that ended this morning, against the usual of the 28 before
    ns = {n["day"]: n for n in nights.nights(conn, pid, lo, day)}
    n = ns.get(day)
    if n and n.get("sleep"):
        keep = ("start", "end", "sleep", "score", "need")
        out["night"] = {k: n.get(k) for k in keep} | {
            "usual": _median([x["sleep"] for d, x in ns.items() if d != day and x.get("sleep")])
        }
    # the morning: HRV against its normal range, resting heart rate against the usual
    rows = {r["day"]: r for r in recovery.days(conn, pid, lo, day)}
    r = rows.get(day)
    if r:
        keep = ("hrv", "hrv_from", "hrv_to", "hrv_low", "resting_hr")
        out["morning"] = {k: r[k] for k in keep} | {
            "rhr_usual": _median([x["resting_hr"] for d, x in rows.items() if d != day])
        }
    out["ready"] = _morning_recovery(conn, pid, day) or None
    # the day so far: Body Battery at waking and just before the start (the hour before:
    # the hour of the start already has the session in it), stress since waking
    wake_h = int(n["end"] // 3600) if n and 0 <= n["end"] < 86400 else None
    start_h = t0.hour
    hrs = recovery.hours(conn, pid, lo, day)
    h = hrs.get(day, {})
    out["wake"] = n["end"] if n and wake_h is not None else None
    bb = h.get("bb")
    if bb:
        at = bb[start_h - 1] if start_h and bb[start_h - 1] is not None else bb[start_h]
        woke = (
            next((v for v in bb[wake_h : wake_h + 2] if v is not None), None)
            if wake_h is not None
            else None
        )
        out["bb"] = {"wake": woke, "start": at}
    if h.get("st") and wake_h is not None and start_h - wake_h >= 2:

        def window(vals):
            v = [x for x in vals[wake_h:start_h] if x is not None and x >= 0]
            return sum(v) / len(v) if v else None

        usual = [window(v["st"]) for d, v in hrs.items() if d != day and v.get("st")]
        now = window(h["st"])
        if now is not None:
            out["stress"] = {
                "avg": round(now),
                "usual": _median([u for u in usual if u is not None]),
            }
    # earlier sessions of the day, ended before this one started
    out["earlier"] = [
        {
            "id": x["id"],
            "type": x["type"],
            "time_s": x["time_s"],
            "load": x["load"],
            "ago_s": max(0, sec - x["end"]),
        }
        for x in recovery.activities(conn, pid, day, day)
        if x["id"] != a["id"] and x["end"] <= sec + 60
    ]
    for e in out["earlier"]:  # team and racket sports read "a football session"
        e["category"] = conn.execute(
            "SELECT category FROM activities WHERE id = ?", (e["id"],)
        ).fetchone()[0]  # fmt: skip
    # the load of the days before: form going into the day, yesterday, days in a row
    loads = analysis.daily_loads(conn, pid)
    if loads:
        ser = {x["date"]: x for x in analysis.fitness_series(loads, until=t0.date())}
        y = ser.get(prev) or {}
        streak, d = 0, t0.date() - timedelta(days=1)
        while ser.get(d.isoformat(), {}).get("load"):
            streak += 1
            d -= timedelta(days=1)
        out["form"] = {"tsb": (ser.get(day) or {}).get("tsb"), "ctl": y.get("ctl"),
                       "yesterday": y.get("load"), "streak": streak}  # fmt: skip
    ill = conn.execute(
        """SELECT date, end_date, title FROM health_entries
           WHERE person_id = ? AND type = 'illness' AND planned = 0 AND date <= ?
             AND COALESCE(end_date, date) >= date(?, ?) ORDER BY date DESC LIMIT 1""",
        (pid, day, day, f"-{ILLNESS_DAYS} day"),
    ).fetchone()
    out["illness"] = dict(ill) if ill else None
    km = conn.execute(
        """SELECT SUM(distance_m) FROM travel_segments WHERE person_id = ? AND mode = 'flight'
             AND day >= date(?, ?) AND start_utc < ?""",
        (pid, day, f"-{FLIGHT_DAYS} day", a["start_time_utc"]),
    ).fetchone()[0]
    out["flight_km"] = round(km / 1000) if km else None
    return out


# ---- after -------------------------------------------------------------------------------

AFTER_SIMILAR_DAYS = 365  # the usual effect, load and morning-after HRV: same sport and type


def _num(*vals):
    return next((v for v in vals if isinstance(v, (int, float))), None)


def _garmin_metrics(conn, ids: list[int]) -> dict[int, dict]:
    """Training effect, Garmin's load, the Body Battery change, recovery time and VO2 max of
    activities: Garmin Connect's summary where matched, else the FIT file's own."""
    if not ids:
        return {}
    marks = ",".join("?" * len(ids))
    rows = conn.execute(
        f"""SELECT a.id, a.fit_metrics, g.summary FROM activities a
            LEFT JOIN garmin_activities g ON g.trailbook_id = a.id WHERE a.id IN ({marks})""",
        ids,
    ).fetchall()
    out = {}
    for r in rows:
        fm = json.loads(r["fit_metrics"]) if r["fit_metrics"] else {}
        g = json.loads(r["summary"]) if r["summary"] else {}
        rec, label = _num(fm.get("recovery_min")), g.get("trainingEffectLabel")
        out[r["id"]] = {
            "te": _round(_num(g.get("aerobicTrainingEffect"), fm.get("te_aerobic"))),
            "an": _round(_num(g.get("anaerobicTrainingEffect"), fm.get("te_anaerobic"))),
            "label": label if isinstance(label, str) else None,
            "gload": _round(_num(g.get("activityTrainingLoad"), fm.get("load")), 0),
            "bb": _num(g.get("differenceBodyBattery")),
            "rec_h": round(rec / 60) if rec else None,
            "vo2": _num(fm.get("vo2max")),
        }
    return out


def _round(v, d=1):
    return None if v is None else round(v, d)


def _local_day(start_utc: str, offset_s) -> date:
    return (
        datetime.fromisoformat(start_utc.replace("Z", "")) + timedelta(seconds=offset_s or 0)
    ).date()


def after(conn: sqlite3.Connection, a, kind: str | None) -> dict:
    """What the session did and what followed it, against the usual after the same sport and
    type. A night belongs to the day of waking up: the night after is the next day's."""
    pid = a["person_id"]
    t0 = datetime.fromisoformat(a["start_time_utc"].replace("Z", "")) + timedelta(
        seconds=a["utc_offset_s"] or 0
    )
    day = t0.date()
    d0, d1, d2 = ((day + timedelta(days=k)).isoformat() for k in (0, 1, 2))
    end = t0.hour * 3600 + t0.minute * 60 + (a["elapsed_s"] or a["time_s"] or 0)
    out: dict = {"day": d0, "end": round(end), **_garmin_metrics(conn, [a["id"]]).get(a["id"], {})}
    sim = conn.execute(
        """SELECT id, start_time_utc, utc_offset_s FROM activities
           WHERE person_id = ? AND category IS ? AND COALESCE(workout_override, workout) IS ?
             AND id != ? AND start_time_utc < ? AND start_time_utc >= ?""",
        (pid, a["category"], kind, a["id"], a["start_time_utc"],
         (day - timedelta(days=AFTER_SIMILAR_DAYS)).isoformat()),
    ).fetchall()  # fmt: skip
    ms = list(_garmin_metrics(conn, [r["id"] for r in sim]).values())
    out["usual"] = {
        k: _round(_median([m[k] for m in ms if m[k] is not None]))
        for k in ("te", "an", "gload", "bb")
    } | {"n": len(sim)}
    prev = conn.execute(
        """SELECT fit_metrics FROM activities WHERE person_id = ? AND category IS ?
             AND start_time_utc < ? AND fit_metrics LIKE '%vo2max%'
           ORDER BY start_time_utc DESC LIMIT 1""",
        (pid, a["category"], a["start_time_utc"]),
    ).fetchone()
    out["vo2_prev"] = json.loads(prev[0]).get("vo2max") if prev else None
    # the rest of the day and the next sessions (a week ahead)
    acts = [
        x
        for x in recovery.activities(conn, pid, d0, (day + timedelta(days=7)).isoformat())
        if x["id"] != a["id"] and (x["day"] > d0 or x["start"] >= end - 60)
    ][:4]
    more = {}
    if acts:
        marks = ",".join("?" * len(acts))
        more = {
            r[0]: (r[1], r[2])
            for r in conn.execute(
                f"""SELECT id, category, COALESCE(workout_override, workout) FROM activities
                    WHERE id IN ({marks})""",
                [x["id"] for x in acts],
            )
        }
    out["later"] = [
        {"id": x["id"], "day": x["day"], "start": x["start"], "type": x["type"],
         "category": more.get(x["id"], (None, None))[0], "kind": more.get(x["id"], (None, None))[1],
         "load": x["load"], "time_s": x["time_s"]}
        for x in acts
    ]  # fmt: skip
    # the night after and the mornings: this one (before), the next, the one after
    lo = (day - timedelta(days=BEFORE_DAYS)).isoformat()
    ns = {n["day"]: n for n in nights.nights(conn, pid, lo, d1)}
    n1 = ns.get(d1)
    if n1 and n1.get("sleep"):
        out["night"] = {k: n1.get(k) for k in ("start", "sleep", "score")} | {
            "usual": _median([x["sleep"] for d, x in ns.items() if d < d0 and x.get("sleep")])
        }
    rows = {r["day"]: r for r in recovery.days(conn, pid, lo, d2)}

    def morning(d):
        r = rows.get(d)
        keep = ("hrv", "hrv_from", "hrv_to", "hrv_low", "resting_hr")
        return {k: r[k] for k in keep} if r else None

    out["m0"], out["m1"], out["m2"] = morning(d0), morning(d1), morning(d2)
    out["rhr_usual"] = _median(
        [r["resting_hr"] for d, r in rows.items() if d < d0 and r["resting_hr"]]
    )
    # the evening: stress from the end to bed, Body Battery going to bed
    bed_h = 23
    if n1 and n1.get("start") is not None and n1["start"] < 0:
        bed_h = max(0, int((n1["start"] + 86400) // 3600))
    h = recovery.hours(conn, pid, d0, d0).get(d0, {})
    end_h = int(end // 3600) + 1
    if h.get("st") and bed_h > end_h:
        v = [x for x in h["st"][end_h:bed_h] if x is not None and x >= 0]
        out["stress_after"] = round(sum(v) / len(v)) if v else None
    if h.get("bb") and bed_h > end_h:
        last = next((x for x in reversed(h["bb"][end_h:bed_h]) if x is not None), None)
        out["bb_bed"] = _round(last, 0)
    out["bed"] = n1["start"] if n1 else None
    # the cost: the HRV change to the next morning, against the same after similar sessions
    first = (day - timedelta(days=AFTER_SIMILAR_DAYS + 1)).isoformat()
    hrv = {r["day"]: r["hrv"] for r in recovery.days(conn, pid, first, d0) if r["hrv"]}
    deltas = []
    for r in sim:
        sd = _local_day(r["start_time_utc"], r["utc_offset_s"])
        h0, h1 = hrv.get(sd.isoformat()), hrv.get((sd + timedelta(days=1)).isoformat())
        if h0 and h1:
            deltas.append(h1 - h0)
    out["hrv_cost"] = {"usual": _round(_median(deltas)), "n": len(deltas)} if deltas else None
    loads = analysis.daily_loads(conn, pid)
    if loads:
        ser = {x["date"]: x for x in analysis.fitness_series(loads, until=day + timedelta(days=1))}
        out["form"] = {
            "before": (ser.get(d0) or {}).get("tsb"),
            "after": (ser.get(d1) or {}).get("tsb"),
        }
    # the night after is not in yet: from the next day on, until it is fetched
    out["pending"] = "night" not in out and d1 >= datetime.now().date().isoformat()
    return out


# ---- the whole ---------------------------------------------------------------------------


def facts(conn: sqlite3.Connection, activity_id: int) -> dict:
    """What the text under the route needs about this activity (see the module docstring)."""
    a = conn.execute("SELECT * FROM activities WHERE id = ?", (activity_id,)).fetchone()
    if a is None:
        return {}
    kind = a["workout_override"] or a["workout"]
    out: dict = {"kind": kind, "detected": a["workout"], "override": a["workout_override"],
                 "category": a["category"], "type": a["activity_type"]}  # fmt: skip
    fam = workout.family(a["activity_type"])
    out["fam"] = fam
    out["before"] = before(conn, a)
    out["after"] = after(conn, a, kind)
    measured = fam in workout.PROFILES and workout.PROFILES[fam].auto and fam not in ("foot",)
    out["usual"] = _usual(conn, a, kind)
    ch = workout._channels(conn, activity_id)
    f = workout._features_of(conn, a) if measured else workout.features(a["activity_type"], ch)
    clock = _Clock(next((t for t in ch.get("time") or [] if t is not None), 0))
    out["conditions"] = _conditions(a, f, clock)
    if not measured or not f.n:
        return out
    th = analysis.activity_thresholds(conn, a)
    prof = workout.PROFILES[fam]
    lt = (th.lthr or (th.hr_max or 190) * analysis.LTHR_SHARE_OF_MAX) * prof.lthr_share
    h = workout.history(workout._history_rows(conn, a["person_id"], fam))
    out["lt"] = lt
    out["ftp"] = th.ftp
    out["why"] = _why(a, f, lt, h, clock)
    has_hr = any(v for v in f.hr)
    eff = _efficiency(f) if has_hr else []
    out["halves"] = _halves(f, eff, clock) if has_hr else None
    out["plan"] = _plan(conn, activity_id, ch, clock)
    if fam == "game":  # stops and pace mean nothing in a match: the halves' heart rate only
        out["game"] = _game(f, th)
        return out
    out["stops"] = _stops(f, clock)
    cad_raw = ch.get("cadence")
    if cad_raw is None:
        row = conn.execute(
            "SELECT encoding, data FROM streams WHERE activity_id = ? AND channel = 'cadence'",
            (activity_id,),
        ).fetchone()
        cad_raw = streams.decode(row["encoding"], row["data"]) if row else None
    if cad_raw:
        out["cadence"] = _cadence(f, analysis.resample_1hz(ch.get("time") or [], cad_raw), clock)
    if kind == "intervals":
        out["intervals"] = _intervals(a, f, lt, clock)
        return out
    if has_hr:
        out["fast_start"] = _fast_start(f, lt, clock) if kind in ("easy", "long") else None
        out["climbs"] = _climbs(f, lt, clock) if kind in ("easy", "long", "commute") else None
        if (a["time_s"] or 0) >= LIMIT_MIN_S and kind in ("easy", "long", "tempo", "hills"):
            lim = _limit(eff)
            out["limit"] = {"at": clock.s(lim) if lim is not None else None,
                            "span": clock.span(lim, f.n) if lim is not None else None,
                            "prev": _limit_prev(conn, a, fam)}  # fmt: skip
        blk = out["why"].get("block")
        if kind in ("tempo", "race") and blk:
            out["block"] = _tempo_block(f, (blk[0] + clock.t0, blk[1] + clock.t0), clock)
    if fam == "ride" and kind != "race":
        out["surges"] = _surges(f, th.ftp, clock)
    return out


def _limit_prev(conn: sqlite3.Connection, a, fam: str) -> list:
    """The durability limit of the person's last LIMIT_PREV_N Easy and Long sessions of the
    sport of an hour or more: [{day, time_s, at}] (at None: it held)."""
    types = workout.PROFILES[fam].types
    since = datetime.fromisoformat(a["start_time_utc"][:10]) - timedelta(days=LIMIT_PREV_DAYS)
    rows = conn.execute(
        f"""SELECT * FROM activities
            WHERE person_id = ? AND id != ? AND start_time_utc < ? AND start_time_utc >= ?
              AND activity_type IN ({",".join("?" * len(types))}) AND time_s >= ?
              AND COALESCE(workout_override, workout) IN ('easy', 'long')
            ORDER BY start_time_utc DESC LIMIT ?""",
        (a["person_id"], a["id"], a["start_time_utc"], since.date().isoformat(), *types,
         LIMIT_MIN_S, LIMIT_PREV_N),
    ).fetchall()  # fmt: skip
    out = []
    for r in rows:
        f = workout._features_of(conn, r)
        if not any(v for v in f.hr):
            continue
        t0 = next((i for i, h in enumerate(f.hr) if h is not None), 0)
        lim = _limit(_efficiency(f))
        out.append({"day": r["start_time_utc"][:10], "time_s": r["time_s"],
                    "at": lim - t0 if lim is not None else None})  # fmt: skip
    return out
