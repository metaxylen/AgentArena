# AGENTS.md

Rules for every AI agent (Claude Code, Codex, Cursor, Copilot, ChatGPT, Gemini) and every human working in this repo. The course rules come from the SENG 461 slides (Git_3.pdf, "Git and GitHub Best Practices for a Multi-Developer Web Project"). The project grade looks at the GitHub history itself: commit dates, commit messages, branches and PRs. Keep that history clean.

The teammate you are helping may not know git. You run the git commands for them, explain each one in one plain sentence (in their language, usually Turkish) before you run it, and follow the workflow below exactly.

## The two rules that come first

### Rule 1: sync before you work

Four people push to this repo every day. Work only on the newest code, so nobody rebuilds or overwrites what a teammate already merged. Run this at the start of every session, before starting or resuming any task, and again right before every push:

```bash
git fetch origin --prune
git status                          # uncommitted changes? commit them first; never discard them
git checkout main
git pull --ff-only origin main      # main now equals origin/main
```

Then, to resume a task branch, bring it up to date: `git checkout <branch>` and `git rebase origin/main` (use `git merge origin/main` if someone else also pushes to that branch).

The sync is done when `git status -sb` on `main` shows `## main...origin/main` with no `ahead` or `behind`. Tell the human the short hash it is at (`git log -1 --oneline`). If `git pull --ff-only` refuses, local `main` has commits that are not on GitHub: stop, show the human `git log origin/main..main`, and move those commits to a branch; `main` only changes through merged PRs.

### Rule 2: every commit says who and what

The grade reads each person's contribution from the history, so every commit must show who made it and what it changed.

**Who: the author.** Before the first commit of a session, check the identity:

```bash
git config user.name        # the human's full name, as in the table below
git config user.email       # an email verified on the human's own GitHub account
```

If either is wrong or empty, set it with `git config user.name "..."` and `git config user.email "..."` in this repo. GitHub links a commit to an account only through a verified email, so a wrong email makes the work invisible on that person's profile and contribution graph. The author is always the human at the keyboard: never another teammate's name, never an AI name, and no `Co-Authored-By` or "Generated with" lines.

| Person | Name for `user.name` | GitHub |
|---|---|---|
| ALP | Alparslan | `@metaxylen` |
| DORUK | Doruk Bayram Kılıç | `@DorukSanchezz` |
| YIGIT | Yiğit Burak Çetin | `@yigitbc` |
| RAMAZAN | Ramazan Cici | `@ramazancici` |

**What: the message.** Format:

```
type(scope): what changed, in the imperative (T-xxx)

Why it changed, and anything the reviewer should know
(what you tested, what is left for a later task).
```

- `type`: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `style`.
- `scope`: the area, e.g. `ui`, `api`, `store`, `agents`, `judge`, `tools`, `plan`.
- Subject: lowercase after the colon, imperative ("add", "fix", "move"), preferably under 72 characters (the hook rejects more than 90), ending with the task ID from `docs/plan/PLAN.md` in parentheses. Every commit belongs to a task; work that has none gets a task line and issue first (`PLAN.md` section 2).
- Body: required for anything beyond a one-line change; says why, not a list of file names.
- One logical change per commit, and the code works at that commit (tests pass).

Good: `feat(store): add battle save and load to instance/battles.json (T-102)`. Rejected: `update`, `fix`, `wip`, `changes`, `asdf`, `final version`, a subject with no task ID.

After committing, `git log -1 --format='%an <%ae>%n%s'` must show the right person and a message in this format; if not, fix it with `git commit --amend` before pushing. The `.githooks/commit-msg` hook rejects messages that break the format; Step 0 turns it on.

## Project

AgentArena: a live platform where AI agents compete on the same task. Each agent is an LLM with tools (Python execution, file reading, calculator); a judge agent and user votes score accuracy, speed and cost; results feed a leaderboard.

## Plan and task tracking

[`docs/plan/PLAN.md`](docs/plan/PLAN.md) is the team plan: owners, architecture, frozen contracts and every task (`T-xxx`) with its steps, deps and done criterion. Read its section 2 ("How to track work") and follow it whenever the human asks what to do next, starts or finishes a task, or a task's status is unclear.

The short version, so no two people build the same thing:

1. Pick only a task whose owner is your human and whose deps are all `[x]`.
2. Claim its GitHub issue before writing any code: `gh issue edit <issue> --add-assignee @me --add-label "status:in-progress"`. An issue already assigned to someone else is taken; pick another.
3. The task's own PR ticks its line in `PLAN.md` to `[x] ... done by @user (#PR)` and says `Closes #<issue>`.
4. Build against the contracts in `PLAN.md` section 9 and `docs/contracts.md`; a contract change is its own PR approved by Alparslan.

## Course rules (hard constraints)

1. The project solves a problem using AI.
2. Backend is **Flask** (the course allows Flask or FastAPI; this team chose Flask).
3. Frontend is **pure HTML, CSS and JavaScript. Bootstrap is the only library allowed.** No React, Vue, Svelte, jQuery, Tailwind, Chart.js, Three.js, npm frontend packages or build tools. Draw charts and animations with plain JS (Canvas, SVG, CSS).
4. Python libraries on the backend are fine; add each one to `requirements.txt` in the same PR that starts using it.

## Layout and ownership

```
src/api/        Flask app: routes/, models/, services/, config.py
src/agents/     agents, judge, runner and tools/
src/frontend/   templates/ (Jinja HTML) and static/ (css, js, img)
tests/          pytest tests
docs/           project documents
.github/        CODEOWNERS, PR and issue templates
```

