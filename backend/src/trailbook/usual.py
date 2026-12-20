"""What is ordinary for a person: how much a reading swings from day to day and which training
load is a light, a hard or a very hard day for them. The limits of the texts (session.py,
recovery.hrv_facts) come from here, computed the same way for everyone; nothing is set from the
data of one person. Pure Python. docs/MANUAL.md › What is ordinary for you.

Convention for a reading: outside one standard deviation of the person's own days it is
raised, outside two it is clearly so (about 1 day in 6 and 1 in 40 by chance, one side)."""

from __future__ import annotations

import math
import statistics

SWING_MIN = 14  # days needed before anything is said about a person's ordinary swing
RHR_LEAST = 2  # bpm: readings are whole numbers, so 1 bpm is no finding
SLEEP_LEAST_S = 40 * 60  # a smaller difference of sleep is not told
SLEEP_SHORT_S = 6 * 3600  # under 6 h a night is short for anyone who usually sleeps longer
STRESS_LEAST = 5  # points of the 0-100 scale

# The training load: 100 is an hour at the threshold for everyone (TSS, hrTSS). What it asks of
# a person depends on what they are used to, their fitness (CTL, the daily load over six weeks):
# (times the fitness, at least)
LOAD_EASY = (0.5, 20)
LOAD_HARD = (1.5, 40)
LOAD_HEAVY = (2.5, 80)
TIRED, TIRED_LEAST = -0.3, -10  # form this far under zero against the fitness
FRESH, FRESH_LEAST = 0.25, 5
CTL_DAYS = 42


def spread(values: list) -> float | None:
    """A robust standard deviation (median absolute deviation x 1,4826: a few odd days do not
    widen it); None with too few values."""
    xs = [v for v in values if v is not None]
    if len(xs) < SWING_MIN:
        return None
    mid = statistics.median(xs)
    return 1.4826 * statistics.median([abs(x - mid) for x in xs])


def rhr_limits(values: list) -> dict | None:
    """Resting heart rate, bpm over the usual: `up` raised, `clear` clearly raised."""
    sd = spread(values)
    if sd is None:
        return None
    up = max(RHR_LEAST, math.ceil(sd))
    return {"up": up, "clear": max(up + 1, math.ceil(2 * sd))}


def sleep_limits(usual: float | None, values: list) -> dict:
    """Seconds of sleep under which a night is short and over which it is long."""
    if usual is None:
        return {"short": SLEEP_SHORT_S, "long": None}
    step = max(SLEEP_LEAST_S, spread(values) or 0)
    short = usual - step
    if usual >= SLEEP_SHORT_S + SLEEP_LEAST_S:
        short = max(short, SLEEP_SHORT_S)
    return {"short": round(short), "long": round(usual + step)}


def stress_step(values: list) -> float | None:
    """Points a day's stress must differ from the usual to be told."""
    sd = spread(values)
    return None if sd is None else max(STRESS_LEAST, sd)


def step(values: dict) -> float | None:
    """The ordinary change of a reading from one day to the next ({day number: value}), around
    no change at all."""
    changes = [abs(v - values[d - 1]) for d, v in values.items() if d - 1 in values]
    return 1.4826 * statistics.median(changes) if len(changes) >= SWING_MIN else None


def fitness_before(series: list[dict]) -> dict[str, float]:
    """{day: the fitness going into it} of analysis.fitness_series. The average starts from
    zero, so in the first weeks it is divided by the part it has seen; else everything would
    look hard to a new user."""
    out, last = {}, None
    for i, d in enumerate(series):
        if last is not None:
            out[d["date"]] = last / (1 - math.exp(-i / CTL_DAYS))
        last = d["ctl"]
    return out


def load_limits(fitness: float | None) -> dict:
    """The load up to which a day is easy for this person, from which it is hard and heavy."""
    f = fitness or 0
    return {k: round(max(times * f, least), 1)
            for k, (times, least) in
            (("easy", LOAD_EASY), ("hard", LOAD_HARD), ("heavy", LOAD_HEAVY))}  # fmt: skip


def load_level(load: float, fitness: float | None) -> str:
    """easy / mid / hard / heavy."""
    lim = load_limits(fitness)
    if load >= lim["heavy"]:
        return "heavy"
    return "hard" if load >= lim["hard"] else "easy" if load < lim["easy"] else "mid"


def form_limits(fitness: float | None, days: int) -> dict:
    """Form (TSB) at or under which a person is tired, at or over which fresh; None until the
    loads cover CTL_DAYS, as form starts from zero and first falls for everyone."""
    if days < CTL_DAYS:
        return {"tired": None, "fresh": None}
    f = fitness or 0
    return {"tired": round(min(TIRED * f, TIRED_LEAST), 1),
            "fresh": round(max(FRESH * f, FRESH_LEAST), 1)}  # fmt: skip
