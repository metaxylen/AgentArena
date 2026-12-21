"""Final scores, the battle winner and Elo ratings (PLAN.md section 10).

Functions that touch no store, so the runner (T-403) and the leaderboard (T-405) can call
them and the tests need no app. The demo uses `score_scripted_runs` for its scripted
battles and `apply_vote` / `elo_update` for one human vote at a time (T-402).
"""

import itertools
import math
import random
import statistics
from collections.abc import Hashable, Iterable, Sequence

from src.agents.types import Verdict

W_CORRECT, W_SPEED, W_COST = 70, 15, 15
TIE_MARGIN = 0.5
ELO_START = 1000
ELO_K = 32
MIN_AGREEMENT_VOTES = 5  # fewer votes than this say nothing about judge agreement
DEMO_ELO_K = 16  # the running demo: one Elo step per human vote (section 10, "Demo behaviour")
BOOTSTRAP_RESAMPLES = 200  # T-412: resamples per interval
BOOTSTRAP_SEED = 461  # fixed, so the same games always give the same interval

Match = tuple[Hashable, Hashable, float]  # (player a, player b, result for a: 1, 0.5 or 0)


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


def score_scripted_runs(task: dict, runs: list[dict]) -> tuple[list[dict], str | None]:
    """Verdicts and winner for the demo's scripted runs: (verdicts, winner_label).

    Each run has `label`, `outcome` ("right", "wrong", "error" or "limit"), `jitter` (0 to 2, the
    judge's spread), `duration_ms`, `cost_usd` and optionally `reason`, the judge's text.
    final = 70 * correctness + 15 * speed + 15 * cost, rounded to 0.1. Unlike
    `final_scores`, speed and cost points go only to runs whose outcome is "right", also
    on judge_only tasks, where a wrong answer still gets judge_score / 10 correctness.
    """
    judge_only = task["check_type"] == "judge_only"
    correct = [r for r in runs if r["outcome"] == "right"]
    fastest = min((r["duration_ms"] for r in correct), default=None)
    cheapest = min((r["cost_usd"] for r in correct), default=None)
    verdicts = []
    for run in runs:
        outcome = run["outcome"]
        judge_score = {
            "right": run["jitter"] + 8,
            "wrong": run["jitter"] + 2,
            "error": 0,
            "limit": 0,  # no final answer to judge (T-418)
        }[outcome]
        correctness = judge_score / 10 if judge_only else (1.0 if outcome == "right" else 0.0)
        if outcome in ("error", "limit"):
            correctness = 0.0
        speed = (fastest / run["duration_ms"]) if outcome == "right" and run["duration_ms"] else 0.0
        cost = 0.0
        if outcome == "right":
            if run["cost_usd"] == cheapest:
                cost = 1.0
            else:
                cost = cheapest / run["cost_usd"] if cheapest else 0.0
        verdicts.append(
            {
                "label": run["label"],
                "check_passed": None if judge_only else outcome == "right",
                "judge_score": judge_score,
                "reason": run.get("reason"),
                "final_score": round(W_CORRECT * correctness + W_SPEED * speed + W_COST * cost, 1),
            }
        )
    return verdicts, pick_winner(verdicts)


def elo_update(
    rating_a: float, rating_b: float, result_a: float, k: float = DEMO_ELO_K
) -> tuple[float, float]:
    """One Elo step for a pair: `result_a` is 1 (a wins), 0 (b wins) or 0.5 (tie).

    Returns (new_a, new_b); what a gains, b loses. Expected score of a:
    1 / (1 + 10 ** ((rating_b - rating_a) / 400)).
    """
    expected_a = 1 / (1 + 10 ** ((rating_b - rating_a) / 400))
    delta = k * (result_a - expected_a)
    return rating_a + delta, rating_b - delta


