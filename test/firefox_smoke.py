"""Smoke Firefox: scripts do pacote AMO e userscript em uma grade local."""

import json
from pathlib import Path

from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.firefox.launch()
    for variant in ("firefox", "userscript"):
        page = browser.new_page()
        page.set_default_timeout(6000)
        page.route(
            "http://localhost/jogos/sudoku/",
            lambda r: r.fulfill(path="test/fixture-g1.html", content_type="text/html"),
        )
        page.goto("http://localhost/jogos/sudoku/")
        if variant == "firefox":
            src = Path("dist/firefox")
            manifest = json.loads((src / "manifest.json").read_text())
            page.evaluate("""() => {window.chrome={runtime:{onMessage:{addListener(fn){
                window.send = action => new Promise(res=>fn({action}, {}, res));
            }}}}}""")
            for name in manifest["content_scripts"][0]["js"]:
                page.add_script_tag(path=src / name)
            assert page.evaluate("send('hint')")["ok"]
            for action in ["auto", "fill", "plan", "run-start"]:
                assert (
                    page.evaluate("a=>send(a)", action).get("error") == "assistive-only"
                ), action
        else:
            page.add_script_tag(path="userscript/g1-games-helper.user.js")
            page.click("#__g1u_btn")
            page.click("#__g1u_hint")
        page.wait_for_selector("#__g1_hint")
        assert page.evaluate("__checkFixture().zeros") == 43
        print("PASS Firefox", browser.version, variant, "dica sem escrita")
        page.close()
    browser.close()
