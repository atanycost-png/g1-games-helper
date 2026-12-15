/**
 * g1common.js — base compartilhada dos jogos do G1
 * ================================================
 * Todos os módulos de jogo (dito, soletra, combinado, labirinto, cacapalavras)
 * usam estes helpers e, quando fazem algo, mostram o MESMO painel flutuante
 * ("menu") na página — com o resumo do que foi feito e como acompanhar.
 *
 * Convenções (aprendidas na prática, ver docs/REFERENCIA.md §8 e §9):
 *   • O G1 abre os jogos com um MODAL DE LOGIN → clicar em "Mais tarde".
 *   • Depois do login, o board só existe após clicar em "Iniciar".
 *   • Vários jogos têm TOUR de boas-vindas (`.tour-backdrop`, `.tour-spotlight`)
 *     e/ou drawer "Como jogar" (`.drawer-overlay`) que COBREM o tabuleiro e
 *     engolem cliques → precisam ser fechados antes de qualquer interação.
 *   • NUNCA clicar em `<a>` genérico: a página lista outros jogos com "Jogar" e
 *     isso NAVEGA para fora (já aconteceu de cair no Soletra).
 *   • Emoji/acento: comparar texto sempre normalizado (WS.norm).
 */

(function () {
  'use strict';

  const GC = {};

  // ── utilidades ─────────────────────────────────────────────────────────────

  GC.sleep = ms => new Promise(r => setTimeout(r, ms));

  /** Normaliza texto para comparação: sem acento, sem espaço extra, minúsculo. */
  GC.norm = function (s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  };

  /**
   * Pausa "humana": base aleatória dentro de uma faixa, dividida pela velocidade.
   * human=false → pausa mínima. speed maior = mais rápido.
   */
  GC.delay = function (opts, min, max) {
    const human = !opts || opts.human !== false;
    const speed = (opts && opts.speed) || 1;
    if (!human) return GC.sleep(Math.round(12 / speed));
    const base = min == null ? 90 : min;
    const top = max == null ? 210 : max;
    return GC.sleep(Math.round((base + Math.random() * (top - base)) / speed));
  };

  GC.visivel = function (el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };

  // ── gates do G1 (login, iniciar, tour) ─────────────────────────────────────

  /** Clica no primeiro botão cujo texto case com `re` (nunca link de outro jogo). */
  GC.clicarPorTexto = function (re, slug) {
    const cands = [...document.querySelectorAll('button, a')]
      .filter(b => GC.visivel(b) && re.test((b.textContent || '').trim()))
      .filter(b => {
        if (b.tagName !== 'A') return true;
        const href = b.getAttribute('href') || '';
        return !!slug && (!href || href.includes(slug));
      });
    if (!cands.length) return null;
    const el = cands[0];
    el.click();
    return (el.textContent || '').trim() || 'ok';
  };

  /** Fecha tour/drawer/pausa que cobrem o tabuleiro. Devolve quantos fechou. */
  GC.fecharBloqueios = async function (vezes) {
    let n = 0;
    for (let i = 0; i < (vezes || 8); i++) {
      const r = (function () {
        // 1) botões de tour/onboarding
        const btn = [...document.querySelectorAll('button')].filter(b => GC.visivel(b) &&
          /^(avançar|avancar|próximo|proximo|entendi|entendido|ok|fechar|pular|começar a jogar|vamos lá|vamos la)$/i
            .test((b.textContent || '').trim()));
        if (btn.length) { btn[0].click(); return (btn[0].textContent || '').trim(); }
        // 2) drawer "Como jogar" aberto sem botão claro
        const ov = document.querySelector('.drawer-overlay');
        if (GC.visivel(ov)) { ov.style.display = 'none'; return 'drawer-escondido'; }
        // 3) overlay de pausa (G1 pausa ao perder foco)
        const pausa = [...document.querySelectorAll('div, section')].find(el => {
          const t = (el.textContent || '').toLowerCase();
          return t.length > 0 && t.length < 250 && /pausad|paused/.test(t) &&
                 el.querySelector('button, [role="button"]');
        });
        if (pausa) { const b = pausa.querySelector('button, [role="button"]'); b.click(); return 'despausei'; }
        return null;
      })();
      if (!r) break;
      n++;
      await GC.sleep(650);
    }
    return n;
  };

  /**
   * Deixa o jogo aberto: fecha bloqueios, dispensa o login e clica em "Iniciar".
   * `pronto()` diz se o board já existe.
   */
  GC.garantirJogo = async function (slug, pronto, opts) {
    const limite = (opts && opts.timeoutMs) || 9000;
    const t0 = Date.now();
    let acao = 'ja-aberto';
    if (pronto()) { await GC.fecharBloqueios(3); return { ok: true, acao: acao }; }
    while (Date.now() - t0 < limite) {
      if (pronto()) { await GC.fecharBloqueios(3); return { ok: true, acao: acao }; }
      acao = GC.clicarPorTexto(/mais tarde|depois|fechar/i) || acao;
      if (acao === 'ja-aberto' || /mais tarde|depois|fechar/i.test(acao)) {
        const i = GC.clicarPorTexto(/^\s*(iniciar|começar|comecar|jogar)\s*$/i, slug);
        if (i) acao = 'iniciou';
      } else {
        const i = GC.clicarPorTexto(/^\s*(iniciar|começar|comecar|jogar)\s*$/i, slug);
        if (i) { acao = 'iniciou'; await GC.sleep(700); continue; }
      }
      await GC.sleep(400);
    }
    await GC.fecharBloqueios(4);
    return { ok: pronto(), acao: acao };
  };

  // ── painel flutuante (o "menu" na página) ──────────────────────────────────

  // Histórico local: somente tipo, instante e duração. Nunca guarda o gabarito.
  const keyFor = game => 'g1:history:' + game;
  const extensionStore = globalThis.chrome?.runtime?.id && globalThis.chrome.storage?.local;
  let pending = Promise.resolve();
  async function readEvents(game) {
    const key = keyFor(game);
    const data = extensionStore ? (await extensionStore.get(key))[key]
      : typeof GM_getValue === 'function' ? GM_getValue(key, '[]') : localStorage.getItem(key);
    const rows = JSON.parse(data || '[]');
    return Array.isArray(rows) ? rows : [];
  }
  function save(game, entry) {
    pending = pending.then(async () => {
      const key = keyFor(game);
      const rows = entry ? [entry, ...await readEvents(game)].slice(0, 100) : [];
      const data = JSON.stringify(rows);
      if (extensionStore) await extensionStore.set({[key]: data});
      else if (typeof GM_setValue === 'function') GM_setValue(key, data);
      else localStorage.setItem(key, data);
    });
    const result = pending;
    pending = pending.catch(e => console.warn('Histórico local indisponível:', e.message));
    return result;
  }
  window.g1History = {
    list: game => pending.then(() => readEvents(game)),
    clear: game => save(game, null),
    add(game, kind, ms = 0) {
      if (!game) return;
      save(game, {kind, at: Date.now(), ms: Math.round(ms)});
      return pending;
    }
  };

  window.g1ShowHistory = async (root, game) => {
    const ticket = Symbol();
    root.ticket = ticket;
    root.textContent = 'Carregando…';
    if (!game) { root.textContent = 'Abra uma partida para consultar seu histórico.'; return; }
    try {
      const events = await window.g1History.list(game.id);
      if (root.ticket !== ticket) return;
      root.replaceChildren();
      const add = (parent, tag, text, css) => {
        const item = document.createElement(tag);
        item.style.cssText = css || '';
        item.textContent = text;
        parent.append(item);
        return item;
      };
      add(root, 'b', game.nome, 'font:600 17px system-ui;color:var(--ink)');
      if (!events.length) {
        add(root,'p','Suas dicas e resoluções aparecerão aqui.','margin:12px 0');
        return;
      }
      const done = events.filter(e => e.kind === 'done');
      const seconds = ms => Math.max(1, Math.round(ms / 1000)) + 's';
      const avg = done.length ? seconds(done.reduce((n,e)=>n+e.ms,0)/done.length) : '—';
      const grid = add(root,'div','','display:flex;gap:6px;margin:14px 0');
      for (const [label,value] of [['Concluídas',done.length],['Dicas',events.filter(e=>e.kind==='hint').length],['Média',avg]]) {
        const box = add(grid,'div','','flex:1;background:var(--surface);padding:10px 6px;border-radius:10px;text-align:center');
        add(box,'b',value,'display:block;color:var(--accent);font:600 20px system-ui');
        add(box,'span',label,'font:12px system-ui;color:var(--muted)');
      }
      // Datas locais: uma mudança de horário pode deixar o dia com 23 ou 25 horas.
      const today = new Date();
      const days = Array.from({length:7}, (_,i) => {
        const date = new Date(today.getFullYear(),today.getMonth(),today.getDate()-6+i);
        const rows = events.filter(e => new Date(e.at).toDateString() === date.toDateString());
        return {date, rows, count:rows.filter(e=>e.kind==='done').length};
      });
      const peak = Math.max(1,...days.map(d=>d.count));
      const caption = add(root,'div','','display:flex;align-items:center;justify-content:space-between;gap:6px');
      add(caption,'b','Últimos 7 dias','font:600 13px system-ui;color:var(--ink)');
      const reset = add(caption,'button','Todos os registros','padding:4px 0;background:none;border:0;color:var(--accent);cursor:pointer;font:12px system-ui');
      const chart = add(root,'div','','display:grid;grid-template-columns:repeat(7,1fr);gap:3px;margin:8px 0');
      const summary = add(root,'div','','font:12px system-ui;color:var(--muted);margin-bottom:5px');
      const labels = {hint:'Dica',cancel:'Cancelada',done:'Concluída',partial:'Parcial',error:'Falha'};
      const list = add(root,'div','','max-height:160px;overflow:auto');
      const date = new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
      function filter(day) {
        list.replaceChildren();
        for (const [i,btn] of Array.from(chart.children).entries()) {
          const active = days[i] === day;
          btn.setAttribute('aria-pressed',String(active));
          btn.style.background = active ? 'var(--raised)' : 'var(--surface)';
        }
        summary.textContent = day ? day.date.toLocaleDateString('pt-BR') + ' · ' + day.rows.length + ' registros'
          : 'Concluídas por dia · selecione uma data para filtrar';
        for (const event of day ? day.rows : events) {
          const row = add(list,'div','','display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--line);font:13px system-ui;color:var(--muted)');
          row.dataset.event = event.kind;
          add(row,'span',date.format(event.at));
          add(row,'span',labels[event.kind]+(event.ms ? ' · '+seconds(event.ms) : ''));
        }
      }
      for (const day of days) {
        const btn = add(chart,'button','','padding:5px 0;min-width:0;border:none;border-radius:6px;cursor:pointer;color:var(--ink);font:12px system-ui;display:flex;flex-direction:column;align-items:center;justify-content:end');
        btn.dataset.day = day.date.toLocaleDateString('pt-BR');
        btn.dataset.done = day.count;
        btn.setAttribute('aria-label',`${btn.dataset.day}: ${day.count} concluídas`);
        add(btn,'b',day.count);
        const bar = add(btn,'span','','width:50%;background:var(--accent);border-radius:3px;margin:4px 0');
        bar.style.height = Math.round(34*day.count/peak)+'px';
        add(btn,'span',day.date.getDate());
        btn.onclick = () => filter(day);
      }
      reset.onclick = () => filter(null);
      filter(null);
      const clear = add(root,'button','Limpar histórico deste jogo','border:none;background:none;color:var(--danger);font:13px system-ui;cursor:pointer;padding:12px 0 0');
      clear.onclick = async () => {
        if (!confirm('Excluir os registros locais de '+game.nome+'?')) return;
        try { await window.g1History.clear(game.id); await window.g1ShowHistory(root,game); }
        catch { clear.textContent = 'Não foi possível limpar. Tente novamente.'; }
      };
    } catch { root.textContent = 'Não foi possível ler o histórico local.'; }
  };

  // Cabeçalho comum aos painéis da página. O arrasto não dispara jogadas.
  window.g1Dock = (host, body, name) => {
    const strip = document.createElement('div');
    strip.style.cssText = 'display:flex;align-items:center;gap:6px;background:#212433;color:#dbe5ef;border-radius:12px;padding:3px 8px;margin-bottom:4px;font:600 12px system-ui';
    const grip = document.createElement('span');
    grip.dataset.grip = '';
    grip.textContent = '⠿  ' + name;
    grip.style.cssText = 'flex:1;cursor:grab;touch-action:none;user-select:none;padding:5px';
    const toggle = document.createElement('button');
    toggle.style.cssText = 'background:none;border:0;color:#4ecdc4;font:600 18px system-ui;cursor:pointer;min-width:30px';
    strip.append(grip,toggle);
    body.before(strip);
    function move(x,y) {
      const bound = (pos,max) => Math.max(0,Math.min(pos,max));
      Object.assign(host.style, {left: bound(x, innerWidth-host.offsetWidth)+'px',
        top: bound(y,innerHeight-host.offsetHeight)+'px',right:'auto',bottom:'auto'});
    }
    let origin;
    grip.onpointerdown = e => {
      if (e.button !== 0) return;
      const r = host.getBoundingClientRect();
      origin = [e.clientX-r.left,e.clientY-r.top];
      grip.setPointerCapture(e.pointerId);
      e.stopPropagation();
    };
    grip.onpointermove = e => {
      if (grip.hasPointerCapture(e.pointerId)) move(e.clientX-origin[0],e.clientY-origin[1]);
    };
    function paint() {
      body.hidden = host.dataset.folded === 'yes';
      toggle.textContent = body.hidden ? '+' : '−';
      toggle.setAttribute('aria-label',body.hidden ? 'Restaurar' : 'Minimizar');
      toggle.setAttribute('aria-expanded',String(!body.hidden));
    }
    toggle.onclick = () => {
      host.dataset.folded = body.hidden ? 'no' : 'yes';
      paint();
      const r = host.getBoundingClientRect();
      move(r.left,r.top);
    };
    paint();
  };

  const PANEL_ID = '__g1g_panel';
  const CORES_JOGO = {
    dito: '#4FC3F7', soletra: '#FFD54F', combinado: '#81C784',
    labirinto: '#FF8A65', cacapalavras: '#BA68C8', cruzadas: '#4DB6AC', sudoku: '#F06292'
  };

  /**
   * Mostra/atualiza o painel. `secoes` = [{ titulo, itens:[{txt, cor?, nota?}], html? }]
   */
  GC.painel = function (titulo, sub, secoes, rodape) {
    let el = document.getElementById(PANEL_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = PANEL_ID;
      el.style.cssText = [
        'position:fixed', 'right:16px', 'top:96px', 'z-index:2147483647',
        'width:264px', 'max-height:72vh', 'overflow:auto',
        'background:rgba(17,17,21,.95)', 'color:#fff', 'border-radius:12px',
        'padding:12px 13px', 'box-shadow:0 10px 34px rgba(0,0,0,.5)',
        'font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif',
        'backdrop-filter:blur(6px)', 'border:1px solid rgba(255,255,255,.10)'
      ].join(';');
      document.body.appendChild(el);
    }
    el.replaceChildren();
    const cor = CORES_JOGO[titulo.toLowerCase()] || '#4FC3F7';
    const mk = (tag, text, css) => {
      const n = document.createElement(tag);
      if (text != null) n.textContent = String(text);
      if (css) n.style.cssText = css;
      return n;
    };

    const cab = mk('div', null, 'display:flex;align-items:center;gap:8px;margin-bottom:8px');
    cab.appendChild(mk('span', null, 'width:9px;height:9px;border-radius:50%;background:' + cor));
    cab.appendChild(mk('b', titulo, 'flex:1;font-size:13.5px'));
    cab.appendChild(mk('span', 'G1 Helper', 'opacity:.65;font-size:11px'));
    const fechar = mk('button', '✕', 'all:unset;cursor:pointer;opacity:.7;padding:0 3px');
    fechar.id = '__g1g_fechar';
    cab.appendChild(fechar);
    el.appendChild(cab);

    if (sub) el.appendChild(mk('div', sub, 'opacity:.78;font-size:12px;margin:-3px 0 9px'));
    for (const s of (secoes || [])) {
      if (s.titulo) el.appendChild(mk('div', s.titulo,
        'font-size:11px;letter-spacing:.04em;text-transform:uppercase;opacity:.55;margin:10px 0 5px'));
      // Nenhum chamador atual usa s.html. Se um módulo futuro precisar de HTML,
      // ele deve construir nós DOM, não reabrir um sink de HTML.
      if (s.html) { el.appendChild(mk('div', s.html)); continue; }
      for (const it of (s.itens || [])) {
        const row = mk('div', null, 'display:flex;align-items:center;gap:7px;margin:3px 0');
        if (it.cor) row.appendChild(mk('span', null,
          'width:10px;height:10px;border-radius:3px;background:' + it.cor + ';flex:0 0 auto'));
        row.appendChild(mk('span', it.txt, 'flex:1'));
        if (it.nota) row.appendChild(mk('span', it.nota, 'opacity:.55;font-size:11px'));
        el.appendChild(row);
      }
    }
    if (rodape) el.appendChild(mk('div', rodape,
      'opacity:.55;font-size:11px;margin-top:10px;border-top:1px solid rgba(255,255,255,.1);padding-top:8px'));
    const body = document.createElement('div');
    body.append(...el.childNodes);
    el.append(body);
    window.g1Dock(el,body,'Guia do jogo');
    fechar.onclick = GC.painelFechar;
    return el;
  };

  GC.painelFechar = function () {
    const el = document.getElementById(PANEL_ID);
    if (el) el.remove();
  };

  GC.painelStatus = function (texto) {
    const el = document.getElementById(PANEL_ID);
    if (!el) return;
    let s = el.querySelector('#__g1g_status');
    if (!s) {
      s = document.createElement('div');
      s.id = '__g1g_status';
      s.style.cssText = 'margin-top:9px;font-size:11.5px;opacity:.85;border-top:1px solid rgba(255,255,255,.1);padding-top:7px';
      (el.lastElementChild || el).appendChild(s);
    }
    s.textContent = texto;
  };

  // ── teclado ────────────────────────────────────────────────────────────────

  /** Dispara um keydown/keyup "de gente" (com keyCode, que alguns jogos leem). */
  GC.tecla = function (alvo, chave, opts) {
    const so = chave.length === 1 ? chave.toLowerCase() : chave;
    const code = chave.length === 1
      ? 'Key' + chave.toUpperCase()
      : (/^[0-9]$/.test(chave) ? 'Digit' + chave : chave);
    const keyCode = chave.length === 1 ? chave.toUpperCase().charCodeAt(0)
      : (chave === 'Enter' ? 13 : chave === 'Escape' ? 27 : 0);
    const base = Object.assign({
      key: so, code: code, keyCode: keyCode, which: keyCode,
      bubbles: true, cancelable: true, composed: true, view: window
    }, (opts && opts.extra) || {});
    (alvo || document).dispatchEvent(new KeyboardEvent('keydown', base));
    (alvo || document).dispatchEvent(new KeyboardEvent('keyup', Object.assign({}, base, { keyCode: 0, which: 0 })));
  };

  /**
   * ⚠️ Keydown sintético NÃO insere texto em <input>.
   * Jogos que reagem ao `value` (com bind do framework, ex.: Soletra) precisam
   * que o valor seja escrito com o setter nativo + evento `input` — é assim que
   * o Svelte (bind:value) enxerga a mudança.
   */
  GC.setValor = function (inp, texto) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, String(texto));
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  };

  /** Digita uma palavra letra a letra, com pausa humana entre as letras. */
  GC.digitar = async function (alvo, palavra, opts) {
    for (const c of String(palavra)) {
      GC.tecla(alvo, c);
      await GC.delay(opts, 70, 190);
    }
  };

  /** Clique real (mouse completo) num elemento — mais compatível que .click(). */
  GC.cliqueReal = function (el) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const mk = (t, b) => new MouseEvent(t, {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, button: 0, buttons: b
    });
    ['pointerdown', 'mousedown'].forEach(t => el.dispatchEvent(mk(t, 1)));
    ['pointerup', 'mouseup', 'click'].forEach(t => el.dispatchEvent(mk(t, 0)));
  };

  window.__g1g = GC;
  window.gcSleep = GC.sleep;
  window.gcNorm = GC.norm;
  window.gcDelay = GC.delay;
  window.gcFecharBloqueios = GC.fecharBloqueios;
  window.gcGarantirJogo = GC.garantirJogo;
  window.gcPainel = GC.painel;
  window.gcPainelStatus = GC.painelStatus;
  window.gcPainelFechar = GC.painelFechar;
  window.gcTecla = GC.tecla;
  window.gcDigitar = GC.digitar;
  window.gcSetValor = GC.setValor;
  window.gcCliqueReal = GC.cliqueReal;
  window.gcCores = CORES_JOGO;
})();