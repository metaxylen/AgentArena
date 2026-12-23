# Writing a task

The arena's tasks live in [`data/tasks.json`](../data/tasks.json), a JSON list of task objects. The agents that can be put on a task live in [`data/agents.json`](../data/agents.json). Until real model calls arrive, each battle is scripted from the task's `solution` block by [`src/api/demo_battles.py`](../src/api/demo_battles.py). A task therefore carries both the question and the steps a good agent would take.

After any edit, run the seed-data test. It names the task and the field that is wrong:

```bash
python -m pytest tests/test_seed_data.py -q
```

## Fields of a task

| Field | Type | Rule |
|---|---|---|
| `id` | integer | Position in the list: ids run `1, 2, 3, ...` with no gaps. A new task gets the next number. |
| `slug` | text | Unique, lowercase words joined by `-`, starting with the category's prefix: `math-`, `code-`, `fileqa-`, `reason-` or `arenahard-` (`math-compound-loan`). Used in URLs and in `data/demo_battles.json`. |
| `title` | text | Short title shown on the task card. |
| `category` | text | One of the five categories below. |
| `difficulty` | text | `easy`, `medium` or `hard`. |
| `check_type` | text | How the final answer is checked, one of the five check types below. |
| `prompt` | text | The question exactly as the agents receive it. Say what form the answer takes ("Return only the integer", "rounded to the nearest cent"). |
| `solution` | object | The scripted run and the answers; see [The solution block](#the-solution-block). |
| `source` | object, optional | `{ "label": "...", "url": "..." }` when the task is taken from a public dataset, so the page can credit it (Arena-Hard tasks have one). |

### Categories

Each category matches a value of `CATEGORIES` in `src/api/demo_store.py`. Every category needs at least one task (the test checks this).

| Category | Tasks today | What it tests |
|---|---|---|
| `math` | 4 | A calculation with one checkable number |
| `code` | 4 | An algorithm the agent runs in `python_exec`; the answer is the program's result |
| `file_qa` | 4 | Questions about a file the agent has to open with `file_read` |
| `reasoning` | 4 | Constraints, probability and data interpretation |
| `arena_hard` | 6 | Open questions from Arena-Hard, scored by the judge |

### Check types

| `check_type` | What `answer` is | Tasks today |
|---|---|---|
| `exact` | the one right answer, word for word | 7 |
| `numeric` | a number, written the way a reader expects it (`$14,074.56`, `33.22%`); stripped of `$`, `,` and `%` it must parse as a number | 4 |
| `contains` | text that a right answer must contain | 2 |
| `regex` | a pattern a right answer must match | 1 |
| `judge_only` | a model answer for the judge to compare against; there is no automatic check | 8 |

The scripted demo does not check answers itself: each battle decides which runs are right. The real checks (`exact`, `numeric`, `contains`, `regex`) come with the judge in T-401, following PLAN.md section 10; for `numeric` it compares the number, so the `$`, `,` and `%` around it do not matter.

Scoring (PLAN.md section 10): for the first four types correctness is 1 when the check passes and 0 otherwise; for `judge_only` it is the judge's score divided by 10. In the scripted demo the battle decides whether a run is right, and `_scores` in `demo_battles.py` applies the same two rules.

## The solution block

`demo_battles.py` builds each agent's lane from these six keys. All six are required.

| Key | What the battle does with it |
|---|---|
| `plan` | The agent's first model call: the text it "thinks" before using a tool. |
| `steps` | A list of tool calls, in order. Each step is `{ "tool", "arguments", "output" }`. The lane shows a `tool_call` event with `arguments`, then a `tool_result` with `output`. `tool` must be offered by at least one enabled agent in `data/agents.json` (`python_exec`, `calculator` or `file_read` today). An agent that lacks one of the task's tools guesses instead. |
| `wrap` | The model call after the last step when the agent gets it right. `{out}` is replaced with the last line of the last step's output. Any other `{` or `}` must be doubled (`{{`, `}}`), because the text goes through Python's `str.format`. |
| `answer` | The correct final answer. Right runs finish with it; the judge's reason quotes it for wrong runs. |
| `wrong` | The final answer of a wrong run: a believable mistake, never equal to `answer`. |
| `guess` | The single model call of an agent that skips the tools (the `mock-guesser` agent, or an agent missing a tool). It then finishes with `answer` or `wrong`. |

An agent's lane also ends with an error now and then (each agent has an `error_rate`): the last tool step then shows a sandbox timeout instead of its `output`. Nothing in the task needs to change for that.

## A full example

Task 1, as it is in `data/tasks.json`:

```json
{
  "id": 1,
  "slug": "math-compound-loan",
  "title": "Compound Interest & Early Payoff",
  "category": "math",
  "difficulty": "medium",
  "check_type": "numeric",
  "prompt": "A $24,000 loan has an annual nominal rate of 6.6% compounded monthly with fixed monthly payments of $520. After exactly 24 payments, what is the remaining principal balance rounded to the nearest cent?",
  "solution": {
    "plan": "Let me compute the exact amortization schedule in Python: monthly rate r = 0.066 / 12 = 0.0055, iterate 24 payments of $520.",
    "steps": [
      {
        "tool": "python_exec",
        "arguments": "bal = 24000.0\nr = 0.066 / 12\nfor _ in range(24):\n    bal = bal * (1 + r) - 520.0\nprint(f'{bal:.2f}')",
        "output": "14074.56"
      }
    ],
    "wrap": "The loop gives {out} after 24 monthly compounding cycles. Ready to submit the final answer.",
    "answer": "$14,074.56",
    "wrong": "$14,688.00",
    "guess": "Monthly rate is 6.6% / 12 = 0.55%, about $132 of interest in the first month on $24,000, so a $520 payment clears about $388. Taking $388 for all 24 payments removes ~$9,312 of principal. Estimating balance at $14,688.00."
  }
}
```

## Compute the answer, never type it

The `answer` of a `math` or `numeric` task must come from running the calculation, so a typo cannot make every right agent "wrong". Run the same code you put in the step's `arguments`, and paste its output into both `output` and `answer`. For task 1:

```python
bal = 24000.0
r = 0.066 / 12            # 6.6 % a year, compounded monthly
for _ in range(24):       # 24 payments of $520
    bal = bal * (1 + r) - 520.0
print(f"{bal:.2f}")       # 14074.56 -> output "14074.56", answer "$14,074.56"
```

For a `wrong` answer, take a mistake people really make, such as simple interest instead of compound, or an off-by-one count. A random number does not work: the judge's reason and the vote are more convincing when the wrong answer is a plausible slip.

## Checklist for a new task

1. Add the object at the end of `data/tasks.json` with the next `id`.
2. Compute `answer` with code, and write a believable `wrong`.
3. Use only tools that an enabled agent has.
4. Run `python -m pytest tests/test_seed_data.py -q`, then start the app and run one battle on the new task.
