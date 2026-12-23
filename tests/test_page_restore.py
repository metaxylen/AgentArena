"""Small fixes before the hand-in (T-519): a search with no match, pages restored by Back, and
the Arena reference tab after a failed request. The page scripts run in Node on page_harness.js."""

from tests.test_review_rankings import _get, _page, needs_node


@needs_node
def test_an_empty_task_search_still_names_the_task_start_will_run(client):
    data = {"tasks": _get(client, "/api/tasks"), "agents": _get(client, "/api/agents")}
    out = _page(
        ["arena.js"],
        data,
        "await p.settle();"
        "await p.answer(p.open('/api/tasks'), data.tasks);"
        "await p.answer(p.open('/api/agents'), data.agents);"
        "const line = p.byId('summaryTaskLine');"
        "const before = line.classList.contains('is-listed');"
        "p.byId('taskSearch').value = 'zzzzzzzz'; p.byId('taskSearch').fire('input');"
        "return [before, line.classList.contains('is-listed')];",
    )
    assert out == [True, False]


@needs_node
def test_history_asks_again_when_back_restores_it():
    out = _page(
        ["history.js"],
        {},
        "const before = p.open('/api/battles/history').length;"
        "p.listeners.window.pageshow.forEach((f) => f({ persisted: false }));"
        "const plain = p.open('/api/battles/history').length;"
        "p.listeners.window.pageshow.forEach((f) => f({ persisted: true }));"
        "return [before, plain, p.open('/api/battles/history').length];",
    )
    assert out == [1, 1, 2]


@needs_node
def test_filtered_pending_history_does_not_claim_everything_is_judged():
    out = _page(
        ["history.js"],
        {},
        "await p.answer(p.open('/api/battles/history'), { battles: [], total: 0 });"
        "return p.byId('historyList').textContent;",
        search="?status=pending&category=math",
    )
    assert "No pending battles match these filters." in out


@needs_node
def test_the_task_form_unlocks_when_back_restores_it():
    out = _page(
        ["task_new.js"],
        {},
        "const form = p.byId('taskForm');"
        "const button = form.querySelector('button[type=\"submit\"]');"
        "form.fire('submit'); form.fire('submit');"
        "const locked = [p.open('/api/tasks').length, button.disabled];"
        "p.listeners.window.pageshow.forEach((f) => f({ persisted: true }));"
        "form.fire('submit');"
        "return [...locked, p.open('/api/tasks').length];",
        setup="const form = document.getElementById('taskForm'); const b = {};"
        "form.querySelector = (s) => (s === ':invalid' ? null : b);"
        "form.checkValidity = () => true;"
        "['taskTitle', 'taskPrompt', 'taskCategory', 'taskDifficulty'].forEach((id) => {"
        "const n = document.getElementById(id); n.validity = { valid: true };"
        "n.setCustomValidity = () => {}; });",
    )
    assert out == [1, True, 2]


@needs_node
def test_the_reference_tab_opens_even_when_its_data_failed():
    out = _page(
        ["arena-reference.js"],
        {},
        "await p.answer(p.open('/api/arena-reference'), {}, 500);"
        "p.byId('tabArena').fire('click');"
        "return p.byId('viewArena').hidden;",
        setup="const tab = document.getElementById('tabArena'); tab.dataset.view = 'arena';"
        "document.getElementById('viewArena').hidden = true;"
        "document.querySelectorAll = () => [tab];",
    )
    assert out is False


def test_the_sign_in_forms_load_again_when_back_restores_them(client):
    js = client.get("/static/js/auth.js").get_data(as_text=True)
    assert "if (e.persisted) window.location.reload();" in js
