// ==UserScript==
// @name         G1 Games Helper
// @namespace    https://github.com/atanycost-png/g1-games-helper
// @version      4.4.1
// @description  Mostra ou resolve Sudoku, Dito, Soletra, Combinado, Caça-Palavras e Cruzadas do G1; no Labirinto mostra o caminho.
// @author       atanycost-png
// @license      MIT
// @homepageURL  https://github.com/atanycost-png/g1-games-helper
// @supportURL   https://github.com/atanycost-png/g1-games-helper/issues
// @icon         https://raw.githubusercontent.com/atanycost-png/g1-games-helper/master/extension/icons/icon128.png
// @match        https://g1.globo.com/jogos/*
// @run-at       document-idle
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==


/* ===========================================================================
 * G1 Games Helper — versão USERSCRIPT
 * ---------------------------------------------------------------------------
 * Este arquivo é GERADO por tools/build_userscript.py a partir dos mesmos
 * módulos usados pela extensão (extension/*.js) — não edite aqui: edite o
 * módulo correspondente e rode o build de novo.
 *
 * Repositório: https://github.com/atanycost-png/g1-games-helper
 * Licença: MIT (c) atanycost-png
 *
 * O que faz: resolve os jogos de lógica e palavras do G1 no seu navegador, com
 * ritmo humanizado e um painel de acompanhamento. Os gabaritos são lidos dos
 * arquivos que o PRÓPRIO site entrega ao navegador (JSONs estáticos e a base
 * embutida do Dito) — nada é enviado para fora e não há servidor.
 * ===========================================================================
 */

(function () {
  'use strict';


/* ---------- solver.js ---------- */

/**
 * Sudoku Solver Engine — backtracking sobre uma CÓPIA do grid.
 *
 * Contrato:
 *   - solveSudoku(grid) -> novo grid 9x9 resolvido, ou null se não houver solução.
 *     NUNCA muta o array recebido (o chamador pode reusar o puzzle lido da página).
 *   - validateGrid(grid) -> true se não há conflito em linha/coluna/bloco.
 *
 * Regressão coberta por test/solver.test.js: uma versão anterior criava a cópia
 * ANTES de resolver e devolvia essa cópia — ou seja, devolvia o puzzle com zeros
 * e ainda mutava a entrada (o bug de "detecta o tabuleiro mas não resolve").
 */

function boxIndex(r, c) {
  return Math.floor(r / 3) * 3 + Math.floor(c / 3);
}

// Cada bit representa um dígito já usado na linha, coluna ou bloco.
function sudokuMasks(grid) {
  if (!Array.isArray(grid) || grid.length !== 9) return null;
  const rows = new Uint16Array(9);
  const cols = new Uint16Array(9);
  const boxes = new Uint16Array(9);
  for (let r = 0; r < 9; r++) {
    if (!Array.isArray(grid[r]) || grid[r].length !== 9) return null;
    for (let c = 0; c < 9; c++) {
      const n = grid[r][c];
      if (n === 0) continue;
      if (!Number.isInteger(n) || n < 1 || n > 9) return null;
      const bit = 1 << n;
      const b = boxIndex(r, c);
      if ((rows[r] | cols[c] | boxes[b]) & bit) return null;
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
    }
  }
  return { rows, cols, boxes };
}

function validateGrid(grid) {
  return sudokuMasks(grid) !== null;
}

function solveSudoku(grid) {
  const masks = sudokuMasks(grid);
  if (!masks) return null;
  const { rows, cols, boxes } = masks;
  const g = grid.map(row => row.slice());
  const empty = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (!g[r][c]) empty.push({ r, c, b: boxIndex(r, c) });
    }
  }

  function solve() {
    // Prioriza a casa com menos opções. Zero opções invalida o ramo.
    let best = null, options = 0, min = 10;
    for (const cell of empty) {
      const { r, c, b } = cell;
      if (g[r][c]) continue;
      const bits = 0x3fe & ~(rows[r] | cols[c] | boxes[b]); // bits 1 a 9
      if (!bits) return false;
      let count = 0;
      for (let x = bits; x; x &= x - 1) count++;
      if (count < min) {
        best = cell;
        options = bits;
        min = count;
      }
    }
    if (!best) return true;
    const { r, c, b } = best;
    for (; options; options &= options - 1) {
      const bit = options & -options;
      g[r][c] = Math.log2(bit);
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
      if (solve()) return true;
      rows[r] &= ~bit;
      cols[c] &= ~bit;
      boxes[b] &= ~bit;
      g[r][c] = 0;
    }
    return false;
  }

  return solve() ? g : null;
}

if (typeof window !== 'undefined') {
  window.SudokuSolver = { solveSudoku, validateGrid };
}


/* ---------- crossword.js ---------- */

/**
 * G1 Games Helper — Palavras Cruzadas Mini do G1
 *
 * O PUZZLE INTEIRO, COM O GABARITO, VEM DE UM JSON ESTÁTICO DA PRÓPRIA G1:
 *   https://g1.globo.com/jogos/static/cruzada_mini.json
 *   [{ metadata, grid: {width, height, cell: [{x, y, type, solution}]},
 *      word: [{id, x:"2-5", y:"1"}], clues: [{title, clue:[{word,number,format,value}]}] }]
 *
 * Por isso esta extensão NÃO precisa de dicionário nem de LLM: o gabarito chega
 * ao cliente (como o `solution` do sudoku.com no localStorage). O `fetch` é para
 * a mesma origem da página, então não há CORS nem permissão extra.
 *
 * TABULEIRO (SVG, não canvas):
 *   <g class="cell cell-<col>-<row>" transform="translate(col,row)">   ← col/row 0-based
 *     <rect>
 *     <text class="value">B</text>       ← a letra digitada aparece aqui
 *     <text class="number">1</text>      ← número da palavra que começa na célula
 *   </g>
 *
 * PREENCHER = focar a célula (clique) + KeyboardEvent com a letra.
 * Aqui eventos sintéticos FUNCIONAM (é SVG/DOM com handlers Svelte normais) —
 * diferente do sudoku.com, que é canvas e exige input real por CDP.
 */

// Dois jogos, dois gabaritos (mesma estrutura de JSON):
//   /jogos/palavras-cruzadas-mini/  → cruzada_mini.json  (5x5)
//   /jogos/palavras-cruzadas/       → cruzada.json       (grade grande, 20 palavras)
// ⚠️ A regex da página casava com as DUAS (prefixo!) e o cruzadão acabava
// baixando o JSON do mini — gabarito errado. Escolher pela URL, não pela regex.
const CW_URLS = {
  mini: 'https://g1.globo.com/jogos/static/cruzada_mini.json',
  normal: 'https://g1.globo.com/jogos/static/cruzada.json'
};
const CW_PAGE_RE = /g1\.globo\.com\/jogos\/palavras-cruzadas/i;

function cwUrl() {
  return /palavras-cruzadas-mini/i.test(location.pathname) ? CW_URLS.mini : CW_URLS.normal;
}

/** O jogo é o mini (5x5) ou o cruzadão? */
function cwIsMini() {
  return /palavras-cruzadas-mini/i.test(location.pathname);
}

function cwIsPage() {
  return CW_PAGE_RE.test(location.href);
}

/** Tira acentos (o jogo espera A-Z; "ORÓS" entra como "OROS"). */
function cwNorm(letra) {
  return String(letra || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

/** Leitura do tabuleiro: células (col,row 0-based) e o que já está preenchido. */
function cwDetect() {
  if (!cwIsPage()) return null;
  const els = [...document.querySelectorAll('g.cell')];
  if (els.length < 4) return null;

  const cells = [];
  for (const el of els) {
    const m = (el.getAttribute('class') || '').match(/cell-(\d+)-(\d+)/);
    if (!m) continue;
    const v = el.querySelector('text.value');
    const num = el.querySelector('text.number');
    cells.push({
      col: +m[1], row: +m[2],
      valor: v ? cwNorm(v.textContent) : '',
      numero: num ? (num.textContent || '').trim() : '',
      el
    });
  }
  if (!cells.length) return null;

  const maxCol = Math.max(...cells.map(c => c.col));
  const maxRow = Math.max(...cells.map(c => c.row));

  // dicas (para relatório e para preencher na ordem em que um humano faria)
  const clues = [];
  for (const bloco of document.querySelectorAll('[class*=clue]')) {
    const t = (bloco.innerText || '').replace(/\s+/g, ' ').trim();
    if (t.length < 4 || t.length > 120) continue;
    clues.push(t);
  }

  return {
    strategy: 'crossword',
    cols: maxCol + 1, rows: maxRow + 1,
    cells,
    preenchidas: cells.filter(c => c.valor).length,
    vazias: cells.filter(c => !c.valor).length,
    clues: clues.slice(0, 20)
  };
}

/** Baixa o JSON do dia e devolve o gabarito por célula + as palavras. */
async function cwLoadAnswer() {
  const r = await fetch(cwUrl(), { cache: 'no-store' });
  if (!r.ok) throw new Error(cwUrl().split('/').pop() + ' → HTTP ' + r.status);
  const data = await r.json();
  const p = Array.isArray(data) ? data[0] : data;

  const sol = {};                       // "col,row" (0-based) -> LETRA
  const blocos = new Set();
  for (const c of (p.grid && p.grid.cell) || []) {
    const key = (Number(c.x) - 1) + ',' + (Number(c.y) - 1);
    if (c.type === 'block') { blocos.add(key); continue; }
    if (c.solution) sol[key] = cwNorm(c.solution);
  }

  // palavras: x/y podem ser faixa ("2-5") ou valor único ("2")
  const palavras = ((p.word) || []).map(w => {
    const parse = s => {
      const t = String(s == null ? '' : s);
      if (t.includes('-')) { const [a, b] = t.split('-').map(Number); return { de: a, ate: b }; }
      const n = Number(t); return { de: n, ate: n };
    };
    const xs = parse(w.x), ys = parse(w.y);
    const horizontal = xs.de > xs.ate ? false : (xs.de !== xs.ate);
    const horizontalCheck = xs.de !== xs.ate;          // x variando = horizontal
    const casas = [];
    if (horizontalCheck) for (let x = xs.de; x <= xs.ate; x++) casas.push({ col: x - 1, row: ys.de - 1 });
    else for (let y = ys.de; y <= ys.ate; y++) casas.push({ col: xs.de - 1, row: y - 1 });
    return { id: w.id, horizontal: horizontalCheck, casas };
  });

  return { sol, blocos, palavras, raw: p };
}

/**
 * Digita uma letra numa célula: foca, clica e manda o keydown/up.
 *
 * ⚠️ A leitura do resultado NÃO pode ser imediata: o framework atualiza o SVG
 * de forma assíncrona, então ler `text.value` na mesma tick volta vazio e TODAS
 * as casas viram "erro" — foi o que aconteceu no cruzadão (ele ficou 74/74
 * preenchido e o relatório dizia `preenchidas: 0`). Aqui esperamos a letra
 * aparecer (poucos ms) antes de julgar.
 */
async function cwTypeInto(cell, letra) {
  const el = cell.el || cell;
  el.focus();
  for (const t of ['mousedown', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
  }
  const alvo = (document.activeElement && document.activeElement.closest && document.activeElement.closest('g.cell')) || el;
  const ev = { key: letra, code: 'Key' + letra, bubbles: true, cancelable: true };
  alvo.dispatchEvent(new KeyboardEvent('keydown', ev));
  alvo.dispatchEvent(new KeyboardEvent('keyup', ev));

  const ler = () => {
    const v = el.querySelector('text.value');
    return v ? cwNorm(v.textContent) : '';
  };
  const esperado = cwNorm(letra);
  for (let i = 0; i < 5; i++) {
    await new Promise(r => setTimeout(r, 70));
    const txt = ler();
    if (txt === esperado) return txt;
  }
  return ler();
}

/**
 * Preenche o quadro. Ordem: palavra por palavra (como um humano), respeitando o
 * modo (humano/normal/rápido).
 */
async function cwFill(answer, opts) {
  const o = opts || {};
  const human = o.human !== false;
  const speed = o.speed || 1;
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);

  const tente = cwDetect();
  if (!tente) return { success: false, reason: 'no-crossword' };

  const porCasa = {};
  for (const c of tente.cells) porCasa[c.col + ',' + c.row] = c;

  // monta a lista de casas a preencher, seguindo as palavras quando possível
  const fila = [];
  const jaVistas = new Set();
  const push = (col, row) => {
    const k = col + ',' + row;
    if (jaVistas.has(k)) return;
    jaVistas.add(k);
    const letra = answer.sol[k];
    if (!letra) return;
    const c = porCasa[k];
    if (!c) return;
    if (c.valor === letra) return;      // já está certo
    fila.push({ cell: c, letra, col, row });
  };
  for (const w of answer.palavras) for (const casa of w.casas) push(casa.col, casa.row);
  for (const c of tente.cells) push(c.col, c.row);       // restantes

  let ok = 0, erros = [];
  let palavraAtual = -1, contadorPalavra = 0;
  for (const item of fila) {
    window.__g1Run?.progress?.(contadorPalavra, fila.length, 'casas');
    const d = human ? Math.round((180 + Math.random() * 260) / speed) : Math.round(45 / speed);
    await sleepMs(d);
    await window.__g1Run?.checkpoint();
    const lido = await cwTypeInto(item.cell, item.letra);
    if (lido === item.letra) ok++;
    else erros.push({ col: item.col, row: item.row, quer: item.letra, ficou: lido });
    contadorPalavra++;
    // pausa maior entre palavras (~4 letras), como quem pensa na próxima dica
    if (human && contadorPalavra % 4 === 0) await sleepMs(Math.round((450 + Math.random() * 700) / speed));
  }

  return { success: erros.length === 0, preenchidas: ok, total: fila.length, erros, strategy: 'crossword' };
}

/** Extrai o quadro no formato 9x9/矩形 usado pelo popup (para o mini-preview). */
function cwAsGrid(t) {
  const g = [];
  for (let r = 0; r < t.rows; r++) {
    const linha = [];
    for (let c = 0; c < t.cols; c++) {
      const cel = t.cells.find(x => x.col === c && x.row === r);
      linha.push(cel ? (cel.valor || '') : '#');
    }
    g.push(linha);
  }
  return g;
}

/** Elementos clicáveis de verdade (visíveis e no topo), do mais interno ao maior. */
function cwClicaveis() {
  return [...document.querySelectorAll('button, a, div, span')]
    .filter(el => {
      const t = (el.innerText || '').trim();
      if (!t || t.length > 20) return false;
      const b = el.getBoundingClientRect(), s = getComputedStyle(el);
      if (b.width < 10 || b.height < 10) return false;
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity || '1') < 0.1) return false;
      if (b.top < 0 || b.left < 0 || b.top > innerHeight || b.left > innerWidth) return false;
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return hit === el || el.contains(hit) || (hit && hit.contains(el));
    })
    .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length);
}

/**
 * Garante que o jogo está ABERTO.
 *
 * Descoberto na prática: sem isso a detecção falha porque `g.cell` = 0 — a
 * página mostra "Faça login gratuitamente e aproveite os jogos do g1… Você
 * ainda pode jogar mais 2 partidas sem ter que logar" com os botões
 * **[Mais tarde] [Login]**, e o quadro (`Iniciar`) fica ATRÁS desse modal.
 * O fluxo que funciona: dispensa o modal ("Mais tarde") e clica em "Iniciar".
 */
async function cwEnsureGame(timeoutMs) {
  const limite = timeoutMs || 9000;
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));
  if (document.querySelectorAll('g.cell').length) return true;

  // 1) dispensa o modal de login (se estiver na frente)
  const tarde = cwClicaveis().find(el => (el.innerText || '').trim() === 'Mais tarde');
  if (tarde) { tarde.click(); await sleepMs(500); }

  // 2) clica em "Iniciar" até o tabuleiro aparecer
  const t0 = Date.now();
  while (Date.now() - t0 < limite) {
    if (!document.querySelectorAll('g.cell').length) {
      const btn = cwClicaveis().find(el => (el.innerText || '').trim() === 'Iniciar');
      if (btn) { btn.click(); await sleepMs(700); }
    }
    if (document.querySelectorAll('g.cell').length) return true;
    await sleepMs(400);
  }
  return document.querySelectorAll('g.cell').length > 0;
}

if (typeof window !== 'undefined') {
  window.__g1Crossword = { cwIsPage, cwDetect, cwLoadAnswer, cwFill, cwAsGrid, cwNorm, cwTypeInto, cwEnsureGame };
}

/* ---------- wordsearch.js ---------- */

/**
 * wordsearch.js — Caça-Palavras do G1 (g1.globo.com/jogos/caca-palavras)
 * ======================================================================
 * COMO O JOGO FUNCIONA (tudo descoberto na prática, ver docs/REFERENCIA.md §8):
 *
 *  • A grade é um <svg> com 144 <text> (12x12). Cada célula é um
 *    <g transform="translate(col row)"> com um <text> folha (a letra).
 *    O viewBox é "-0.5 -0.5 12 12" (1 unidade = 1 célula).
 *
 *  • No modo Resolver o mousedown inicia o gesto, mas é o PRIMEIRO mousemove
 *    que escolhe a casa inicial. Confirmação: .suggestion.matched do site.
 *    O modo assistido só destaca e não dispara eventos.
 *
 *  • O GABARITO vem do JSON ESTÁTICO do próprio site — mesma origem, portanto
 *    `fetch` simples, sem CORS, sem permissão extra, sem nada rodando no PC:
 *        https://g1.globo.com/jogos/static/c_palavras.json
 *    { name, description,
 *      content:     ["K D F P R A T I C A S F", ...]   ← 12 linhas de letras
 *      answer:      ["- D - P R A T I C A S -", ...]   ← CAMINHO das palavras
 *      suggestions: ["ORGÃO","BRASIL","REDE",...] }    ← as 7 palavras
 *
 *  A localização de cada palavra cruza as `suggestions` com o `answer`
 *  (só aceita o trecho cujas células estão marcadas) — validado 7/7.
 */