`.github/CODEOWNERS` lists who owns each area; GitHub auto-requests their review. Work inside your own area. Keep files small and split by feature (one route file, one JS file, one CSS file per page) so two people rarely edit the same file.

**Shared files** (`src/api/__init__.py`, `src/api/config.py`, `src/frontend/templates/base.html`, `src/frontend/static/css/main.css`, `src/frontend/static/js/main.js`, `requirements.txt`, `run.py`): before editing one, tell the human to announce it in the team chat, and keep the change in its own small PR.

## Workflow: GitHub Flow

- `main` is always working and deployable.
- Every change happens on a **short-lived branch created from `main`** and merges back **only through a Pull Request** with at least 1 approval.
- One branch holds one small, focused piece of work, linked to one GitHub issue.

### Branch age

| Branch age | Status |
|---|---|
| under 1 to 2 days | ideal |
| 3 to 5 days | fine |
| 1 to 2 weeks | warning: split the work or merge what is ready |
| more than 2 weeks | problem: high conflict risk, stale code |

### Step 0: once per computer

```bash
git config user.name "<full name from the Rule 2 table>"
git config user.email "<email verified on your GitHub account>"
git config core.hooksPath .githooks     # turns on the commit message check
gh auth status                          # GitHub CLI login; if missing: gh auth login
```

The identity rules are in Rule 2 above. PR descriptions follow them too: no AI co-author or "Generated with" lines.

### Step 1: start a task

1. The task has an issue on GitHub. If not, create one: `gh issue create --title "feat: <short goal>" --body "<details>"`. Note its number `N`.
2. Sync (Rule 1), then branch from the fresh `main`:

```bash
git checkout -b feature/N-short-name
```

Branch prefixes: `feature/` new feature, `fix/` bug fix, `docs/` documents, `refactor/` restructure without behaviour change, `test/` tests, `chore/` config and tooling. Use lowercase words joined by `-`.

### Step 2: work and commit small

Commit after each logical change, not at the end of the day:

```bash
git status
git add <the files of this change>
git commit                  # the editor opens: write subject + body as in Rule 2
```

The message format and the identity check are in Rule 2. Check `git status` and `git diff --staged` before every commit so only the intended files go in.

### Step 3: stay in sync with main (at least daily)

```bash
git fetch origin
git rebase origin/main      # or: git merge origin/main
```

Rebasing rewrites only your own branch, which is safe while nobody else works on it. If someone else also pushes to your branch, use `git merge origin/main` instead.

### Step 4: push and open a PR

```bash
python -m pytest            # tests pass before every push
git push -u origin feature/N-short-name
```

After a rebase, a branch that was already pushed needs `git push --force-with-lease`, and only on your own branch.

Open the PR:

```bash
gh pr create --base main --fill
```

Then edit the description to complete `.github/pull_request_template.md`: what, why, how to test, screenshots for UI changes, and `Closes #N` so the issue closes on merge. Keep the PR under ~400 changed lines; split bigger work into several PRs.

### Step 5: review and merge

- The reviewer checks logic, tests, security and readability, and reviews promptly (same or next day) with constructive comments.
- The author fixes comments with new commits on the same branch and pushes.
- Before merging, the branch must be up to date with `main` (Step 3). Merge on GitHub with the "Create a merge commit" button, or `gh pr merge --merge`.
- After merging, the branch is deleted (the repo does this automatically). Locally:

```bash
git checkout main
git pull origin main
git branch -d feature/N-short-name
```

## Merge conflicts

Conflicts are normal; keep them small by syncing daily and keeping branches short. When git reports a conflict:

1. Run `git status` to list the conflicted files.
2. In each file, find the markers: `<<<<<<< HEAD` (your side), `=======`, `>>>>>>>` (the incoming side). Decide which lines to keep, possibly combining both, and delete every marker line. VS Code's merge editor shows this clearly.
3. If the conflict touches a teammate's code and the right result is unclear, stop and ask the human to check with that teammate before choosing.
4. Run the tests, then `git add <file>` and finish with `git rebase --continue` (during a rebase) or `git commit` (during a merge).
5. To give up and return to the state before: `git rebase --abort` or `git merge --abort`.

## Things to avoid

| Don't | Why |
|---|---|
| commit directly to `main` | bypasses review (main is protected) |
| `git push --force` on `main` or a shared branch | overwrites teammates' work |
| huge "update everything" commits | hard to review and revert |
| commit build output, `venv/`, `__pycache__/` or `node_modules/` | bloats the repo and causes conflicts |
| commit secrets (API keys, `.env`, passwords) | security breach risk |
| leave PRs open for weeks | guarantees conflicts and stale code |
| commit broken, non-working code to a shared branch | breaks everyone's `main` |

Destructive commands (`git reset --hard`, `git clean -fd`, `git branch -D`, `git push --force`, `git checkout -- .`) lose work. Before running one, explain what will be lost and get the human's explicit yes.

## Secrets

Real keys live only in `.env` (gitignored); `.env.example` lists the variable names with empty values. If a secret is ever committed or pushed, **rotate it immediately**: revoke the key in the provider's dashboard and create a new one. Deleting the commit is not enough.

## Releases

- Versions follow semantic versioning: `vMAJOR.MINOR.PATCH` (e.g. `v1.4.2`).
- Tag a release on `main`: `git tag -a v1.4.2 -m "Release 1.4.2"` then `git push origin v1.4.2`.
- Publish it as a GitHub Release with a changelog (new features, bug fixes, breaking changes): `gh release create v1.4.2 --title "v1.4.2" --notes-file <notes>`, and add the same entry to `CHANGELOG.md`.