def apply_vote(
    rows: dict, participants: list[dict], participant_id: int | None, k: float = DEMO_ELO_K
) -> None:
    """Count one human vote on one leaderboard, in place (section 10, "Demo behaviour").

    `rows` maps an agent slug to its row (`elo`, `battles`, `wins`, `losses`, `ties`,
    `votes_cast`, `votes_won`); each participant has `id` and `agent["slug"]`.
    `participant_id` is the pick, None for a tie. Every agent in the battle gets one
    battle and one result, so wins + losses + ties == battles. Elo moves one step per pair:
    a tie is 0.5 for every pair, and a pair without the pick tells nothing, so it is skipped.
    """
    for p in participants:
        row = rows[p["agent"]["slug"]]
        row["battles"] += 1
        row["votes_cast"] += 1
        if participant_id is None:
            row["ties"] += 1
        elif p["id"] == participant_id:
            row["wins"] += 1
        else:
            row["losses"] += 1
    for slug_a, slug_b, result_a in vote_pairs(participants, participant_id):
        row_a, row_b = rows[slug_a], rows[slug_b]
        row_a["elo"], row_b["elo"] = elo_update(row_a["elo"], row_b["elo"], result_a, k)
    if participant_id is not None:
        pick = next(p for p in participants if p["id"] == participant_id)
        rows[pick["agent"]["slug"]]["votes_won"] += 1


def vote_pairs(participants: list[dict], participant_id: int | None) -> list[Match]:
    """The pairwise results one vote stands for, as (slug a, slug b, result for a).

    A tie is 0.5 for every pair; otherwise only the pairs with the pick tell something.
    """
    pairs: list[Match] = []
    for a, b in itertools.combinations(participants, 2):
        if participant_id is None:
            result_a = 0.5
        elif a["id"] == participant_id:
            result_a = 1.0
        elif b["id"] == participant_id:
            result_a = 0.0
        else:
            continue
        pairs.append((a["agent"]["slug"], b["agent"]["slug"], result_a))
    return pairs


SEED_ROUNDS = 40  # S-09: x positions the seeded record is spread over, before the first vote


def seed_history(
    rows: dict, rounds: int = SEED_ROUNDS, k: float = DEMO_ELO_K
) -> dict[Hashable, list[tuple[int, float]]]:
    """An Elo curve per agent for a board that was seeded without match history (S-09).

    `rows` maps a slug to its seed row (`elo`, `wins`, `losses`, `ties`). Every agent starts
    at the board's mean seeded Elo, at x = 0. Its seeded games are played in the same
    interleaved order as the interval bootstrap (wins, losses and ties spread evenly) against a
    field fixed at that mean, one Elo step each. The walk is then tilted linearly, in proportion
    to the games played, so the last game lands exactly on the seeded Elo, at x = `rounds`.
    Game i of n sits at x = round(rounds * (i + 1) / n), the last game per x wins. So the shape
    comes from the real record and the end from the seed, and nothing is random.
    Returns {slug: [(x, elo), ...]} with x strictly increasing.
    """
    if not rows:
        return {}
    mean = statistics.fmean(r["elo"] for r in rows.values())
    curves: dict[Hashable, list[tuple[int, float]]] = {}
    for slug, row in rows.items():
        games = []
        for result, count in ((1.0, row["wins"]), (0.0, row["losses"]), (0.5, row["ties"])):
            games += [((i + 0.5) / count, result) for i in range(count)]
        games.sort(key=lambda g: g[0])
        walk, rating = [], mean
        for _, result in games:
            rating, _ = elo_update(rating, mean, result, k)
            walk.append(rating)
        tilt = row["elo"] - (walk[-1] if walk else mean)
        points = {0: mean}
        for i, value in enumerate(walk):
            share = (i + 1) / len(walk)
            points[max(1, round(rounds * share))] = value + tilt * share
        points[rounds] = float(row["elo"])  # exact, whatever the float error of the tilt
        curves[slug] = sorted(points.items())
    return curves


def replay_elo(
    matches: Sequence[Match], k: float = ELO_K, start: float = ELO_START
) -> dict[Hashable, float]:
    """Ratings after playing `matches` in order, every player starting at `start`."""
    ratings: dict[Hashable, float] = {}
    for a, b, result_a in matches:
        ra, rb = ratings.get(a, float(start)), ratings.get(b, float(start))
        ratings[a], ratings[b] = elo_update(ra, rb, result_a, k)
    return ratings


