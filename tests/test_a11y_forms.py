"""Login and register errors can reach a screen reader (T-305-a).

auth.js points a wrong field at the message with the id `<field id>Error`, so every field
that has a message must have one with that id, and every field must have a label.
"""

import re

import pytest

FIELDS = {
    "/login": ["loginUsername", "loginPassword"],
    "/register": ["regUsername", "regPassword", "regPasswordConfirm"],
}


@pytest.mark.parametrize("path", sorted(FIELDS))
def test_every_field_has_a_label_and_a_linked_error(client, path):
    html = client.get(path).get_data(as_text=True)
    for field in FIELDS[path]:
        assert f'<label for="{field}"' in html, field
        assert re.search(rf'<div class="invalid-feedback" id="{field}Error">[^<]+', html), field


def test_auth_js_links_errors_by_that_id(client):
    js = client.get("/static/js/auth.js").get_data(as_text=True)
    assert 'input.id + "Error"' in js
    assert "aria-invalid" in js and "aria-describedby" in js
