"""ETag and 304 Not Modified for the read-only JSON every visitor gets the same (S-13).

The home ticker, the leaderboard and Arena TV fetch the board, the matrix and the stats on a
loop, and most of those answers are the same as the last one. Each of these responses gets a
weak ETag (a hash of its JSON) and `Cache-Control: no-cache`: the browser keeps the body but
asks again every time, sending `If-None-Match`, and gets a bodyless 304 while nothing changed.
A vote changes the JSON, so it changes the tag and the next request gets the new body at once.

Only routes whose answer does not depend on the visitor are listed. Battles, history, the
agent card and the Elo history carry this visitor's own votes or hidden names, and a shared
tag there could let a cache hand one visitor's view to another.
"""

import hashlib

from flask import request

ENDPOINTS = frozenset(
    {
        "api.tasks",
        "api.task",
        "api.agents",
        "api.leaderboard",
        "api.leaderboard_matrix",
        "api.arena_reference",
        "stats.get_stats",
    }
)


def etag_response(response):
    """`after_request` hook; registered after gzip so it runs first, on the plain JSON."""
    if (
        request.method not in ("GET", "HEAD")
        or request.endpoint not in ENDPOINTS
        or response.status_code != 200
        or response.mimetype != "application/json"
    ):
        return response
    # weak: the gzip layer may send the same JSON in another encoding with the same tag
    response.set_etag(hashlib.sha256(response.get_data()).hexdigest()[:32], weak=True)
    response.headers["Cache-Control"] = "no-cache"
    return response.make_conditional(request)
