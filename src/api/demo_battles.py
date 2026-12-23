"""Scripted battles for the demo: no model is called.

`build_battle` turns a task, the chosen agents and the battle id into a full event list
(PLAN.md section 9.3) plus the scores. The same inputs and `seed` always give the same battle,
so a restart rebuilds exactly what the first run showed. A new battle gets a secret random seed:
everything else about it is public, so the lane order must not follow from it. A blind battle
hides names only; what a lane does (cost, time, tools) stays visible (docs/security.md).
A visitor's own task has no script: it gets no answers and no verdict.
"""

import random

from .services.scoring import score_scripted_runs

LABELS = "ABCD"
MAX_STEPS = 8

# Three ways a run can fail (T-418): the failing tool output and the agent_error text.
TIMEOUT_OUTPUT = (
    "Traceback (most recent call last):\n"
    '  File "<sandbox>", line 3, in <module>\n'
    "    result = run(task_input)\n"
    "TimeoutError: tool call exceeded the 10 s sandbox limit"
)
BAD_ARGUMENT_OUTPUTS = {
    "python_exec": (
        '  File "<sandbox>", line 1\n    print(f"{x:.2f")\n    ^\nSyntaxError: invalid syntax'
    ),
    "calculator": "Error: '^' is not allowed. Use '**' for powers.",
    "file_read": "Error: no such file in the task bundle. Use one of the listed file names.",
}
ERROR_MESSAGES = {
    "timeout": "Agent stopped after a failed tool call: the sandbox timed out, no answer.",
    "bad_arguments": "Agent stopped: it kept sending arguments the tool rejects, no answer.",
    # the text of the sample stream in docs/contracts.md
    "rate_limit": "Model call failed: provider returned HTTP 429 (rate limit). "
    "The agent stopped without an answer.",
}
ERROR_KINDS = tuple(ERROR_MESSAGES)

# A seeded run's price per token moves this far around the list price, so a lane's cost is not an
# exact multiple of one list price. It does not make the agents indistinguishable.
PRICE_SPREAD = 0.25

# Phrasing (T-418): picked from the agent's own random stream, so two battles on the same
# task read differently while one battle always reads the same.
PLAN_OPENERS = {
    "math": (
        "Let me work this out exactly.",
        "This needs exact arithmetic, not a guess.",
        "I will compute it step by step.",
    ),
    "code": (
        "I will run the code instead of reasoning about it.",
        "Let me test this in Python.",
        "Running it is the safest check.",
    ),
    "file_qa": (
        "The answer is in the file, so I will read it first.",
        "Let me look at the data before answering.",
        "I will check the file contents.",
    ),
    "reasoning": (
        "Let me set up the numbers carefully.",
        "I will check this with a quick computation.",
        "Intuition is risky here, so I will compute it.",
    ),
    "arena_hard": (
        "Let me break the question down first.",
        "I will check the key facts with a tool.",
        "A quick computation will settle the details.",
    ),
}
MID_STEPS = (
    "Got the output, now the next step.",
    "That worked. On to the next part.",
    "Good, that part checks out. Next step.",
)
WRAP_UPS = {
    "right": ("", " That matches what I expected.", " I am confident in this one."),
    "wrong": (
        "The output did not settle it for me, so I will go with my best reading.",
        "I am not fully sure the output means what I think, but I will answer with it.",
        "Close enough, I will submit my reading of the result.",
    ),
}
LIMIT_RETRIES = (
    "That does not look right yet, let me check it another way.",
    "Not convinced, I will run it again with a small change.",
    "The result still seems off. Trying once more.",
)


# A task a visitor submitted (S-03) has no script, so the scripted engine gives it no answers
# and no verdict. The real engine's offline mock model still reads this one.
VISITOR_SOLUTION = {
    "plan": "There is no reference answer, so I will answer the prompt part by part.",
    "steps": [],
    "wrap": "I have covered every part of the prompt.",
    "answer": "This is a demo, so no model wrote this answer. With live agents, the full "
    "answer to your prompt appears here.",
    "wrong": "This is a demo, so no model wrote this answer. This lane plays an agent that "
    "leaves part of your prompt unanswered.",
    "guess": "Answering straight from the prompt, without tools.",
}


