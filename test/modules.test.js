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
