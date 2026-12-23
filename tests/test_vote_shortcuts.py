"""Vote shortcuts, the judge-agreement line and the step-limit ending on the battle page (T-410)."""

from tests.demo_helpers import make_battle


def _battle_js(client):
    # a Windows checkout may serve CRLF line endings
    return client.get("/static/js/battle.js").get_data(as_text=True).replace("\r\n", "\n")


def test_vote_buttons_get_keys_and_hints(client):
    js = _battle_js(client)
    assert 'btn.setAttribute("aria-keyshortcuts", keys)' in js
    assert 'choice.value === "tie" ? "0 T" : String(idx + 1)' in js
    assert 'el("kbd", "vote-kbd"' in js


def test_shortcuts_skip_text_fields_and_modifiers(client):
    js = _battle_js(client)
    handler = js[js.index('document.addEventListener("keydown"') :]
    assert "hasVoted || voting || e.ctrlKey || e.metaKey || e.altKey" in handler
    assert "INPUT|TEXTAREA|SELECT" in handler
    assert 'panel.classList.contains("d-none")' in handler


def test_agreement_line_uses_the_judge_winner(client):
    js = _battle_js(client)
    assert "agreementText(choice, winnerLabel)" in js
    assert "winnerLabel = ev.winner_label" in js
    # no clear winner from the judge counts as a tie
    assert 'choice === (judgeLabel || "tie")' in js
    # a tie on either side is never called a disagreement
    agreement = js[js.index("function agreementText") : js.index("function storyText")]
    assert agreement.index("!judgeLabel") < agreement.index("disagreed")
    assert agreement.index('choice === "tie" ?') < agreement.index("disagreed")


def test_limit_ending_and_debug_hook(client):
    js = _battle_js(client)
    assert 'ev.type === "agent_finished" && ev.status === "limit"' in js
    assert '"No final answer"' in js
    assert "window.AgentArena.battleDebug = { handleEvent: handleEvent }" in js


def test_battle_page_has_the_agreement_line(client):
    battle_id = make_battle(client)
    html = client.get(f"/battle/{battle_id}").get_data(as_text=True)
    assert 'id="voteAgreement"' in html
    assert "<kbd>0</kbd> or <kbd>T</kbd> a tie" in html
