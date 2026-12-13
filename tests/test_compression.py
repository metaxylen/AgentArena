"""Gzip for text responses (R-05)."""

import gzip

GZ = {"Accept-Encoding": "gzip, deflate"}


def test_static_css_is_gzipped_when_accepted(client):
    plain = client.get("/static/vendor/bootstrap/bootstrap.min.css")
    packed = client.get("/static/vendor/bootstrap/bootstrap.min.css", headers=GZ)
    assert "Content-Encoding" not in plain.headers
    assert packed.headers["Content-Encoding"] == "gzip"
    assert "Accept-Encoding" in packed.headers["Vary"]
    assert int(packed.headers["Content-Length"]) < len(plain.data) / 4
    assert gzip.decompress(packed.data) == plain.data
    again = client.get("/static/vendor/bootstrap/bootstrap.min.css", headers=GZ)
    assert again.data == packed.data  # served from the per-ETag cache


def test_pages_and_json_are_gzipped(client):
    for url in ("/", "/api/tasks"):
        resp = client.get(url, headers=GZ)
        assert resp.headers["Content-Encoding"] == "gzip", url
        assert gzip.decompress(resp.data)


def test_small_binary_and_streamed_responses_are_left_alone(client):
    assert "Content-Encoding" not in client.get("/api/health", headers=GZ).headers
    font = client.get("/static/fonts/inter-latin-wght-normal.woff2", headers=GZ)
    assert "Content-Encoding" not in font.headers
    battle = client.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2]})
    stream = client.get(f"/api/battles/{battle.get_json()['battle_id']}/stream", headers=GZ)
    assert "Content-Encoding" not in stream.headers
    stream.close()
    missing = client.get("/nope", headers=GZ)
    assert missing.status_code == 404 and "Content-Encoding" not in missing.headers