def elo_intervals(
    matches: Sequence[Match],
    k: float = ELO_K,
    resamples: int = BOOTSTRAP_RESAMPLES,
    seed: int = BOOTSTRAP_SEED,
) -> dict[Hashable, tuple[float, float, float]]:
    """95% bootstrap interval per player: {player: (rating, low, high)} (T-412).

    `rating` is the replay of `matches` as played. Each resample draws len(matches) matches
    with replacement, keeps them in their played order (Elo depends on the order) and replays
    them; low and high are the 2.5th and 97.5th percentiles of those ratings, widened to
    contain `rating` when the resamples all land on one side of it. The seed is fixed, so
    the same matches always give the same interval.
    """
    points = replay_elo(matches, k)
    if not matches:
        return {}
    rng = random.Random(seed)
    samples: dict[Hashable, list[float]] = {player: [] for player in points}
    indexes = range(len(matches))
    for _ in range(resamples):
        drawn = sorted(rng.choices(indexes, k=len(matches)))
        ratings = replay_elo([matches[i] for i in drawn], k)
        for player, values in samples.items():
            values.append(ratings.get(player, float(ELO_START)))
    result = {}
    for player, values in samples.items():
        cuts = statistics.quantiles(values, n=40, method="inclusive")  # steps of 2.5%
        point = points[player]
        result[player] = (point, min(cuts[0], point), max(cuts[-1], point))
    return result


def rank_spread(intervals: dict[Hashable, tuple[float, float]]) -> dict[Hashable, tuple[int, int]]:
    """Best and worst rank each player can hold given its interval: {player: (best, worst)}.

    `intervals` maps a player to (low, high). Best rank = 1 + the players surely above it
    (their low is above its high); worst rank = the number of players minus those surely below
    it. Two players whose intervals overlap can swap places, so their spreads overlap too.
    """
    total = len(intervals)
    spread = {}
    for player, (low, high) in intervals.items():
        above = sum(1 for p, (lo, _) in intervals.items() if p != player and lo > high)
        below = sum(1 for p, (_, hi) in intervals.items() if p != player and hi < low)
        spread[player] = (1 + above, total - below)
    return spread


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
                result_a = _outcome(a["score"]["final_score"], b_["score"]["final_score"])
                ratings[a["agent_id"]], ratings[b_["agent_id"]] = elo_update(
                    ra, rb, result_a, ELO_K
                )
    return ratings


RANK_KEYS = ("elo", "quality_per_dollar", "steps_per_solve", "bt")  # T-414, S-02


def quality_per_dollar(avg_score: float, avg_cost_usd: float) -> float | None:
    """Average final score per dollar of average cost; None for a free agent (T-414)."""
    if avg_cost_usd <= 0:
        return None
    return round(avg_score / avg_cost_usd, 1)


def steps_per_solve(runs: Iterable[dict]) -> float | None:
    """Average `steps` of the runs whose `outcome` is "right", to 0.1; None without a solve."""
    steps = [r["steps"] for r in runs if r["outcome"] == "right"]
    return round(statistics.fmean(steps), 1) if steps else None


def judge_agreement(votes: Iterable[tuple[str | None, str | None]]) -> float | None:
    """Percent of (picked label, judge's winner label) pairs that match; None = tie on either
    side, so a tie vote agrees with a tied verdict. None when there are no votes."""
    votes = list(votes)
    if not votes:
        return None
    return round(100 * sum(1 for pick, winner in votes if pick == winner) / len(votes), 1)


