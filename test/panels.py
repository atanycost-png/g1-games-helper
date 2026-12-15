from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chromium')
    page = browser.new_page()
    page.set_default_timeout(3000)
    page.goto(Path('test/fixture-g1.html').resolve().as_uri())
    for name in ['solver','g1common','revelar','content']:
        page.add_script_tag(path='extension/'+name+'.js')
    page.evaluate('__g1Helper.hint()')
    host=page.locator('#__g1_hint')
    assert host.get_by_role('button',name='Minimizar').count()==1
    grip=host.locator('[data-grip]').bounding_box()
    page.mouse.move(grip['x']+10,grip['y']+8)
    page.mouse.down()
    page.mouse.move(grip['x']+160,grip['y']-92)
    page.mouse.up()
    assert host.bounding_box()['x']>100
    host.get_by_role('button',name='Minimizar').click()
    assert not host.locator('strong').is_visible()
    host.get_by_role('button',name='Restaurar').click()
    assert host.locator('strong').is_visible()
    print('PASS mover, minimizar e restaurar')
    page.evaluate('void(window.job=__g1Helper.actionAuto({human:false}))')
    page.wait_for_function('__checkFixture().zeros < 43')
    run = page.locator('#__g1_run')
    assert run.get_by_role('button',name='Modo compacto').count()==1
    height = run.bounding_box()['height']
    run.get_by_role('button',name='Modo compacto').click()
    assert run.bounding_box()['height'] < height
    assert '%' in run.locator('section').inner_text()
    run.get_by_text('Pausar',exact=True).click()
    run.get_by_role('button',name='Expandir painel').click()
    assert run.bounding_box()['height'] == height
    run.get_by_text('Cancelar',exact=True).click()
    assert page.evaluate('job')['cancelled']
    print('PASS modo compacto mantém progresso, pausa e cancelamento')
