"""The dark-mode switch is on every page and runs before the first paint (T-213-a)."""

import pytest

PAGES = ["/", "/arena", "/tasks", "/leaderboard", "/login"]


@pytest.mark.parametrize("path", PAGES)
def test_every_page_has_the_theme_switch(client, path):
    html = client.get(path).get_data(as_text=True)
    head = html.split("</head>", 1)[0]
    # theme.js must come before the stylesheets and must not be deferred, or dark mode flashes white
    script = head.index("js/theme.js")
    assert script < head.index("css/main.css")
    tag = head[head.rindex("<script", 0, script) : head.index("</script>", script)]
    assert "defer" not in tag and "async" not in tag
    assert '<meta name="color-scheme" content="light dark">' in head
    assert 'id="themeToggle"' in html and 'aria-pressed="false"' in html


def test_theme_script_is_served(client):
    response = client.get("/static/js/theme.js")
    assert response.status_code == 200
    assert b"aa-theme" in response.data
    response.close()
