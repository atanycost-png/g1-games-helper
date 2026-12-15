/**
 * ui.js — menu do G1 Games Helper na versão USERSCRIPT
 * ====================================================
 * Na extensão o menu é o popup. Aqui não existe popup, então o menu vive na
 * própria página: um botão flutuante 🧩 que abre um cartão com
 *   • o jogo detectado e a métrica dele,
 *   • o botão de ação (rotulado pelo jogo),
 *   • o ritmo (Humano / Normal / Rápido),
 *   • o atalho para cada jogo suportado,
 *   • o aviso de recurso indisponível quando é o caso (Labirinto).
 *
 * Nada de framework: CSS injetado uma vez + DOM direto. Funciona em Tampermonkey,
 * Violentmonkey, Greasemonkey e afins, e também se o script for injetado à mão
 * (é assim que os testes rodam).
 */

(function () {
  'use strict';

  const UI = {};
  const ID_BTN = '__g1u_btn';
  const ID_CARD = '__g1u_card';
  const ID_CSS = '__g1u_css';
  const scope = location.pathname.split('/').filter(Boolean)[1] || 'menu';
  const CHAVE_RITMO = '__g1u_ritmo:' + scope;
  const CHAVE_ACAO = '__g1u_acao_modo:' + scope;

  const JOGOS = [
    { id: 'dito', nome: 'Dito', emoji: '🐴', acao: 'Resolver a palavra do dia', ver: 'Mostrar a palavra do dia', url: '/jogos/dito/' },
    { id: 'soletra', nome: 'Soletra', emoji: '🔤', acao: 'Digitar as palavras', ver: 'Mostrar as palavras', url: '/jogos/soletra/' },
    { id: 'combinado', nome: 'Combinado', emoji: '🧩', acao: 'Resolver os 4 grupos', ver: 'Mostrar os grupos', url: '/jogos/combinado/' },
    { id: 'labirinto', nome: 'Labirinto', emoji: '🌀', acao: 'Mostrar o caminho (você traça)', ver: 'Mostrar o caminho', url: '/jogos/labirinto/' },
    { id: 'wordsearch', nome: 'Caça-Palavras', emoji: '🔎', acao: 'Selecionar as palavras', ver: 'Destacar as palavras', url: '/jogos/caca-palavras/' },
    { id: 'crossword', nome: 'Cruzadas', emoji: '⬜', acao: 'Preencher o tabuleiro', ver: 'Mostrar as letras', url: '/jogos/palavras-cruzadas/' },
    { id: 'g1', nome: 'Sudoku (G1)', emoji: '🔢', acao: 'Resolver e preencher', ver: 'Mostrar os números', url: '/jogos/sudoku/' }
  ];

  const MODOS_ACAO = {
    assistido: 'a solução aparece, quem joga é você',
    automatico: 'o helper joga por você'
  };

  // o Sudoku.com NÃO entra: o preenchimento dele depende de input real
  // (chrome.debugger), que não existe em userscript.

  const CORES = {
    dito: '#4FC3F7', soletra: '#FFD54F', combinado: '#81C784',
    labirinto: '#FF8A65', wordsearch: '#BA68C8', crossword: '#4DB6AC', g1: '#F06292'
  };

  const RITMOS = {
    humano: { human: true, speed: 1, nota: 'pausas e movimento naturais' },
    normal: { human: true, speed: 1.8, nota: 'mais rápido' },
    rapido: { human: false, speed: 3, nota: 'sem pausas' }
  };

  UI.modo = 'humano';          // ritmo (só importa no modo automático)
  UI.modoAcao = 'assistido';   // assistido = só mostra | automatico = joga
  UI.jogo = null;
  UI.detectado = null;

  // ── persistência (GM_* quando existir, senão localStorage) ─────────────────

  function ler(chave, padrao) {
    try {
      if (typeof GM_getValue === 'function') return GM_getValue(chave, padrao);
      const v = localStorage.getItem(chave);
      return v == null ? padrao : v;
    } catch (e) { return padrao; }
  }

  function gravar(chave, valor) {
    try {
      if (typeof GM_setValue === 'function') { GM_setValue(chave, valor); return; }
      localStorage.setItem(chave, String(valor));
    } catch (e) { /* modo privado bloqueia */ }
  }

  // ── CSS ────────────────────────────────────────────────────────────────────

  function injetarCss() {
    if (document.getElementById(ID_CSS)) return;
    const s = document.createElement('style');
    s.id = ID_CSS;
    s.textContent = menuStyles + `
#${ID_BTN}{position:fixed;right:16px;bottom:16px;z-index:2147483646;width:48px;height:48px;
  border-radius:14px;border:0;cursor:pointer;padding:0;background:none;box-shadow:0 6px 20px #0004}
#${ID_BTN} svg{width:100%;height:100%;display:block}
#${ID_CARD}{position:fixed;right:12px;bottom:74px;z-index:2147483647;width:min(370px,calc(100vw - 24px));
  max-height:calc(100dvh - 86px);overflow:auto;border-radius:16px;box-shadow:0 12px 36px #0005}
#${ID_CARD} [hidden],#${ID_CARD}[hidden]{display:none!important}`;
    (document.head || document.documentElement).appendChild(s);
  }

  // ── o cartão ───────────────────────────────────────────────────────────────

  function el(tag, css) { const e = document.createElement(tag); if (css) e.style.cssText = css; return e; }

  function montar() {
    injetarCss();

    if (!document.getElementById(ID_BTN)) {
      const b = el('button');
      b.id = ID_BTN;
      b.title = 'G1 Games Helper';
      b.setAttribute('aria-label','G1 Games Helper');
      b.setAttribute('aria-expanded','false');
      b.onclick = () => UI.alternar();
      document.body.appendChild(b);
    }

    if (!document.getElementById(ID_CARD)) {
      const c = el('div');
      c.id = ID_CARD;
      c.hidden = true;
      c.className = 'orbita';
      c.innerHTML = menuTemplate;
      document.body.appendChild(c);
      document.getElementById(ID_BTN).replaceChildren(c.querySelector('.brandmark svg').cloneNode(true));
      UI.displayGame = window.g1Menu.mount(c, apply => {
        try { apply(JSON.parse(ler('__g1u_appearance','{}'))); } catch { apply({}); }
      }, settings => gravar('__g1u_appearance',JSON.stringify(settings)));
      c.querySelector('#__g1u_detectar').onclick = () => UI.detectar();
      c.querySelector('#__g1u_limpar').onclick = () => { window.revelarLimpar(true); UI.log('Marcas removidas.'); };
      const tabs = c.querySelectorAll('[data-view]');
      for (const tab of tabs) tab.onclick = () => {
        for (const t of tabs) {
          t.setAttribute('aria-pressed',String(t === tab));
          c.querySelector('#__g1u_' + t.dataset.view).hidden = t !== tab;
        }
        if (tab.dataset.view === 'history') window.g1ShowHistory(c.querySelector('#__g1u_history'), UI.jogo);
      };

      c.querySelector('#__g1u_fechar').onclick = () => UI.fechar();
      c.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !e.defaultPrevented) UI.fechar();
        e.stopPropagation();
      });
      c.querySelector('#__g1u_acoes').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-acao]');
        if (!b) return;
        UI.modoAcao = b.dataset.acao;
        gravar(CHAVE_ACAO, UI.modoAcao);
        UI.pintarAcao();
      });
      c.querySelector('#__g1u_seg').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-modo]');
        if (!b) return;
        UI.modo = b.dataset.modo;
        gravar(CHAVE_RITMO, UI.modo);
        UI.pintarRitmo();
      });
      c.querySelector('#__g1u_chips').addEventListener('click', (e) => {
        const b = e.target.closest('.chip');
        if (!b) return;
        const j = JOGOS.find(x => x.id === b.dataset.id);
        if (j) window.open(j.url, '_blank');
      });
      c.querySelector('#__g1u_acao').onclick = () => UI.executar();
      c.querySelector('#__g1u_hint').onclick = async () => {
        const result = await window.__g1Helper.hint();
        if (result.ok) UI.fechar(); else UI.log(result.erro);
      };
      const slider = c.querySelector('#__g1u_speed');
      slider.value = ler('__g1u_speed:' + scope, 1);
      slider.oninput = () => {
        UI.modo = 'personalizado';
        gravar(CHAVE_RITMO, UI.modo);
        gravar('__g1u_speed:' + scope, slider.value);
        UI.pintarRitmo();
      };
    }

    UI.pintarRitmo();
    UI.pintarChips();
  }

  /** Reflete o modo de ação escolhido (só mostrar x resolver). */
  UI.pintarAcao = function () {
    const card = document.getElementById(ID_CARD);
    if (!card) return;
    [...card.querySelectorAll('#__g1u_acoes button')].forEach(b => {
      b.classList.toggle('on', b.dataset.acao === UI.modoAcao);
    });
    const n = card.querySelector('#__g1u_acao_nota');
    if (n) n.textContent = MODOS_ACAO[UI.modoAcao] || '';
    // o ritmo só faz diferença quando o helper joga
    const blocoRitmo = card.querySelector('#__g1u_seg');
    if (blocoRitmo) blocoRitmo.parentElement.hidden = UI.modoAcao === 'assistido' && card.dataset.layout !== 'compact';
    // O Atalho sempre permite escolher a velocidade antes de resolver.
    UI.pintarBotao();
  };

  /** Rótulo do botão principal: muda com o jogo E com o modo de ação. */
  UI.pintarBotao = function () {
    const acaoEl = document.getElementById('__g1u_acao');
    if (!acaoEl) return;
    if (!UI.jogo) { acaoEl.textContent = 'Abra um jogo do G1'; acaoEl.disabled = true; return; }
    const assistido = UI.modoAcao === 'assistido' && UI.jogo.ver;
    acaoEl.textContent = assistido ? UI.jogo.ver : UI.jogo.acao;
    acaoEl.disabled = false;
  };

  UI.pintarRitmo = function () {
    const card = document.getElementById(ID_CARD);
    if (!card) return;
    [...card.querySelectorAll('#__g1u_seg button')].forEach(b => {
      b.classList.toggle('on', b.dataset.modo === UI.modo);
    });
    const n = card.querySelector('#__g1u_nota');
    const slider = card.querySelector('#__g1u_speed');
    if (RITMOS[UI.modo]) slider.value = RITMOS[UI.modo].speed;
    if (n) n.textContent = slider.value.replace('.', ',') + '×' + (UI.modo === 'rapido' ? ' · direto' : ' · gradual');
  };

  UI.pintarChips = function () {
    const box = document.getElementById('__g1u_chips');
    if (!box) return;
    box.innerHTML = JOGOS.map(j =>
      `<button class="chip${UI.jogo && UI.jogo.id === j.id ? ' on' : ''}" data-id="${j.id}">
         <span>${j.nome}</span></button>`).join('');
    for (const chip of box.children) chip.prepend(window.g1Menu.icon(chip.dataset.id));
  };

  UI.log = function (t) {
    const l = document.getElementById('__g1u_log');
    if (l) l.textContent = t || '';
  };

  UI.aviso = function (t) {
    const a = document.getElementById('__g1u_aviso');
    if (!a) return;
    a.hidden = !t;
    a.textContent = t || '';
  };

  UI.abrir = function () {
    const c = document.getElementById(ID_CARD);
    const b = document.getElementById(ID_BTN);
    if (c) c.hidden = false;
    if (b) b.setAttribute('aria-expanded','true');
    c?.querySelector('[data-view=play]').focus();
    UI.detectar();
  };

  UI.fechar = function () {
    const c = document.getElementById(ID_CARD);
    const b = document.getElementById(ID_BTN);
    if (c) c.hidden = true;
    if (b) { b.setAttribute('aria-expanded','false'); b.focus(); }
  };

  UI.alternar = function () {
    const c = document.getElementById(ID_CARD);
    if (c && c.hidden) UI.abrir(); else UI.fechar();
  };

  // ── detecção na página ─────────────────────────────────────────────────────

  UI.textoInfo = function (res) {
    const i = res?.info || res || {};
    switch (res && res.strategy) {
      case 'dito': return `${i.linhas || 6} linhas · 5 letras · 6 tentativas`;
      case 'soletra': return `letras ${i.letras || '?'} · ${i.achadas != null ? i.achadas + '/' + i.total : '?'} palavras`;
      case 'combinado': return `${i.palavras || 16} palavras · ${i.gruposResolvidos || 0}/4 grupos`;
      case 'labirinto': return `canvas ${i.canvas ? i.canvas.w + '×' + i.canvas.h : ''} · 7×7`;
      case 'wordsearch': return `${i.grade || ''} · ${i.celulas || 0} células`;
      case 'crossword': return 'grade de cruzadas';
      case 'g1': return `${res.filled} fixas · ${res.empty} vazias`;
      default: return '';
    }
  };

  UI.aplicar = function (res) {
    UI.detectado = res;
    document.getElementById('__g1u_sub').textContent = res?.found ? 'Jogo detectado' : 'Sem partida';
    const card = document.getElementById(ID_CARD);
    if (!card) return false;
    const pt = card.querySelector('.pt'), jogoEl = card.querySelector('#__g1u_jogo'),
          infoEl = card.querySelector('#__g1u_info'), acaoEl = card.querySelector('#__g1u_acao');

    if (res && res.found) {
      UI.jogo = JOGOS.find(j => j.id === res.strategy) || { id: res.strategy, nome: res.strategy, emoji: '🎮', acao: 'Resolver' };
      pt.style.background = '#57d97f';
      jogoEl.textContent = UI.jogo.nome;
      infoEl.textContent = UI.textoInfo(res);
      const history = card.querySelector('#__g1u_history');
      if (!history.hidden) window.g1ShowHistory(history, UI.jogo);
      UI.pintarBotao();
      UI.aviso(res.strategy === 'labirinto'
        ? 'Nesta versão (userscript) não existe input real: o caminho é mostrado e você traça com o mouse.'
        : '');
      UI.log('');
    } else {
      UI.jogo = null;
      pt.style.background = '#b6c1cf';
      jogoEl.textContent = 'Nenhum jogo do G1 aqui';
      infoEl.textContent = '';
      acaoEl.disabled = true;
      acaoEl.textContent = 'Abra um jogo do G1';
      UI.log('Abra uma partida na aba Jogos.');
    }
    UI.displayGame(UI.jogo, res);
    UI.pintarChips();
    return !!(res && res.found);
  };

  UI.detectar = async function (opts) {
    if (typeof window.__g1Helper === 'undefined') return false;
    if (!(opts && opts.silencioso)) UI.log('detectando…');
    try {
      const res = await window.__g1Helper.actionDetect();
      return UI.aplicar(res);
    } catch (e) {
      UI.log('erro na detecção: ' + (e && e.message ? e.message : e));
      return false;
    }
  };

  // ── executar a ação do jogo ────────────────────────────────────────────────

  UI.executar = async function () {
    if (!UI.jogo) return;
    const acaoEl = document.getElementById('__g1u_acao');
    const opts = RITMOS[UI.modo] || {human:true, speed:document.getElementById('__g1u_speed').valueAsNumber};
    acaoEl.disabled = true;
    UI.log('trabalhando… (ritmo ' + UI.modo + ')');

    try {
      // ── MODO ASSISTIDO: pinta a solução na página e para por aí ────────────
      if (UI.modoAcao === 'assistido' && UI.jogo.ver) {
        if (typeof revelarJogo !== 'function') { UI.log('módulo assistido ausente'); return; }
        const r = await revelarJogo(UI.detectado, opts);
        if (!r || !r.ok) { UI.log('não consegui mostrar: ' + ((r && (r.erro || r.reason)) || '?')); return; }
        const partes = [];
        if (r.palavra) partes.push('palavra: ' + r.palavra);
        if (r.palavras) partes.push(r.palavras + ' palavras');
        if (r.grupos) partes.push(r.grupos + ' grupos');
        if (r.pintadas) partes.push(r.pintadas + ' marcas na página');
        if (r.casas) partes.push(r.casas + ' casas no trajeto');
        if (r.marcadas) partes.push(r.marcadas + ' células destacadas');
        UI.log((partes.join(' · ') || 'pronto') + ' — agora é com você. Veja o painel na página.');
        return;
      }

      // O Labirinto não aceita input sintético: aqui só mostramos o caminho.
      if (UI.jogo.id === 'labirinto') {
        if (typeof labirintoPainel === 'function') await labirintoPainel('siga as setas com o mouse');
        UI.log('trajeto no painel à direita. Comece na letra inicial e siga as setas.');
        return;
      }

      const r = await window.__g1Helper.actionAuto(opts);
      if (r?.cancelled) { UI.log('Resolução cancelada.'); return; }
      if (r?.reason === 'busy') { UI.log('Já existe uma resolução em andamento.'); return; }
      if (!r) { UI.log('sem resposta da página'); return; }
      if (r.error) { UI.log('erro: ' + r.error); return; }

      if (r.success) {
        const partes = [];
        if (r.palavras) partes.push(r.palavras + ' palavras');
        if (r.marcadas) partes.push(r.marcadas + ' células destacadas');
        if (r.filled) partes.push(r.filled + ' células preenchidas');
        if (r.confirmadas != null) partes.push(r.confirmadas + ' confirmadas');
        if (r.palavra) partes.push('palavra: ' + r.palavra);
        if (r.placar) partes.push('placar ' + r.placar);
        if (r.pontosAprox) partes.push('~' + r.pontosAprox + ' pts');
        if (r.gruposResolvidos != null) partes.push(r.gruposResolvidos + '/4 grupos');
        if (r.jaResolvido) partes.push('já estava resolvido hoje');
        // a re-detecção é só para atualizar a métrica do card — se ela escrever
        // "detectando…" no log, o usuário nunca lê o resultado (bug real)
        await UI.detectar({ silencioso: true });
        UI.log(partes.join(' · ') || 'concluído');
      } else {
        UI.log((r.reason || r.erro || 'não consegui concluir') +
               ' — veja o painel na página para o detalhe.');
      }
    } catch (e) {
      UI.log('erro: ' + (e && e.message ? e.message : e));
    } finally {
      acaoEl.disabled = false;
    }
  };

  // ── atalhos no menu do gerenciador (quando existir) ────────────────────────

  UI.registrarMenu = function () {
    if (typeof GM_registerMenuCommand !== 'function') return;
    try {
      GM_registerMenuCommand('🧩 Abrir o menu do helper', UI.abrir);
      GM_registerMenuCommand('👀 Modo: só mostrar a solução', () => {
        UI.modoAcao = 'assistido'; gravar(CHAVE_ACAO, 'assistido'); UI.pintarAcao(); UI.abrir();
      });
      GM_registerMenuCommand('🤖 Modo: resolver por mim', () => {
        UI.modoAcao = 'automatico'; gravar(CHAVE_ACAO, 'automatico'); UI.pintarAcao(); UI.abrir();
      });
      GM_registerMenuCommand('▶️ Resolver o jogo desta página', () => { UI.abrir(); UI.executar(); });
      GM_registerMenuCommand('🎚️ Ritmo: Humano', () => { UI.modo = 'humano'; gravar(CHAVE_RITMO, 'humano'); UI.pintarRitmo(); });
      GM_registerMenuCommand('🎚️ Ritmo: Normal', () => { UI.modo = 'normal'; gravar(CHAVE_RITMO, 'normal'); UI.pintarRitmo(); });
      GM_registerMenuCommand('🎚️ Ritmo: Rápido', () => { UI.modo = 'rapido'; gravar(CHAVE_RITMO, 'rapido'); UI.pintarRitmo(); });
      GM_registerMenuCommand('🧹 Fechar o painel da página', () => {
        if (typeof gcPainelFechar === 'function') gcPainelFechar();
      });
    } catch (e) { /* gerenciador sem suporte */ }
  };

  UI.iniciar = function () {
    UI.modo = String(ler(CHAVE_RITMO, 'humano') || 'humano');
    if (!RITMOS[UI.modo] && UI.modo !== 'personalizado') UI.modo = 'humano';
    UI.modoAcao = String(ler(CHAVE_ACAO, 'assistido') || 'assistido');
    if (!MODOS_ACAO[UI.modoAcao]) UI.modoAcao = 'assistido';
    montar();
    UI.pintarAcao();
    UI.registrarMenu();
    // se já estiver numa página de jogo, deixa o botão pulsando para chamar atenção
    UI.detectar().then(ok => {
      const b = document.getElementById(ID_BTN);
      if (b && ok) b.title = 'G1 Games Helper — ' + (UI.jogo ? UI.jogo.nome : 'jogo detectado') + ' (clique)';
    });
  };

  window.__g1UI = UI;
  window.g1uiIniciar = UI.iniciar;
})();