def _answer_for(rng, agent, task, tools_ok):
    """Pick how the run ends: 'right', 'wrong', 'error' or 'limit'.

    About half of the failure rolls (`error_rate`) become a step-limit ending (T-418).
    """
    roll = rng.random()
    if roll < agent["error_rate"]:
        return "limit" if rng.random() < 0.5 else "error"
    skill = agent["skill"] if tools_ok else min(agent["skill"], 0.15)
    return "right" if rng.random() < skill else "wrong"


def _run_agent(rng, task, agent, label, price_factor=1.0):
    """Events of one agent, each with `duration_ms`: the agent's own clock.

    Every run ends with exactly one `agent_finished` (status `done` or `limit`) or
    `agent_error` (docs/contracts.md).
    """
    solution = task["solution"]
    needed = {step["tool"] for step in solution["steps"]}
    tools_ok = needed <= set(agent["tools"])
    outcome = _answer_for(rng, agent, task, tools_ok)
    error_kind = rng.choice(ERROR_KINDS) if outcome == "error" else None
    if error_kind in ("timeout", "bad_arguments") and not solution["steps"]:
        error_kind = "rate_limit"  # no tool step to fail on: the provider refuses instead
    guesses = not tools_ok or agent["slug"] == "mock-guesser"
    if guesses:
        outcome = "wrong"  # the guess text argues for the wrong answer, so it must give that one
    speed = agent["speed"]
    price = agent["usd_per_1k_tokens"] / 1000 * price_factor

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

    def tool_call(tool_step, ok=True, output=None):
        nonlocal clock, step
        step += 1
        clock += rng.randint(250, 600) * speed
        add("tool_call", step=step, tool=tool_step["tool"], arguments=tool_step["arguments"])
        clock += rng.randint(300, 900) * speed
        output = tool_step["output"] if output is None else output
        add("tool_result", step=step, tool=tool_step["tool"], ok=ok, output=output)
        return output

    def finish(answer, status="done"):
        nonlocal clock
        clock += rng.randint(120, 260) * speed
        add(
            "agent_finished",
            step=step,
            status=status,
            final_answer=answer,
            steps=step,
            input_tokens=tokens["in"],
            output_tokens=tokens["out"],
            cost_usd=cost(),
        )

    def fail(kind):
        nonlocal clock
        clock += rng.randint(150, 300)
        add("agent_error", error=ERROR_MESSAGES[kind], step=step, status="error", steps=step)

    add("agent_started")

    if guesses:
        # a guesser makes one model call and always answers, so it never errors or runs out
        model_call(solution["guess"], first=True)
        finish(solution["wrong"])
        return events, "wrong", cost(), step, clock

    openers = PLAN_OPENERS.get(task["category"], PLAN_OPENERS["arena_hard"])
    opener = rng.choice(openers)
    model_call(f"{opener} {solution['plan']}", first=True)

    if outcome == "limit":
        # keeps checking with tools and never commits to an answer, until the step cap
        steps = solution["steps"]
        index = 0
        while step < MAX_STEPS:
            if steps:
                tool_call(steps[index % len(steps)])
                index += 1
            if step < MAX_STEPS:
                model_call(rng.choice(LIMIT_RETRIES))
        finish(None, status="limit")
        return events, "limit", cost(), step, clock

    last_output = ""
    for index, tool_step in enumerate(solution["steps"]):
        last = index == len(solution["steps"]) - 1
        if error_kind == "timeout" and last:
            clock += rng.randint(900, 1600) * speed  # the sandbox waits for its 10 s limit
            tool_call(tool_step, ok=False, output=TIMEOUT_OUTPUT)
            fail("timeout")
            return events, "error", cost(), step, clock
        if error_kind == "bad_arguments" and last:
            bad = BAD_ARGUMENT_OUTPUTS.get(tool_step["tool"], "Error: invalid arguments.")
            tool_call(tool_step, ok=False, output=bad)
            model_call("The tool rejected my arguments. Let me fix them and try again.")
            tool_call(tool_step, ok=False, output=bad)
            fail("bad_arguments")
            return events, "error", cost(), step, clock
        last_output = tool_call(tool_step)
        if not last:
            model_call(rng.choice(MID_STEPS))
    if error_kind == "rate_limit":
        fail("rate_limit")  # the wrap-up model call is the one the provider refuses
        return events, "error", cost(), step, clock
    if outcome == "right":
        wrap = solution["wrap"].format(out=last_output.splitlines()[-1] if last_output else "")
        model_call(wrap + rng.choice(WRAP_UPS["right"]))
    else:
        model_call(rng.choice(WRAP_UPS["wrong"]))
    finish(solution["answer"] if outcome == "right" else solution["wrong"])
    return events, outcome, cost(), step, clock


