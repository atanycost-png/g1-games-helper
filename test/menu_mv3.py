from pathlib import Path
from playwright.sync_api import sync_playwright
import tempfile
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    ext = Path('extension').resolve()
    ctx = pw.chromium.launch_persistent_context(tmp, channel='chromium', headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=8000)
    page = ctx.pages[0]
    page.route('http://localhost/board', lambda r: r.fulfill(path='test/fixture-g1.html', content_type='text/html'))
    page.goto('http://localhost/board')
    tab = worker.evaluate("async()=> (await chrome.tabs.query({active:true}))[0].id")
    def send(action):
        return worker.evaluate('([id,action]) => chrome.tabs.sendMessage(id,{action,opts:{human:false,speed:15}})',[tab,action])
    assert send('hint')['ok']
    page.get_by_text('Próxima dica').click()
    assert send('auto')['success'] and page.evaluate('__checkFixture().correto')
    print(worker.evaluate('chrome.storage.local.get(null)'))
    page.reload()
    popup=ctx.new_page()
    popup.set_default_timeout(6000)
    popup.add_init_script('chrome.tabs.query=async()=>[{id:'+str(tab)+'}]')
    popup.goto(worker.url.replace('background.js','popup.html'))
    popup.wait_for_selector('#acao:enabled')
    popup.click('[data-acao=automatico]')
    popup.locator('#velocidade').fill('2.4')
    for view in ['play','history','games']:
        popup.click('[data-view='+view+']')
        if view=='history':
            popup.wait_for_selector('[data-event=done]')
            assert popup.locator('[data-event=hint]').count()==2
        popup.locator('.popup').screenshot(path='dist/menu-'+view+'.png')
    popup.click('[data-view=settings]')
    popup.locator('.popup').screenshot(path='dist/config.png')
    popup.select_option('[data-pref=layout]', 'compact')
    popup.click('[data-view=play]')
    popup.locator('.popup').screenshot(path='dist/atalho.png')
    popup.click('[data-view=settings]')
    popup.select_option('[data-pref=theme]', 'light')
    popup.select_option('[data-pref=layout]', 'orbit')
    popup.click('[data-view=play]')
    popup.locator('.popup').screenshot(path='dist/claro.png')
    print('PASS extensão real: histórico, popup e resolução em fixture local')
    ctx.close()
