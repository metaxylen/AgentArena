"""Scoring and Elo, PLAN.md section 10 (T-402). Table-driven; the services are pure functions."""

import pytest

from src.agents.types import Verdict
from src.api.services.scoring import (
    DEMO_ELO_K,
    ELO_K,
    ELO_START,
    TIE_MARGIN,
    apply_vote,
    elo_table,
    elo_update,
    final_scores,
    pick_winner,
    score_scripted_runs,
)


def part(label, duration_ms=1000, cost_usd=0.01, status="done", answer="42"):
    return {
        "label": label,
        "status": status,
        "final_answer": answer,
        "duration_ms": duration_ms,
        "cost_usd": cost_usd,
    }


def ok(label, passed=True, judge=8.0):
    return Verdict(label=label, check_passed=passed, judge_score=judge, reason="r")


def by_label(scored):
    return {s["label"]: s for s in scored}


# --- final_scores ------------------------------------------------------------------------
# Each case: participants, verdicts, expected {label: (correctness, speed, cost, final)}.
CASES = {
    # A is fastest and cheapest of the correct ones: 70 + 15 + 15. B takes 2x the time and
    # 4x the cost: 70 + 15 * 1/2 + 15 * 1/4 = 81.25.
    "all correct": (
        [part("A", 1000, 0.01), part("B", 2000, 0.04)],
        [ok("A"), ok("B")],
        {"A": (1, 1, 1, 100), "B": (1, 0.5, 0.25, 81.25)},
    ),
    # Nobody is correct: speed and cost give nothing, so a fast wrong answer cannot win.
    "all wrong": (
        [part("A", 500, 0.001), part("B", 2000, 0.04)],
        [ok("A", False), ok("B", False)],
        {"A": (0, 0, 0, 0), "B": (0, 0, 0, 0)},
    ),
    # Only B is correct, so B alone sets the fastest and cheapest reference.
    "one correct": (
        [part("A", 100, 0.001), part("B", 3000, 0.05)],
        [ok("A", False), ok("B", True)],
        {"A": (0, 0, 0, 0), "B": (1, 1, 1, 100)},
    ),
    # Free models (cost 0 everywhere): every correct agent gets full cost points.
    "cost all zero": (
        [part("A", 1000, 0.0), part("B", 4000, 0.0)],
        [ok("A"), ok("B")],
        {"A": (1, 1, 1, 100), "B": (1, 0.25, 1, 88.75)},
    ),
    # An errored participant has no answer: correctness 0 whatever the verdict says.
    "error participant": (
        [part("A", 1000, 0.01), part("B", 10, 0.0, status="error", answer=None)],
        [ok("A"), ok("B", None, None)],
        {"A": (1, 1, 1, 100), "B": (0, 0, 0, 0)},
    ),
    # Status limit without an answer counts like an error.
    "limit without answer": (
        [part("A", 1000, 0.01), part("B", 90_000, 0.02, status="limit", answer=None)],
        [ok("A"), ok("B", False, None)],
        {"A": (1, 1, 1, 100), "B": (0, 0, 0, 0)},
    ),
    # judge_only (check_passed is None): correctness = judge_score / 10. B is slower but
    # still counts as correct, so A's time is the reference: 70 * 0.6 + 15 * 0.5 + 15 = 64.5.
    "judge only": (
        [part("A", 1000, 0.01), part("B", 2000, 0.01)],
        [ok("A", None, 9.0), ok("B", None, 6.0)],
        {"A": (0.9, 1, 1, 93), "B": (0.6, 0.5, 1, 64.5)},
    ),
    # A judge_only agent scored 0 by the judge is not "correct" and gets no bonus.
    "judge only zero": (
        [part("A", 1000, 0.01), part("B", 100, 0.001)],
        [ok("A", None, 10.0), ok("B", None, 0.0)],
        {"A": (1, 1, 1, 100), "B": (0, 0, 0, 0)},
    ),
}


@pytest.mark.parametrize("participants, verdicts, expected", CASES.values(), ids=CASES.keys())
def test_final_scores(participants, verdicts, expected):
    scored = by_label(final_scores(participants, verdicts))
    assert set(scored) == set(expected)
    for label, (correctness, speed, cost, final) in expected.items():
        s = scored[label]
        assert s["correctness"] == pytest.approx(correctness)
        assert s["speed_points"] == pytest.approx(speed)
        assert s["cost_points"] == pytest.approx(cost)
        assert s["final_score"] == pytest.approx(final)


