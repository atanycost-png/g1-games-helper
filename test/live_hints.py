from playwright.sync_api import sync_playwright
from pathlib import Path
import json, sys
failures = []
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chromium')
    for slug in sys.argv[1:] or ['dito','soletra','combinado','labirinto','palavras-cruzadas','palavras-cruzadas-mini','sudoku','caca-palavras']:
        page=browser.new_page()
        try:
            response=page.goto('https://g1.globo.com/jogos/'+slug+'/',wait_until='domcontentloaded',timeout=22000)
            for name in json.loads(Path('extension/manifest.json').read_text())['content_scripts'][0]['js']:
                page.add_script_tag(path='extension/'+name)
            try:
                page.wait_for_function("[...document.querySelectorAll('button')].some(b=>/Iniciar|Mais tarde|Fácil/i.test(b.innerText))", timeout=20000)
            except Exception as exc:
                print(slug,'espera:',str(exc)[:80],flush=True)
            page.wait_for_timeout(800)
            info=page.evaluate("async()=>{const d=await __g1Helper.actionDetect(); const h=d.found?await __g1Helper.hint():null;return [d.strategy,d.diag?.issues,h,!!document.querySelector('#__g1_hint')]}")
            if not (info[2] and info[2].get('ok') and info[3]): failures.append(slug)
            print(slug,response.status,info, page.locator('body').inner_text()[:95] if not info[-1] else '',flush=True)
        except Exception as err:
            failures.append(slug)
            print(slug,str(err)[:150],flush=True)
        finally: page.close()
    browser.close()
if failures: raise SystemExit("Sem validação: " + ", ".join(failures))
