// Cada módulo deve parar antes de enviar a próxima entrada ao jogo.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
function load(name, allowed = 0) {
  const noop = () => {};
  const input = () => { throw Error('entrada indevida'); };
  const el = { focus() {}, textContent: 'Limpar', click: input };
  const ctx = {
    document: { querySelector: () => el, querySelectorAll: () => [el], activeElement: el },
    setTimeout, gcSleep: noop, gcDelay: noop, gcPainelStatus: noop, gcPainel: noop,
    gcFecharBloqueios: noop, gcTecla: input, gcCliqueReal: input,
    __g1Run: { checkpoint() { if (!allowed--) throw Error('Cancelado'); } }
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(`${__dirname}/../extension/${name}.js`, 'utf8'), ctx);
  return ctx;
}

test('Dito: bloqueia tecla', async () => {
  const d = load('dito').__g1Dito;
  d.pronto = () => true;
  d.estado = () => ({});
  d.palavraDeHoje = () => ({ palavra: 'teste' });
  await assert.rejects(d.solve(), /Cancelado/);
});
test('Soletra: bloqueia digitação nos dois ritmos', async () => {
  for (const human of [true, false]) {
    await assert.rejects(load('soletra').__g1Soletra.digitarPalavra('teste', {human}), /Cancelado/);
  }
});
test('Combinado: não altera a seleção', async () => {
  const c = load('combinado').__g1Combinado;
  c.pronto = () => true;
  c.loadPuzzle = () => ({});
  c.grupos = () => [{nome: 'teste', palavras: ['a']}];
  await assert.rejects(c.solve(), /Cancelado/);
});
test('Cruzadas: bloqueia escrita', async () => {
  const c = load('crossword');
  c.cwDetect = () => ({ cells: [{col:1, row:1}] });
  c.cwTypeInto = c.gcTecla;
  await assert.rejects(c.cwFill({palavras: [], sol: {'1,1':'A'}}, {human:false}), /Cancelado/);
});
test('Labirinto: solta o mouse sem avançar após cancelar', async () => {
  const ctx = load('labirinto', 1);
  ctx.MouseEvent = class { constructor(type) { this.type = type; } };
  const events = [];
  const l = ctx.__g1Labirinto;
  l.plano = () => ({ok:true, casas:[{x:1,y:1},{x:2,y:2}]});
  l.painel = () => {};
  l.display = () => '';
  l.canvas = () => ({ dispatchEvent: e => events.push(e.type) });
  await assert.rejects(l.solve(), /Cancelado/);
  assert.deepEqual(events, ['mousedown','mouseup']);
});
test('Soletra: só confirma com aumento do placar e repete uma vez', async () => {
  const s = load('soletra').__g1Soletra;
  const word_list = [{word:'fase',score:1}];
  s.pronto = () => true;
  s.loadPuzzle = () => ({word_list, letters:'fase', word_count:1});
  s.ordem = () => word_list;
  let n = 0;
  s.digitarPalavra = async () => { n++; };
  s.contador = () => ({achadas:0,total:1});
  assert.equal((await s.solve()).ok, false);
  assert.equal(n,2);
  n = 0;
  s.contador = () => ({achadas:Number(n===2),total:1});
  assert.equal((await s.solve()).confirmadas,1);
});
test('Cruzadas: escrita recusada não conta como sucesso', async () => {
  const c = load('crossword',1);
  c.cwDetect = () => ({cells:[{col:1,row:1}]});
  c.cwTypeInto = () => '';
  assert.equal((await c.cwFill({palavras:[],sol:{'1,1':'A'}},{human:false})).success,false);
});

test('Dito: virada em Brasília e cache de outra origem descartado', async () => {
  const ctx = load('dito');
  const origin = 'https://g1.globo.com';
  const url = origin + '/jogos/_astro/index.abc.js';
  const seen = [];
  Object.assign(ctx, {
    location: {origin}, URL,
    Date: class extends Date {
      constructor(...args) {super(...(args.length ? args : ['2026-12-15T01:00:00Z']));}
    },
    sessionStorage: {getItem: () => 'https://example.org/jogos/_astro/old.js'},
    performance: {getEntriesByType: () => [{name: url}]},
    fetch: async u => {
      seen.push(u);
      const list = [{id:1,date:Date.parse('2026-12-14T12:00:00Z'),value:'limão'}];
      return {text: async () => `JSON.parse('${JSON.stringify(list)}')`};
    }
  });
  const result = await ctx.__g1Dito.palavraDeHoje();
  assert.deepEqual(seen,[url]);
  assert.equal(result.palavra,'LIMÃO');
  assert.equal(result.data,'2026-12-14');
});
test('Combinado: G2 a G4 são botões de navegação, não acertos', () => {
  const ctx = load('combinado');
  ctx.document.querySelectorAll = sel => sel==='button' ? ['Grupo 1','G2','G3','G4'].map(textContent=>({textContent})) : [];
  assert.equal(ctx.__g1Combinado.resolvidos(),0);
});
test('Combinado: só confirma com 16 selecionadas; quatro cartões não provam vitória', async () => {
  for (const outcome of ['Errou!', 'Parabéns!']) {
    const ctx = load('combinado', 120);
    const c = ctx.__g1Combinado;
    const words = Array.from({length:16},(_,i)=>'w'+i);
    let count = 0, sent = 0;
    const cells = words.map(textContent => {
      let selected = false;
      return { textContent, classList:{contains:()=>selected}, click(){selected=true;count++;} };
    });
    ctx.gcNorm = s => s;
    ctx.document.body = {innerText:''};
    ctx.document.querySelector = () => null;
    ctx.document.querySelectorAll = () => [{textContent:'Confirmar', get disabled(){return count!==16;},
      click(){ sent++; ctx.document.body.innerText=outcome; }}];
    c.loadPuzzle = () => ({groups:['A','B','C','D'], words});
    c.celulas = () => cells;
    c.resolvidos = () => sent ? 4 : 0;
    const result = await c.solve();
    assert.equal(sent,1);
    assert.equal(count,16);
    assert.equal(result.ok,outcome==='Parabéns!');
  }
});