def test_final_scores_copies_the_verdict_into_the_score_dict():
    scored = final_scores([part("A")], [Verdict("A", True, 7.5, "matches 42")])
    assert scored == [
        {
            "label": "A",
            "check_passed": True,
            "judge_score": 7.5,
            "judge_reason": "matches 42",
            "correctness": 1.0,
            "speed_points": 1.0,
            "cost_points": 1.0,
            "final_score": 100.0,
        }
    ]


def test_final_scores_keeps_participant_order_and_needs_a_verdict_per_label():
    scored = final_scores([part("B"), part("A")], [ok("A"), ok("B")])
    assert [s["label"] for s in scored] == ["B", "A"]
    with pytest.raises(ValueError, match="no verdict for participant C"):
        final_scores([part("C")], [ok("A")])


def test_check_passed_beats_the_judge_score_for_checked_tasks():
    # A checked task: a judge score of 10 does not rescue a failed check.
    scored = by_label(final_scores([part("A"), part("B")], [ok("A", False, 10.0), ok("B")]))
    assert scored["A"]["correctness"] == 0
    assert scored["B"]["correctness"] == 1


def test_zero_duration_does_not_divide_by_zero():
    scored = by_label(final_scores([part("A", 0), part("B", 1000)], [ok("A"), ok("B")]))
    assert scored["A"]["speed_points"] == 1
    assert scored["B"]["speed_points"] == 0


# --- pick_winner -------------------------------------------------------------------------
WINNER_CASES = {
    "clear winner": ([100, 81.25], "A"),
    "tie within 0.5": ([80.0, 79.6], None),
    "exactly 0.5 apart is a tie": ([80.0, 79.5], None),
    "just over 0.5 apart": ([80.0, 79.4], "A"),
    "winner not first": ([10.0, 90.0, 50.0], "B"),
    "all zero": ([0.0, 0.0], None),
    "single participant": ([55.0], "A"),
    "nobody": ([], None),
}


@pytest.mark.parametrize("finals, winner", WINNER_CASES.values(), ids=WINNER_CASES.keys())
def test_pick_winner(finals, winner):
    scored = [{"label": "ABCD"[i], "final_score": f} for i, f in enumerate(finals)]
    assert pick_winner(scored) == winner


def test_tie_margin_is_half_a_point():
    assert TIE_MARGIN == 0.5


# --- elo_table ---------------------------------------------------------------------------
def battle(finished_at, *pairs, status="finished", category="math"):
    return {
        "status": status,
        "finished_at": finished_at,
        "category": category,
        "participants": [
            {"agent_id": agent_id, "score": {"final_score": final}} for agent_id, final in pairs
        ],
    }


def test_elo_example_worked_by_hand():
    # Start 1000 each, K = 32.
    # Battle 1 (earlier): agent 1 beats agent 2.
    #   expected_1 = 1 / (1 + 10 ** ((1000 - 1000) / 400)) = 0.5
    #   delta = 32 * (1 - 0.5) = 16  ->  agent 1 = 1016, agent 2 = 984
    # Battle 2 (later): agent 2 beats agent 1.
    #   expected_2 = 1 / (1 + 10 ** ((1016 - 984) / 400)) = 1 / (1 + 10 ** 0.08)
    #              = 1 / (1 + 1.202264) = 0.454079
    #   delta = 32 * (1 - 0.454079) = 17.469  ->  agent 2 = 1001.469, agent 1 = 998.531
    # The battles are passed in the wrong order on purpose: elo_table sorts by finished_at.
    battles = [
        battle("2026-12-06T11:00:00Z", (1, 20.0), (2, 90.0)),
        battle("2026-12-06T10:00:00Z", (1, 100.0), (2, 0.0)),
    ]
    table = elo_table(battles)
    assert table[1] == pytest.approx(998.531, abs=1e-3)
    assert table[2] == pytest.approx(1001.469, abs=1e-3)
    assert sum(table.values()) == pytest.approx(2 * ELO_START)


def test_elo_tie_within_half_a_point_moves_nothing_between_equals():
    # Both start at 1000, a draw scores 0.5 for each: delta = 32 * (0.5 - 0.5) = 0.
    table = elo_table([battle("2026-12-06T10:00:00Z", (1, 80.0), (2, 79.6))])
    assert table == {1: 1000.0, 2: 1000.0}