def sort_rows(rows: list[dict], rank_by: str = "elo") -> list[dict]:
    """Leaderboard rows ordered by one of RANK_KEYS, ties broken by Elo (T-414).

    quality_per_dollar: free agents first, ordered by `avg_score` alone, then the rest by
    score per dollar. steps_per_solve: fewest steps first, agents without a solve last.
    bt: highest Bradley-Terry rating first (S-02).
    """
    if rank_by == "quality_per_dollar":

        def key(r: dict) -> tuple:
            qpd = r["quality_per_dollar"]
            return (qpd is not None, -(r["avg_score"] if qpd is None else qpd), -r["elo"])
    elif rank_by == "steps_per_solve":

        def key(r: dict) -> tuple:
            steps = r["steps_per_solve"]
            return (steps is None, steps or 0, -r["elo"])
    elif rank_by == "bt":

        def key(r: dict) -> tuple:
            return (-r["bt_rating"], -r["elo"])
    else:

        def key(r: dict) -> tuple:
            return (-r["elo"],)

    return sorted(rows, key=key)


def win_matrix(
    matches: Iterable[Match], players: Sequence[Hashable]
) -> dict[Hashable, dict[Hashable, dict | None]]:
    """Pairwise record of every player against every other: cells[a][b] is a's side (T-414).

    A cell has `wins`, `losses`, `ties`, `games` and `win_rate` (percent, a tie counts half,
    None without games); the diagonal is None. Matches with an unknown player are skipped.
    """
    known = set(players)
    cells: dict[Hashable, dict[Hashable, dict | None]] = {
        a: {b: None if a == b else {"wins": 0, "losses": 0, "ties": 0} for b in players}
        for a in players
    }
    for a, b, result_a in matches:
        if a not in known or b not in known or a == b:
            continue
        for me, them, result in ((a, b, result_a), (b, a, 1 - result_a)):
            cell: dict = cells[me][them]  # type: ignore[assignment]  # never the diagonal
            cell["wins" if result == 1 else "losses" if result == 0 else "ties"] += 1
    for row in cells.values():
        for cell in row.values():
            if cell is not None:
                games = cell["wins"] + cell["losses"] + cell["ties"]
                cell["games"] = games
                points = cell["wins"] + cell["ties"] / 2
                cell["win_rate"] = round(100 * points / games, 1) if games else None
    return cells


BT_PRIOR = 1.0  # S-02: virtual draws per player against a fixed anchor, so 4-0 stays finite
BT_SCALE = 400  # rating points per factor of 10 in strength, as in Elo


def bradley_terry(
    matches: Iterable[Match], prior: float = BT_PRIOR, iterations: int = 1000
) -> dict[Hashable, float]:
    """Bradley-Terry ratings fit on all games at once: {player: rating}, mean 1000 (S-02).

    Each player i has a strength p_i with P(i beats j) = p_i / (p_i + p_j); a tie counts half a
    win for both. The fit is Hunter's MM iteration (2004): p_i = W_i / sum_j n_ij / (p_i + p_j),
    which climbs to the maximum likelihood. Unlike the Elo replay the order of the games does
    not matter. `prior` adds that many virtual draws between every player and an anchor of
    strength 1, so a player who never lost still gets a finite rating. Ratings are
    1000 + 400 * log10(p_i), shifted so their mean is 1000.
    """
    wins: dict[Hashable, float] = {}
    games: dict[Hashable, dict[Hashable, float]] = {}
    for a, b, result_a in matches:
        for me, them, result in ((a, b, result_a), (b, a, 1 - result_a)):
            wins[me] = wins.get(me, 0.0) + result
            games.setdefault(me, {})
            games[me][them] = games[me].get(them, 0.0) + 1
    if not wins:
        return {}
    strength = dict.fromkeys(wins, 1.0)
    for _ in range(iterations):
        new = {}
        for me, opponents in games.items():
            denominator = sum(n / (strength[me] + strength[o]) for o, n in opponents.items())
            denominator += prior / (strength[me] + 1.0)  # the anchor's draws
            new[me] = (wins[me] + prior / 2) / denominator
        change = max(abs(math.log(new[p] / strength[p])) for p in new)
        strength = new
        if change < 1e-12:
            break
    ratings = {p: BT_SCALE * math.log10(s) for p, s in strength.items()}
    mean = statistics.fmean(ratings.values())
    return {p: ELO_START + r - mean for p, r in ratings.items()}
