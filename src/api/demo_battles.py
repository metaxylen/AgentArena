"""Scripted battles for the demo: no model is called.

`build_battle` turns a task, the chosen agents and the battle id into a full event list
(PLAN.md section 9.3) plus the scores. The same battle id always gives the same battle,
so a replay or a reconnect shows exactly what the first run showed.
"""

import random

LABELS = "ABCD"
MAX_STEPS = 8
ERROR_OUTPUT = (
    "Traceback (most recent call last):\n"
    '  File "<sandbox>", line 3, in <module>\n'
    "    result = run(task_input)\n"
    "TimeoutError: tool call exceeded the 10 s sandbox limit"
)


def _answer_for(rng, agent, task, tools_ok):
    """Pick what the agent ends up with: 'right', 'wrong' or 'error'."""
    roll = rng.random()
    if roll < agent["error_rate"]:
        return "error"
    skill = agent["skill"] if tools_ok else min(agent["skill"], 0.15)
    return "right" if rng.random() < skill else "wrong"


def _run_agent(rng, task, agent, label):
    """Events of one agent, each with `duration_ms`: the agent's own clock."""
    solution = task["solution"]
    needed = {step["tool"] for step in solution["steps"]}
    tools_ok = needed <= set(agent["tools"])
    outcome = _answer_for(rng, agent, task, tools_ok)
    guesses = not tools_ok or agent["slug"] == "mock-guesser"
    speed = agent["speed"]
    price = agent["usd_per_1k_tokens"] / 1000

    events = []
    clock = rng.randint(90, 180)
    tokens = {"in": 0, "out": 0}
    step = 0

    def add(type_, **payload):
        events.append(
            {"type": type_, "participant_label": label, "duration_ms": int(clock), **payload}
        )

    def cost():
        return round((tokens["in"] + tokens["out"]) * price, 6)

    def model_call(text, first=False):
        nonlocal clock, step
        step += 1
        clock += rng.randint(500, 1100) * speed
        tokens["in"] += (120 if first else 180) + rng.randint(0, 60) + step * 25
        tokens["out"] += rng.randint(30, 70)
        add(
            "model_call",
            step=step,
            text=text,
            input_tokens=tokens["in"],
            output_tokens=tokens["out"],
            cost_usd=cost(),
        )

    def finish(answer):
        nonlocal clock
        clock += rng.randint(120, 260) * speed
        add(
            "agent_finished",
            step=step,
            status="done",
            final_answer=answer,
            steps=step,
            input_tokens=tokens["in"],
            output_tokens=tokens["out"],
            cost_usd=cost(),
        )

    add("agent_started")

    if guesses:
        model_call(solution["guess"], first=True)
        finish(solution["answer"] if outcome == "right" else solution["wrong"])
        return events, outcome if outcome != "error" else "wrong", cost(), step, clock

    model_call(solution["plan"], first=True)
    last_output = ""
    for index, tool_step in enumerate(solution["steps"]):
        step += 1
        clock += rng.randint(250, 600) * speed
        add("tool_call", step=step, tool=tool_step["tool"], arguments=tool_step["arguments"])
        if outcome == "error" and index == len(solution["steps"]) - 1:
            clock += rng.randint(900, 1600) * speed
            add("tool_result", step=step, tool=tool_step["tool"], ok=False, output=ERROR_OUTPUT)
            clock += rng.randint(150, 300)
            add(
                "agent_error",
                error="Agent stopped after a failed tool call: the sandbox timed out, no answer.",
                step=step,
                status="error",
                steps=step,
            )
            return events, "error", cost(), step, clock
        clock += rng.randint(300, 900) * speed
        last_output = tool_step["output"]
        add("tool_result", step=step, tool=tool_step["tool"], ok=True, output=last_output)
        if index < len(solution["steps"]) - 1:
            model_call("Got the output, now the next step.")
    if outcome == "right":
        model_call(solution["wrap"].format(out=last_output.splitlines()[-1] if last_output else ""))
    else:
        model_call("The output did not settle it for me, so I will go with my best reading.")
    finish(solution["answer"] if outcome == "right" else solution["wrong"])
    return events, outcome, cost(), step, clock


