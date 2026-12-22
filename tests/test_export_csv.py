"""CSV exports (S-12): the writer, the leaderboard file and the vote file."""

import csv
import io

from src.api import create_app
from src.api.config import TestConfig
from src.api.services.export import BOM, csv_cell, to_csv
from tests.demo_helpers import read_stream


def parse(text):
    assert text.startswith(BOM)
    return list(csv.reader(io.StringIO(text[len(BOM) :], newline="")))


def test_cells_keep_numbers_and_defuse_formulas():
    assert csv_cell(None) == ""
    assert csv_cell(True) == "yes" and csv_cell(False) == "no"
    assert csv_cell(-3) == "-3" and csv_cell(0.25) == "0.25"
    assert csv_cell("=HYPERLINK(1)") == "'=HYPERLINK(1)"
    for risky in ("+1", "-x", "@SUM(A1)", "\tcmd", "\rcmd"):
        assert csv_cell(risky) == "'" + risky
    assert csv_cell("Gemini Flash") == "Gemini Flash"


def test_file_has_bom_crlf_and_rfc_4180_quoting():
    text = to_csv(["name", "note"], [["A, B", 'say "hi"'], ["Çiğdem", "two\nlines"]])
    assert text.startswith(BOM)
    assert text[len(BOM) :].startswith("name,note\r\n")
    assert '"A, B","say ""hi"""\r\n' in text
    assert parse(text) == [["name", "note"], ["A, B", 'say "hi"'], ["Çiğdem", "two\nlines"]]


def test_an_empty_table_is_just_the_header():
    assert parse(to_csv(["a", "b"], [])) == [["a", "b"]]


def download(client, url):
    response = client.get(url)
    assert response.status_code == 200
    assert response.mimetype == "text/csv"
    assert response.headers["Cache-Control"] == "no-store"
    return response, parse(response.get_data(as_text=True))


def test_leaderboard_csv_matches_the_json_board(client):
    rows = client.get("/api/leaderboard?category=math&rank_by=bt").get_json()["rows"]
    response, table = download(client, "/api/leaderboard.csv?category=math&rank_by=bt")
    disposition = response.headers["Content-Disposition"]
    assert disposition.startswith('attachment; filename="agentarena-leaderboard-math-bt-')
    assert disposition.endswith('.csv"')
    header, body = table[0], table[1:]
    assert header[:4] == ["position", "agent", "provider", "elo"]
    assert len(body) == len(rows)
    for position, (line, row) in enumerate(zip(body, rows, strict=True), start=1):
        cell = dict(zip(header, line, strict=True))
        assert cell["position"] == str(position)
        assert cell["agent"] == row["display_name"]
        assert cell["elo"] == str(row["elo"])
        assert cell["bradley_terry"] == str(row["bt_rating"])
        assert cell["wins"] == str(row["wins"])


def test_leaderboard_csv_rejects_what_the_json_board_rejects(client):
    for query in ("category=arena_hard", "category=nope", "rank_by=luck"):
        response = client.get(f"/api/leaderboard.csv?{query}")
        assert response.status_code == 400
        assert response.get_json()["error"]["code"] == "bad_request"


def finished_and_voted(client, pick=0, agent_ids=(1, 2, 3)):
    body = {"task_id": 1, "agent_ids": list(agent_ids)}
    battle_id = client.post("/api/battles", json=body).get_json()["battle_id"]
    read_stream(client, battle_id)
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    pid = None if pick is None else parts[pick]["id"]
    client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": pid})
    return battle_id, parts


def test_votes_csv_lists_my_vote_with_names_and_hides_it_from_others():
    app = create_app(TestConfig)
    alice, bob = app.test_client(), app.test_client()
    battle_id, _ = finished_and_voted(alice, pick=1)
    names = [
        p["display_name"] for p in alice.get(f"/api/battles/{battle_id}").get_json()["participants"]
    ]
    response, table = download(alice, "/api/votes.csv")
    assert response.headers["X-Votes-Hidden"] == "0"
    assert response.headers["Content-Disposition"].startswith(
        'attachment; filename="agentarena-votes-all-'
    )
    header, (line,) = table[0], table[1:]
    cell = dict(zip(header, line, strict=True))
    assert cell["battle_id"] == str(battle_id)
    assert [cell["lane_a"], cell["lane_b"], cell["lane_c"]] == names and cell["lane_d"] == ""
    assert cell["human_pick"] == names[1] and cell["your_vote"] == "yes"
    assert cell["human_agrees_with_judge"] in ("yes", "no")
    response, table = download(bob, "/api/votes.csv")
    assert table == [header] and response.headers["X-Votes-Hidden"] == "1"
    assert not any(name in response.get_data(as_text=True) for name in names)


def test_votes_csv_writes_tie_and_filters_by_category(client):
    finished_and_voted(client, pick=None)
    _, table = download(client, "/api/votes.csv")
    cell = dict(zip(table[0], table[1], strict=True))
    assert cell["human_pick"] == "tie"
    _, other = download(client, "/api/votes.csv?category=code")
    category = client.get("/api/tasks/1").get_json()["task"]["category"]
    assert (len(other) == 1) == (category != "code")
    assert client.get("/api/votes.csv?category=nope").status_code == 400


def test_leaderboard_page_offers_both_downloads(client):
    html = client.get("/leaderboard").get_data(as_text=True)
    for link_id, url in (("csvBoard", "/api/leaderboard.csv"), ("csvVotes", "/api/votes.csv")):
        start = html.index(f'id="{link_id}"')
        tag = html[html.rindex("<a", 0, start) : html.index(">", start)]
        assert f'href="{url}"' in tag and " download " in tag
