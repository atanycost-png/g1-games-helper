"""Teste opt-in: envia jogadas no G1 em perfil temporário sem login."""

import argparse
import tempfile
from pathlib import Path

from playwright.sync_api import Error, sync_playwright

GAMES = [
    "sudoku",
    "dito",
    "soletra",
    "combinado",
    "labirinto",
    "caca-palavras",
    "palavras-cruzadas-mini",
    "palavras-cruzadas",
]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("games", nargs="+", choices=GAMES)
args = parser.parse_args()
failed = []
Path("dist").mkdir(exist_ok=True)
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    ext = Path("extension").resolve()
    ctx = pw.chromium.launch_persistent_context(
        tmp,
        channel="chromium",
        headless=True,
        locale="pt-BR",
        viewport={"width": 1280, "height": 960},
        args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"],
    )
    worker = (
        ctx.service_workers[0]
        if ctx.service_workers
        else ctx.wait_for_event("serviceworker", timeout=8000)
    )
    page = ctx.pages[0]
    tab = worker.evaluate("async()=> (await chrome.tabs.query({active:true}))[0].id")

    def send(action, **fields):
        return worker.evaluate(
            "([tab,msg])=>chrome.tabs.sendMessage(tab,msg)",
            [tab, {"action": action, "opts": {"human": False, "speed": 2}, **fields}],
        )

    for slug in args.games:
        try:
            response = page.goto(
                f"https://g1.globo.com/jogos/{slug}/",
                wait_until="domcontentloaded",
                timeout=40000,
            )
            if not response.ok:
                raise RuntimeError(f"HTTP {response.status}")
            page.set_default_timeout(30000)
            page.wait_for_function(
                "[...document.querySelectorAll('button')].some(b=>/Iniciar|Mais tarde|Fácil/i.test(b.innerText)) || document.querySelector('.board .row,#input,g.cell,.labirinto-canvas__canvas')"
            )
            page.wait_for_timeout(1200)
            opt = (
                page.get_by_text("Gerir opções", exact=True).filter(visible=True).first
            )
            if opt.is_visible():
                opt.click(timeout=5000)
                page.locator("input[type=checkbox]:checked").evaluate_all(
                    "items=>items.forEach(el=>{if(el.checked) el.click()})"
                )
                assert not page.locator("input[type=checkbox]:checked").count()
                page.get_by_text("Confirmar escolhas", exact=True).filter(
                    visible=True
                ).first.click(timeout=5000)
            if slug == "sudoku":
                page.get_by_text("Fácil", exact=True).first.click(timeout=6000)
                page.wait_for_selector("div.cell")
            d = send("detect")
            assert d.get("found"), "tabuleiro não detectado"
            if slug == "sudoku":
                assert 0 < d["empty"] < 81
            r = send("auto")
            page.wait_for_timeout(1500)
            page.screenshot(path=f"dist/live-{slug}.png")
            print(
                slug,
                d["strategy"],
                {
                    k: v
                    for k, v in r.items()
                    if isinstance(v, (int, bool)) or k in ("reason", "erro", "placar")
                },
                flush=True,
            )
            assert r.get("success"), "sem confirmação"
            if slug == "sudoku":
                assert r["filled"] == d["empty"] and send("detect")["empty"] == 0
            elif slug == "dito":
                assert page.locator(".board .row").evaluate_all(
                    "rows=>rows.some(r=>r.querySelectorAll('.correct').length===5)"
                )
            elif slug == "soletra":
                got, total = map(int, r["placar"].split("/"))
                assert got == total > 0
            elif slug == "combinado":
                assert r["gruposResolvidos"] == 4 and r["venceu"]
                assert "Errou!" not in page.locator("body").inner_text()
            elif slug == "labirinto":
                assert r["completo"]
            elif slug == "caca-palavras":
                assert r["confirmadas"] == r["palavras"] > 0
            else:
                assert r["filled"] == r["total"] == d["empty"] > 0 and not r["errors"]
        except (AssertionError, RuntimeError, Error, KeyError, ValueError) as e:
            failed.append(slug)
            print("FAIL", slug, type(e).__name__, str(e)[:120], flush=True)
    ctx.close()
if failed:
    raise SystemExit("Sem confirmação: " + ", ".join(failed))