def test_elo_splits_a_battle_into_every_pair():
    # Three agents, scores 90 > 50 > 10: pairs (1,2), (1,3), (2,3) in label order.
    # (1,2): 1 -> 1016, 2 -> 984
    # (1,3): expected_1 = 1 / (1 + 10 ** ((1000 - 1016) / 400)) = 0.523012
    #        delta = 32 * (1 - 0.523012) = 15.264  ->  1 = 1031.264, 3 = 984.736
    # (2,3): expected_2 = 1 / (1 + 10 ** ((984.736 - 984) / 400)) = 0.498941
    #        delta = 32 * (1 - 0.498941) = 16.034  ->  2 = 1000.034, 3 = 968.702
    table = elo_table([battle("2026-12-06T10:00:00Z", (1, 90.0), (2, 50.0), (3, 10.0))])
    assert table[1] == pytest.approx(1031.264, abs=1e-3)
    assert table[2] == pytest.approx(1000.034, abs=1e-3)
    assert table[3] == pytest.approx(968.702, abs=1e-3)
    assert sum(table.values()) == pytest.approx(3 * ELO_START)


def test_elo_skips_unfinished_battles_and_unscored_participants():
    battles = [
        battle("2026-12-06T10:00:00Z", (1, 100.0), (2, 0.0), status="failed"),
        battle(None, (1, 100.0), (2, 0.0), status="running"),
        {
            "status": "finished",
            "finished_at": "2026-12-06T12:00:00Z",
            "participants": [
                {"agent_id": 1, "score": None},
                {"agent_id": 3, "score": {"final_score": 50.0}},
            ],
        },
    ]
    assert elo_table(battles) == {}


def test_elo_with_no_battles_is_empty_and_uses_standard_constants():
    assert elo_table([]) == {}
    assert (ELO_START, ELO_K) == (1000, 32)


# --- the demo's scripted battles (T-402 part two) ----------------------------------------


def run(label, outcome="right", ms=1000, cost=0.01, jitter=0):
    return {
        "label": label,
        "outcome": outcome,
        "duration_ms": ms,
        "cost_usd": cost,
        "jitter": jitter,
    }


CHECKED = {"check_type": "exact"}
JUDGE_ONLY = {"check_type": "judge_only"}

# (task, runs, {label: final_score}, winner)
SCRIPTED = {
    # B is half as fast and twice as expensive: 70 + 7.5 + 7.5
    "all correct": (
        CHECKED,
        [run("A"), run("B", ms=2000, cost=0.02)],
        {"A": 100.0, "B": 85.0},
        "A",
    ),
    "all wrong": (CHECKED, [run("A", "wrong"), run("B", "wrong")], {"A": 0.0, "B": 0.0}, None),
    # a fast cheap wrong answer gets nothing; the slow right one is the fastest right one
    "one correct": (
        CHECKED,
        [run("A", ms=2000, cost=0.05), run("B", "wrong", ms=500, cost=0.001)],
        {"A": 100.0, "B": 0.0},
        "A",
    ),
    # every cost is 0: both get full cost points
    "all costs zero": (
        CHECKED,
        [run("A", cost=0.0), run("B", ms=2000, cost=0.0)],
        {"A": 100.0, "B": 92.5},
        "A",
    ),
    # 1000 / 1005 * 15 = 14.93: 99.9 against 100.0 is within 0.5, so nobody wins
    "tie within 0.5": (CHECKED, [run("A"), run("B", ms=1005)], {"A": 100.0, "B": 99.9}, None),
    "error participant": (CHECKED, [run("A", "error"), run("B")], {"A": 0.0, "B": 100.0}, "B"),
    # T-418: a run stopped at the step limit has no answer, so it scores like an error
    "limit participant": (CHECKED, [run("A", "limit"), run("B")], {"A": 0.0, "B": 100.0}, "B"),
    "limit on judge_only": (
        JUDGE_ONLY,
        [run("A", "limit", jitter=2), run("B", "wrong", jitter=0)],
        {"A": 0.0, "B": 14.0},
        "B",
    ),
    # judge_only: correctness = judge_score / 10, but speed and cost only for right answers
    "judge_only": (
        JUDGE_ONLY,
        [run("A", jitter=2), run("B", "wrong", ms=500, cost=0.001, jitter=1)],
        {"A": 100.0, "B": 21.0},
        "A",
    ),
}


