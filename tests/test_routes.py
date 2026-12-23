"""The page routes the calm UI adds (T-512)."""


def test_compare_page_renders_and_is_marked_current(client):
    response = client.get("/compare?agents=1,2")
    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert '<a class="nav-link active" aria-current="page" href="/compare">' in html
    assert '<h1 class="aa-title">Compare</h1>' in html


def test_nav_has_compare_between_arena_and_leaderboard(client):
    html = client.get("/").get_data(as_text=True)
    nav = html[html.index('id="mainNav"') : html.index("</nav>")]
    assert (
        nav.index('href="/arena"') < nav.index('href="/compare"') < nav.index('href="/leaderboard"')
    )


def test_the_data_credits_stay_on_the_about_page(client):
    assert 'href="/about#credits"' in client.get("/").get_data(as_text=True)
    about = client.get("/about").get_data(as_text=True)
    assert 'id="credits"' in about and "CC BY 4.0" in about
