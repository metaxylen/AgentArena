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


# (header, row key) in the order a reader scans a board: who, how strong, how sure, record
LEADERBOARD_COLUMNS = (
    ("agent", "display_name"),
    ("provider", "provider"),
    ("elo", "elo"),
    ("elo_ci_low", "elo_ci_low"),
    ("elo_ci_high", "elo_ci_high"),
    ("rank_low", "rank_low"),
    ("rank_high", "rank_high"),
    ("bradley_terry", "bt_rating"),
    ("battles", "battles"),
    ("wins", "wins"),
    ("losses", "losses"),
    ("ties", "ties"),
    ("win_rate_pct", "win_rate"),
    ("vote_win_rate_pct", "vote_win_rate"),
    ("avg_score", "avg_score"),
    ("avg_duration_ms", "avg_duration_ms"),
    ("avg_cost_usd", "avg_cost_usd"),
    ("quality_per_dollar", "quality_per_dollar"),
    ("steps_per_solve", "steps_per_solve"),
    ("judge_agreement_pct", "judge_agreement"),
    ("judge_agreement_votes", "judge_agreement_votes"),
)


def leaderboard_csv(rows):
    """`GET /api/leaderboard` rows as a file, in the order given, with a 1-based `position`."""
    header = ["position"] + [name for name, _ in LEADERBOARD_COLUMNS]
    body = [
        [position] + [row[key] for _, key in LEADERBOARD_COLUMNS]
        for position, row in enumerate(rows, start=1)
    ]
    return to_csv(header, body)
