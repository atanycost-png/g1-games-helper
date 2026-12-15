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