def _verdict_reason(outcome, task, run_ms, steps):
    judge_only = task["check_type"] == "judge_only"
    if outcome == "right":
        plural = "s" if steps != 1 else ""
        opening = "Correct and complete." if judge_only else "Matches the expected answer."
        return f"{opening} Used {steps} step{plural}, took {run_ms / 1000:.2f}s."
    if outcome == "wrong":
        reference = task["solution"]["answer"]
        if len(reference) > 80:
            reference = reference[:80].rsplit(" ", 1)[0] + "\u2026"
        reference = reference.rstrip(".")  # the sentence around it brings its own full stop
        kind = "reference" if judge_only else "verified"
        return f"Incorrect. The answer given does not match the {kind} result ({reference})."
    if outcome == "limit":
        return f"Stopped at the {MAX_STEPS}-step limit without a final answer."
    return "No answer: the run stopped with an error before a final answer."


def _lanes(rng, agents):
    order = list(agents)
    rng.shuffle(order)
    return [{"label": LABELS[i], "agent": agent} for i, agent in enumerate(order)]


def _unscripted(battle_id, task, agents, time_scale, seed):
    """A task with no script: lanes, but no answers, no figures, no verdict and no winner."""
    rng = random.Random(battle_id * 7919 + task["id"] if seed is None else f"{seed}:lanes")
    participants = _lanes(rng, agents)
    for participant in participants:
        participant.update(
            outcome=None, steps=0, duration_ms=None, cost_usd=None, final_answer=None, score=None
        )
    head = {
        "type": "battle_started",
        "participant_label": None,
        "duration_ms": 0,
        "task_title": task["title"],
        "labels": [p["label"] for p in participants],
        "time_scale": time_scale,
    }
    end = {
        "type": "battle_finished",
        "participant_label": None,
        "duration_ms": 0,
        "status": "finished",
        "winner_label": None,
    }
    return participants, [head, end], None


def build_battle(battle_id, task, agents, time_scale, seed=None):
    """Return (participants, events, winner_label).

    `agents` is the list the visitor picked. Labels are assigned in a shuffled order. `seed` is
    the battle's secret; without one (the warm-start battles and battles saved before it) the
    randomness comes from the public ids, as it always did, so those rebuild unchanged.
    """
    if task.get("submitted"):
        return _unscripted(battle_id, task, agents, time_scale, seed)
    rng = random.Random(battle_id * 7919 + task["id"] if seed is None else f"{seed}:lanes")
    participants = _lanes(rng, agents)
    labels = [p["label"] for p in participants]

    timeline = []
    runs = []
    for participant in participants:
        agent = participant["agent"]
        agent_rng = random.Random(
            battle_id * 104729 + agent["id"] * 31 + task["id"]
            if seed is None
            else f"{seed}:{agent['id']}"
        )
        factor = 1.0 if seed is None else agent_rng.uniform(1 - PRICE_SPREAD, 1 + PRICE_SPREAD)
        events, outcome, cost, steps, clock = _run_agent(
            agent_rng, task, agent, participant["label"], factor
        )
        timeline.extend(events)
        runs.append(
            {
                "label": participant["label"],
                "outcome": outcome,
                "duration_ms": int(clock),
                "cost_usd": cost,
                "steps": steps,
                "reason": _verdict_reason(outcome, task, int(clock), steps),
            }
        )
        participant.update(
            outcome=outcome,
            steps=steps,
            duration_ms=int(clock),
            cost_usd=cost,
            final_answer=events[-1].get("final_answer"),
        )

    verdicts, winner = score_scripted_runs(task, runs)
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