def _verdict_reason(outcome, task, run_ms, steps):
    solution = task["solution"]
    if outcome == "right":
        plural = "s" if steps != 1 else ""
        seconds = run_ms / 1000
        return f"Matches the expected answer. Used {steps} step{plural}, took {seconds:.2f}s."
    if outcome == "wrong":
        verified = solution["answer"][:80]
        return f"Incorrect. The answer given does not match the verified result ({verified})."
    return "No answer: the run stopped with an error before a final answer."


def _scores(task, runs):
    """Section 10 of the plan: final = 70 * correctness + 15 * speed + 15 * cost."""
    judge_only = task["check_type"] == "judge_only"
    correct = [r for r in runs if r["outcome"] == "right"]
    fastest = min((r["duration_ms"] for r in correct), default=None)
    cheapest = min((r["cost_usd"] for r in correct), default=None)
    verdicts = []
    for run in runs:
        outcome = run["outcome"]
        judge_score = {"right": run["jitter"] + 8, "wrong": run["jitter"] + 2, "error": 0}[outcome]
        correctness = judge_score / 10 if judge_only else (1.0 if outcome == "right" else 0.0)
        if outcome == "error":
            correctness = 0.0
        speed = (fastest / run["duration_ms"]) if outcome == "right" and run["duration_ms"] else 0.0
        cost = 0.0
        if outcome == "right":
            if run["cost_usd"] == cheapest:
                cost = 1.0
            else:
                cost = cheapest / run["cost_usd"] if cheapest else 0.0
        final = round(70 * correctness + 15 * speed + 15 * cost, 1)
        verdicts.append(
            {
                "label": run["label"],
                "check_passed": None if judge_only else outcome == "right",
                "judge_score": judge_score,
                "reason": _verdict_reason(outcome, task, run["duration_ms"], run["steps"]),
                "final_score": final,
            }
        )
    best = max(v["final_score"] for v in verdicts)
    leaders = [v for v in verdicts if best - v["final_score"] <= 0.5]
    return verdicts, (leaders[0]["label"] if len(leaders) == 1 else None)


def build_battle(battle_id, task, agents, time_scale):
    """Return (participants, events, winner_label).

    `agents` is the list the visitor picked. Labels are assigned in a shuffled order that
    depends only on the battle id, so the lane letter does not give the pick order away.
    """
    rng = random.Random(battle_id * 7919 + task["id"])
    order = list(agents)
    rng.shuffle(order)
    participants = [{"label": LABELS[i], "agent": agent} for i, agent in enumerate(order)]
    labels = [p["label"] for p in participants]

    timeline = []
    runs = []
    for participant in participants:
        agent = participant["agent"]
        agent_rng = random.Random(battle_id * 104729 + agent["id"] * 31 + task["id"])
        events, outcome, cost, steps, clock = _run_agent(
            agent_rng, task, agent, participant["label"]
        )
        timeline.extend(events)
        runs.append(
            {
                "label": participant["label"],
                "outcome": outcome,
                "duration_ms": int(clock),
                "cost_usd": cost,
                "steps": steps,
                "jitter": agent_rng.randint(0, 2),
            }
        )
        participant.update(
            outcome=outcome,
            steps=steps,
            duration_ms=int(clock),
            cost_usd=cost,
            final_answer=events[-1].get("final_answer"),
        )

    verdicts, winner = _scores(task, runs)
    for participant, verdict in zip(participants, verdicts, strict=True):
        participant["score"] = verdict

    end = max(e["duration_ms"] for e in timeline)
    timeline.sort(key=lambda e: e["duration_ms"])  # stable: equal clocks keep their order
    head = {
        "type": "battle_started",
        "participant_label": None,
        "duration_ms": 0,
        "task_title": task["title"],
        "labels": labels,
        "time_scale": time_scale,
    }
    tail = [
        {"type": "judging_started", "participant_label": None, "duration_ms": end + 300},
        {
            "type": "judge_result",
            "participant_label": None,
            "duration_ms": end + 1100,
            "verdicts": verdicts,
            "winner_label": winner,
        },
        {
            "type": "battle_finished",
            "participant_label": None,
            "duration_ms": end + 1200,
            "status": "finished",
            "winner_label": winner,
        },
    ]
    return participants, [head] + timeline + tail, winner