@pytest.mark.parametrize("task, runs, finals, winner", SCRIPTED.values(), ids=SCRIPTED.keys())
def test_score_scripted_runs(task, runs, finals, winner):
    verdicts, got_winner = score_scripted_runs(task, runs)
    assert {v["label"]: v["final_score"] for v in verdicts} == finals
    assert got_winner == winner


def test_scripted_verdicts_carry_check_judge_score_and_reason():
    runs = [run("A", jitter=1), run("B", "wrong", jitter=2), run("C", "error")]
    runs[0]["reason"] = "Matches the expected answer."
    verdicts, _ = score_scripted_runs(CHECKED, runs)
    assert [v["check_passed"] for v in verdicts] == [True, False, False]
    assert [v["judge_score"] for v in verdicts] == [9, 4, 0]  # 8 + jitter, 2 + jitter, 0
    assert verdicts[0]["reason"] == "Matches the expected answer."
    judged, _ = score_scripted_runs(JUDGE_ONLY, runs)
    assert all(v["check_passed"] is None for v in judged)
    assert judged[2]["final_score"] == 0.0  # an error scores 0 even on a judge_only task


# --- one Elo step and one human vote ------------------------------------------------------


def test_elo_update_worked_by_hand():
    # two equal ratings: expected score 0.5 each, A wins, delta = 16 * (1 - 0.5) = 8
    assert elo_update(1000, 1000, 1.0) == (1008.0, 992.0)
    assert elo_update(1000, 1000, 0.0) == (992.0, 1008.0)
    assert elo_update(1000, 1000, 0.5) == (1000.0, 1000.0)
    assert DEMO_ELO_K == 16
    assert elo_update(1000, 1000, 1.0, k=ELO_K) == (1016.0, 984.0)


def test_elo_update_gives_less_for_beating_a_weaker_agent():
    stronger, weaker = elo_update(1200, 1000, 1.0)
    assert 1200 < stronger < 1204  # expected 0.76: 16 * 0.24 = 3.84
    assert stronger - 1200 == pytest.approx(1000 - weaker)


def board(*slugs):
    zero = {"battles": 0, "wins": 0, "losses": 0, "ties": 0, "votes_cast": 0, "votes_won": 0}
    return {slug: {"elo": 1000.0, **zero} for slug in slugs}


def parts(*slugs):
    return [{"id": 11 + i, "agent": {"slug": slug}} for i, slug in enumerate(slugs)]


def test_apply_vote_counts_the_pick_and_skips_pairs_without_it():
    rows = board("x", "y", "z")
    apply_vote(rows, parts("x", "y", "z"), 11)  # x is the pick
    assert [rows[s]["wins"] for s in "xyz"] == [1, 0, 0]
    assert [rows[s]["losses"] for s in "xyz"] == [0, 1, 1]
    assert all(rows[s]["battles"] == rows[s]["votes_cast"] == 1 for s in "xyz")
    assert [rows[s]["votes_won"] for s in "xyz"] == [1, 0, 0]
    # x beats y (1000 vs 1000: +8), then x at 1008 beats z: 16 * (1 - 0.5115) = +7.82
    assert rows["y"]["elo"] == 992.0
    assert rows["z"]["elo"] == pytest.approx(992.184, abs=1e-3)
    assert rows["x"]["elo"] == pytest.approx(1015.816, abs=1e-3)
    # y and z: neither was picked, so that pair says nothing and moves nothing between them


def test_apply_vote_tie_counts_a_tie_for_everyone():
    rows = board("x", "y")
    apply_vote(rows, parts("x", "y"), None)
    assert [rows[s]["ties"] for s in "xy"] == [1, 1]
    assert [rows[s]["votes_won"] for s in "xy"] == [0, 0]
    assert rows["x"]["elo"] == rows["y"]["elo"] == 1000.0  # equals stay equal on a tie


def test_a_judge_only_answer_without_a_judge_score_counts_as_wrong():
    from src.api.services.scoring import _correctness

    verdict = Verdict(label="A", check_passed=None, judge_score=None, reason="r")
    assert _correctness(part("A"), verdict) == 0.0
