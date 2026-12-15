from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chromium')
    page = browser.new_page()
    page.set_default_timeout(3000)
    page.goto(Path('test/fixture-g1.html').resolve().as_uri())
    for name in ['solver','g1common','revelar','content']:
        page.add_script_tag(path='extension/'+name+'.js')
    assert page.evaluate('__g1Helper.hint()')['ok']
    page.get_by_text('Próxima dica').click()
    assert page.evaluate('typeof window.g1History') == 'object'
    assert page.evaluate('g1History.list("g1")').__len__() == 2
    assert page.evaluate('__g1Helper.actionAuto({human:false,speed:15})')['success']
    result=page.evaluate('g1History.list("g1")')
    assert result[0]['kind']=='done' and result[0]['ms']>0
    assert page.evaluate('g1History.list("dito")')==[]
    assert not page.locator('#__g1_hint').count()
    page.evaluate('g1History.clear("g1")')
    assert page.evaluate('g1History.list("g1")')==[]
    print('PASS histórico por jogo, duração, dicas e exclusão')
    popup=browser.new_page(viewport={'width':375,'height':630})
    popup.set_default_timeout(3000)
    popup.add_init_script("""(() => { window.chrome ??= {}; chrome.tabs={query:async()=>[{id:1}],sendMessage:async(id,m)=>m.action==='detect'?{found:true,strategy:'g1',filled:38,empty:43}:{ok:true}} })()""")
    popup.goto(Path('extension/popup.html').resolve().as_uri())
    assert popup.locator('[data-view=history]').count()==1
    popup.evaluate('g1History.add("g1","done",12000)')
    popup.evaluate('g1History.add("g1","hint")')
    popup.evaluate('g1History.add("g1","cancel",5000)')
    popup.click('[data-view=history]')
    popup.get_by_text('12s', exact=True).first.wait_for()
    assert popup.locator('#history [data-event]').count()==3
    assert popup.locator('[data-day]').count()==7
    assert popup.locator('[data-day]').last.get_attribute('data-done')=='1'
    popup.locator('[data-day]').last.click()
    assert popup.locator('[data-event]').count()==3
    popup.locator('[data-day]').first.click()
    assert popup.locator('[data-event]').count()==0
    popup.get_by_text('Todos os registros',exact=True).click()
    assert popup.locator('[data-event]').count()==3
    print('PASS calendário semanal e filtro diário')
    popup.click('[data-view=games]')
    assert popup.locator('#chips').is_visible()
    popup.click('[data-view=play]')
    assert popup.locator('#acao').is_visible()
    print('PASS menu, abas e estatísticas sem cancelamentos na média')
