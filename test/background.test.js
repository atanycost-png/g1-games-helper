const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function worker(control) {
  const log = [];
  let handle;
  const chrome = {
    runtime: { id:'test', getURL:path=>'chrome-extension://test/'+path, onMessage: { addListener(fn) { handle = fn; } } },
    tabs: { async sendMessage(tab, msg) {
      log.push(msg.action);
      if (msg.action === 'run-start') return {ok:true, id:'token'};
      assert.equal(msg.id, 'token');
      return msg.action === 'run-check' ? control(log) : {ok:true};
    } },
    debugger: {
      attach(tab, v, cb) { log.push('attach'); cb(); },
      detach(tab, cb) { log.push('detach'); cb(); },
      sendCommand(tab, method, args, cb) {
        if (args.type) log.push(`${args.type}:${args.x}`);
        cb({result:{value:args.expression?.includes('elementFromPoint') ? 'CANVAS' : null}});
      }
    },
    action: { async setBadgeText() {} }
  };
  vm.runInNewContext(fs.readFileSync(`${__dirname}/../extension/background.js`, 'utf8'),
    {chrome, setTimeout: fn => queueMicrotask(fn)});
  return {log, run: (type,plan,sender={id:'test',url:'chrome-extension://test/popup.html'}) => new Promise(resolve => handle({type,plan,tabId:7,opts:{human:false}}, sender, resolve))};
}
test('CDP: rejeita mensagens que não vieram do popup', async () => {
  const w = worker();
  assert.equal((await w.run('cdpFill', {}, {id:'test',url:'https://example.org/'})).success,false);
  assert.deepEqual(w.log,[]);
});
const plan = {pontos:[{x:1,y:2},{x:3,y:4},{x:5,y:6}]};
test('Labirinto: cancela e solta na última posição', async () => {
  const w = worker(log => ({ok:!log.includes('mouseMoved:3'),cancelled:true}));
  const result = await w.run('cdpDrag', plan);
  assert.equal(result.cancelled, true);
  assert.ok(w.log.includes('mouseReleased:3'));
  assert.ok(!w.log.includes('mouseMoved:5'));
  assert.deepEqual(w.log.slice(-2), ['detach','run-end']);
});
test('Sudoku.com: cancelamento antes de entrar na célula', async () => {
  const w = worker(() => ({ok:false,cancelled:true}));
  const r = await w.run('cdpFill', {cells:[{x:3,y:4,value:2}],numpad:{}});
  assert.equal(r.cancelled, true);
  assert.ok(!w.log.includes('mousePressed:3'));
  assert.equal(w.log.at(-1),'run-end');
});
test('Labirinto: aguarda continuar e encerra a sessão', async () => {
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  const w = worker(() => wait);
  const result = w.run('cdpDrag', plan);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!w.log.includes('mousePressed:1'));
  resume({ok:true});
  assert.equal((await result).success,true);
  assert.ok(w.log.includes('mouseReleased:5'));
  assert.equal(w.log.at(-1),'run-end');
});
test('plano inválido não sinaliza sucesso', async () => {
  const w = worker(() => ({ok:true}));
  assert.equal((await w.run('cdpDrag', {pontos:[]})).success,false);
});