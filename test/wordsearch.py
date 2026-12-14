"""Testa gestos e confirmação no Chromium sem depender do G1."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
    page = browser.new_page()
    page.set_content('<span class="suggestion">SOL</span><svg width="360" height="360" viewBox="-0.5 -0.5 12 12">' + ''.join(
        f'<g transform="translate({i%12} {i//12})"><text>{letter}</text></g>'
        for i, letter in enumerate('SOL' + 'A'*141)) + '</svg>')
    page.add_script_tag(path=Path(__file__).resolve().parents[1] / 'extension/wordsearch.js')
    page.evaluate("""() => {
      const svg = wsFindSvg();
      window.moves = [];
      window.releases = 0;
      window.play = () => wsPlay([{palavra:'SOL', casas:[[0,0],[1,0],[2,0]]}], {human:false});
      svg.onmousedown = () => { moves.length = 0; };
      svg.onmousemove = e => moves.push(Math.floor(e.offsetX / 30));
      svg.onmouseup = () => {
        releases++;
        if (window.accept && moves.join() === '0,1,2') document.querySelector('span').classList.add('matched');
      };
    }""")
    assert page.evaluate('typeof wsPlay') == 'function', 'modo automático ausente'
    rejected = page.evaluate('play()')
    assert not rejected['ok'] and rejected['marcadas'] == 0
    page.evaluate('window.accept = true')
    page.evaluate('window.__g1Run={checkpoint(){}, progress(n,total){window.statusCount=[n,total]}}')
    assert page.evaluate('play()')['marcadas'] == 1
    assert page.evaluate('window.statusCount') == [1,1]
    assert page.evaluate('play()')['ok'] and page.evaluate('releases') == 2
    page.evaluate("() => {document.querySelector('span').classList.remove('matched');moves.length=0;window.__g1Run={checkpoint(){if(moves.length)throw Error('Cancelado')}}}")
    assert page.evaluate('play().catch(e=>e.message)') == 'Cancelado'
    assert page.evaluate('releases') == 3 and page.evaluate('moves') == [0]
    print('PASS Caça-Palavras: rejeição, confirmação, repetição e soltura ao cancelar')
    browser.close()
