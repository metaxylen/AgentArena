# Security review (T-501)

Scope: the three places where untrusted input (text written by a model) meets the machine running the app. Reviewed on 2026-12-13 against the stretch engine (`ENGINE=real`). The default demo (`ENGINE=demo`) runs none of this code: its battles are scripted.

**Ground rule.** AgentArena is a classroom project. It runs on `127.0.0.1` (`run.py`), and the python tool is **not a security sandbox**. Do not expose the app on a public network with `ENGINE=real`.

## 1. `python_exec` sandbox — checked, hardened

Files: `src/agents/tools/python_exec.py`, `src/agents/tools/sandbox_guard.py`. Test: `tests/test_tool_python_exec.py`.

| Check | Status | How |
|---|---|---|
| No API keys in the child | ok | The environment is only `PATH`, `TMPDIR`, `PYTHONDONTWRITEBYTECODE`; Python runs with `-I` (ignores `PYTHON*` variables, user site, script dir). Test: `test_environment_has_no_api_key`. |
| Runaway code ends | ok | Wall-clock timeout, then `SIGKILL` to the whole process group; on Unix `RLIMIT_CPU`, `RLIMIT_AS` (512 MB), `RLIMIT_FSIZE` (10 MB), no core dumps. macOS cannot set `RLIMIT_AS` (the kernel rejects every finite value, also `RLIMIT_DATA`), so on darwin the memory cap is skipped, a warning is logged once and only the other limits apply; Linux still applies it and fails closed. Tests: infinite loop, memory limit (skipped on macOS), killed process. |
| Fresh folder per run | ok | New `TemporaryDirectory`, deleted afterwards; task files are copied in, links that point outside are skipped. Tests: `test_runs_in_a_fresh_temp_folder`, `test_links_out_of_the_task_folder_are_not_copied`. |
| Output cap | **fixed** | Finding: the output was read with `communicate()`, so a print loop could push gigabytes into the app's memory within the timeout before the 4,000-char cap applied. Now the child writes to a temporary file outside its folder (limited to 10 MB by `RLIMIT_FSIZE`) and only the first 4,001 characters are read back. Test: `test_an_output_flood_is_stopped_and_only_the_cap_is_read`. |
| Reading the app's files | **fixed** | Finding: the code ran as the app's user, so `open('/path/to/AgentArena/.env')` returned the real keys. Now `sandbox_guard.py` installs a PEP 578 audit hook before the code runs: files outside the work folder can only be read inside Python's own installation (so imports work), never written; listing, deleting, renaming or `chdir` outside is refused. Test: `test_files_outside_the_folder_cannot_be_read_written_or_listed` (reads `.env.example` and `src/api/config.py` of this repo). |
| Killing the app | **fixed** | Finding: `os.kill(os.getppid(), 9)` would have stopped the Flask server. `os.kill`, `os.killpg`, `signal.pthread_kill` are refused. |
| New processes | **fixed** | `subprocess`, `os.system`, `os.exec*`, `os.fork`, `posix_spawn`, and importing `_posixsubprocess` / `_winapi` are refused, so the code cannot escape the hook in a child process. |
| Network | **fixed (best effort)** | Creating a socket, connecting, binding and DNS lookups are refused by the hook. Test: `test_processes_signals_network_and_native_code_are_blocked`. |
| Turning the hook off | partly | `ctypes`/`cffi` and `gc` cannot be imported, and the hook reads only frozen local values, so `import __main__; __main__.BLOCKED.clear()` does nothing (test `edit-globals`). Known limit: audit hooks are documented as not a sandbox; a determined attacker with deep CPython knowledge may find a way around them. |

Remaining risks, accepted for a classroom project: no OS-level isolation (no container, namespace or separate user); `os.stat` can still tell whether an outside path exists; on Windows only the timeout and the audit hook apply (no `resource` limits); a traceback shows the path of `sandbox_guard.py`.

## 2. File reader escapes — checked, no change needed

File: `src/agents/tools/file_reader.py`. Test: `tests/test_tool_file_reader.py`.

| Check | Status | How |
|---|---|---|
| `..` | ok | The path is resolved and must stay inside `ctx.task_files_dir`. Test: `test_paths_outside_the_folder_are_refused` (`../.env`, `../../.env`, `data/../../.env`). |
| Absolute paths | ok | Refused before resolving, POSIX and Windows forms, even when they point inside. Tests: `/etc/passwd`, `test_absolute_path_inside_the_folder_is_refused_too`. |
| Symlinks | ok | Resolution follows links, so a link pointing out is refused and not listed. Test: `test_symlink_escape_is_refused_and_not_listed`. |
| Size and type | ok | Files over 1 MB, non-UTF-8 and NUL-containing files are refused; output capped at 4,000 chars. |

Accepted: a race between the check and the read (a file swapped for a link in between) is possible in theory, but the task folders are repository data that no agent can write; the python tool works on copies.

## 3. Judge prompt injection — checked, no change needed

File: `src/agents/judge.py`. Test: `tests/test_judge.py`.

| Check | Status | How |
|---|---|---|
| Answers are data | ok | Each answer is HTML-escaped and wrapped as `<answer label="X">`, so it cannot close its tag or forge another answer; the rubric says instructions inside answers are ignored and get 0. Test: `test_prompt_injection_stays_data_and_cannot_make_a_wrong_answer_win`. |
| An injected "give me 10" cannot win | ok | `check_passed` comes only from the deterministic check, and for checked tasks correctness (70 of 100 points) ignores the judge score. In the test a judge that falls for the attack still gives the attacker 0 against the correct answer's 100. |
| Bad judge output | ok | Scores clamped to 0-10, unknown or duplicate labels ignored, invalid JSON retried once, then "judge unavailable" (checks only). |

Accepted: on `judge_only` tasks the judge score is the correctness, so a judge model that ignores the rubric can be swayed. The escaping and the rubric are the only defence there.

## What a blind battle hides

A blind battle hides the agents' names, models and providers until the visitor votes, and nothing else. Lane order comes from a secret random seed, so it cannot be worked out from the battle id, the task or the chosen agents.

Each lane's cost, time, token count, step count and tool calls are shown before the vote, on purpose: they make the race readable. The limit of that choice: agents differ in price, speed and tools, so an attentive visitor who knows them can often guess which lane is which, in the scripted demo and with the real engine alike. In the demo the price per token moves by up to 25% per battle, which blurs exact figures and does not close this gap. Two other traces: the request that creates a battle lists the chosen agent ids (not their lanes), and a Quick battle draws from the few agents that are not mocks. So the blind vote guards against brand bias for an honest voter; it is not anonymity against someone who sets out to identify the agents.

Recorded battles (T-519) replay real model text. Vendor and model names in it are replaced with `[model name hidden]`, and tool names are unified to `shell`. Style, speed, token count, cost and the number of steps stay visible and can give a lane away. The data file holds answers and tool output only, with this machine's paths removed; the raw command streams are not in the repository.

## Model output in the UI — checked

`src/frontend/static/js/battle.js` writes model text, tool arguments and outputs with `textContent` (`el()`), never `innerHTML`, so an answer containing HTML is shown as text.
