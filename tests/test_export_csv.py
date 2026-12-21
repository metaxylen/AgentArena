"""CSV exports (S-12): the writer, the leaderboard file and the vote file."""

import csv
import io

from src.api.services.export import BOM, csv_cell, to_csv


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