(function () {
  'use strict';

  const WS = {};
  const JSON_URL = '/jogos/static/c_palavras.json';
  const CORES = ['#FFD54F', '#4FC3F7', '#81C784', '#FF8A65', '#BA68C8', '#4DB6AC',
                 '#F06292', '#FFB74D', '#9575CD', '#4DD0E1', '#AED581', '#F48FB1'];
  const HL_CLASS = '__g1ws_hl';
  const LEG_ID = '__g1ws_legenda';
  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1], [0, -1], [-1, 0], [-1, -1], [-1, 1]];

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /** Normaliza para comparar ("ORGÃO" → "ORGAO"). */
  WS.norm = function (s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase().trim();
  };

  WS.isPage = function () {
    return /\/jogos\/caca-palavras/.test(location.pathname) ||
           /\/jogos\/caca-palavras/.test(location.href);
  };

  /** O svg da grade é o único com mais de 100 <text>. */
  WS.findSvg = function () {
    for (const s of document.querySelectorAll('svg')) {
      if (s.querySelectorAll('text').length > 100) return s;
    }
    return null;
  };

  /** O <g> folha da célula (col,row) — o que contém a letra. */
  WS.gDe = function (svg, col, row) {
    for (const g of svg.querySelectorAll('g[transform]')) {
      const m = (g.getAttribute('transform') || '')
        .match(/translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/);
      if (!m) continue;
      if (Number(m[1]) !== col || Number(m[2]) !== row) continue;
      if (g.querySelector('text') && g.querySelectorAll('g').length === 0) return g;
    }
    return null;
  };

  /**
   * Deixa o jogo PRONTO: dispensa o modal de login ("Mais tarde") e clica em
   * "Iniciar". Sem isso o board não existe (0 <text>).
   */
  WS.ensureGame = async function (timeoutMs) {
    const limite = timeoutMs || 9000;
    if (WS.findSvg()) return { ok: true, acao: 'ja-aberto' };

    // CUIDADO: a página lista OUTROS jogos do G1 com links "Jogar" — clicar num
    // deles NAVEGA para outro jogo (aconteceu no teste: fui parar no Soletra).
    // Por isso: só <button> (ou link que aponte para o próprio caça-palavras).
    const clicaPorTexto = re => {
      const cands = [...document.querySelectorAll('button, a')]
        .filter(b => re.test((b.textContent || '').trim()))
        .filter(b => {
          if (b.tagName !== 'A') return true;
          const href = b.getAttribute('href') || '';
          return !href || /caca-palavras/i.test(href);
        });
      const el = cands[0];
      if (el) { el.click(); return (el.textContent || '').trim(); }
      return null;
    };

    const t0 = Date.now();
    let acao = null;
    while (Date.now() - t0 < limite) {
      if (!WS.isPage()) return { ok: false, acao: 'saiu-da-pagina', url: location.pathname };
      if (WS.findSvg()) return { ok: true, acao: acao || 'ja-aberto' };
      if (!acao) {
        const disp = clicaPorTexto(/mais tarde|depois|fechar/i);
        if (disp) { acao = 'dispensou-login'; await sleep(700); continue; }
      }
      const ini = clicaPorTexto(/^\s*(iniciar|começar|jogar)\s*$/i);
      if (ini) { acao = 'iniciou'; await sleep(900); continue; }
      await sleep(400);
    }
    return { ok: !!WS.findSvg(), acao: acao };
  };

  /** Detecção (usada pelo content.js na cadeia de estratégias). */
  WS.detect = function () {
    if (!WS.isPage()) return null;     // nunca confundir com a grade de outro jogo
    const svg = WS.findSvg();
    if (!svg) return null;
    const n = Math.round(Math.sqrt(svg.querySelectorAll('text').length));
    return {
      strategy: 'wordsearch',
      svg: svg,
      celulas: svg.querySelectorAll('text').length,
      grade: n + 'x' + n,
      // compatibilidade com o resto do content.js (não é sudoku)
      cells: []
    };
  };

  /** Busca o gabarito no JSON estático do site (mesma origem). */
  WS.loadPuzzle = async function () {
    const r = await fetch(JSON_URL, { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + JSON_URL);
    const puz = await r.json();
    if (!puz || !Array.isArray(puz.content) || !Array.isArray(puz.suggestions)) {
      throw new Error('JSON sem content/suggestions');
    }
    return puz;
  };

  /**
   * Localiza cada palavra na grade cruzando `suggestions` com o `answer`.
   * Devolve [{ palavra, casas: [[col,row], ...], direcao, cor }].
   */
  WS.solve = function (puz) {
    const grade = puz.content.map(l => String(l).trim().split(/\s+/));
    const marc = puz.answer.map(l => String(l).trim().split(/\s+/));
    const N = grade.length;
    const achadas = [];

    for (const palavra of puz.suggestions) {
      const alvo = WS.norm(palavra).replace(/\s+/g, '');
      let achou = null;
      for (let r = 0; r < N && !achou; r++) {
        for (let c = 0; c < N && !achou; c++) {
          for (const d of DIRS) {
            const casas = [];
            let ok = true;
            for (let k = 0; k < alvo.length; k++) {
              const rr = r + d[0] * k, cc = c + d[1] * k;
              if (rr < 0 || cc < 0 || rr >= N || cc >= N) { ok = false; break; }
              if (!marc[rr] || marc[rr][cc] === '-' || marc[rr][cc] == null) { ok = false; break; }
              if (WS.norm(grade[rr][cc]) !== alvo[k]) { ok = false; break; }
              casas.push([cc, rr]);
            }
            if (ok) { achou = casas; break; }
          }
        }
      }
      if (!achou) continue;
      const d = (achou.length > 1)
        ? [achou[1][0] - achou[0][0], achou[1][1] - achou[0][1]]
        : [0, 0];
      const direcao = d[1] === 0 ? 'horizontal' : (d[0] === 0 ? 'vertical' : 'diagonal');
      achadas.push({ palavra: String(palavra), casas: achou, direcao: direcao });
    }

    // ordena do mais longo para o mais curto (as longas são mais difíceis de achar)
    achadas.sort((a, b) => b.casas.length - a.casas.length);
    achadas.forEach((w, i) => { w.cor = CORES[i % CORES.length]; });
    return achadas;
  };

  /** Remove os destaques e a legenda. */
  WS.clear = function () {
    document.querySelectorAll('rect.' + HL_CLASS).forEach(r => r.remove());
    const leg = document.getElementById(LEG_ID);
    if (leg) leg.remove();
  };

  /** Painel flutuante com as palavras e as cores (ajuda a ver o que é o quê). */
  WS.legenda = function (palavras) {
    let leg = document.getElementById(LEG_ID);
    if (!leg) {
      leg = document.createElement('div');
      leg.id = LEG_ID;
      leg.style.cssText = [
        'position:fixed', 'right:14px', 'top:110px', 'z-index:2147483647',
        'background:rgba(20,20,24,.94)', 'color:#fff', 'border-radius:10px',
        'padding:10px 12px', 'font:12px/1.5 system-ui,-apple-system,Segoe UI,sans-serif',
        'box-shadow:0 6px 24px rgba(0,0,0,.45)', 'max-width:220px'
      ].join(';');
      document.body.appendChild(leg);
    }
    leg.replaceChildren();
    const titulo = document.createElement('div');
    titulo.textContent = 'Palavras (' + palavras.length + ')';
    titulo.style.cssText = 'font-weight:700;margin-bottom:6px';
    leg.appendChild(titulo);
    for (const w of palavras) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:7px;margin:3px 0';
      const swatch = document.createElement('span');
      swatch.style.cssText = 'width:11px;height:11px;border-radius:3px;display:inline-block;background:' + w.cor;
      const word = document.createElement('span');
      word.textContent = w.palavra;
      const count = document.createElement('span');
      count.textContent = String(w.casas.length);
      count.style.cssText = 'opacity:.6;font-size:11px';
      row.append(swatch, word, count);
      leg.appendChild(row);
    }
    const hint = document.createElement('div');
    hint.textContent = 'Marque na grade arrastando o mouse.';
    hint.style.cssText = 'opacity:.6;font-size:11px;margin-top:7px';
    leg.appendChild(hint);
  };

  /**
   * Destaca as palavras na grade.
   *  opts.human !== false → destaca uma palavra por vez (dá tempo de acompanhar)
   *  opts.speed           → multiplicador de velocidade no modo humano
   */
  WS.highlight = async function (palavras, opts) {
    opts = opts || {};
    const human = opts.human !== false;
    const speed = opts.speed || 1;

    const svg = WS.findSvg();
    if (!svg) return { ok: false, erro: 'grade nao encontrada' };

    WS.clear();

    let postos = 0;
    const faltou = [];

    const pinta = w => {
      w.casas.forEach(casa => {
        const g = WS.gDe(svg, casa[0], casa[1]);
        if (!g) { faltou.push(casa.join(',')); return; }
        if (g.querySelector('rect.' + HL_CLASS)) return;
        const rc = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rc.setAttribute('x', '-0.45');
        rc.setAttribute('y', '-0.45');
        rc.setAttribute('width', '0.9');
        rc.setAttribute('height', '0.9');
        rc.setAttribute('rx', '0.12');
        rc.setAttribute('fill', w.cor);
        rc.setAttribute('fill-opacity', '0.55');
        rc.setAttribute('class', HL_CLASS);
        rc.setAttribute('pointer-events', 'none');
        g.insertBefore(rc, g.firstChild);   // atrás da letra
        postos++;
      });
    };

    WS.legenda(palavras);

    for (const w of palavras) {
      pinta(w);
      if (human) await sleep(Math.round((420 + Math.random() * 380) / speed));
    }

    return { ok: true, palavras: palavras.length, marcadas: postos, faltou: faltou, svg: svg };
  };

  WS.play = async function (palavras, opts = {}) {
    let marcadas = 0;
    const fail = erro => ({ ok: false, marcadas, erro });
    const svg = WS.findSvg();
    if (!svg || !palavras.length) return fail('Grade ou palavras ausentes');
    const norm = s => WS.norm(s).replace(/\s+/g, '');
    const suggestion = word => [...document.querySelectorAll('.suggestion')]
      .find(el => norm(el.textContent) === norm(word));
    const matched = word => suggestion(word)?.classList.contains('matched');
    // Verifica todo o roteiro antes de alterar a partida.
    for (const { palavra, casas } of palavras) {
      const text = casas.map(c => WS.gDe(svg, ...c)?.querySelector('text')?.textContent).join('');
      if (!suggestion(palavra) || norm(text) !== norm(palavra)) {
        return fail('Grade diferente do gabarito. Recarregue a página.');
      }
    }
    WS.clear();
    const speed = opts.speed || 1;
    for (const { palavra, casas } of palavras) {
      await window.__g1Run?.checkpoint();
      window.__g1Run?.progress?.(marcadas, palavras.length, 'palavras');
      if (matched(palavra)) { marcadas++; continue; }
      if (!svg.isConnected || !svg.getScreenCTM()) return fail('Grade indisponível');
      const mouse = (type, cell) => {
        const point = new DOMPoint(...cell).matrixTransform(svg.getScreenCTM());
        svg.dispatchEvent(new MouseEvent(type, {
          bubbles: true, cancelable: true, view: window, buttons: type === 'mouseup' ? 0 : 1,
          clientX: point.x, clientY: point.y
        }));
      };
      let pos = casas[0];
      mouse('mousedown', pos);
      try {
        for (const cell of casas) {
          await window.__g1Run?.checkpoint();
          pos = cell;
          mouse('mousemove', pos);
          if (opts.human !== false) await sleep((35 + Math.random() * 45) / speed);
        }
      } finally {
        mouse('mouseup', pos);
      }
      for (let i = 0; i < 24 && !matched(palavra); i++) await sleep(50);
      if (!matched(palavra)) return fail('O jogo não confirmou ' + palavra + '. Tente Só mostrar.');
      marcadas++;
      window.__g1Run?.progress?.(marcadas, palavras.length, 'palavras');
      if (opts.human !== false) await sleep((300 + Math.random() * 250) / speed);
    }
    return { ok: true, marcadas };
  };
  window.wsPlay = WS.play;

  WS.CORES = CORES;
  window.__g1Wordsearch = WS;

  // Funcoes globais: o content.js chama wsDetect/wsEnsureGame/... direto.
  window.wsIsPage = WS.isPage;
  window.wsDetect = WS.detect;
  window.wsEnsureGame = WS.ensureGame;
  window.wsFindSvg = WS.findSvg;
  window.wsLoadPuzzle = WS.loadPuzzle;
  window.wsSolve = WS.solve;
  window.wsHighlight = WS.highlight;
  window.wsClear = WS.clear;
  if (typeof module !== 'undefined' && module.exports) module.exports = WS;
})();


/* ---------- g1common.js ---------- */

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

/* ---------- dito.js ---------- */

/**
 * dito.js — Dito (g1.globo.com/jogos/dito)
 * ========================================
 * Jogo tipo Wordle: 6 tentativas para a palavra secreta de 5 letras.
 *
 * A RESPOSTA NÃO vem de rede: o cliente já carrega a base do dia embutida em um
 * chunk (`.../index.<hash>.js`) na forma
 *     JSON.parse('[{"id":91186103511,"date":1691982000000,"value":"sinal"}, ...]')
 * com ~1236 entradas diárias (cobre o ano inteiro). Lemos o chunk, achamos a
 * entrada cuja data local é HOJE e digitamos. Nada roda na máquina do usuário.
 *
 * Validação: em 2026-09-23 a base deu "moeda"; um chute "TERRA" na página marcou
 * apenas o A final como correto — consistente.
 *
 * O tabuleiro é DOM puro (`.board .row`, `.letter` com classes
 * correct / not-ordered / wrong) e o teclado é de <button class="key">.
 */

