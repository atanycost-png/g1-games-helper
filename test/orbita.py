from pathlib import Path
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chromium')
    popup = browser.new_page(viewport={'width':375, 'height':730})
    popup.add_init_script("""(() => { window.chrome ??= {}; Object.assign(chrome, {
      storage:{local:{get(keys,cb){cb(JSON.parse(localStorage.prefs||'{}'))}, set(o){localStorage.prefs=JSON.stringify({...JSON.parse(localStorage.prefs||'{}'),...o})}}},
      tabs:{query:async()=>[{id:1,url:'https://g1.globo.com/jogos/sudoku/'}],sendMessage:async(id,m)=>{
        window.last=m;return m.action==='detect'?{found:true,strategy:'g1',filled:38,empty:43}:{ok:true,success:true}}}
    }) })()""")
    popup.goto(Path('extension/popup.html').resolve().as_uri())
    assert popup.locator('[data-view=settings]').count()==1
    assert popup.locator('.dial').inner_text()=='47%'
    popup.locator('[data-view=settings]').focus()
    popup.keyboard.press('Enter')
    popup.select_option('[data-pref=theme]', 'light')
    popup.select_option('[data-pref=layout]', 'compact')
    popup.reload()
    popup.wait_for_selector('.orbita[data-layout=compact][data-theme=light]')
    assert popup.locator('nav').evaluate('e=>getComputedStyle(e).flexDirection')=='column'
    popup.click('[data-view=settings]')
    popup.select_option('[data-pref=theme]', 'system')
    for scheme in ['light','dark']:
        popup.emulate_media(color_scheme=scheme,reduced_motion='reduce')
        popup.wait_for_selector(f'.orbita[data-theme={scheme}]')
        popup.wait_for_function("!document.getAnimations().length", timeout=500)
        popup.click('[data-view=play]')
        assert not popup.evaluate('document.getAnimations().length')
        popup.click('[data-view=settings]')
    popup.click('[data-view=games]')
    assert popup.locator('.chip svg').count()>=7
    assert not popup.locator('button:visible').evaluate_all('bs=>bs.some(b=>!b.innerText.trim()&&!b.getAttribute("aria-label"))')
    popup.click('[data-view=play]')
    assert popup.locator('[data-quick]').count()==3
    popup.click('[data-quick=hint]')
    assert popup.evaluate('last.action')=='hint'
    assert 'Configurações' in popup.locator('.orbita').aria_snapshot()
    for width in (320,375,768):
        popup.set_viewport_size({'width':width,'height':650})
        assert popup.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
    print('PASS teclado, percentual, temas, persistência, ícones, movimento reduzido e Atalho')
    browser.close()
