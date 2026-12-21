"""CSV exports of the public arena data (S-12): the leaderboard and the human votes.

The files are for spreadsheets: UTF-8 with a byte order mark (so Excel reads the names
right), RFC 4180 quoting and CRLF line ends, which the `csv` module gives. A text cell that
starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe, so a
spreadsheet shows it as text instead of running it as a formula (CSV injection, OWASP).
Numbers are never touched: `-3` stays a number.
"""

import csv
import io

BOM = "\ufeff"
FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def csv_cell(value):
    """One cell as text: None is empty, booleans are `yes` / `no`, risky text is defused."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    return "'" + text if text.startswith(FORMULA_START) else text


def to_csv(header, rows):
    """The whole file as one string: BOM, the header line, then one line per row."""
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(header)
    for row in rows:
        writer.writerow([csv_cell(value) for value in row])
    return BOM + out.getvalue()
