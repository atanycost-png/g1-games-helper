"""uv run --with playwright python test/controls.py (Chromium instalado)."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
    page = browser.new_page()
    page.goto((ROOT / 'test/fixture-g1.html').as_uri())
    page.evaluate("""() => {
        window.chrome ??= {};
        window.chrome.runtime = {onMessage: {addListener(fn) {
            window.send = msg => new Promise(resolve => fn(msg, {}, resolve));
        }}};
    }""")
    for script in ('solver', 'content'):
        page.add_script_tag(path=ROOT / f'extension/{script}.js')
    page.evaluate('void (window.job = __g1Helper.actionAuto({human:false}))')
    page.wait_for_function('__checkFixture().zeros < 43')
    controls = page.locator('#__g1_run')
    assert controls.count() == 1, 'barra de controle ausente'
    controls.get_by_text('Pausar', exact=True).click()
    zeros = page.evaluate('__checkFixture().zeros')
    assert page.evaluate('send({action:"auto"})')['reason'] == 'busy'
    page.wait_for_timeout(450)
    assert page.evaluate('__checkFixture().zeros') == zeros
    controls.get_by_text('Continuar', exact=True).click()
    page.wait_for_function(f'__checkFixture().zeros < {zeros}')
    page.keyboard.press('Alt+Shift+P')
    controls.get_by_text('Cancelar', exact=True).click()
    assert page.evaluate('job')['cancelled']
    assert not controls.count()
    assert page.evaluate('send({action:"auto",opts:{human:false,speed:20}})')['success']
    assert page.evaluate('__checkFixture().correto')
    assert not controls.count()
    print('PASS pausa, exclusão mútua, retomada, cancelamento, reinício e gabarito')
    token = page.evaluate('send({action:"run-start"})')['id']
    page.keyboard.press('Alt+Shift+P')
    page.evaluate('id => { window.pending = send({action:"run-check",id}) }', token)
    page.keyboard.press('Alt+Shift+C')
    assert not page.evaluate('pending')['ok']
    assert page.evaluate('id => send({action:"run-end",id})', token)['ok']
    assert not page.evaluate('id => send({action:"run-check",id})', token)['ok']
    assert not controls.count()
    print('PASS ponte CDP, cancelamento por teclado e rejeição de sessão antiga')
    page.evaluate("""() => {
      window.wsDetect = () => ({strategy: 'wordsearch'});
      window.wsLoadPuzzle = () => ({suggestions:['SOL']});
      window.wsSolve = () => [{palavra:'SOL',casas:[]}];
      window.wsHighlight = () => ({ok:true, marcadas:3});
      window.wsPlay = () => ({ok:false, marcadas:0, erro:'sem confirmação'});
    }""")
    for action in ('auto', 'fill'):
        result = page.evaluate('action => send({action})', action)
        assert not result['success'] and result['reason'] == 'sem confirmação', result
    page.evaluate('window.wsPlay = () => ({ok:true, marcadas:1})')
    assert page.evaluate('send({action:"auto"})')['confirmadas'] == 1
    page.evaluate('window.wsLoadPuzzle = () => ({suggestions:["SOL","LUA"]})')
    assert not page.evaluate('send({action:"auto"})')['success']
    print('PASS Caça-Palavras: destaca sem confundir com confirmação do jogo')
    page.reload()
    for script in ('solver', 'content'):
        page.add_script_tag(path=ROOT / f'extension/{script}.js')
    page.evaluate("document.querySelectorAll('.btn-key').forEach(b=>b.disabled=true)")
    result = page.evaluate('__g1Helper.actionAuto({human:false,speed:20})')
    assert not result['success'] and result['filled']==0, result
    page.evaluate("document.querySelectorAll('.cell-text').forEach(e=>e.textContent='')")
    assert page.evaluate('__g1Helper.detectGrid() === null')
    print('PASS Sudoku: teclado inativo e grade sem pistas')
    browser.close()