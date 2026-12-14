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
