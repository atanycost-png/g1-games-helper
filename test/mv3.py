from pathlib import Path
from playwright.sync_api import sync_playwright
import tempfile
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    ext = Path('extension').resolve()
    ctx = pw.chromium.launch_persistent_context(tmp, channel='chromium', headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}'])
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=8000)
    page = ctx.pages[0]
    page.route('http://localhost/board', lambda r: r.fulfill(content_type='text/html', body='<canvas width="600" height="480"></canvas>'))
    page.goto('http://localhost/board')
    page.evaluate("""() => {window.events=[]; for (const t of ['mousedown','mouseup','mousemove']) document.addEventListener(t,e=>events.push([t,e.clientX,e.isTrusted]))}""")
    tab = worker.evaluate("async()=> (await chrome.tabs.query({active:true}))[0].id")
    popup = ctx.new_page()
    popup.goto(worker.url.replace('background.js','popup.html'))
    page.bring_to_front()
    page.set_default_timeout(5000)
    popup.evaluate("tabId => {window.job=chrome.runtime.sendMessage({type:'cdpDrag',tabId,plan:{pontos:Array.from({length:100},(_,i)=>({x:50+i,y:90}))},opts:{human:true}})}",tab)
    page.wait_for_function('events.length>6')
    meter = page.locator('#__g1_run progress')
    assert meter.evaluate('p => p.max===99 && p.value>0')
    page.keyboard.press('Alt+Shift+P')
    page.wait_for_timeout(150)
    count=page.evaluate('events.length')
    page.wait_for_timeout(300)
    assert count==page.evaluate('events.length')
    page.keyboard.press('Alt+Shift+P')
    page.wait_for_function(f'events.length>{count+3}')
    page.keyboard.press('Alt+Shift+C')
    result=popup.evaluate('job')
    print(result,page.evaluate('events.slice(-3)'))
    assert result['cancelled'] and page.evaluate('events.at(-1)[0]==="mouseup" && events.at(-1)[2]')
    assert page.locator('#__g1_run').count()==0
    print('PASS MV3 CDP: pausa, retomada, cancelamento e soltura real')
    popup.evaluate("""tabId => {
        const cells = Array.from({length:6}, (_,i)=>({x:60+i*30,y:100,value:1}));
        window.job=chrome.runtime.sendMessage({type:'cdpFill', tabId,
            plan:{cells,numpad:{1:{x:400,y:300}}}, opts:{human:false}});
    }""", tab)
    page.wait_for_function('events.some(e=>e[0]==="mouseup" && e[1]===400)')
    assert meter.evaluate('p=>p.max===6')
    page.keyboard.press('Alt+Shift+P')
    page.wait_for_timeout(190)
    count = page.evaluate('events.length')
    page.wait_for_timeout(300)
    assert count == page.evaluate('events.length')
    page.keyboard.press('Alt+Shift+P')
    result = popup.evaluate('job')
    print(result)
    assert result['success'] and result['done']==6
    assert page.evaluate('events.filter(e=>e[0]==="mouseup" && e[1]===400 && e[2]).length')==6
    print('PASS MV3 Sudoku.com: seis entradas no canvas de teste')
    ctx.close()
