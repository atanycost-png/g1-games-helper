from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chromium')
    page = browser.new_page()
    page.set_default_timeout(3000)
    page.goto(Path('test/fixture-g1.html').resolve().as_uri())
    for name in ['solver','g1common','revelar','content']:
        page.add_script_tag(path='extension/'+name+'.js')
    before = page.evaluate('__checkFixture()')
    assert page.evaluate('typeof __g1Helper.hint') == 'function'
    assert page.evaluate('__g1Helper.hint()')['ok']
    card = page.locator('#__g1_hint')
    assert card.locator('strong').inner_text() == '5'
    card.get_by_text('Próxima dica').click()
    assert card.locator('strong').inner_text() == '2'
    assert before == page.evaluate('__checkFixture()')
    page.evaluate('revelarLimpar(true)')
    assert card.count() == 0
    print('PASS dicas sucessivas de Sudoku sem alterar a grade e limpeza')
    popup = browser.new_page(viewport={'width':375, 'height':730})
    popup.add_init_script("""(() => { window.chrome ??= {}; Object.assign(chrome, {
      storage:{local:{get(keys,cb){cb(JSON.parse(localStorage.prefs||'{}'))}, set(o){localStorage.prefs=JSON.stringify({...JSON.parse(localStorage.prefs||'{}'),...o})}}},
      tabs:{query:async()=>[{id:1,url:'https://g1.globo.com/jogos/sudoku/'}],sendMessage:async(id,m)=>{
        window.last=m;return m.action==='detect'?{found:true,strategy:'g1',filled:38,empty:43}:{ok:true,success:true}}}
    }) })()""")
    popup.goto(Path('extension/popup.html').resolve().as_uri())
    assert popup.locator('#velocidade').count()==1
    popup.click('#dica')
    assert popup.evaluate('last.action')=='hint'
    popup.click('[data-acao=automatico]')
    popup.click('[data-view=settings]')
    popup.uncheck('#fechar-popup')
    popup.click('[data-view=play]')
    popup.locator('#velocidade').fill('2.4')
    popup.reload()
    assert popup.input_value('#velocidade') == '2.4'
    popup.click('#acao')
    assert popup.evaluate('last.opts.speed') == 2.4
    print('PASS popup: dica e velocidade personalizada persistida')
    popup.evaluate("() => {window.chrome.tabs.sendMessage=async(id,m)=>m.action==='detect'?{found:true,strategy:'dito'}:{ok:true}}")
    popup.click('#detectar')
    assert popup.input_value('#velocidade')=='1', 'vazou o ritmo do Sudoku'
    assert popup.locator('[data-acao=assistido]').evaluate("e=>e.classList.contains('on')")
    popup.reload()
    assert popup.input_value('#velocidade')=='2.4'
    print('PASS preferências independentes')

    page.evaluate('void (window.job = __g1Helper.actionAuto({human:false}))')
    page.wait_for_function('__checkFixture().zeros < 41')
    bar = page.locator('#__g1_run')
    assert bar.locator('progress').count()==1
    assert bar.locator('progress').evaluate('p=>p.max===43 && p.value>0')
    assert 'restante' in bar.locator('section').inner_text()
    bar.get_by_text('Pausar',exact=True).click()
    assert 'Pausado' in bar.locator('section').inner_text()
    bar.get_by_text('Cancelar',exact=True).click()
    assert page.evaluate('job')['cancelled']
    print('PASS progresso, ETA e pausa')
    page.evaluate("""() => {
      window.__g1Dito={palavraDeHoje:()=>({palavra:'TESTE'})};
      window.__g1Soletra={loadPuzzle:()=>({word_list:[{word:'MAR'},{word:'AMAR'}]})};
      window.__g1Combinado={loadPuzzle:()=>({}),grupos:()=>[{palavras:['RIO','MAR']}]};
      window.__g1Labirinto={loadPuzzle:()=>({solution_path:[]}),direcoes:()=>'↑↓'};
      window.wsLoadPuzzle=()=>({});
      window.wsSolve=()=>[{palavra:'SOL',casas:[[0,0]]},{palavra:'LUA',casas:[[1,1]]}];
      window.cwLoadAnswer=()=>({sol:{'0,0':'A','1,0':'B'}});
    }""")
    for game, first, second in [('dito','T','E'),('soletra','MAR','AMAR'),('combinado','RIO','MAR'),
                                ('labirinto','↑','↓'),('wordsearch','SOL','LUA'),('crossword','A','B')]:
        assert page.evaluate('strategy=>g1Hint({strategy,cells:[{col:0,row:0},{col:1,row:0}]})',game)['ok']
        assert card.locator('strong').inner_text()==first
        card.get_by_text('Próxima dica').click()
        assert card.locator('strong').inner_text()==second
        card.get_by_text('Fechar').click()
    print('PASS dicas de seis jogos em dados de teste')
    user = browser.new_page(viewport={'width':375,'height':720})
    user.set_default_timeout(4000)
    user.route('http://localhost/jogos/sudoku/', lambda route: route.fulfill(path='test/fixture-g1.html',content_type='text/html'))
    user.goto('http://localhost/jogos/sudoku/')
    src = 'userscript/g1-games-helper.user.js'
    user.add_script_tag(path=src)
    user.click('#__g1u_btn')
    user.locator('#__g1u_card .dial').get_by_text('47%',exact=True).wait_for()
    user.click('#__g1u_card [data-view=settings]')
    user.select_option('#__g1u_card [data-pref=theme]', 'light')
    user.click('#__g1u_card [data-view=play]')
    user.click('#__g1u_hint')
    assert user.locator('#__g1_hint strong').inner_text() == '5'
    user.click('#__g1u_btn')
    user.click('[data-acao=automatico]')
    user.locator('#__g1u_speed').fill('3.2')
    user.reload()
    user.add_script_tag(path=src)
    user.click('#__g1u_btn')
    assert user.input_value('#__g1u_speed') == '3.2'
    assert user.locator('#__g1u_card [data-view=history]').count()==1
    user.click('#__g1u_card [data-view=history]')
    user.locator('#__g1u_history [data-event=hint]').first.wait_for()
    user.click('#__g1u_card [data-view=play]')
    assert user.locator('#__g1u_speed').is_visible()
    assert user.locator('#__g1u_card').get_attribute('data-theme') == 'light'
    user.click('#__g1u_card [data-view=settings]')
    user.select_option('#__g1u_card [data-pref=layout]', 'compact')
    user.click('#__g1u_card [data-view=play]')
    assert user.locator('#__g1u_card [data-quick=hint]').is_visible()
    print('PASS userscript: dica, preferências, histórico, tema e layout')
    browser.close()