(function () {
  'use strict';

  const D = {};
  const SLUG = 'dito';
  const CACHE_URL = '__g1g_dito_chunk';

  D.isPage = () => /\/jogos\/dito/.test(location.pathname);

  /** O tabuleiro existe? (6 linhas de 5 letras) */
  D.pronto = function () {
    return document.querySelectorAll('.board .row').length >= 6;
  };

  D.detect = function () {
    if (!D.isPage()) return null;
    const linhas = document.querySelectorAll('.board .row').length;
    if (!linhas) return null;
    return { game: 'dito', linhas: linhas, letras: 5 };
  };

  // ── a base de palavras do próprio site ─────────────────────────────────────

  async function carregarBase() {
    const cache = (() => { try { return sessionStorage.getItem(CACHE_URL); } catch (e) { return null; } })();
    const urls = [...performance.getEntriesByType('resource')].map(r => r.name)
      .filter(u => new RegExp('/jogos/_astro/.*\\.js').test(u))
      .filter(u => !/ads|doubleclick|google|prebid|taboola|criteo|permutive|chartbeat|liadm|rubicon|amazon/i.test(u));
    // Prioriza a base do jogo e reutiliza os módulos versionados já carregados.
    const indices = urls.filter(u => u.includes('/_astro/index.'));
    const ordem = new Set([cache, ...indices, ...urls].filter(Boolean));

    for (const u of ordem) {
      try {
        const url = new URL(u);
        if (url.origin !== location.origin || !/^\/jogos\/_astro\/.*\.js$/.test(url.pathname)) continue;
        const t = await (await fetch(u, { cache: 'force-cache', mode: 'same-origin' })).text();
        const m = t.match(/JSON\.parse\('(\[\{"id":\d+,"date":\d+,"value":"[^"]+"\}[\s\S]*?\])'\)/);
        if (!m) continue;
        const lista = JSON.parse(m[1].replace(/\\'/g, "'"));
        if (!Array.isArray(lista) || !lista.length) continue;
        try { sessionStorage.setItem(CACHE_URL, u); } catch (e) {}
        return lista;
      } catch (e) { /* chunk indisponível */ }
    }
    return null;
  }

  const calendario = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const chaveDia = d => calendario.format(d);

  /** { palavra, data, total } da entrada de hoje. */
  D.palavraDeHoje = async function () {
    const lista = await carregarBase();
    if (!lista) return { erro: 'base de palavras não encontrada nos chunks do site' };
    const hoje = chaveDia(new Date());
    const item = lista.find(x => chaveDia(new Date(x.date)) === hoje);
    if (!item) return { erro: 'sem entrada para hoje (' + hoje + ') na base' };
    return { palavra: String(item.value).toUpperCase(), data: hoje, total: lista.length };
  };

  // ── leitura do estado na tela ──────────────────────────────────────────────

  /**
   * Leitura do tabuleiro.
   *
   * ⚠️ `palavraDoDia` NÃO é opcional na prática: o jogo guarda a sessão em
   * localStorage e, no dia seguinte, pode restaurar no DOM o tabuleiro vencedor
   * de ONTEM. Sem comparar com a palavra de hoje o robô responde "já estava
   * resolvido hoje" e PULA o desafio novo — aconteceu na virada do dia 23→24.
   */
  D.estado = function (palavraDoDia) {
    const linhas = [...document.querySelectorAll('.board .row')].map(r => ({
      texto: (r.textContent || '').trim(),
      cls: [...r.children].map(c => String(c.className).replace(/svelte-\S+/g, '').trim())
    }));
    const usadas = linhas.filter(l => l.texto).length;
    const vencedora = linhas.find(l => l.cls.length && l.cls.every(c => /\bcorrect\b/.test(c)));
    const mesmaPalavra = !palavraDoDia || !vencedora ||
      window.gcNorm(vencedora.texto) === window.gcNorm(palavraDoDia);
    const tela = document.body.innerText.replace(/\s+/g, ' ');
    return {
      linhas: linhas.slice(0, usadas),
      tentativasUsadas: usadas,
      linhaVencedora: vencedora ? vencedora.texto : null,
      acertou: !!vencedora && mesmaPalavra,
      acertouOntem: !!vencedora && !mesmaPalavra,
      tela: tela.slice(0, 200)
    };
  };

  // ── jogar ──────────────────────────────────────────────────────────────────

  /** Clica a tecla do teclado virtual; cai para keydown se não achar o botão. */
  async function teclar(letra, tecladoEsperando, opts) {
    await window.__g1Run?.checkpoint();
    const alvo = letra.toUpperCase();
    const btn = [...document.querySelectorAll('button.key')]
      .find(b => (b.textContent || '').trim().toUpperCase() === alvo);
    if (btn) { window.gcCliqueReal(btn); }
    else { window.gcTecla(document, alvo.toLowerCase()); }
    await window.gcDelay(opts, 90, 200);
  }

  /**
   * Resolve o Dito: digita a palavra do dia e confirma.
   * opts.human !== false → pausas de gente entre letras e antes do ENTER.
   */
  D.solve = async function (opts) {
    opts = opts || {};
    await window.gcFecharBloqueios(4);

    if (!D.pronto()) {
      await window.gcGarantirJogo(SLUG, D.pronto, { timeoutMs: 9000 });
    }
    if (!D.pronto()) return { ok: false, erro: 'tabuleiro do Dito não apareceu' };

    // a resposta do dia vem primeiro: é ela que decide se o tabuleiro na tela é
    // de hoje ou o resto da partida de ontem
    const r = await D.palavraDeHoje();
    if (r.erro) {
      window.gcPainel('Dito', 'Não consegui ler o gabarito', [
        { titulo: 'Motivo', itens: [{ txt: r.erro }] }
      ], 'Recarregue a página (F5) e tente de novo.');
      return { ok: false, erro: r.erro };
    }

    const st = D.estado(r.palavra);
    if (st.acertou) {
      window.gcPainel('Dito', 'Partida de hoje já resolvida', [
        { titulo: 'Situação', itens: [
          { txt: 'A palavra de hoje (' + r.palavra + ') já está na tela', nota: st.tentativasUsadas + '/6' }
        ] }
      ], 'Aguarde o próximo desafio (à meia-noite).');
      return { ok: true, jaResolvido: true, palavra: r.palavra };
    }
    if (st.acertouOntem) {
      // o DOM ainda mostra a vitória do dia anterior — não é "já resolvido hoje"
      window.gcPainelStatus('tabuleiro de ontem na tela (' + st.linhaVencedora + ') — jogando o de hoje');
    }

    window.gcPainel('Dito', 'Palavra do dia: ' + r.palavra, [
      { titulo: 'Como o robô joga', itens: [
        { txt: 'Digita a palavra letra a letra', nota: 'modo ' + (opts.human === false ? 'rápido' : 'humano') },
        { txt: 'Confirma com ENTER', nota: '1 tentativa' }
      ] },
      { titulo: 'Base do site', itens: [{ txt: r.total + ' palavras diárias', nota: r.data }] }
    ], 'A resposta vem do próprio site — nada roda no seu PC.');

    window.gcPainelStatus('digitando…');
    let typed = 0;
    window.__g1Run?.progress?.(0, r.palavra.length, 'letras');
    for (const c of r.palavra) {
      await teclar(c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), true, opts);
      window.__g1Run?.progress?.(++typed, r.palavra.length, 'letras');
    }

    if (opts.human !== false) await window.gcSleep(Math.round(320 / ((opts && opts.speed) || 1)));

    await window.__g1Run?.checkpoint();
    window.gcPainelStatus('confirmando…');
    const ent = [...document.querySelectorAll('button.key')]
      .find(b => /enter/i.test((b.textContent || '').trim()));
    if (ent) window.gcCliqueReal(ent);
    else window.gcTecla(document, 'Enter');

    // a animação de "flip" das letras leva ~1s: ler uma vez só às vezes pega o
    // tabuleiro ainda virando e o painel anuncia "tentativa enviada" no lugar de
    // "acertou". Aqui espera a confirmação aparecer (até ~4s).
    let fim = D.estado(r.palavra);
    for (let i = 0; i < 6 && !fim.acertou; i++) {
      await window.gcSleep(650);
      fim = D.estado(r.palavra);
      if (fim.acertou) break;
    }

    window.gcPainel('Dito', fim.acertou ? 'Acertou: ' + r.palavra : 'Tentativa enviada: ' + r.palavra, [
      { titulo: 'Situação', itens: [
        { txt: fim.acertou ? 'Palavra confirmada na tela' : 'Confira o resultado na tela', nota: 'tentativas: ' + fim.tentativasUsadas + '/6' }
      ] }
    ], fim.acertou ? 'Parabéns! O próximo desafio sai à meia-noite.' : 'Se não fechou, clique em Detectar de novo.');

    return { ok: fim.acertou, palavra: r.palavra, acertou: fim.acertou, tentativas: fim.tentativasUsadas };
  };

  D.panelData = async function () {
    const r = await D.palavraDeHoje();
    return r.erro ? null : { titulo: 'Dito', sub: 'palavra de hoje', itens: [r.palavra] };
  };

  window.__g1Dito = D;
  window.ditoIsPage = D.isPage;
  window.ditoDetect = D.detect;
  window.ditoSolve = D.solve;
  window.ditoEstado = D.estado;
})();

/* ---------- soletra.js ---------- */

/**
 * soletra.js — Soletra (g1.globo.com/jogos/soletra)
 * =================================================
 * Jogo tipo "Spelling Bee": 7 letras, formar o máximo de palavras (as que usam
 * TODAS as letras valem como *pangrama* e pontuam mais).
 *
 * O GABARITO vem do JSON estático do próprio site (mesma origem, sem CORS):
 *   https://g1.globo.com/jogos/static/soletra.json
 *     { letters:"zaimort", word_count:29, total_score:210, pangram_count:6,
 *       pangram_list:[...], word_list:[{word,score,pangram,label}, ...] }
 *
 * COMO PREENCHER (validado): não adianta setar `input.value` — o jogo mantém o
 * estado pelas TECLAS. É preciso focar o `#input` e disparar keydown/keyup por
 * letra, depois ENTER (ou o botão "Confirmar"). Uma palavra "amortizar" digitada
 * assim rendeu "Encontrou uma palavra 'pangrama'! +16 pontos" e 1/29.
 */

(function () {
  'use strict';

  const S = {};
  const SLUG = 'soletra';
  const JSON_URL = '/jogos/static/soletra.json';

  S.isPage = () => /\/jogos\/soletra/.test(location.pathname);

  S.pronto = () => !!document.querySelector('#input') && !!document.querySelector('.letters');

  S.contador = function () {
    const m = document.body.innerText.match(/já encontradas\s*(\d+)\s*\/\s*(\d+)/i);
    return m ? { achadas: Number(m[1]), total: Number(m[2]) } : null;
  };

  S.detect = function () {
    if (!S.isPage() || !S.pronto()) return null;
    const letras = [...document.querySelectorAll('.letters svg, .letters text')]
      .map(e => (e.textContent || '').trim().toUpperCase()).filter(t => /^[A-Z]$/.test(t));
    const c = S.contador();
    return {
      game: 'soletra',
      letras: [...new Set(letras)].join(' '),
      achadas: c ? c.achadas : null,
      total: c ? c.total : null
    };
  };

  S.loadPuzzle = async function () {
    const r = await fetch(JSON_URL, { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + JSON_URL);
    const p = await r.json();
    if (!p || !Array.isArray(p.word_list)) throw new Error('JSON sem word_list');
    return p;
  };

  /** Ordem "de gente": curtas antes, pangramas por último (o momento uau). */
  S.ordem = function (puz) {
    return puz.word_list.slice().sort((a, b) => {
      if (!!a.pangram !== !!b.pangram) return a.pangram ? 1 : -1;
      if (a.word.length !== b.word.length) return a.word.length - b.word.length;
      return a.word.localeCompare(b.word, 'pt-BR');
    });
  };

  /**
   * Digita uma palavra e confirma.
   *
   * ⚠️ DOIS detalhes que custaram um teste inteiro (29 palavras rejeitadas):
   *  1. `keydown` sintético NÃO escreve no <input>: quem alimenta o jogo é o
   *     `value` (o componente usa `bind:value`), então escrevemos o valor
   *     acumulado com `gcSetValor` e só mandamos o keydown para o jogo "sentir"
   *     a digitação (e para sair do estado `firstLoad`).
   *  2. Enquanto `firstLoad` for true o ENTER é ignorado — e quem desliga é a
   *     função `B()`, chamada justamente no keydown de uma letra qualquer. Por
   *     isso a ordem certa é: keydown → escreve o valor → ENTER.
   */
  S.digitarPalavra = async function (palavra, opts) {
    const inp = document.querySelector('#input');
    if (!inp) return false;
    // ⚠️ Se o input não estiver focado, o ENTER pode acionar o botão focado da
    // página — e "Encerrar partida" ENCERRA a partida. Garante o foco.
    for (let i = 0; i < 3 && document.activeElement !== inp; i++) {
      inp.focus();
      await window.gcSleep(80);
    }
    const human = !opts || opts.human !== false;

    if (human) {
      let acc = '';
      for (const c of String(palavra)) {
        await window.__g1Run?.checkpoint();
        window.gcTecla(inp, c);            // 1º keydown limpa o firstLoad
        acc += c;
        window.gcSetValor(inp, acc);
        await window.gcDelay(opts, 80, 190);
      }
    } else {
      await window.__g1Run?.checkpoint();
      window.gcTecla(inp, String(palavra)[0] || 'a');
      window.gcSetValor(inp, palavra);
    }

    await window.gcDelay(opts, 90, 180);
    await window.__g1Run?.checkpoint();
    window.gcTecla(inp, 'Enter');
    return true;
  };

  async function painelLista(puz, feitas, status) {
    const itens = puz.word_list.map(w => ({
      txt: w.word + (w.pangram ? ' ★' : ''),
      nota: w.score + 'p' + (feitas.has(w.word) ? ' ✔' : '')
    }));
    window.gcPainel('Soletra',
      'Letras: ' + puz.letters.toUpperCase().split('').join(' ') +
      '  ·  ' + puz.word_count + ' palavras (' + puz.pangram_count + ' pangramas)',
      [
        { titulo: 'Palavras (' + feitas.size + '/' + puz.word_count + ')', itens: itens },
        { titulo: 'Pontuação', itens: [{ txt: 'total possível', nota: puz.total_score + ' pts' }] }
      ],
      status || '★ = pangrama (usa as 7 letras). A pontuação vem do site.');
  }

  /**
   * Resolve o Soletra: digita todas as palavras da lista do site.
   * opts.soPangramas → só as pangramas (bem mais rápido/“humano”)
   * opts.limite       → máximo de palavras nesta rodada
   */
  S.solve = async function (opts) {
    opts = opts || {};
    await window.gcFecharBloqueios(4);
    if (!S.pronto()) await window.gcGarantirJogo(SLUG, S.pronto, { timeoutMs: 9000 });
    if (!S.pronto()) return { ok: false, erro: 'soletra não abriu (input ausente)' };

    let puz;
    try { puz = await S.loadPuzzle(); }
    catch (e) {
      return { ok: false, erro: 'sem o JSON do site: ' + String(e.message || e) };
    }

    const lista = opts.soPangramas
      ? S.ordem(puz).filter(w => w.pangram)
      : S.ordem(puz);
    const alvo = opts.limite ? lista.slice(0, opts.limite) : lista;

    const antes = S.contador() || { achadas: 0 };
    const feitas = new Set();
    let pontos = 0;
    let placar = antes.achadas;          // placar lido a cada palavra
    const falhas = [];

    await painelLista(puz, feitas, 'começando… o jogo aceita as palavras na hora.');

    for (let i = 0; i < alvo.length; i++) {
      window.__g1Run?.progress?.(i, alvo.length, 'palavras');
      const w = alvo[i];
      window.gcPainelStatus('digitando ' + (i + 1) + '/' + alvo.length + ': ' + w.word);
      // O placar depende da animação do site, não da velocidade escolhida.
      let agora = placar;
      for (let tentativa = 0; tentativa < 2 && agora === placar; tentativa++) {
        const atual = S.contador()?.achadas ?? placar;
        if (atual > placar) {
          agora = atual;
          break;
        }
        await S.digitarPalavra(w.word, opts);
        for (let i = 0; i < 10 && agora === placar; i++) {
          await window.gcSleep(100);
          agora = S.contador()?.achadas ?? placar;
        }
      }
      await window.gcSleep(230);
      if (agora > placar) {
        feitas.add(w.word); pontos += w.score; placar = agora;
      } else {
        falhas.push(w.word);
      }
      if (i % 4 === 3) await window.gcSleep(Math.round(260 / ((opts && opts.speed) || 1)));
    }

    const fim = S.contador() || { achadas: 0, total: puz.word_count };
    await painelLista(puz, feitas,
      'Digitadas ' + alvo.length + ' palavras · placar do jogo: ' + fim.achadas + '/' +
      (fim.total || puz.word_count) + ' · ~' + pontos + ' pts');

    return {
      ok: fim.achadas > 0 && fim.achadas === (fim.total || puz.word_count) || (alvo.length > 0 && feitas.size === alvo.length), game: 'soletra', letras: puz.letters,
      tentadas: alvo.length, confirmadas: feitas.size,
      rejeitadas: falhas.length ? falhas.join(' ') : null,
      placar: fim.achadas + '/' + (fim.total || puz.word_count),
      pontosAprox: pontos
    };
  };

  window.__g1Soletra = S;
  window.soletraIsPage = S.isPage;
  window.soletraDetect = S.detect;
  window.soletraSolve = S.solve;
  window.soletraPuzzle = S.loadPuzzle;
})();

/* ---------- combinado.js ---------- */

/**
 * combinado.js — Combinado (g1.globo.com/jogos/combinado)
 * ======================================================
 * Jogo tipo "Connections": 16 palavras embaralhadas formam 4 grupos de 4.
 *
 * O GABARITO vem do JSON estático do site (mesma origem):
 *   https://g1.globo.com/jogos/static/combinado.json
 *     { words:[16 palavras], groups:[4 nomes de grupo], order:[16 índices] }
 *
 * Estrutura (validada): `words` está em BLOCOS DE 4 já na ordem dos grupos —
 *   words[0..3]   → groups[0]
 *   words[4..7]   → groups[1]   ...
 * e `order` mapeia a POSIÇÃO na tela → índice em `words`
 *   tela[i] = words[order[i]]
 * (confira: order=[1,8,13,5,...] → tela[0]=words[1]='propósito',
 *  tela[1]=words[8]='valente', … bateu com o DOM, 16/16).
 *
 * Algumas palavras vêm com "\r" no fim (quirk do JSON) — normalizar sempre.
 *
 * PREENCHER: as palavras são <button class="cell">; selecionar os quatro grupos
 * antes de clicar uma vez em "Confirmar". A conclusão exige a mensagem de vitória do jogo.
 */

(function () {
  'use strict';

  const C = {};
  const SLUG = 'combinado';
  const JSON_URL = '/jogos/static/combinado.json';

  C.isPage = () => /\/jogos\/combinado/.test(location.pathname);
  C.celulas = () => [...document.querySelectorAll('button.cell')];
  C.pronto = () => C.celulas().length >= 16;

  // Os botões G2…G4 já existem na largada. Só os cartões são respostas.
  C.cartoes = () => [...document.querySelectorAll('div.group.group--responsive')];
  C.resolvidos = () => C.cartoes().length;
  const perdeu = () => /Errou!|todas as tentativas foram usadas/i.test(document.body.innerText);
  const venceuJogo = () => !perdeu() && C.resolvidos() === 4 && /parabéns|acertou todos|completou|zerou|acertou!/i.test(document.body.innerText);

  C.detect = function () {
    if (!C.isPage() || !C.pronto()) return null;
    return {
      game: 'combinado',
      palavras: C.celulas().length,
      gruposResolvidos: C.resolvidos()
    };
  };

  C.loadPuzzle = async function () {
    const r = await fetch(JSON_URL, { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + JSON_URL);
    const p = await r.json();
    if (!p || !Array.isArray(p.words) || !Array.isArray(p.groups)) throw new Error('JSON sem words/groups');
    return p;
  };

  /** [{ nome, palavras:[4] }] — os blocos de 4 do JSON. */
  C.grupos = function (puz) {
    const limpo = puz.words.map(w => String(w).replace(/[\r\n\t]/g, '').trim());
    return puz.groups.map((nome, i) => ({
      nome: String(nome),
      palavras: limpo.slice(i * 4, i * 4 + 4)
    }));
  };

  async function acharCelula(palavra) {
    const alvo = window.gcNorm(palavra);
    return C.celulas().find(c => window.gcNorm(c.textContent) === alvo) || null;
  }

  async function painelGrupos(puz, feitos, status) {
    const cores = ['#81C784', '#4FC3F7', '#FFD54F', '#F06292'];
    const grupos = C.grupos(puz);
    const secoes = grupos.map((g, i) => ({
      titulo: g.nome + (feitos.has(i) ? '  ✔' : ''),
      itens: g.palavras.map(p => ({ txt: p, cor: feitos.has(i) ? cores[i % 4] : null }))
    }));
    window.gcPainel('Combinado', 'Grupos resolvidos: ' + feitos.size + '/' + grupos.length,
      secoes, status || 'Cada grupo tem 4 palavras do mesmo tema.');
  }

  /**
   * Resolve o Combinado: clica as 4 palavras de cada grupo e confirma.
   * O G1 não aceita a confirmação de um único grupo.
   */
  C.solve = async function (opts) {
    opts = opts || {};
    if (opts.grupo != null) return {ok:false, erro:'O G1 exige os quatro grupos. Use Dica para ver apenas uma parte.'};
    await window.gcFecharBloqueios(4);
    if (!C.pronto()) await window.gcGarantirJogo(SLUG, C.pronto, { timeoutMs: 9000 });
    if (!C.pronto()) return { ok: false, erro: 'tabuleiro do Combinado não apareceu' };

    let puz;
    try { puz = await C.loadPuzzle(); }
    catch (e) { return { ok: false, erro: 'sem o JSON do site: ' + String(e.message || e) }; }

    const grupos = C.grupos(puz);
    const feitos = new Set();
    await window.__g1Run?.checkpoint();
    const selecionadas = () => C.celulas().filter(el => el.classList.contains('cell--selected')).length;
    const falha = erro => ({ok:false, game:'combinado', erro, gruposResolvidos:C.resolvidos()});
    if (selecionadas() || C.resolvidos()) return falha('Há uma seleção em andamento. Limpe a seleção antes de resolver.');
    const palavras = grupos.flatMap(g => g.palavras);
    if (grupos.length !== 4 || palavras.length !== 16 || new Set(palavras.map(window.gcNorm)).size !== 16 ||
        !palavras.every(p => C.celulas().some(c => window.gcNorm(c.textContent) === window.gcNorm(p)))) {
      return falha('O tabuleiro não confere com as palavras do dia.');
    }
    const tutorial = document.querySelector('button.button-tutorial');
    if (tutorial && tutorial.innerText.trim() === 'Jogar') {
      tutorial.click();
      await window.gcSleep(500);
    }
    // O G1 separa os grupos pela ordem de seleção. Só existe uma submissão.
    let n = 0;
    for (const g of grupos) {
      await painelGrupos(puz, feitos, 'Selecionando: ' + g.nome);
      for (const p of g.palavras) {
        await window.__g1Run?.checkpoint();
        const cel = await acharCelula(p);
        if (!cel || cel.disabled || selecionadas() !== n) return falha('A seleção mudou durante a partida.');
        cel.click();
        n++;
        window.__g1Run?.progress?.(n, 16, 'palavras');
        await window.gcDelay(opts, 140, 330);
        await window.gcSleep(n % 4 === 0 ? 500 : 100);
      }
    }
    await window.__g1Run?.checkpoint();
    const conf = [...document.querySelectorAll('button')].find(b => /^confirmar$/i.test(b.textContent.trim()));
    if (selecionadas() !== 16 || !conf || conf.disabled) return falha('Seleção incompleta. Nada foi confirmado.');
    conf.click();
    // Os cartões aparecem em sequência e também são revelados em caso de derrota.
    for (let t = 0; t < 80; t++) {
      await window.__g1Run?.checkpoint();
      if (perdeu() || venceuJogo()) break;
      await window.gcSleep(250);
    }
    const venceu = venceuJogo();
    if (venceu) grupos.forEach((_,i) => feitos.add(i));
    await painelGrupos(puz, feitos, venceu ? 'Jogo concluído!' : 'Vitória não confirmada. Confira a tela.');
    return {ok:venceu, game:'combinado', gruposResolvidos:feitos.size, tentados:4, venceu};
  };

  window.__g1Combinado = C;
  window.combinadoIsPage = C.isPage;
  window.combinadoDetect = C.detect;
  window.combinadoSolve = C.solve;
  window.combinadoPuzzle = C.loadPuzzle;
})();

/* ---------- labirinto.js ---------- */

/**
 * labirinto.js — Labirinto (g1.globo.com/jogos/labirinto)
 * ======================================================
 * Descobrir a palavra do dia ligando as letras na ordem certa; é preciso passar
 * por TODAS as casas do tabuleiro (grade 7x7 = 49 casas).
 *
 * O CAMINHO COMPLETO vem no JSON estático do site (mesma origem):
 *   https://g1.globo.com/jogos/static/labirinto.json
 *     { word:"EDIFICAR", clue:"Ato de construir algo do zero",
 *       rows:7, cols:7,
 *       letter_positions:[[col,row,"E"], ...],      ← ORDEM DA PALAVRA
 *       solution_path:[[col,row], ...],             ← 49 casas, o trajeto inteiro
 *       walls:[[[col,row],[col,row]], ...] }
 *
 * ⚠️ ARMADILHA: as coordenadas são **[col, row]**, não [row, col]. O próprio jogo
 * calcula `Qt(x,y,...) → [floor(x/cel), floor(y/cel)]`. Transpor faz o traço sair
 * torto e o jogo coleta letras fora de ordem (aconteceu: veio "ERIA" em vez de
 * "EDIFICAR").
 *
 * ⚠️ BLOQUEIOS: além do modal de login, o Labirinto abre com TOUR
 * (`.tour-backdrop`/`.tour-spotlight` com "Avançar"/"Fechar") e drawer
 * "Como jogar" — os dois COBREM o canvas e engolem o arrasto. Fechar primeiro.
 *
 * ENTRADA: o jogo é um <canvas> com listeners de mousedown/mousemove/mouseup
 * lendo clientX/clientY, célula = floor(canvasSize / gridSize) em CSS px
 * (canvas 336 CSS px, 48 px por casa). Arrastar do início passando casa a casa
 * funciona: validado com Input.dispatchMouseEvent (mouse real) → "EDIFICAR"
 * completo → "Parabéns! Mestre do labirinto!".
 */

(function () {
  'use strict';

  const L = {};
  const SLUG = 'labirinto';
  const JSON_URL = '/jogos/static/labirinto.json';

  L.isPage = () => /\/jogos\/labirinto/.test(location.pathname);

  L.canvas = () => document.querySelector('.labirinto-canvas__canvas');
  L.pronto = () => !!L.canvas() && L.canvas().getBoundingClientRect().width > 0;

  L.display = function () {
    const w = document.querySelector('.word-display');
    return w ? (w.textContent || '').replace(/\s+/g, ' ').trim() : '';
  };

  L.detect = function () {
    if (!L.isPage() || !L.pronto()) return null;
    const cv = L.canvas();
    return {
      game: 'labirinto',
      canvas: { w: Math.round(cv.getBoundingClientRect().width), h: Math.round(cv.getBoundingClientRect().height) },
      display: L.display()
    };
  };

  L.loadPuzzle = async function () {
    const r = await fetch(JSON_URL, { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + JSON_URL);
    const p = await r.json();
    if (!p || !Array.isArray(p.solution_path)) throw new Error('JSON sem solution_path');
    return p;
  };

  /** Direções legíveis do caminho (← ↑ → ↓) para mostrar no painel. */
  L.direcoes = function (path) {
    const s = [];
    for (let i = 1; i < path.length; i++) {
      const dc = path[i][0] - path[i - 1][0];
      const dr = path[i][1] - path[i - 1][1];
      s.push(dr === -1 ? '↑' : dr === 1 ? '↓' : dc === -1 ? '←' : dc === 1 ? '→' : '?');
    }
    return s.join('');
  };

  /**
   * Pontos do arrasto em coordenadas de VIEWPORT (o que o CDP precisa).
   * passoPx → interpolação entre casas (menor = mais suave/humano).
   */
  L.plano = async function (opts) {
    opts = opts || {};
    if (!L.pronto()) await window.gcGarantirJogo(SLUG, L.pronto, { timeoutMs: 9000 });
    const cv = L.canvas();
    if (!cv) return { ok: false, erro: 'canvas ausente' };

    const puz = await L.loadPuzzle();
    const r = cv.getBoundingClientRect();
    const cel = r.width / (puz.cols || 7);

    // [col, row] — a ordem é essa MESMO (ver o ⚠️ do cabeçalho)
    const centro = ([col, row]) => ({
      x: Math.round(r.left + (col + 0.5) * cel),
      y: Math.round(r.top + (row + 0.5) * cel)
    });

    const casas = puz.solution_path.map(centro);
    const passos = opts.fast ? 1 : (opts.passos || 6);

    // pontos interpolados (o CDP precisa do movimento passo a passo para o
    // jogo registrar a passagem por cada casa)
    const pontos = [];
    pontos.push(casas[0]);
    for (let i = 1; i < casas.length; i++) {
      const a = casas[i - 1], b = casas[i];
      for (let s = 1; s <= passos; s++) {
        pontos.push({
          x: Math.round(a.x + (b.x - a.x) * s / passos),
          y: Math.round(a.y + (b.y - a.y) * s / passos)
        });
      }
    }
    return {
      ok: true, word: puz.word, clue: puz.clue, cols: puz.cols, rows: puz.rows,
      casas: casas, pontos: pontos, totalCasas: casas.length,
      direcoes: L.direcoes(puz.solution_path),
      canvas: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width) }
    };
  };

  /** Painel com a palavra, a dica e o trajeto em setas. */
  L.painel = async function (status) {
    let puz;
    try { puz = await L.loadPuzzle(); } catch (e) { return null; }
    window.gcPainel('Labirinto', 'Palavra: ' + puz.word + '  (' + puz.word.length + ' letras)',
      [
        { titulo: 'Dica oficial', itens: [{ txt: puz.clue }] },
        { titulo: 'Trajeto (' + puz.solution_path.length + ' casas)', itens: [
          { txt: L.direcoes(puz.solution_path), nota: 'setas' }
        ] },
        { titulo: 'Letras na ordem', itens: puz.letter_positions.map((p, i) =>
          ({ txt: p[2], nota: '(' + p[0] + ',' + p[1] + ')' })) }
      ],
      status || 'Para jogar sozinho: comece na primeira letra e siga as setas.');
    return puz;
  };

  /**
   * Tenta resolver com eventos SINTÉTICOS (sem CDP). Se o jogo não registrar,
   * devolve { precisaCdp:true, plano } para o popup usar o chrome.debugger.
   */
  L.solve = async function (opts) {
    opts = opts || {};
    await window.gcFecharBloqueios(6);
    const p = await L.plano(opts);
    if (!p.ok) return p;
    await L.painel('sorteando o trajeto…');

    const cv = L.canvas();
    const antes = L.display();
    const mk = (tipo, pt, buttons) => new MouseEvent(tipo, {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: pt.x, clientY: pt.y, button: 0, buttons: buttons
    });

    await window.__g1Run?.checkpoint();
    let pos = p.casas[0];
    cv.dispatchEvent(mk('mousedown', pos, 1));
    try {
      await window.gcSleep(120);
      const steps = opts.fast ? 1 : 5;
      for (let i = 1; i < p.casas.length; i++) {
        const a = p.casas[i - 1], b = p.casas[i];
        for (let s = 1; s <= steps; s++) {
          await window.__g1Run?.checkpoint();
          pos = {
            x: Math.round(a.x + (b.x - a.x) * s / steps),
            y: Math.round(a.y + (b.y - a.y) * s / steps)
          };
          cv.dispatchEvent(mk('mousemove', pos, 1));
          window.__g1Run?.progress?.((i - 1) * steps + s, (p.casas.length - 1) * steps, 'passos');
          if (!opts.fast) await window.gcSleep(22 / (opts.speed || 1));
        }
      }
      await window.gcSleep(150);
    } finally {
      cv.dispatchEvent(mk('mouseup', pos, 0));
    }
    await window.gcSleep(1400);

    const depois = L.display();
    const progresso = depois.length > antes.length;
    const completo = window.gcNorm(depois) === window.gcNorm(p.word);

    await L.painel(progresso ? 'traço aplicado — confira a tela' : 'o jogo não aceitou o traço sintético');

    return {
      ok: completo, game: 'labirinto', word: p.word, clue: p.clue,
      display: depois, completo: completo,
      precisaCdp: !progresso,        // ← o popup decide usar chrome.debugger
      plano: p
    };
  };

  window.__g1Labirinto = L;
  window.labirintoIsPage = L.isPage;
  window.labirintoDetect = L.detect;
  window.labirintoSolve = L.solve;
  window.labirintoPlano = L.plano;
  window.labirintoPainel = L.painel;
})();

/* ---------- revelar.js ---------- */

/**
 * revelar.js — MODO ASSISTIDO: mostra a solução, quem joga é você
 * ==============================================================
 * Em vez de preencher, este módulo PINTA a resposta na própria página e deixa a
 * jogada para o usuário. É a diferença entre "o robô resolve" e "o robô te diz a
 * resposta e você faz".
 *
 * Regra de ouro da implementação: **nunca sobrescrever o estado do jogo**. Todas
 * as marcas são elementos NOVOS, com a classe `__g1g_ghost`, clonados a partir do
 * próprio elemento do site (assim a geometria já vem certa) e com
 * `pointer-events: none` para não roubar clique. Nada é digitado, nada é
 * submetido — se o usuário não jogar, o jogo fica exatamente como estava.
 *
 * ⚠️ Os leitores do próprio projeto precisam ignorar os fantasmas, senão a
 * próxima detecção lerá a solução como se fosse valor do jogo (célula "preenchida"
 * que o jogo não conhece). Por isso `content.js:extractGrid` e o leitor do
 * cruzadão filtram `.__g1g_ghost`.
 *
 * Por jogo:
 *   g1 (sudoku)   → dígito fantasma em cada célula vazia
 *   dito          → palavra do dia fantasma na 1ª linha vazia (e no painel)
 *   soletra       → lista de palavras no painel, com ✔ ao vivo das que você acha
 *   combinado     → os 4 grupos no painel, coloridos por grupo
 *   labirinto     → trajeto desenhado SOBRE o canvas + letras marcadas
 *   wordsearch    → destaque das palavras na grade (reusa o que já existe)
 *   crossword     → letra fantasma em cada casa vazia
 */

(function () {
  'use strict';

  const CLASSE = '__g1g_ghost';
  const COR = '#e0457b';                 // rosa: contraste com o azul/verde do G1
  const R = {};

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ── utilidades de "fantasma" ───────────────────────────────────────────────

  function limpar(raiz) {
    (raiz || document).querySelectorAll('.' + CLASSE).forEach(e => e.remove());
  }

  /**
   * Insere um fantasma dentro de `pai`, posicionado de forma absoluta.
   * `fonteCss` deve ser o font-size REAL do dígito do jogo — usar % da célula
   * deixa o fantasma ilegível quando o texto do número é maior que a célula.
   */
  function fantasmaDiv(pai, texto, fonteCss) {
    if (!pai) return null;
    if (getComputedStyle(pai).position === 'static') pai.style.position = 'relative';
    const s = document.createElement('span');
    s.className = CLASSE;
    s.textContent = texto;
    s.style.cssText = [
      'position:absolute', 'inset:0', 'display:flex', 'align-items:center',
      'justify-content:center', 'pointer-events:none', 'z-index:5',
      'color:' + COR, 'font-weight:700',
      'font-size:' + (fonteCss || '1.1em'), 'opacity:.78',
      'line-height:1', 'font-family:inherit'
    ].join(';');
    pai.appendChild(s);
    return s;
  }

  /** font-size computado do dígito do jogo (para o fantasma ter o mesmo porte). */
  function fonteDoDigito(cel) {
    const base = cel && (cel.querySelector('.cell-text') || cel.querySelector('SPAN'));
    if (!base) return null;
    const fs = getComputedStyle(base).fontSize;
    return (fs && fs !== '0px') ? fs : null;
  }

  /** Clona um <text> SVG do site (geometria pronta) e troca o conteúdo. */
  function fantasmaSvg(paiTextoSvg, conteudo) {
    if (!paiTextoSvg) return null;
    const c = paiTextoSvg.cloneNode(true);
    c.classList.add(CLASSE);
    c.removeAttribute('class');
    c.setAttribute('class', CLASSE);
    c.textContent = conteudo;
    c.style.fill = COR;
    c.style.opacity = '0.75';
    c.style.pointerEvents = 'none';
    c.style.fontWeight = '700';
    paiTextoSvg.parentNode.insertBefore(c, paiTextoSvg.nextSibling);
    return c;
  }

  // ── SUDOKU (G1) ────────────────────────────────────────────────────────────

  R.sudoku = async function (gd, opts) {
    limpar(document);
    if (!gd || !Array.isArray(gd.cells) || gd.cells.length !== 81) {
      return { ok: false, erro: 'grade 9x9 ausente' };
    }

    // ⚠️ `solutionFor` vive dentro do IIFE do content.js — NÃO é global. O que
    // existe é a versão exposta em window.__g1Helper (que o próprio content.js
    // publica para testes). Chamar a global direto devolvia "não consegui
    // resolver o tabuleiro" mesmo com a grade legível.
    const helper = window.__g1Helper || {};
    const resolver = helper.solutionFor || (typeof solutionFor === 'function' ? solutionFor : null);
    if (typeof resolver !== 'function') return { ok: false, erro: 'sem função de solução (content.js não carregou?)' };
    const solucao = resolver(gd);
    if (!solucao) return { ok: false, erro: 'não consegui resolver o tabuleiro' };

    let pintadas = 0;
    for (const cell of gd.cells) {
      if (cell.given) continue;                       // fixa nunca é vazia
      const quer = solucao[cell.row - 1][cell.col - 1];
      if (!(quer >= 1 && quer <= 9)) continue;
      if (cell.value === quer) continue;              // já está certo
      if (cell.value !== 0) continue;                 // respeita valor do usuário
      const alvo = (cell.click.closest ? cell.click.closest('.cell') : null) || cell.click.parentElement;
      const el = fantasmaDiv(alvo, String(quer), fonteDoDigito(alvo));
      if (el) pintadas++;
    }
    return { ok: true, tipo: 'sudoku', pintadas: pintadas, autoRefresh: true };
  };

  // ── DITO ───────────────────────────────────────────────────────────────────

  R.dito = async function (opts) {
    limpar(document);
    const r = await window.__g1Dito.palavraDeHoje();
    if (r.erro) return { ok: false, erro: r.erro };

    // primeira linha vazia do tabuleiro = onde o usuário vai digitar
    const linhas = [...document.querySelectorAll('.board .row')];
    const vazia = linhas.find(l => !(l.textContent || '').trim()) || linhas[0];
    let pintadas = 0;
    if (vazia) {
      [...vazia.children].forEach((casa, i) => {
        if (!r.palavra[i]) return;
        const base = casa.querySelector('SPAN') || casa.firstElementChild;
        const fs = base ? getComputedStyle(base).fontSize : null;
        if (fantasmaDiv(casa, r.palavra[i], fs && fs !== '0px' ? fs : '1.1em')) pintadas++;
      });
    }

    window.gcPainel('Dito', 'Modo assistido — a palavra de hoje é ' + r.palavra,
      [
        { titulo: 'Como jogar', itens: [
          { txt: 'Digite ' + r.palavra + ' e confirme', nota: '1 tentativa' },
          { txt: 'As letras estão em rosa na primeira linha vazia' }
        ] },
        { titulo: 'De onde vem', itens: [{ txt: 'base diária do próprio site', nota: r.total + ' palavras' }] }
      ],
      'Nada foi preenchido pelo helper: a jogada é sua.');
    return { ok: true, tipo: 'dito', palavra: r.palavra, pintadas: pintadas };
  };

  // ── SOLETRA ────────────────────────────────────────────────────────────────

  R.soletra = async function (opts) {
    const puz = await window.__g1Soletra.loadPuzzle();
    const achadas = () => {
      const c = window.__g1Soletra.contador();
      return c ? c.achadas : 0;
    };

    // pinta a lista no painel e atualiza o ✔ conforme o usuário acha as palavras
    let parar = false;
    R._soletraParar = () => { parar = true; };

    const desenhar = () => {
      const c = window.__g1Soletra.contador() || { achadas: 0, total: puz.word_count };
      const restantes = c.total - c.achadas;
      const itens = puz.word_list
        .slice()
        .sort((a, b) => (a.pangram !== b.pangram ? (a.pangram ? 1 : -1) : a.word.length - b.word.length))
        .map(w => ({ txt: w.word + (w.pangram ? ' ★' : ''), nota: w.score + 'p' }));
      window.gcPainel('Soletra',
        'Modo assistido — ' + c.achadas + '/' + c.total + ' encontradas  ·  faltam ' + restantes,
        [
          { titulo: 'Palavras do dia (' + puz.word_count + ')', itens: itens },
          { titulo: 'Letras', itens: [{ txt: puz.letters.toUpperCase().split('').join(' ') , nota: puz.pangram_count + ' pangramas' }] }
        ],
        '★ = pangrama (usa as 7 letras). Digite no jogo — o contador acima acompanha você.');
    };

    desenhar();
    (async () => {
      let ultimo = -1;
      while (!parar) {
        await sleep(1500);
        if (parar) break;
        const c = achadas();
        if (c !== ultimo) { ultimo = c; desenhar(); }
      }
    })();

    return { ok: true, tipo: 'soletra', palavras: puz.word_count, autoRefresh: true };
  };

  // ── COMBINADO ──────────────────────────────────────────────────────────────

  R.combinado = async function (opts) {
    const puz = await window.__g1Combinado.loadPuzzle();
    const grupos = window.__g1Combinado.grupos(puz);
    const cores = ['#81C784', '#4FC3F7', '#FFD54F', '#F06292'];

    window.gcPainel('Combinado', 'Modo assistido — os 4 grupos estão listados',
      grupos.map((g, i) => ({
        titulo: g.nome,
        itens: g.palavras.map(p => ({ txt: p, cor: cores[i % 4] }))
      })),
      'Clique as 4 palavras de um grupo e confirme. O painel não clica nada por você.');

    // pinta um selo colorido nas células para casar painel × tabuleiro
    limpar(document.body);
    let pintadas = 0;
    for (let i = 0; i < grupos.length; i++) {
      for (const palavra of grupos[i].palavras) {
        const alvo = window.gcNorm(palavra);
        const cel = [...document.querySelectorAll('button.cell')]
          .find(c => window.gcNorm(c.textContent) === alvo);
        if (!cel) continue;
        const selo = document.createElement('span');
        selo.className = CLASSE;
        selo.style.cssText = 'position:absolute;top:3px;right:3px;width:9px;height:9px;border-radius:50%;' +
          'pointer-events:none;background:' + cores[i % 4];
        if (getComputedStyle(cel).position === 'static') cel.style.position = 'relative';
        cel.appendChild(selo);
        pintadas++;
      }
    }
    return { ok: true, tipo: 'combinado', grupos: grupos.length, pintadas: pintadas };
  };

  // ── LABIRINTO ──────────────────────────────────────────────────────────────

  R.labirinto = async function (opts) {
    await window.gcFecharBloqueios(6);
    const p = await window.labirintoPlano({ passos: 8 });
    if (!p.ok) return p;

    const cv = window.__g1Labirinto.canvas();
    if (!cv) return { ok: false, erro: 'canvas ausente' };
    limpar(document);

    // ⚠️ `casas` e `pontos` do plano estão em coordenadas de VIEWPORT ({x,y} já
    // calculados), não em [col,row]. Aqui viram coordenadas locais do canvas.
    const loc = c => ({ x: c.x - p.canvas.l, y: c.y - p.canvas.t });
    const lado = p.canvas.w;
    const NS = 'http://www.w3.org/2000/svg';

    // camada SVG sobre o canvas, alinhada ao canto do PRÓPRIO canvas
    const holder = cv.parentElement;
    if (getComputedStyle(holder).position === 'static') holder.style.position = 'relative';
    const hr = holder.getBoundingClientRect(), cr = cv.getBoundingClientRect();

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', CLASSE);
    svg.setAttribute('viewBox', '0 0 ' + lado + ' ' + lado);
    svg.setAttribute('width', lado);
    svg.setAttribute('height', lado);
    svg.style.cssText = 'position:absolute;pointer-events:none;z-index:6' +
      ';left:' + Math.round(cr.left - hr.left) + 'px' +
      ';top:' + Math.round(cr.top - hr.top) + 'px';

    const linha = document.createElementNS(NS, 'polyline');
    linha.setAttribute('points', p.casas.map(c => { const q = loc(c); return q.x + ',' + q.y; }).join(' '));
    linha.setAttribute('fill', 'none');
    linha.setAttribute('stroke', COR);
    linha.setAttribute('stroke-width', String(Math.max(2, Math.round(lado / 140))));
    linha.setAttribute('stroke-opacity', '0.85');
    linha.setAttribute('stroke-linejoin', 'round');
    linha.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(linha);

    const marca = (x, y, txt, cor, raio) => {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', x); c.setAttribute('cy', y);
      c.setAttribute('r', String(raio || 9));
      c.setAttribute('fill', cor); c.setAttribute('fill-opacity', '0.92');
      svg.appendChild(c);
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', x); t.setAttribute('y', y + 4);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('font-size', '11');
      t.setAttribute('font-weight', '700');
      t.setAttribute('fill', '#fff');
      t.textContent = txt;
      svg.appendChild(t);
    };

    const cel = lado / (p.cols || 7);
    const centro = (col, row) => loc({
      x: p.canvas.l + (col + 0.5) * cel,
      y: p.canvas.t + (row + 0.5) * cel
    });

    const inicio = loc(p.casas[0]);
    marca(inicio.x, inicio.y, '▶', '#2f7d43', 10);

    // cada letra da palavra, no lugar onde precisa ser coletada
    let letras = 0;
    try {
      const puz = await window.__g1Labirinto.loadPuzzle();
      (puz.letter_positions || []).forEach(lp => {
        const q = centro(lp[0], lp[1]);
        marca(q.x, q.y, String(lp[2]), COR, 9);
        letras++;
      });
    } catch (e) { /* sem as letras o trajeto continua valendo */ }

    holder.appendChild(svg);

    window.gcPainel('Labirinto', 'Modo assistido — ' + p.word + ' (' + p.word.length + ' letras)',
      [
        { titulo: 'Trajeto', itens: [{ txt: p.direcoes, nota: p.totalCasas + ' casas' }] },
        { titulo: 'Dica oficial', itens: [{ txt: p.clue }] },
        { titulo: 'Como jogar', itens: [
          { txt: 'Comece na casa com ▶ e siga a linha rosa' },
          { txt: 'Passe por TODAS as casas, como o traçado mostra' }
        ] }
      ],
      'A linha é só um desenho por cima — quem traça é você.');

    return { ok: true, tipo: 'labirinto', word: p.word, casas: p.totalCasas, letras: letras };
  };

  // ── CAÇA-PALAVRAS (já era assistido) ───────────────────────────────────────

  R.wordsearch = async function (gd, opts) {
    const puz = await window.wsLoadPuzzle();
    const palavras = window.wsSolve(puz);
    const res = await window.wsHighlight(palavras, opts || {});
    return {
      ok: !!res.ok, tipo: 'wordsearch', palavras: palavras.length,
      marcadas: res.marcadas,
      lista: palavras.map(w => w.palavra + ' (' + w.direcao + ')')
    };
  };

  // ── PALAVRAS CRUZADAS ──────────────────────────────────────────────────────

  R.crossword = async function (opts) {
    limpar(document);
    if (typeof cwLoadAnswer !== 'function' || typeof cwDetect !== 'function') {
      return { ok: false, erro: 'crossword.js não carregou' };
    }
    const ans = await cwLoadAnswer();
    const t = cwDetect();
    if (!t) return { ok: false, erro: 'tabuleiro não lido' };

    const NS = 'http://www.w3.org/2000/svg';

    let pintadas = 0;
    for (const c of t.cells) {
      const letra = ans.sol[c.col + ',' + c.row];
      if (!letra) continue;                       // casa preta / fora do gabarito
      if (c.valor === letra) continue;            // já preenchida certo
      if (c.valor) continue;                      // respeita o que o usuário escreveu
      const el = c.el || c;

      // ⚠️ Casa VAZIA não tem `text.value` para clonar — o site só cria esse
      // elemento quando a letra é digitada. Então aqui o fantasma é construído a
      // partir da geometria do próprio `<rect>` da casa (que existe sempre).
      const rc = el.querySelector('rect');
      const w = rc ? Number(rc.getAttribute('width')) || 0 : 0;
      const h = rc ? Number(rc.getAttribute('height')) || 0 : 0;
      const rx = rc ? Number(rc.getAttribute('x')) || 0 : 0;
      const ry = rc ? Number(rc.getAttribute('y')) || 0 : 0;
      if (!w || !h) continue;

      const txt = document.createElementNS(NS, 'text');
      txt.setAttribute('class', CLASSE);
      txt.setAttribute('x', String(rx + w / 2));
      txt.setAttribute('y', String(ry + h * 0.72));
      txt.setAttribute('text-anchor', 'middle');
      txt.setAttribute('font-size', String(Math.round(h * 0.6)));
      txt.setAttribute('fill', COR);
      txt.setAttribute('fill-opacity', '0.75');
      txt.setAttribute('font-weight', '700');
      txt.setAttribute('pointer-events', 'none');
      txt.textContent = letra;
      el.appendChild(txt);
      pintadas++;
    }
    return { ok: true, tipo: 'crossword', pintadas: pintadas };
  };

  // ── porta de entrada ───────────────────────────────────────────────────────

  /**
   * Mostra a solução do jogo detectado (sem jogar por você).
   * `gd` é a detecção do content.js (pode vir nulo e é re-detectada aqui).
   */
  R.revelar = async function (gd, opts) {
    R.limparTudo(true);
    await window.gcFecharBloqueios(5);
    const g = gd || (window.__g1Helper ? await window.__g1Helper.detectGridWithRetry(6000) : null);
    if (!g) return { ok: false, erro: 'nenhum jogo detectado' };

    window.gcPainelStatus('mostrando a solução…');
    try {
      switch (g.strategy) {
        case 'g1':
        case 'table':
        case 'inputs': return await R.sudoku(g, opts);
        case 'dito': return await R.dito(opts);
        case 'soletra': return await R.soletra(opts);
        case 'combinado': return await R.combinado(opts);
        case 'labirinto': return await R.labirinto(opts);
        case 'wordsearch': return await R.wordsearch(g, opts);
        case 'crossword': return await R.crossword(opts);
        default: return { ok: false, erro: 'estratégia sem modo assistido: ' + g.strategy };
      }
    } catch (e) {
      return { ok: false, erro: String(e && e.message || e) };
    }
  };

  /** Remove todas as marcas (modo assistido) e, se pedido, o painel. */
  R.limparTudo = function (fecharPainel) {
    document.getElementById('__g1_hint')?.remove();
    window.wsClear?.();
    if (R._soletraParar) R._soletraParar();
    limpar(document);
    if (fecharPainel && typeof window.gcPainelFechar === 'function') window.gcPainelFechar();
    return { ok: true };
  };

  // Uma dica por vez. Nunca envie a lista completa ao popup.
  async function hints(g) {
    const at = (row, col) => `Linha ${row} · Coluna ${col}`;
    switch (g.strategy) {
      case 'dito': {
        const answer = await window.__g1Dito.palavraDeHoje();
        if (answer.erro) throw Error(answer.erro);
        return Array.from(answer.palavra, (letter, i) => [`Letra ${i + 1}`, letter]);
      }
      case 'soletra': {
        const puzzle = await window.__g1Soletra.loadPuzzle();
        return puzzle.word_list.map(w => [w.pangram ? 'Pangrama' : 'Palavra', w.word]);
      }
      case 'combinado': {
        const game = window.__g1Combinado;
        const groups = game.grupos(await game.loadPuzzle());
        return groups.flatMap((group, i) => group.palavras.map(word => [`Grupo ${i + 1}`, word]));
      }
      case 'labirinto': {
        const game = window.__g1Labirinto;
        const puzzle = await game.loadPuzzle();
        return Array.from(game.direcoes(puzzle.solution_path), (arrow, i) => [`Passo ${i + 1}`, arrow]);
      }
      case 'wordsearch': {
        const found = [...document.querySelectorAll('.suggestion.matched')].map(s => window.gcNorm(s.textContent));
        return window.wsSolve(await window.wsLoadPuzzle())
          .filter(w => !found.includes(window.gcNorm(w.palavra)))
          .map(w => [at(w.casas[0][1] + 1, w.casas[0][0] + 1), w.palavra]);
      }
      case 'crossword': {
        const { sol } = await window.cwLoadAnswer();
        return g.cells.filter(c => !c.valor && sol[`${c.col},${c.row}`])
          .map(c => [at(c.row + 1, c.col + 1), sol[`${c.col},${c.row}`]]);
      }
      default: {
        const grid = window.__g1Helper.solutionFor(g);
        if (!grid) throw Error('Confira os números preenchidos.');
        return g.cells.filter(c => !c.given && c.value === 0)
          .map(c => [at(c.row, c.col), grid[c.row - 1][c.col - 1]]);
      }
    }
  }

  window.g1Hint = async function (g) {
    if (!g) return { ok: false, erro: 'Abra a partida antes de pedir uma dica.' };
    const items = await hints(g);
    R.limparTudo(true);
    if (!items.length) return { ok: false, erro: 'Não há mais dicas disponíveis.' };
    const host = document.createElement('div');
    host.id = '__g1_hint';
    host.style.cssText = 'position:fixed;left:12px;bottom:14px;z-index:2147483647';
    const root = host.attachShadow({mode:'open'});
    const box = document.createElement('section');
    box.style.cssText = 'background:#171923;color:#e9ebf2;font:14px system-ui;border-radius:16px;padding:14px;width:min(244px,calc(100vw - 54px));box-shadow:0 4px 20px #0004';
    root.append(box);
    window.g1Dock?.(host, box, 'Dicas');
    const label = document.createElement('div');
    label.style.color = '#b6c1cf';
    const value = document.createElement('strong');
    value.style.cssText = 'display:block;color:#4ecdc4;font-size:25px;margin:6px 0 12px;overflow-wrap:anywhere';
    value.setAttribute('aria-live','polite');
    const next = document.createElement('button');
    const close = document.createElement('button');
    for (const btn of [next,close]) {
      btn.style.cssText = 'font:600 14px system-ui;color:white;background:#34394c;padding:10px;border:0;border-radius:8px;margin-right:6px;cursor:pointer';
    }
    close.textContent = 'Fechar';
    close.onclick = () => host.remove();
    let index = 0;
    function show() {
      const [title, answer] = items[index++];
      window.g1History?.add(g.strategy, 'hint');
      label.textContent = `${title}  ·  ${index}/${items.length}`;
      value.textContent = answer;
      next.disabled = index === items.length;
      next.textContent = next.disabled ? 'Última dica' : 'Próxima dica';
      next.style.opacity = next.disabled ? '.65' : '1';
    }
    next.onclick = show;
    box.append(label, value, next, close);
    document.body.append(host);
    show();
    return { ok: true };
  };

  window.__g1Revelar = R;
  window.revelarJogo = R.revelar;
  window.revelarLimpar = R.limparTudo;
})();


/* ---------- content.js ---------- */

/**
 * G1 Games Helper — Content Script
 * =================================
 * Resolve sudoku automaticamente em:
 *   - G1 Globo  (g1.globo.com/jogos/sudoku)  -> CSS Grid (DIV.cell)
 *   - Sudoku.com                            -> canvas + localStorage (gabarito local)
 *   - Qualquer tabela 9x9 ou 81 inputs      -> fallback genérico
 *
 * IMPORTANTE (descoberta empírica):
 *   - O G1 exige LOGIN para liberar os botões de dificuldade. Sem login, os
 *     `.start-btn` vêm `disabled` e existe um `.modal-overlay` de login.
 *     Nesse caso não há board na página e nada pode ser detectado.
 *   - O sudoku.com desenha o tabuleiro em <canvas> (não há DOM de células),
 *     MAS guarda `mission` (puzzle) e `solution` (gabarito) em
 *     localStorage['main_game']. Ler dali é 100% confiável (sem OCR).
 */

(function () {
  'use strict';

  const TAG = '[G1-Games-Helper]';
  const log = (...a) => console.log(TAG, ...a);

  // Geometria do canvas do sudoku.com (descoberta empiricamente e validada
  // contra os dígitos do `mission`): padding 8px, célula (W-16)/9 em 2000x2000.
  const CANVAS_PAD = 8;

  let detected = null; // cache da última detecção

  // ────────────────────────────────────────────────────────────────────────────
  // DIAGNÓSTICO — por que não detectou?
  // ────────────────────────────────────────────────────────────────────────────

  function diagnosePage() {
    const d = {
      url: location.origin,
      site: 'unknown',
      cells: 0,
      startButtons: 0,
      startButtonsDisabled: false,
      loginModalVisible: false,
      hasCanvas: false,
      hasGameStorage: false,
      issues: []
    };

    if (/g1\.globo\.com\/jogos/.test(location.href)) {
      d.site = 'g1';
      const btns = document.querySelectorAll('.start-btn');
      d.startButtons = btns.length;
      d.startButtonsDisabled = btns.length > 0 &&
        Array.from(btns).every(b => b.disabled || b.getAttribute('aria-disabled') === 'true');

      const overlays = document.querySelectorAll('.modal-overlay, .globo-login-wrapper .modal');
      for (const o of overlays) {
        const r = o.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && getComputedStyle(o).display !== 'none') {
          d.loginModalVisible = true;
          break;
        }
      }

      d.cells = document.querySelectorAll('DIV.cell').length;

      if (d.loginModalVisible || d.startButtonsDisabled) {
        d.issues.push('G1_LOGIN_REQUIRED');
      } else if (d.cells === 0) {
        d.issues.push('G1_BOARD_NOT_STARTED');
      }
    } else if (/sudoku\.com/.test(location.href)) {
      d.site = 'sudoku.com';
      d.hasCanvas = !!document.querySelector('#game canvas');
      try {
        d.hasGameStorage = !!localStorage.getItem('main_game');
      } catch (e) { /* localStorage bloqueado */ }
      if (!d.hasCanvas) d.issues.push('SUDOKUCOM_NO_CANVAS');
      if (!d.hasGameStorage) d.issues.push('SUDOKUCOM_BOARD_NOT_STARTED');
    } else {
      if (document.querySelector('DIV.cell') && document.querySelectorAll('DIV.cell').length === 81) {
        d.site = 'g1-like';
      } else if (document.querySelectorAll('table').length > 0) {
        d.site = 'table';
      } else if (document.querySelectorAll('input').length >= 81) {
        d.site = 'inputs';
      }
    }
    return d;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // DETECÇÃO DE GRID
  // ────────────────────────────────────────────────────────────────────────────

  /** G1 Globo: DIV.cell com grid-row-start / grid-column-start */
  function detectG1() {
    const cells = document.querySelectorAll('DIV.cell');
    if (cells.length !== 81) return null;

    const out = [];
    for (const cell of cells) {
      const style = cell.getAttribute('style') || '';
      const m = style.match(/grid-row-start:\s*(\d+).*grid-column-start:\s*(\d+)/s);
      if (!m) continue;
      const row = parseInt(m[1], 10);
      const col = parseInt(m[2], 10);

      let value = 0;
      let given = false;
      // O G1 permite ANOTAÇÕES (vários dígitos pequenos na mesma célula) no modo
      // "anotar". Se eu pegar o primeiro span com dígito, leio uma anotação como
      // se fosse o valor => grid inconsistente => solver falha. Então:
      //   1) ignoro spans cuja classe pareça de anotação;
      //   2) prefiro o valor que NÃO é de usuário quando houver ambiguidade.
      const spans = [...cell.querySelectorAll('SPAN')];
      for (const span of spans) {
        const cls = String(span.className || '');
        const t = (span.innerText || '').trim();
        if (!/^[1-9]$/.test(t)) continue;
        // ⚠️ No modo assistido (revelar.js) cada célula vazia ganha um SPAN com a
        // solução. Sem este filtro a próxima detecção leria o fantasma como valor
        // do jogo — e o tabuleiro apareceria "resolvido" sem o jogo saber disso.
        if (cls.indexOf('__g1g_ghost') !== -1) continue;
        if (/note|annot|pencil|anota|small|candidate|corner|center/i.test(cls)) continue;
        value = parseInt(t, 10);
        given = !cls.includes('user-number');
        break;
      }
      // Se todos os dígitos achados eram anotações, não há valor real aqui.
      if (value === 0 && spans.some(s =>
            /^[1-9]$/.test((s.innerText || '').trim()) &&
            String(s.className || '').indexOf('__g1g_ghost') === -1)) {
        value = -1;   // marca: célula tem dígitos mas todos parecem anotação
      }

      out.push({
        row, col, value, given,
        click: cell.querySelector('.cell-btn') || cell.querySelector('BUTTON') || cell
      });
    }
    // A tela “Como jogar” monta uma grade vazia antes das pistas.
    if (out.length !== 81 || !out.some(cell => cell.given)) return null;
    return { strategy: 'g1', cells: out };
  }

  /** Sudoku.com: canvas + localStorage (mission/solution) */
  function detectSudokuCom() {
    const canvas = document.querySelector('#game canvas');
    if (!canvas) return null;

    let state = null;
    try {
      const raw = localStorage.getItem('main_game');
      if (raw) state = JSON.parse(raw);
    } catch (e) { log('erro ao ler main_game:', e.message); }
    if (!state) return null;

    const mission = state.mission;
    const solution = state.solution;
    const values = state.values;

    // Monta o puzzle: prefere `mission`; cai para `values` se ausente.
    let gridFromMission = null;
    if (typeof mission === 'string' && mission.length === 81) {
      gridFromMission = mission.split('').map(c => (c === '0' ? 0 : parseInt(c, 10)));
    }

    const current = [];           // estado atual na tela
    const givenFlags = [];
    if (Array.isArray(values) && values.length === 81) {
      for (let i = 0; i < 81; i++) {
        const v = values[i] || {};
        current.push(typeof v.val === 'number' ? v.val : 0);
        givenFlags.push(v.editable === false);
      }
    } else if (gridFromMission) {
      for (let i = 0; i < 81; i++) {
        current.push(gridFromMission[i]);
        givenFlags.push(gridFromMission[i] !== 0);
      }
    } else {
      return null;
    }

    const rect = canvas.getBoundingClientRect();
    const W = canvas.width;
    const CS = (W - 2 * CANVAS_PAD) / 9;

    const cells = [];
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const i = r * 9 + c;
        cells.push({
          row: r + 1,
          col: c + 1,
          value: current[i],
          given: givenFlags[i],
          click: canvas,
          canvasX: CANVAS_PAD + (c + 0.5) * CS,
          canvasY: CANVAS_PAD + (r + 0.5) * CS,
          scaleX: rect.width / W,
          scaleY: rect.height / W,
          rectLeft: rect.left,
          rectTop: rect.top
        });
      }
    }

    return {
      strategy: 'sudoku.com',
      cells,
      canvas,
      knownSolution: (typeof solution === 'string' && solution.length === 81)
        ? solution.split('').map(c => parseInt(c, 10))
        : null
    };
  }

  /** Tabela HTML 9x9 */
  function detectTable() {
    for (const table of document.querySelectorAll('table')) {
      const rows = table.querySelectorAll('tr');
      if (rows.length !== 9) continue;
      const cells = [];
      let ok = true;
      for (let r = 0; r < 9 && ok; r++) {
        const cols = rows[r].querySelectorAll('td, th');
        if (cols.length !== 9) { ok = false; break; }
        for (let c = 0; c < 9; c++) {
          const t = (cols[c].innerText || '').trim();
          const value = /^[1-9]$/.test(t) ? parseInt(t, 10) : 0;
          cells.push({ row: r + 1, col: c + 1, value, given: value !== 0, click: cols[c] });
        }
      }
      if (ok && cells.length === 81) return { strategy: 'table', cells };
    }
    return null;
  }

  /** 81 inputs */
  function detectInputs() {
    const all = document.querySelectorAll('input[type="text"], input[type="number"], input:not([type])');
    if (all.length !== 81) return null;
    const cells = [];
    for (let i = 0; i < 81; i++) {
      const v = (all[i].value || '').trim();
      const value = /^[1-9]$/.test(v) ? parseInt(v, 10) : 0;
      cells.push({
        row: Math.floor(i / 9) + 1,
        col: (i % 9) + 1,
        value, given: false, click: all[i]
      });
    }
    return { strategy: 'inputs', cells };
  }

  function detectGrid() {
    // Jogos de palavra/canvas do G1 primeiro (cada um só responde na própria URL),
    // depois as grades de sudoku/cruzadas.
    return detectDito() || detectSoletra() || detectCombinado() || detectLabirinto() ||
           detectWordsearch() || detectCrossword() || detectG1() || detectSudokuCom() ||
           detectTable() || detectInputs();
  }

  /** Wrapper: cada módulo só responde na própria página e não pode derrubar a cadeia. */
  function detectJogo(nome, fn) {
    if (typeof fn !== 'function') return null;
    try { return fn(); } catch (e) { log(nome + ' detect falhou:', e.message); return null; }
  }

  /** Dito (Wordle do G1) — a base de palavras do dia vem embutida no chunk do site. */
  function detectDito() {
    if (typeof ditoDetect !== 'function') return null;
    const d = detectJogo('dito', ditoDetect);
    return d ? Object.assign(d, { strategy: 'dito' }) : null;
  }

  /** Soletra (Spelling Bee) — gabarito em /jogos/static/soletra.json. */
  function detectSoletra() {
    if (typeof soletraDetect !== 'function') return null;
    const d = detectJogo('soletra', soletraDetect);
    return d ? Object.assign(d, { strategy: 'soletra' }) : null;
  }

  /** Combinado (Connections) — gabarito em /jogos/static/combinado.json. */
  function detectCombinado() {
    if (typeof combinadoDetect !== 'function') return null;
    const d = detectJogo('combinado', combinadoDetect);
    return d ? Object.assign(d, { strategy: 'combinado' }) : null;
  }

  /** Labirinto — canvas + caminho completo em /jogos/static/labirinto.json. */
  function detectLabirinto() {
    if (typeof labirintoDetect !== 'function') return null;
    const d = detectJogo('labirinto', labirintoDetect);
    return d ? Object.assign(d, { strategy: 'labirinto' }) : null;
  }

  /** Caça-Palavras do G1 (SVG 12x12). O gabarito vem do JSON estático da g1. */
  function detectWordsearch() {
    if (typeof wsDetect !== 'function') return null;
    try { return wsDetect(); }
    catch (e) { log('wordsearch detect falhou:', e.message); return null; }
  }

  /** Palavras Cruzadas Mini do G1 (SVG). O gabarito vem do JSON da própria g1. */
  function detectCrossword() {
    if (typeof cwDetect !== 'function') return null;
    try { return cwDetect(); }
    catch (e) { log('crossword detect falhou:', e.message); return null; }
  }

  /** G1: board das palavras cruzadas carregado? (para o diagnóstico) */
  function crosswordDiag() {
    if (typeof cwIsPage !== 'function' || !cwIsPage()) return null;
    return {
      site: 'palavras-cruzadas',
      celulas: document.querySelectorAll('g.cell').length,
      svg: !!document.querySelector('svg')
    };
  }

  /** Aguarda o tabuleiro existir (o board pode demorar a renderizar). */
  async function detectGridWithRetry(timeoutMs = 8000) {
    if (location.pathname.startsWith('/jogos/sudoku') && document.querySelectorAll('div.cell').length === 81 && !detectG1()) {
      document.querySelector('button.drawer-close-icon')?.click();
    }
    // Palavras cruzadas: antes de tudo, garante que o jogo está ABERTO
    // (dispensa o modal de login e clica em "Iniciar" — sem isso `g.cell` = 0)
    if (typeof cwEnsureGame === 'function' && typeof cwIsPage === 'function' && cwIsPage()) {
      try { await cwEnsureGame(9000); } catch (e) { log('cwEnsureGame:', e.message); }
    }
    // Caça-Palavras: idem — o board SVG só existe depois de "Iniciar"
    if (typeof wsEnsureGame === 'function' && typeof wsIsPage === 'function' && wsIsPage()) {
      try { await wsEnsureGame(9000); } catch (e) { log('wsEnsureGame:', e.message); }
    }
    // Jogos novos (dito/soletra/combinado/labirinto): mesma coisa + fechar o TOUR
    // de boas-vindas, que cobre o tabuleiro e engole os cliques.
    if (typeof gcGarantirJogo === 'function') {
      const novos = [
        ['dito', typeof ditoIsPage === 'function' && ditoIsPage(), () => !!document.querySelectorAll('.board .row').length],
        ['soletra', typeof soletraIsPage === 'function' && soletraIsPage(), () => !!document.querySelector('#input') && !!document.querySelector('.letters')],
        ['combinado', typeof combinadoIsPage === 'function' && combinadoIsPage(), () => document.querySelectorAll('button.cell').length >= 16],
        ['labirinto', typeof labirintoIsPage === 'function' && labirintoIsPage(), () => {
          const cv = document.querySelector('.labirinto-canvas__canvas');
          return !!cv && cv.getBoundingClientRect().width > 0;
        }]
      ];
      for (const [nome, eh, pronto] of novos) {
        if (!eh) continue;
        try {
          const r = await gcGarantirJogo(nome, pronto, { timeoutMs: 9000 });
          log('garantirJogo', nome, JSON.stringify(r));
        } catch (e) { log('garantirJogo ' + nome + ':', e.message); }
      }
    }
    const t0 = Date.now();
    let g = detectGrid();
    while (!g && Date.now() - t0 < timeoutMs) {
      await sleep(400);
      g = detectGrid();
    }
    return g;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // EXTRAÇÃO / SOLUÇÃO
  // ────────────────────────────────────────────────────────────────────────────

  function extractGrid(gd) {
    const grid = Array.from({ length: 9 }, () => Array(9).fill(0));
    let filled = 0;
    let suspect = 0;   // células com dígitos que parecem ANOTAÇÃO (valor não confiável)
    for (const c of gd.cells) {
      if (c.value > 0) { filled++; grid[c.row - 1][c.col - 1] = c.value; }
      else if (c.value < 0) suspect++;
    }
    return { grid, filled, empty: 81 - filled, suspect };
  }

  function solutionFor(gd) {
    // Se o site já nos deu o gabarito (sudoku.com), usa direto.
    if (gd.knownSolution) {
      const grid = [];
      for (let r = 0; r < 9; r++) grid.push(gd.knownSolution.slice(r * 9, r * 9 + 9));
      return grid;
    }
    const { grid } = extractGrid(gd);
    return solveSudoku(grid.map(r => r.slice()));
  }

  // ────────────────────────────────────────────────────────────────────────────
  // PREENCHIMENTO
  // ────────────────────────────────────────────────────────────────────────────

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  /**
   * Despausa overlays que bloqueiam o jogo.
   * - sudoku.com: #pause-overlay
   * - G1 Jogos: overlay "Seu jogo foi pausado" com botão "Voltar"
   *   (o G1 pausa sozinho quando a página perde o foco — ex.: popup da extensão)
   */
  async function ensureNotPaused() {
    // --- sudoku.com ---
    const ov = document.querySelector('#pause-overlay');
    if (ov) {
      const s = getComputedStyle(ov);
      if (s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity || '1') > 0.1) {
        const r = ov.getBoundingClientRect();
        ['pointerdown', 'pointerup', 'click'].forEach(t =>
          ov.dispatchEvent(new PointerEvent(t, {
            clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
            bubbles: true, cancelable: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true
          }))
        );
        await sleep(500);
      }
    }

    // --- G1 / genérico: overlay de pausa por TEXTO ---
    // Busca o container que mencione "pausado" e clica no botão dentro dele.
    // Usa textContent (NÃO innerText, que força reflow em cada elemento e fica
    // lento em páginas grandes como o G1) e para no primeiro candidato com botão.
    // Filtrar por texto evita acertar o botão de navegação "voltar" do cabeçalho.
    const PAUSE_WORDS = ['pausado', 'pausada', 'paused'];
    let pauseBtn = null;
    for (const el of document.querySelectorAll('div, section, article')) {
      const txt = el.textContent || '';
      if (txt.length === 0 || txt.length > 250) continue;
      const low = txt.toLowerCase();
      if (!PAUSE_WORDS.some(w => low.includes(w))) continue;
      const btn = el.querySelector('button, [role="button"], .button');
      if (btn) { pauseBtn = btn; break; }
    }
    if (pauseBtn) {
      log('despausando via overlay de pausa');
      pauseBtn.click();
      await sleep(600);
      return true;
    }
    return false;
  }

  /** G1: clica na célula e no botão do teclado numérico. */
  async function fillCellG1(cell, value, delay) {
    cell.click.click();
    await sleep(delay);
    await checkpoint();
    for (const k of document.querySelectorAll('.btn-key')) {
      if ((k.innerText || '').trim() === String(value)) {
        k.click();
        await sleep(delay);
        return true;
      }
    }
    return false;
  }

  /** Sudoku.com: clique por coordenadas no canvas + numpad. */
  async function fillCellSudokuCom(cell, value, delay) {
    const canvas = cell.click;
    const sx = cell.rectLeft + cell.canvasX * cell.scaleX;
    const sy = cell.rectTop + cell.canvasY * cell.scaleY;
    const opts = {
      clientX: sx, clientY: sy, bubbles: true, cancelable: true, view: window,
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1
    };
    canvas.dispatchEvent(new PointerEvent('pointerdown', opts));
    canvas.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, opts, { buttons: 0 })));
    await sleep(delay);

    const np = document.querySelector(`.numpad-item[data-value="${value}"]`);
    if (np) {
      np.dispatchEvent(new PointerEvent('pointerdown', Object.assign({}, opts, {
        clientX: np.getBoundingClientRect().left + 5, clientY: np.getBoundingClientRect().top + 5
      })));
      np.click();
      await sleep(delay);
      return true;
    }
    return false;
  }

  /** Inputs: escreve direto e dispara eventos. */
  async function fillCellInput(cell, value, delay) {
    const el = cell.click;
    el.focus();
    el.value = String(value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(delay);
    return true;
  }

  /**
   * Sudoku.com: monta o PLANO DE CLIQUES (coordenadas na viewport) para o
   * executor do background, que usa chrome.debugger (input REAL).
   *
   * Por que não preencher daqui: o jogo desenha no <canvas> e IGNORA eventos
   * sintéticos — testado mousemove/mousedown/mouseup/click, PointerEvent
   * completo e até isTrusted forjado. Nada seleciona a célula, então o numpad
   * aplica o número em outra célula (ou em nada).
   */
  function buildClickPlan(solution) {
    const gd = detected;
    if (!gd || gd.strategy !== 'sudoku.com' || !gd.canvas) return null;

    const r = gd.canvas.getBoundingClientRect();
    const W = gd.canvas.width;
    const CS = (W - 2 * CANVAS_PAD) / 9;
    const k = r.width / W;
    const pt = (row, col) => ({
      x: Math.round(r.left + (CANVAS_PAD + (col - 0.5) * CS) * k),
      y: Math.round(r.top + (CANVAS_PAD + (row - 0.5) * CS) * k)
    });

    // teclado numérico do site
    const numpad = {};
    for (const el of document.querySelectorAll('.numpad-item')) {
      const v = el.getAttribute('data-value');
      if (!v) continue;
      const b = el.getBoundingClientRect();
      if (b.width <= 0 || b.height <= 0) continue;
      numpad[v] = { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    }

    // células a preencher (pula fixas, já corretas e chutes existentes)
    const cells = [];
    for (const cell of gd.cells) {
      if (cell.given) continue;
      const want = solution[cell.row - 1][cell.col - 1];
      if (!(want >= 1 && want <= 9)) continue;
      if (cell.value === want) continue;
      if (cell.value !== 0) continue;
      const p = pt(cell.row, cell.col);
      cells.push({ row: cell.row, col: cell.col, value: want, x: p.x, y: p.y });
    }

    return {
      strategy: 'sudoku.com',
      cells,
      numpad,
      // fecha com clique (DOM comum)
      closeSelectors: ['.popup-close'],
      // ESCONDE: anuncios que cobrem o tabuleiro com pointer-events:auto.
      // O `.ima-container` (Google IMA) fica com z-index 99 sobre o canvas e
      // engole TODOS os cliques -> os numeros caem na celula errada (3 erros =
      // fim de jogo). Descoberto na pratica; esconder e o unico jeito confiavel.
      hideSelectors: ['.ima-container', 'iframe[id*=google_ads]', '.vidazoo-float']
    };
  }

  async function actionPlan(solution) {
    const gd = detected || await detectGridWithRetry(4000);
    if (!gd) return { success: false, reason: 'no-grid', diag: diagnosePage() };
    detected = gd;
    const plan = buildClickPlan(solution);
    if (!plan) {
      return {
        success: false, reason: 'nao-sudoku-com', strategy: gd.strategy,
        hint: 'O caminho por CDP só é necessário quando o tabuleiro é <canvas> (sudoku.com).'
      };
    }
    return { success: true, plan, total: plan.cells.length, strategy: gd.strategy };
  }

  async function fillCells(gd, solution, opts = {}) {
    const human = opts.human !== false;
    const speed = opts.speed || 1;
    const filled = [];
    const total = gd.cells.filter(c => !c.given && c.value === 0).length;
    progress(0, total, 'casas');
    for (const cell of gd.cells) {
      if (cell.given) continue;                       // não mexe em célula fixa
      const want = solution[cell.row - 1][cell.col - 1];
      if (!(want >= 1 && want <= 9)) continue;
      if (cell.value === want) continue;              // já está correto
      if (cell.value !== 0) continue;                 // não sobrescreve chute existente

      await checkpoint();
      // modo humanizado: pausa variável, como quem pensa antes de digitar
      const d = human ? Math.round((220 + Math.random() * 320) / speed) : Math.round(70 / speed);

      let ok = false;
      if (gd.strategy === 'g1') ok = await fillCellG1(cell, want, d);
      else if (gd.strategy === 'sudoku.com') ok = await fillCellSudokuCom(cell, want, d);
      else if (gd.strategy === 'inputs') ok = await fillCellInput(cell, want, d);
      else { cell.click.click(); ok = true; await sleep(d); }

      if (ok) filled.push({ row: cell.row, col: cell.col, value: want });
      progress(filled.length, total, 'casas');

      // a cada ~12 células, uma pausa maior (quem joga de verdade para e olha)
      if (human && filled.length && filled.length % 12 === 0) {
        await sleep(Math.round((600 + Math.random() * 900) / speed));
      }
    }
    return filled;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // AÇÕES (chamadas pelo popup)
  // ────────────────────────────────────────────────────────────────────────────

  async function actionDetect() {
    await ensureNotPaused();          // o G1 pausa ao perder foco (popup) e esconde/renderiza o board
    await sleep(300);
    const gd = await detectGridWithRetry(6000);
    const diag = diagnosePage();
    detected = gd;
    if (!gd) return { found: false, diag };
    diag.issues = diag.issues.filter(issue => issue !== 'G1_BOARD_NOT_STARTED');
    // Jogos de palavra/canvas (dito, soletra, combinado, labirinto): não existe
    // grade 9x9 — o popup mostra o resumo do módulo e o painel na página.
    if (JOGOS_MODULO.indexOf(gd.strategy) !== -1) {
      return { found: true, strategy: gd.strategy, game: gd.strategy,
               info: gd, filled: 0, empty: 0, diag };
    }

    // Caça-Palavras: não é grade de sudoku — a "resposta" é o destaque das palavras
    if (gd.strategy === 'wordsearch') {
      return { found: true, strategy: 'wordsearch', grade: gd.grade,
               celulas: gd.celulas, palavras: (gd.palavras || null), filled: 0, empty: 0, diag };
    }

    if (gd.strategy === 'crossword') {
      return {found:true, strategy:gd.strategy, filled:gd.preenchidas, empty:gd.vazias, diag};
    }
    const { filled, empty } = extractGrid(gd);
    return { found: true, strategy: gd.strategy, filled, empty, diag };
  }

  async function actionExtract() {
    const gd = detected || await detectGridWithRetry(4000);
    if (!gd) return { found: false, diag: diagnosePage() };
    detected = gd;
    if (gd.strategy === 'crossword') {
      return { found: true, strategy: 'crossword', grid: cwAsGrid(gd),
               filled: gd.preenchidas, empty: gd.vazias, cols: gd.cols, rows: gd.rows };
    }
    const { grid, filled, empty } = extractGrid(gd);
    return { found: true, strategy: gd.strategy, grid, filled, empty };
  }

  async function actionSolve() {
    const gd = detected || await detectGridWithRetry(4000);
    if (!gd) return { found: false, diag: diagnosePage() };
    detected = gd;

    // Palavras cruzadas: o gabarito vem pronto no JSON da g1 (nada a calcular).
    if (gd.strategy === 'crossword') {
      const grid = cwAsGrid(gd);
      try {
        const ans = await cwLoadAnswer();
        const sol = grid.map(l => l.slice());
        for (const k of Object.keys(ans.sol)) {
          const [c, r] = k.split(',').map(Number);
          if (sol[r]) sol[r][c] = ans.sol[k];
        }
        return { found: true, solvable: true, solution: sol, grid, crossword: true,
                 fromSite: true, filled: gd.preenchidas, empty: gd.vazias, palavras: ans.palavras.length };
      } catch (e) {
        return { found: true, solvable: false, reason: 'crossword-json', detail: String(e.message || e),
                 grid, crossword: true, filled: gd.preenchidas, empty: gd.vazias };
      }
    }

    const { grid, filled, empty, suspect } = extractGrid(gd);
    const fromSite = !!gd.knownSolution;
    const solution = solutionFor(gd);

    if (solution) {
      return { found: true, solvable: true, solution, grid, filled, empty, suspect, fromSite };
    }

    // Não resolveu — descobrir POR QUÊ (leitura errada vs puzzle sem solução).
    const gridValid = validateGrid(grid.map(r => r.slice()));
    return {
      found: true, solvable: false, grid, filled, empty, suspect, fromSite, gridValid,
      reason: !gridValid ? 'invalid-grid-read'
            : (suspect > 0 ? 'notes-confuse-read' : 'unsolvable')
    };
  }

  // Jogos que NÃO são grade de sudoku e têm módulo próprio
  const JOGOS_MODULO = ['dito', 'soletra', 'combinado', 'labirinto'];

  /**
   * Despacha para o módulo do jogo. Devolve null quando a estratégia não é de
   * um desses jogos (aí o fluxo de sudoku/cruzadas segue normal).
   */
  async function resolverJogo(gd, opts) {
    if (JOGOS_MODULO.indexOf(gd.strategy) === -1) return null;
    const o = opts || {};
    try {
      const mods = {
        dito: typeof ditoSolve === 'function' ? ditoSolve : null,
        soletra: typeof soletraSolve === 'function' ? soletraSolve : null,
        combinado: typeof combinadoSolve === 'function' ? combinadoSolve : null,
        labirinto: typeof labirintoSolve === 'function' ? labirintoSolve : null
      };
      const fn = mods[gd.strategy];
      if (!fn) return { success: false, strategy: gd.strategy, reason: 'modulo-ausente' };
      const r = await fn(o);
      return Object.assign({ success: !!r.ok, strategy: gd.strategy, game: gd.strategy },
        !r.ok && !r.erro ? { reason: 'O jogo não confirmou a conclusão' } : {}, r);
    } catch (e) {
      return { success: false, strategy: gd.strategy, reason: String(e && e.message || e) };
    }
  }

  /**
   * MODO ASSISTIDO: mostra a solução na página sem jogar. Quem preenche é o
   * usuário — nada é digitado, nada é submetido (ver revelar.js).
   */
  async function hint() {
    if (activeRun) return { ok:false, erro:'Uma resolução está em andamento.' };
    try { return await window.g1Hint(detectGrid()); }
    catch (e) { return { ok:false, erro:e.message }; }
  }

  async function actionRevelar(opts) {
    if (typeof revelarJogo !== 'function') {
      return { success: false, reason: 'modulo-assistido-ausente' };
    }
    const gd = detected || await detectGridWithRetry(6000);
    if (!gd) return { success: false, reason: 'no-grid-detected', diag: diagnosePage() };
    detected = gd;
    const r = await revelarJogo(gd, opts || {});
    return Object.assign({ success: !!r.ok, strategy: gd.strategy, modo: 'assistido' }, r);
  }

  // Uma execução por aba. O popup pode fechar sem interromper o controle.
  let activeRun = null;
  function startRun(remote = false) {
    if (activeRun) return null;
    window.revelarLimpar?.(true);
    const bar = document.createElement('div');
    bar.id = '__g1_run';
    bar.style.cssText = 'position:fixed;left:12px;bottom:14px;z-index:2147483647';
    const root = bar.attachShadow({ mode: 'open' });
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Controle da resolução');
    const panel = document.createElement('section');
    panel.style.cssText = 'background:#171923;color:#e9ebf2;padding:14px;width:min(270px,calc(100vw - 54px));border:1px solid #353949;border-radius:16px;box-shadow:0 5px 20px #0004;font:14px system-ui;font-variant-numeric:tabular-nums';
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;gap:8px';
    const title = document.createElement('b');
    const percent = document.createElement('b');
    percent.style.color = '#4ecdc4';
    header.append(title, percent);
    const meter = document.createElement('progress');
    meter.setAttribute('aria-label','Progresso da resolução');
    meter.style.cssText = 'display:block;width:100%;height:12px;margin:7px 0;accent-color:#4ecdc4';
    const info = document.createElement('div');
    info.style.cssText = 'color:#b6c1cf;margin-bottom:12px;font-size:13px';
    group.style.cssText = 'display:flex;gap:8px';
    panel.append(header, meter, info, group);
    root.append(panel);
    window.g1Dock?.(bar, panel, 'Partida');
    const compact = document.createElement('button');
    compact.type = 'button';
    compact.style.cssText = 'cursor:pointer;font:600 12px system-ui;color:#83efd4;border:none;background:none;padding:4px 6px';
    const grip = root.querySelector('[data-grip]');
    if (grip) grip.after(compact);
    else header.append(compact);
    function compactMode(on) {
      compact.textContent = on ? 'Expandir' : 'Compacto';
      compact.setAttribute('aria-label',on ? 'Expandir painel' : 'Modo compacto');
      compact.setAttribute('aria-pressed',String(on));
      info.hidden = on;
      meter.style.display = on ? 'none' : 'block';
      panel.style.padding = on ? '7px' : '14px';
      panel.style.width = `min(${on ? 236 : 270}px,calc(100vw - 54px))`;
      header.style.marginBottom = on ? '5px' : '0';
      if (bar.isConnected) {
        const rect = bar.getBoundingClientRect();
        if (rect.bottom > innerHeight) bar.style.top = Math.max(0,innerHeight-rect.height)+'px';
        if (rect.right > innerWidth) bar.style.left = Math.max(0,innerWidth-rect.width)+'px';
      }
    }
    compact.onclick = () => compactMode(!info.hidden);
    compactMode(false);

    function button(label, key, color, handler) {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = label;
      el.title = 'Alt+Shift+' + key;
      el.style.cssText = 'font:600 14px system-ui;border:0;border-radius:9px;min-height:38px;padding:0 14px;cursor:pointer;color:white;background:' + color;
      el.style.flex = '1';
      el.onmousedown = e => e.preventDefault(); // não tirar o foco do jogo
      el.onclick = handler;
      group.append(el);
      return el;
    }
    const state = { id: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'), remote, cancelled: false };
    let resume, pausedAt, started, last = 0;
    const begin = performance.now();
    let paused = 0;
    state.elapsed = () => (pausedAt ?? performance.now()) - begin - paused;
    function render() {
      title.textContent = state.cancelled ? 'Cancelando…' : resume ? 'Pausado' : 'Resolvendo';
      if (!started) info.textContent = 'Preparando a partida…';
    }
    state.update = (done, total, unit) => {
      if (!(total > 0) || done < 0 || done > total || state.cancelled) return;
      if (started == null || total !== meter.max || done < last) started = performance.now();
      last = done;
      meter.max = total;
      meter.value = done;
      percent.textContent = Math.floor(100 * done / total) + '%';
      const eta = Math.ceil(((pausedAt ?? performance.now()) - started) * (total - done) / (1000 * done));
      const time = eta >= 60 ? `${Math.floor(eta / 60)}min ${eta % 60}s` : `${eta}s`;
      info.textContent = `${done}/${total} ${unit} · ` + (!done ? 'Estimando…' : done === total ? 'Conferindo…' : `~${time} restantes`);
    };
    render();
    function toggle() {
      if (state.cancelled) return;
      if (resume) {
        resume();
        resume = null;
        paused += performance.now() - pausedAt;
        if (started != null) started += performance.now() - pausedAt;
        pausedAt = null;
        state.wait = null;
        pause.textContent = 'Pausar';
      } else {
        pausedAt = performance.now();
        state.wait = new Promise(resolve => { resume = resolve; });
        pause.textContent = 'Continuar';
      }
      render();
    }
    function cancel() {
      state.cancelled = true;
      resume?.();
      pause.disabled = stop.disabled = true;
      render();
    }
    function shortcut(e) {
      if (!e.altKey || !e.shiftKey || !['KeyP', 'KeyC'].includes(e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) e.code === 'KeyP' ? toggle() : cancel();
    }
    const pause = button('Pausar', 'P', '#17655e', toggle);
    const stop = button('Cancelar', 'C', '#522837', cancel);
    document.body.append(bar);
    window.addEventListener('keydown', shortcut, true);
    state.close = () => {
      resume?.();
      window.removeEventListener('keydown', shortcut, true);
      bar.remove();
      activeRun = null;
    };
    activeRun = state;
    return state;
  }

  async function checkpoint() {
    const state = activeRun;
    if (!state) return;
    while (state.wait && !state.cancelled && state === activeRun) await state.wait;
    if (state.cancelled || state !== activeRun) throw new Error('Cancelado');
  }
  function progress(done, total, unit) { activeRun?.update(done, total, unit); }
  window.__g1Run = { checkpoint, progress };

  async function controlled(task) {
    const state = startRun();
    if (!state) return { success: false, reason: 'busy' };
    let result;
    try {
      result = await task();
      if (!state.cancelled) return result;
    } catch (e) {
      if (!state.cancelled) throw e;
    } finally {
      state.close();
      if (!result?.precisaCdp && !result?.jaResolvido) {
        const game = result?.strategy || detected?.strategy;
        const partial = result?.errors?.length || result?.acertou === false ||
          (game === 'soletra' && result?.confirmadas < result?.tentadas) ||
          (game === 'combinado' && result?.gruposResolvidos < 4) ||
          (result?.totalEmpty != null && result.filled < result.totalEmpty);
        const kind = state.cancelled ? 'cancel' : !result?.success ? 'error' : partial ? 'partial' : 'done';
        if (kind !== 'done' || result.filled !== 0) await window.g1History?.add(game, kind, state.elapsed());
      }
    }
    return { success: false, cancelled: true, reason: 'Cancelado' };
  }

  const actionFill = (solution, opts) => controlled(() => fillGame(solution, opts));
  const actionAuto = opts => controlled(() => autoGame(opts));

  async function playWordsearch(opts) {
    try {
      const puzzle = await wsLoadPuzzle();
      const palavras = wsSolve(puzzle);
      if (palavras.length !== puzzle.suggestions.length) {
        return { success: false, reason: 'Gabarito incompleto. Nenhuma seleção iniciada.' };
      }
      await checkpoint();
      if (!palavras.length) return { success: false, reason: 'Nenhuma palavra encontrada' };
      const res = await window.wsPlay(palavras, opts || {});
      const success = !!res.ok && res.marcadas === palavras.length;
      return {
        success, strategy: 'wordsearch', palavras: palavras.length,
        confirmadas: res.marcadas, lista: palavras.map(w => w.palavra),
        reason: success ? undefined : res.erro || 'Nem todas as palavras foram confirmadas'
      };
    } catch (e) {
      return { success: false, strategy: 'wordsearch', reason: String(e.message || e) };
    }
  }

  function confirmGrid(gd, solution, count, total) {
    let filled = count;
    if (gd.strategy === 'g1') {
      const current = detectG1();
      const accepted = new Set(current?.cells.filter(cell =>
        cell.value === solution[cell.row - 1][cell.col - 1]
      ).map(cell => `${cell.row}:${cell.col}`));
      filled = gd.cells.filter(c => !c.value && accepted.has(`${c.row}:${c.col}`)).length;
      if (accepted.size !== 81) return {success:false, strategy:gd.strategy, filled, totalEmpty:total, reason:'Grade não confirmada pelo jogo'};
    }
    return {success:filled === total, filled, strategy:gd.strategy, totalEmpty:total};
  }

  async function fillGame(solution, opts) {
    const gd = await detectGridWithRetry(4000);
    if (!gd) return { success: false, reason: 'no-grid', diag: diagnosePage() };
    detected = gd;

    const porModulo = await resolverJogo(gd, opts);
    if (porModulo) return porModulo;

    if (gd.strategy === 'wordsearch') return playWordsearch(opts);

    // Palavras cruzadas: preenche com o gabarito do JSON (aqui eventos sintéticos bastam)
    if (gd.strategy === 'crossword') {
      try {
        const ans = await cwLoadAnswer();
        const res = await cwFill(ans, opts || {});
        return { success: !!res.success, filled: res.preenchidas, total: res.total,
                 errors: res.erros, strategy: 'crossword' };
      } catch (e) {
        return { success: false, reason: 'crossword-json: ' + String(e.message || e) };
      }
    }

    if (!Array.isArray(solution) || solution.length !== 9) {
      return { success: false, reason: 'invalid-solution' };
    }
    await ensureNotPaused();
    const done = await fillCells(gd, solution, opts || {});
    return confirmGrid(gd, solution, done.length, extractGrid(gd).empty);
  }

  async function autoGame(opts) {
    const gd = await detectGridWithRetry(6000);
    if (!gd) return { success: false, reason: 'no-grid-detected', diag: diagnosePage() };
    detected = gd;

    const porModulo = await resolverJogo(gd, opts);
    if (porModulo) return porModulo;

    if (gd.strategy === 'wordsearch') return playWordsearch(opts);

    if (gd.strategy === 'crossword') {
      try {
        const ans = await cwLoadAnswer();
        const res = await cwFill(ans, opts || {});
        return { success: !!res.success, filled: res.preenchidas, total: res.total,
                 errors: res.erros, strategy: 'crossword', totalEmpty: gd.vazias };
      } catch (e) {
        return { success: false, reason: 'crossword-json: ' + String(e.message || e) };
      }
    }

    await ensureNotPaused();

    const { grid, filled, empty } = extractGrid(gd);
    const solution = solutionFor(gd);
    if (!solution) return { success: false, reason: 'unsolvable', grid, filled, empty };

    const done = await fillCells(gd, solution, opts || {});
    return { ...confirmGrid(gd, solution, done.length, empty), fromSite: !!gd.knownSolution };
  }

  const onMessage = (msg, sender, sendResponse) => {
    log('mensagem:', msg && msg.action);
    const A = msg && msg.action;

    if (A === 'ping') { sendResponse({ ok: true }); return; }

    const run = async () => {
      try {
        if (A === 'run-start') {
          const state = startRun(true);
          return state ? { ok: true, id: state.id } : { ok: false, error: 'busy' };
        }
        if (A === 'run-check' || A === 'run-end') {
          if (!activeRun?.remote || activeRun.id !== msg.id) return { ok: false };
          if (A === 'run-end') {
            const state = activeRun;
            state.close();
            await window.g1History?.add(detected?.strategy, state.cancelled ? 'cancel' : msg.success ? 'done' : 'error', state.elapsed());
          }
          else {
            if (msg.progress) progress(msg.progress.done, msg.progress.total, msg.progress.unit);
            try { await checkpoint(); }
            catch { return { ok: false, cancelled: true }; }
          }
          return { ok: true };
        }
        if (A === 'hint') return await hint();
        if (A === 'diagnose') return { diag: diagnosePage() };
        if (A === 'detect') return await actionDetect();
        if (A === 'extract') return await actionExtract();
        if (A === 'solve') return await actionSolve();
        if (A === 'fill') return await actionFill(msg.solution, msg.opts);
        if (A === 'plan') return await actionPlan(msg.solution);
        if (A === 'auto') return await actionAuto(msg.opts);
        if (A === 'revelar') return await actionRevelar(msg.opts);
        if (A === 'limpar-marcas') {
          if (typeof revelarLimpar === 'function') return revelarLimpar(true);
          if (typeof gcPainelFechar === 'function') gcPainelFechar();
          return { ok: true };
        }
        if (A === 'limpar-painel') { if (typeof gcPainelFechar === 'function') gcPainelFechar(); return { ok: true }; }
        return { error: 'unknown-action' };
      } catch (e) {
        log('erro na ação', A, e);
        return { error: String(e && e.message || e) };
      }
    };

    run().then(sendResponse);
    return true; // resposta assíncrona
  };

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(onMessage);
  }

  // Exposto para debug/teste fora do contexto de extensão
  if (typeof window !== 'undefined') {
    window.__g1Helper = {
      diagnosePage, detectGrid, detectGridWithRetry, extractGrid, solutionFor,
      fillCells, actionDetect, actionExtract, actionSolve, actionAuto, actionFill,
      hint, actionRevelar, resolverJogo, JOGOS_MODULO
    };
  }


})();

/* ---------- userscript/ui.js (exclusivo do userscript) ---------- */

// Órbita e Atalho compartilham a mesma marcação e os mesmos comandos.
(() => {
  const paths = {
    gear:'M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    play:'M6 3l14 9-14 9Z', history:'M4 20v-6m7 6V4m7 16V9',
    games:'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3zM14 3h7v7h-7z',
    hint:'M9 18h6m-5 3h4M8 15c0-3-3-3-3-7a7 7 0 0 1 14 0c0 4-3 4-3 7Z',
    reset:'M4 4v6h6M4 10a8 8 0 1 1 1 7', arrow:'M20 12H4m7-7-7 7 7 7',
    g1:'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
    'sudoku.com':'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-7 9 0 18 7-9 0-18',
    dito:'M4 20 11 4h2l7 16M7 14h10',
    soletra:'M12 2l9 5v10l-9 5-9-5V7zM12 7l4 3v4l-4 3-4-3v-4z',
    combinado:'M3 4h7v6H3zM14 4h7v6h-7zM3 14h7v6H3zM14 14h7v6h-7zM10 7h4m-4 10h4',
    labirinto:'M3 8V3h18v18H3v-9h6v4h7V8H8m0 0 2-2M8 8l2 2',
    crossword:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6zM9 9h6v6H9z',
    wordsearch:'M16 16l6 6M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M7 13l3-6 3 6m-5-2h4'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns,'svg');
    const path = document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.classList.add('symbol');
    path.setAttribute('d',paths[name] || paths.games);
    svg.append(path);
    return svg;
  }
  function mount(root, read, write) {
    const find = selector => root.querySelector(selector);
    const all = selector => root.querySelectorAll(selector);
    for (const b of all('[data-icon]')) {
      if (b.closest('nav')) {
        b.title = b.textContent;
        b.setAttribute('aria-label',b.title);
        const label = document.createElement('span');
        label.textContent = b.title;
        b.replaceChildren(label);
      }
      b.prepend(icon(b.dataset.icon));
    }
    const tempo = find('.tempo');
    const updateTempo = () => {
      tempo.hidden = !find('[data-acao=automatico]') ||
        (root.dataset.layout !== 'compact' && !find('[data-acao=automatico].on'));
    };
    const scheme = matchMedia('(prefers-color-scheme: light)');
    const theme = find('[data-pref=theme]');
    const layout = find('[data-pref=layout]');
    const reduced = find('[data-pref=reduce]');
    function paint() {
      root.dataset.theme = theme.value === 'system' ? (scheme.matches ? 'light':'dark') : theme.value;
      root.dataset.layout = layout.value;
      root.dataset.reduce = String(reduced.checked);
      updateTempo();
    }
    read(data => {
      if (['light','dark','system'].includes(data?.theme)) theme.value = data.theme;
      if (data?.layout === 'compact') layout.value = data.layout;
      reduced.checked = !!data?.reduce;
      paint();
    });
    scheme.addEventListener('change',paint);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function stopMotion() {
      if (motion.matches || reduced.checked) {
        root.getAnimations({subtree:true}).forEach(animation => animation.cancel());
      }
    }
    motion.addEventListener('change', stopMotion);
    for (const field of all('[data-pref]')) field.onchange = () => {
      paint();
      stopMotion();
      write({theme:theme.value, layout:layout.value, reduce:reduced.checked});
    };
    const back = () => { const play = find('[data-view=play]'); play.click(); play.focus(); };
    find('.back').onclick = back;
    root.addEventListener('keydown',e => {
      if (e.key === 'Escape' && find('[data-view=play]').getAttribute('aria-pressed') !== 'true') {
        e.preventDefault(); back();
      }
    });
    const sync = () => {
      updateTempo();
      for (const b of all('.seg button')) b.setAttribute('aria-pressed',String(b.classList.contains('on')));
    };
    new MutationObserver(sync).observe(root,{attributes:true,subtree:true,attributeFilter:['class']});
    sync();
    for (const b of all('[data-quick]')) b.onclick = () => {
      if (b.dataset.quick === 'hint') return find('.hint').click();
      find(b.dataset.quick === 'solve' ? '[data-acao=automatico]' : '[data-acao=assistido]').click();
      find('.principal').click();
    };
    return (game, res) => {
      for (const b of all('[data-quick]')) b.disabled = !game || (b.dataset.quick === 'show' && !game.ver);
      find('.hint').disabled = !game;
      const dial = find('.dial'), track = find('.track');
      const sudoku = ['g1','sudoku.com','inputs','table'].includes(game?.id);
      const info = res?.info;
      let [n,total] = sudoku ? [res.filled,res.filled+res.empty] : game?.id === 'soletra' ? [info?.achadas,info?.total] : game?.id === 'combinado' ? [info?.gruposResolvidos,4] : [];
      const valid = Number.isFinite(n) && Number.isFinite(total) && total>0 && n>=0 && n<=total;
      const ratio = valid ? Math.round(n*100/total)+'%' : '';
      root.style.setProperty('--ratio',ratio || '0%');
      track.hidden = !valid;
      dial.classList.toggle('measured',valid);
      const inner = document.createElement('span');
      inner.append(valid ? ratio : icon(game?.id));
      dial.replaceChildren(inner);
    };
  }
  window.g1Menu = {mount,icon};
})();

const menuTemplate = "\n    <header class=\"brandbar\">\n      <span class=\"brandmark\" aria-hidden=\"true\"><svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\" width=\"128\" height=\"128\"><rect width=\"64\" height=\"64\" rx=\"16\" fill=\"#171b30\"/><g fill=\"#83efd4\"><rect x=\"10\" y=\"10\" width=\"19\" height=\"19\" rx=\"5\"/><rect x=\"10\" y=\"35\" width=\"19\" height=\"19\" rx=\"5\"/><rect x=\"35\" y=\"35\" width=\"19\" height=\"19\" rx=\"5\"/></g><path d=\"M45 6 58 19 45 32 32 19Z\" fill=\"#bbaaff\"/></svg></span>\n      <strong>G1 Games Helper</strong>\n      <button data-view=\"settings\" aria-label=\"Configurações\" title=\"Configurações\" data-icon=\"gear\"></button>\n    <button id=\"__g1u_fechar\" aria-label=\"Fechar menu\">✕</button></header>\n    <div class=\"workspace\">\n      <nav aria-label=\"Menu\">\n        <button data-view=\"play\" data-icon=\"play\" aria-pressed=\"true\">Partida</button>\n        <button data-view=\"history\" data-icon=\"history\" aria-pressed=\"false\">Histórico</button>\n        <button data-view=\"games\" data-icon=\"games\" aria-pressed=\"false\">Jogos</button>\n      </nav>\n      <main id=\"__g1u_play\">\n        <section id=\"__g1u_hero\" class=\"hero\">\n          <div class=\"heading\">\n            <div class=\"status\"><span class=\"pt\" id=\"__g1u_ponto\"></span><span id=\"__g1u_sub\" role=\"status\">Detectando…</span></div>\n            <b id=\"__g1u_jogo\">—</b><span id=\"__g1u_badge\" hidden></span>\n            <div id=\"__g1u_info\" class=\"info\"></div>\n          </div>\n          <div class=\"dial\"></div>\n        </section>\n        <div class=\"track\" hidden><i></i></div>\n        <div class=\"quick\">\n          <button data-quick=\"solve\" data-icon=\"play\">Resolver</button>\n          <button data-quick=\"hint\" data-icon=\"hint\">Dica</button>\n          <button data-quick=\"show\" data-icon=\"games\">Mostrar</button>\n        </div>\n        <div class=\"modes\">\n          <div class=\"caption\">Modo <small id=\"__g1u_acao_nota\"></small></div>\n          <div class=\"seg\" id=\"__g1u_acoes\">\n            <button data-acao=\"assistido\">Só mostrar</button>\n            <button data-acao=\"automatico\">Resolver</button>\n          </div>\n        </div>\n        <div id=\"__g1u_ajuste-ritmo\" class=\"tempo\">\n          <div class=\"caption\">Velocidade <small id=\"__g1u_nota\"></small></div>\n          <input id=\"__g1u_speed\" aria-label=\"Velocidade personalizada\" type=\"range\" min=\"0.5\" max=\"4\" step=\"0.1\" value=\"1\">\n          <div class=\"seg rates\" id=\"__g1u_seg\">\n            <button data-modo=\"humano\">Humano</button>\n            <button data-modo=\"normal\">Normal</button>\n            <button data-modo=\"rapido\">Rápido</button>\n          </div>\n        </div>\n        <div class=\"commands\">\n          <button class=\"hint\" id=\"__g1u_hint\" data-icon=\"hint\">Pedir uma dica</button>\n          <button id=\"__g1u_acao\" class=\"principal\" disabled>—</button>\n        </div>\n        <div class=\"tools\">\n          <button id=\"__g1u_detectar\" data-icon=\"reset\">Atualizar</button>\n          <button id=\"__g1u_limpar\">Limpar marcas</button>\n        </div>\n        <div class=\"aviso\" id=\"__g1u_aviso\" hidden></div>\n        <div class=\"log\" id=\"__g1u_log\" role=\"status\"></div>\n      </main>\n      <section id=\"__g1u_history\" hidden></section>\n      <section id=\"__g1u_games\" hidden><div id=\"__g1u_chips\" class=\"chips\"></div></section>\n      <section id=\"__g1u_settings\" hidden>\n        <h2>Configurações</h2>\n        <label>Menu<select data-pref=\"layout\"><option value=\"orbit\">Órbita</option><option value=\"compact\">Atalho</option></select></label>\n        <label>Tema<select data-pref=\"theme\"><option value=\"dark\">Escuro</option><option value=\"light\">Claro</option><option value=\"system\">Sistema</option></select></label>\n        <label>Reduzir movimento<input type=\"checkbox\" data-pref=\"reduce\"></label>\n        \n        <p>O menu e o tema valem para todos os jogos. Cada jogo lembra seu modo e sua velocidade.</p>\n        <button class=\"back\" data-icon=\"arrow\">Voltar à partida</button>\n      </section>\n    </div>\n  ";
const menuStyles = "/* Órbita · a mesma folha também é incorporada ao userscript. */\n\n#__g1u_card.orbita{--bg:#131625;--surface:#202439;--raised:#303650;--ink:#f4f6ff;--muted:#b8bed5;--line:#3d435d;--accent:#83efd4;--arc:#bbb2ff;--on:#0d1d24;--danger:#ffb3be;color-scheme:dark;background:var(--bg);color:var(--ink);font:14px/1.4 system-ui,sans-serif;font-variant-numeric:tabular-nums;text-align:left;letter-spacing:normal}\n#__g1u_card.orbita[data-layout=compact]{--bg:#102039;--surface:#1e3556;--raised:#2e4868;--line:#445c78;--accent:#cdf86d;--arc:#81c6ff}\n#__g1u_card.orbita[data-theme=light]{color-scheme:light;--bg:#f5f7fc;--surface:#fff;--raised:#e2e8f2;--ink:#172039;--muted:#47546e;--line:#c1cbda;--accent:#066858;--arc:#6653bf;--on:white;--danger:#ac2144}\n#__g1u_card.orbita[data-theme=light][data-layout=compact]{--bg:#edf3fa;--accent:#386312;--arc:#176492}\n#__g1u_card.orbita,#__g1u_card.orbita *{box-sizing:border-box}\n#__g1u_card.orbita [hidden],#__g1u_card.orbita[hidden]{display:none!important}\n#__g1u_card.orbita :is(button,select){display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;font:600 13px system-ui;min-height:36px;border-radius:10px;border:1px solid transparent;color:var(--ink);background:var(--surface);padding:8px;letter-spacing:normal;text-transform:none}\n#__g1u_card.orbita button:hover:not(:disabled){border-color:var(--accent)}\n#__g1u_card.orbita button:disabled{opacity:.55;cursor:not-allowed}\n#__g1u_card.orbita :focus-visible{outline:2px solid var(--arc);outline-offset:2px}\n#__g1u_card.orbita .symbol{width:19px;height:19px;flex:none;stroke:currentColor;stroke-width:1.85;stroke-linejoin:round;stroke-linecap:round;fill:none}\n#__g1u_card.orbita :is(.brandbar,nav,.caption,.seg,.hero,.tools,.status,label){display:flex;align-items:center;gap:8px}\n#__g1u_card.orbita .brandbar{padding:13px 16px 8px}\n#__g1u_card.orbita .brandbar button{min-width:36px;padding:6px}\n#__g1u_card.orbita label input[type=checkbox]{width:24px;height:24px}\n#__g1u_card.orbita .workspace .tools button{min-height:32px}\n#__g1u_card.orbita .workspace label{flex-wrap:wrap}\n#__g1u_card.orbita .workspace select{max-width:100%}\n#__g1u_card.orbita .brandmark svg{display:block;width:30px;height:30px}\n#__g1u_card.orbita .brandbar strong{flex:1;font:750 16px system-ui;letter-spacing:-.5px}\n#__g1u_card.orbita :is(.brandbar,.tools,nav) button{color:var(--muted);background:transparent}\n#__g1u_card.orbita nav{padding:0 14px;border-bottom:1px solid var(--line);gap:0}\n#__g1u_card.orbita nav button{flex:1;border-radius:0;border-bottom-width:2px;padding:10px 4px}\n#__g1u_card.orbita nav .symbol{display:none}\n#__g1u_card.orbita nav [aria-pressed=true]{color:var(--accent);border-bottom-color:var(--accent)}\n#__g1u_card.orbita .brandbar [aria-pressed=true]{background:var(--raised);color:var(--accent)}\n#__g1u_card.orbita .workspace> :is(main,section){display:block;min-width:0;padding:15px 16px;margin:0}\n#__g1u_card.orbita .hero{justify-content:space-between;margin-bottom:14px;background:var(--surface);border-radius:16px;padding:14px 15px}\n#__g1u_card.orbita .heading{min-width:0;overflow-wrap:anywhere}\n#__g1u_card.orbita .status{font:700 11px system-ui;text-transform:uppercase;letter-spacing:1px;color:var(--accent);margin-bottom:4px}\n#__g1u_card.orbita .pt{width:7px;height:7px;border-radius:50%;background:var(--accent)!important;flex:none}\n#__g1u_card.orbita .heading b{font:720 24px/1.2 system-ui;letter-spacing:-.8px}\n#__g1u_card.orbita :is(.info,small,p,.log,.aviso){font:12px/1.45 system-ui;color:var(--muted);margin:4px 0 0;overflow-wrap:anywhere}\n#__g1u_card.orbita .dial{width:78px;height:78px;flex:none;padding:6px;border-radius:50%;color:var(--arc);background:var(--raised)}\n#__g1u_card.orbita .dial.measured{background:conic-gradient(var(--arc) var(--ratio),var(--line) 0);color:var(--ink)}\n#__g1u_card.orbita .dial span{display:grid;place-items:center;font-size:20px;font-weight:700;border-radius:50%;height:100%;background:var(--surface)}\n#__g1u_card.orbita .dial .symbol{width:32px;height:32px}\n#__g1u_card.orbita .caption,#__g1u_card.orbita label{justify-content:space-between;font:600 13px system-ui}\n#__g1u_card.orbita .caption{margin-bottom:7px}\n#__g1u_card.orbita .caption small{margin:0;text-align:right}\n#__g1u_card.orbita .seg{padding:4px;border-radius:12px;background:var(--surface);gap:3px}\n#__g1u_card.orbita .seg button{flex:1;padding:6px 3px;min-height:32px;color:var(--muted)}\n#__g1u_card.orbita .seg button.on{background:var(--raised);color:var(--ink)}\n#__g1u_card.orbita .tempo{margin-top:14px}\n#__g1u_card.orbita .tempo small{color:var(--accent)}\n#__g1u_card.orbita input{accent-color:var(--accent);cursor:pointer}\n#__g1u_card.orbita input[type=range]{display:block;width:100%;height:24px;margin:0 0 5px}\n#__g1u_card.orbita .commands{display:grid;gap:7px;margin-top:14px}\n#__g1u_card.orbita .commands button{min-height:40px;font-size:14px}\n#__g1u_card.orbita .principal,#__g1u_card.orbita [data-quick=solve]{background:var(--accent);color:var(--on);font-weight:700}\n#__g1u_card.orbita .hint{color:var(--accent);border-color:var(--line);background:transparent}\n#__g1u_card.orbita .tools{justify-content:space-between;margin-top:6px}\n#__g1u_card.orbita .tools button{font-size:12px;padding:4px;min-height:28px}\n#__g1u_card.orbita .chips{display:grid;grid-template-columns:1fr 1fr;gap:6px}\n#__g1u_card.orbita .chip{justify-content:flex-start;padding:12px 8px;font-size:12px;text-align:left}\n#__g1u_card.orbita .chip.on{border-color:var(--accent)}\n#__g1u_card.orbita .chip .symbol{color:var(--accent)}\n#__g1u_card.orbita label{padding:12px 0;border-bottom:1px solid var(--line)}\n#__g1u_card.orbita input[type=checkbox]{width:20px;height:20px}\n#__g1u_card.orbita h2{margin:0;font:700 19px system-ui}\n#__g1u_card.orbita .back{margin-top:12px;color:var(--accent)}\n#__g1u_card.orbita .quick,#__g1u_card.orbita .track{display:none}\n#__g1u_card.orbita[data-layout=compact] .workspace{display:grid;grid-template-columns:51px minmax(0,1fr);border-top:1px solid var(--line)}\n#__g1u_card.orbita[data-layout=compact] nav{flex-direction:column;padding:10px 5px;gap:5px;border:0;border-right:1px solid var(--line)}\n#__g1u_card.orbita[data-layout=compact] nav button{flex:none;width:40px;height:40px;border:0;border-radius:10px}\n#__g1u_card.orbita[data-layout=compact] nav button:hover,#__g1u_card.orbita[data-layout=compact] nav button[aria-pressed=true]{background:var(--surface)}\n#__g1u_card.orbita[data-layout=compact] nav .symbol{display:block}\n#__g1u_card.orbita[data-layout=compact] :is(nav span,.modes,.commands,.dial,.rates,.status){display:none}\n#__g1u_card.orbita[data-layout=compact] .hero{padding:0;margin:0;background:transparent}\n#__g1u_card.orbita[data-layout=compact] .heading b{font-size:22px}\n#__g1u_card.orbita[data-layout=compact] .track{display:block;height:5px;background:var(--line);margin-top:9px;border-radius:3px}\n#__g1u_card.orbita .track i{display:block;background:var(--arc);width:var(--ratio);height:100%;border-radius:3px}\n#__g1u_card.orbita[data-layout=compact] .quick{display:flex;gap:6px;margin-top:13px}\n#__g1u_card.orbita .quick button{flex:1;flex-direction:column;padding:10px 3px;font-size:12px}\n#__g1u_card.orbita[data-layout=compact] .workspace> :is(main,section){padding:12px}\n#__g1u_card.orbita[data-layout=compact] .chip{padding:9px 4px;overflow-wrap:anywhere}\n#__g1u_card.orbita[data-layout=compact] .brandbar{padding:8px 12px}\n#__g1u_card.orbita[data-layout=compact] .tempo input{margin-bottom:0}\n@media(prefers-reduced-motion:no-preference){\n  #__g1u_card.orbita[data-reduce=false] .workspace> :is(main,section){animation:g1-enter .16s ease-out}\n  #__g1u_card.orbita[data-reduce=false] button{transition:background-color .15s,border-color .15s}\n}\n@keyframes g1-enter{from{opacity:.5;transform:translateY(3px)}}\n";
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

  // ── arranque ───────────────────────────────────────────────────────────────
  // O menu da página só faz sentido nas páginas de jogo; o @match já limita,
  // mas checar aqui deixa o arquivo seguro se for injetado à mão em outro lugar.
  function arrancar() {
    if (!/\/jogos\//.test(location.pathname)) return;
    if (typeof window.g1uiIniciar !== 'function') return;
    window.g1uiIniciar();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(arrancar, 300));
  } else {
    setTimeout(arrancar, 300);
  }
})();
