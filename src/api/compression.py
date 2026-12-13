"""Gzip for text responses (R-05): pages, CSS, JS, JSON and SVG.

The vendored Bootstrap CSS alone is 227 KB as sent before; gzipped it is about 31 KB. Only
clients that send `Accept-Encoding: gzip` get it, streamed responses (the SSE battle stream)
and small bodies are left alone, and static files are compressed once per version (ETag).
"""

import gzip

from flask import request

MIN_SIZE = 1024  # below this the gzip header costs more than it saves
TYPES = ("text/", "application/json", "application/javascript", "image/svg+xml")
_static_cache = {}  # (path, etag) -> gzipped bytes; a handful of vendored and own files


def compressible(response):
    return (
        response.status_code == 200
        and (not response.is_streamed or response.direct_passthrough)  # send_file is a file
        and "Content-Encoding" not in response.headers
        and (response.mimetype or "").startswith(TYPES)
        and response.mimetype != "text/event-stream"
    )


def gzip_response(response):
    """`after_request` hook: gzip the body when the client accepts it."""
    if "gzip" not in request.headers.get("Accept-Encoding", "").lower():
        return response
    if not compressible(response):
        return response
    response.direct_passthrough = False  # send_file bodies are read once into memory here
    body = response.get_data()
    if len(body) < MIN_SIZE:
        return response
    etag = response.headers.get("ETag")
    key = (request.path, etag) if etag and request.path.startswith("/static/") else None
    packed = _static_cache.get(key) if key else None
    if packed is None:
        packed = gzip.compress(body, compresslevel=6, mtime=0)
        if key:
            _static_cache[key] = packed
    response.set_data(packed)
    response.headers["Content-Encoding"] = "gzip"
    response.headers["Content-Length"] = str(len(packed))
    vary = [v.strip() for v in response.headers.get("Vary", "").split(",") if v.strip()]
    if "Accept-Encoding" not in vary:
        response.headers["Vary"] = ", ".join([*vary, "Accept-Encoding"])
    return response
