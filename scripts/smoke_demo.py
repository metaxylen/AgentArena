"""Integration smoke check for the running demo app (T-306).

Start the app (`python run.py`), then run `python scripts/smoke_demo.py` in a second terminal.
It walks the API part of the demo checklist in `docs/demo-checklist.md` with two visitors
(two cookie jars) and prints one PASS or FAIL line per check. Standard library only.

    python scripts/smoke_demo.py --base http://127.0.0.1:5000

Exit code 0 means every check passed. It creates two battles and casts two votes, so run
`flask --app run demo-reset` afterwards if the demo should start from the warm-start data.
"""

import argparse
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request

PAGES = ("/", "/arena", "/leaderboard", "/tasks", "/about", "/login", "/register")


class Visitor:
    """One browser session: its own cookie jar, so its own visitor id (T-208)."""

    def __init__(self, base):
        self.base = base.rstrip("/")
        jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def request(self, path, body=None, headers=None):
        """Return (status, decoded body); JSON bodies are parsed."""
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers=headers or {})
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with self.opener.open(req, timeout=60) as resp:
                status, raw, kind = resp.status, resp.read(), resp.headers.get_content_type()
        except urllib.error.HTTPError as err:
            status, raw, kind = err.code, err.read(), err.headers.get_content_type()
        text = raw.decode("utf-8", "replace")
        return status, json.loads(text) if kind == "application/json" else text


def stream_events(text):
    """Parse an SSE body into [(id, type, payload)]."""
    events = []
    for block in text.strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        if "event" in fields:
            events.append((int(fields["id"]), fields["event"], json.loads(fields["data"])))
    return events


def run_checks(base):
    """Run every check; return a list of (name, passed, detail)."""
    results = []

    def check(name, passed, detail=""):
        results.append((name, bool(passed), detail))
        return passed

    alice, bob = Visitor(base), Visitor(base)
    for page in PAGES:
        status, _ = alice.request(page)
        check(f"page {page}", status == 200, f"status {status}")
    status, _ = alice.request("/battle/999999")
    check("unknown battle page is 404", status == 404, f"status {status}")
    status, body = alice.request("/api/health")
    check("health", status == 200 and body == {"status": "ok"}, str(body))

    _, before = alice.request("/api/stats")
    _, agents = alice.request("/api/agents")
    enabled = [a["id"] for a in agents["agents"] if a["enabled"]]
    battles = {}
    for count in (2, 4):
        status, body = alice.request("/api/battles", {"task_id": 1, "agent_ids": enabled[:count]})
        if check(f"start a battle with {count} agents", status == 201, str(body)):
            battles[count] = body["battle_id"]
    if len(battles) < 2:
        return results
    battle_id = battles[2]

    _, state = alice.request(f"/api/battles/{battle_id}")
    hidden = all(p["final_answer"] is None and p["score"] is None for p in state["participants"])
    check("answers and scores stay hidden before the verdict", hidden)

    status, text = alice.request(f"/api/battles/{battle_id}/stream?speed=50")
    events = stream_events(text) if status == 200 else []
    types = [e[1] for e in events]
    check("stream ends with battle_finished", types[-1:] == ["battle_finished"], str(types[-3:]))
    check("stream ids count up from 0", [e[0] for e in events] == list(range(len(events))))
    resume_from = len(events) // 2
    status, text = alice.request(
        f"/api/battles/{battle_id}/stream?speed=50", headers={"Last-Event-ID": str(resume_from)}
    )
    resumed = stream_events(text)
    check(
        "stream resumes after Last-Event-ID",
        resumed
        and resumed[0][0] == resume_from + 1
        and len(resumed) == len(events) - resume_from - 1,
        f"first id {resumed[0][0] if resumed else None}",
    )

    _, board_before = alice.request("/api/leaderboard")
    _, state = alice.request(f"/api/battles/{battle_id}")
    first = state["participants"][0]["id"]
    status, body = alice.request(f"/api/battles/{battle_id}/votes", {"participant_id": first})
    check("vote reveals the names", status == 201 and len(body.get("reveal", [])) == 2, str(body))
    status, _ = alice.request(f"/api/battles/{battle_id}/votes", {"participant_id": first})
    check("a second vote by the same visitor is 409", status == 409, f"status {status}")
    _, board_after = alice.request("/api/leaderboard")
    check("the vote moves the leaderboard", board_before["rows"] != board_after["rows"])

    _, other = bob.request(f"/api/battles/{battle_id}")
    names = [p["display_name"] for p in other["participants"]]
    check("a second visitor still sees a blind battle", names == [None, None], str(names))
    status, _ = bob.request(f"/api/battles/{battle_id}/votes", {"participant_id": None})
    check("a second visitor can vote (tie)", status == 201, f"status {status}")

    _, after = alice.request("/api/stats")
    grew = (after["stats"]["battles"] - before["stats"]["battles"] == 2) and (
        after["stats"]["votes"] - before["stats"]["votes"] == 2
    )
    check("stats count the new battles and votes", grew, f"{before['stats']} -> {after['stats']}")
    return results


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="http://127.0.0.1:5000", help="URL of the running app")
    args = parser.parse_args(argv)
    try:
        results = run_checks(args.base)
    except urllib.error.URLError as err:
        print(f"FAIL cannot reach {args.base}: {err.reason}. Is `python run.py` running?")
        return 1
    for name, passed, detail in results:
        print(f"{'PASS' if passed else 'FAIL'} {name}" + ("" if passed else f": {detail}"))
    failed = sum(1 for _, passed, _ in results if not passed)
    print(f"{len(results) - failed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
