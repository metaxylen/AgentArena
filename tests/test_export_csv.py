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
