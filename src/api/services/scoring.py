"""Final scores, the battle winner and Elo ratings (PLAN.md section 10).

Pure functions: they take plain dicts and `Verdict`s and touch no store, so the runner
(T-403) and the leaderboard (T-405) can call them and the tests need no app.
"""

from collections.abc import Iterable

from src.agents.types import Verdict

W_CORRECT, W_SPEED, W_COST = 70, 15, 15
TIE_MARGIN = 0.5
ELO_START = 1000
ELO_K = 32


def _correctness(participant: dict, verdict: Verdict) -> float:
    """1/0 from the check, judge_score / 10 for judge_only tasks, 0 without an answer."""
    if participant.get("status") in ("error", "limit") and not participant.get("final_answer"):
        return 0.0
    if verdict.check_passed is not None:  # exact, numeric, contains, regex
        return 1.0 if verdict.check_passed else 0.0
    if verdict.judge_score is None:
        return 0.0
    return min(max(verdict.judge_score / 10, 0.0), 1.0)


def _ratio(best: float, own: float) -> float:
    """best / own, where 0 / 0 (and anything / 0) counts as the best possible value."""
    return 1.0 if own <= 0 else best / own


def final_scores(participants: list[dict], verdicts: Iterable[Verdict]) -> list[dict]:
    """Score every participant (same order as `participants`).

    Each participant needs `label`, `status`, `final_answer`, `duration_ms` and `cost_usd`.
    The result has `label` plus the score dict of PLAN.md section 7: `check_passed`,
    `judge_score`, `judge_reason`, `correctness`, `speed_points`, `cost_points`, `final_score`.
    Speed and cost points only go to agents with correctness above 0, and are measured
    against the fastest and cheapest of those agents.
    """
    by_label = {v.label: v for v in verdicts}
    missing = [p["label"] for p in participants if p["label"] not in by_label]
    if missing:
        raise ValueError(f"no verdict for participant {', '.join(missing)}")

    correctness = {p["label"]: _correctness(p, by_label[p["label"]]) for p in participants}
    correct = [p for p in participants if correctness[p["label"]] > 0]
    fastest = min((max(p["duration_ms"] or 0, 0) for p in correct), default=0)
    cheapest = min((max(p["cost_usd"] or 0.0, 0.0) for p in correct), default=0.0)

    scored = []
    for p in participants:
        v = by_label[p["label"]]
        c = correctness[p["label"]]
        speed = _ratio(fastest, p["duration_ms"] or 0) if c > 0 else 0.0
        cost = _ratio(cheapest, p["cost_usd"] or 0.0) if c > 0 else 0.0
        final = W_CORRECT * c + W_SPEED * speed + W_COST * cost
        scored.append(
            {
                "label": p["label"],
                "check_passed": v.check_passed,
                "judge_score": v.judge_score,
                "judge_reason": v.reason,
                "correctness": c,
                "speed_points": speed,
                "cost_points": cost,
                "final_score": round(final, 2),
            }
        )
    return scored


def _outcome(score_a: float, score_b: float) -> float:
    """1 if a wins, 0 if b wins, 0.5 when they are within TIE_MARGIN of each other."""
    if abs(score_a - score_b) <= TIE_MARGIN:
        return 0.5
    return 1.0 if score_a > score_b else 0.0


def pick_winner(scored: list[dict]) -> str | None:
    """Label with the highest final_score, or None on a tie (within 0.5) or with nobody."""
    if not scored:
        return None
    ranked = sorted(scored, key=lambda s: s["final_score"], reverse=True)
    if len(ranked) > 1 and _outcome(ranked[0]["final_score"], ranked[1]["final_score"]) == 0.5:
        return None
    return ranked[0]["label"]


def elo_table(battles: Iterable[dict]) -> dict[int, float]:
    """Replay finished battles in `finished_at` order and return {agent_id: rating}.

    Each battle is split into every pair of scored participants (in list order); the
    higher final score wins the pair, within 0.5 points is a draw. Standard Elo: start
    1000, K = 32. Filter the battles by category first for a per-category table.
    """
    finished = [b for b in battles if b.get("status") == "finished" and b.get("finished_at")]
    ratings: dict[int, float] = {}
    for b in sorted(finished, key=lambda b: b["finished_at"]):
        players = [p for p in b["participants"] if p.get("score")]
        for i, a in enumerate(players):
            for b_ in players[i + 1 :]:
                ra = ratings.setdefault(a["agent_id"], float(ELO_START))
                rb = ratings.setdefault(b_["agent_id"], float(ELO_START))
                expected_a = 1 / (1 + 10 ** ((rb - ra) / 400))
                result_a = _outcome(a["score"]["final_score"], b_["score"]["final_score"])
                delta = ELO_K * (result_a - expected_a)
                ratings[a["agent_id"]] = ra + delta
                ratings[b_["agent_id"]] = rb - delta
    return ratings
