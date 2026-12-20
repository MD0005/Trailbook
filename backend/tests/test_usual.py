"""What is ordinary for a person (usual.py): the same rule for everyone, scaled to each."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from trailbook import analysis, usual


def test_spread_needs_days_and_ignores_odd_ones():
    assert usual.spread([50] * 13) is None
    calm = [50, 51, 52, 53, 54] * 4
    assert usual.spread([*calm, None]) == pytest.approx(1.4826)
    assert usual.spread([*calm, 90]) == pytest.approx(1.4826)


def test_resting_heart_rate_is_raised_against_the_own_swing():
    assert usual.rhr_limits([50] * 10) is None  # too few days: nothing is said
    assert usual.rhr_limits([50] * 20) == {"up": 2, "clear": 3}
    wide = usual.rhr_limits([50, 54, 58, 62, 66] * 4)
    assert wide["up"] == 6 and wide["clear"] == 12


def test_the_same_load_is_hard_for_one_and_easy_for_another():
    assert usual.load_level(60, 15) == "hard"
    assert usual.load_level(60, 50) == "mid"
    assert usual.load_level(60, 130) == "easy"
    assert usual.load_level(130, 50) == "heavy" and usual.load_level(130, 100) == "mid"
    assert usual.load_level(30, 0) == "mid"  # never hard under 40, whatever the fitness


def test_fitness_of_a_new_user_does_not_start_from_zero():
    day = date(2026, 1, 1)
    loads = {(day + timedelta(days=k)).isoformat(): 60.0 for k in range(60)}
    series = analysis.fitness_series(loads, until=day + timedelta(days=60))
    fit = usual.fitness_before(series)
    assert "2026-01-01" not in fit
    assert fit["2026-01-04"] == pytest.approx(60, abs=2)
    assert fit["2026-03-01"] == pytest.approx(60, abs=2)
    assert usual.form_limits(60, 20) == {"tired": None, "fresh": None}
    assert usual.form_limits(60, 90) == {"tired": -18, "fresh": 15}
    assert usual.form_limits(10, 90) == {"tired": -10, "fresh": 5}


def test_sleep_and_night_to_night_steps():
    assert usual.sleep_limits(None, []) == {"short": 21600, "long": None}
    night = 8 * 3600
    assert usual.sleep_limits(night, [night] * 20)["short"] == night - 2400
    short = int(5.5 * 3600)  # a short sleeper is not told every day that the night was short
    assert usual.sleep_limits(short, [short] * 20)["short"] == short - 2400
    assert usual.step({d: 40 + 4 * (d % 2) for d in range(20)}) == pytest.approx(5.93, abs=0.01)
    assert usual.step({1: 40, 3: 44}) is None
