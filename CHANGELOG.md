# Changelog

All notable changes to this project are listed here. Versions follow [semantic versioning](https://semver.org/).

## [0.2.0] - 2026-12-11

The first runnable version: the demo app with saved battles, dark mode and 22 tasks.

### Added
- Runnable demo app: the prototype served by Flask with JSON routes, a scripted Server-Sent-Events battle stream, blind votes and the leaderboard (#84, T-109).
- Frozen contracts, shared types and a sample battle stream for the agents (#81, T-103).
- Final scores, winner and Elo as pure, tested functions (#100, T-402 part one).
- `Config` and `TestConfig`, read once from the environment and `.env`, with shared pytest fixtures (#99, T-101).
- Battles and votes saved to `instance/battles.json` and reloaded at startup, a `flask demo-reset` command, and a warm start from `data/demo_battles.json` on a fresh checkout (#101, #105, T-211, T-212).
- Task catalog guide and a seed-data test; four more tasks, 22 in total over math, code, file QA, reasoning and arena-hard (#102, #105, T-106, T-212).
- Dark mode: colour tokens, a theme switch in the navbar and dark styles for every page (#103, #104, T-213-a, T-213-b).
- Clickable static prototype of every page and open Arena reference data (#67, #77, T-007, T-009).
- Frontend rule checker, GitHub Actions CI, pinned requirements and `pyproject.toml` (#78, #80, #83, T-003, T-004, T-005).

### Changed
- Team plan with owners, contracts and tasks, re-split on top of the demo app (#64, #94, T-010).
- Real code owners per area (#66, T-002).

## [0.1.0] - 2026-11-08

### Added
- Project skeleton: Flask backend areas (`src/api`, `src/agents`), frontend area (`src/frontend`) and tests.
- Course rules and git workflow for agents and teammates (`AGENTS.md`, `CLAUDE.md`).
- CODEOWNERS, pull request template and issue templates.
- `.gitignore`, `.env.example` and base `requirements.txt`.
