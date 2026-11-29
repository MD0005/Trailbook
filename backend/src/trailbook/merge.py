"""Putting a new answer of an outside service over what is stored, without ever losing data.

The same record is asked for again and again (today is still counting, a watch syncs late, an
old day loses its detail at the source), and the later answer is not always the better one.
"""

from __future__ import annotations

# Garmin writes these where it has no measurement (stress and the like).
_NOT_MEASURED = (-1, -2)


def _empty(v) -> bool:
    if isinstance(v, bool):
        return False
    return v is None or v in ("", [], {}) or v in _NOT_MEASURED


def measured(v) -> int:
    """How much a value holds: its non-empty values; a point of a series ([time, value, …])
    counts only with a value."""
    if isinstance(v, dict):
        return sum(measured(x) for x in v.values())
    if isinstance(v, list):
        return sum(
            (0 if len(x) < 2 or _empty(x[1]) else 1) if isinstance(x, list) else measured(x)
            for x in v
        )
    return 0 if _empty(v) else 1


def _over(base, top):
    """`top` laid over `base`: where `top` is empty `base` stays, and of two series the one with
    more measurements stays whole."""
    if _empty(top):
        return base
    if isinstance(base, dict) and isinstance(top, dict):
        return {k: _over(base.get(k), top.get(k)) for k in {**base, **top}}
    if isinstance(base, list) and isinstance(top, list):
        return top if measured(top) >= measured(base) else base
    return top


def keep_best(old, new):
    """The record to store when `new` arrives and `old` is stored. An answer holding at least as
    much wins where both have a value; a poorer one only fills what the stored record lacks.
    Never loses a value or shortens a series."""
    if old is None:
        return new
    if measured(new) < measured(old):
        return _over(new, old)
    return _over(old, new)
