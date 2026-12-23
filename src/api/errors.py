"""One JSON error shape for every error under /api/ (T-502, PLAN.md section 8).

Page routes keep Flask's own pages, and the styled 404.html for an unknown page.
"""

from flask import jsonify, render_template, request
from flask_wtf.csrf import CSRFError
from werkzeug.exceptions import HTTPException, InternalServerError

from .demo_store import DemoStoreError

# HTTP status -> the `code` field the frontend switches on
CODES = {
    400: "bad_request",
    401: "unauthorized",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "too_large",
    429: "rate_limited",
    500: "server_error",
}

MESSAGES = {
    404: "That API route does not exist",
    405: "That method is not allowed on this route",
    413: "The request body is too large",
    500: "Something went wrong on the server",
}


def error_response(status, code, message):
    return jsonify({"error": {"code": code, "message": message}}), status


def is_api():
    return request.path.startswith("/api/")


def register(app):
    """Attach the handlers to `app`."""

    @app.errorhandler(DemoStoreError)
    def store_error(err):
        response = error_response(err.status, err.code, err.message)
        if err.retry_after is not None:
            response[0].headers["Retry-After"] = str(err.retry_after)
        return response

    @app.errorhandler(CSRFError)
    def csrf_error(err):
        # a missing, expired or foreign token on an account route (S-06): fetch a new one
        if not is_api():
            return err
        return error_response(400, "csrf_failed", "Missing or invalid CSRF token, reload the page")

    @app.errorhandler(404)
    def not_found(err):
        if is_api():
            return error_response(404, "not_found", MESSAGES[404])
        return render_template("404.html"), 404

    @app.errorhandler(HTTPException)
    def http_error(err):
        if not is_api():
            return err
        response = error_response(
            err.code, CODES.get(err.code, "error"), MESSAGES.get(err.code, err.name)
        )
        for name, value in err.get_headers():
            if name == "Allow":  # a 405 says which methods the route takes
                response[0].headers[name] = value
        return response

    @app.errorhandler(Exception)
    def server_error(err):
        # an unexpected exception: log it with its traceback, keep the traceback out of the body
        app.logger.exception("Unhandled error on %s %s", request.method, request.path)
        if is_api():
            return error_response(500, "server_error", MESSAGES[500])
        return InternalServerError()


def is_text(value: str) -> bool:
    """False for a string with an unpaired surrogate: JSON allows it, UTF-8 cannot hold it."""
    return value.encode("utf-8", "ignore").decode("utf-8") == value
