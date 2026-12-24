const test = require('node:test');
const assert = require('node:assert');
const { once } = require('node:events');
const WebSocket = require('ws');
const createServer = require('./server.js');

async function setup(t, size, silenceMs) {
  const server = createServer(silenceMs).listen(0);
  await once(server, 'listening');
  const clients = [];
  t.after(() => { clients.forEach((c) => c.ws.terminate()); server.close(); });
  for (let i = 0; i < size * 2; i++) {
    const ws = new WebSocket(`ws://localhost:${server.address().port}/?size=${size}&name=P${i}`);
    const c = { ws, log: [], audio: [] };
    ws.on('message', (d, bin) => (bin ? c.audio.push(d) : c.log.push(JSON.parse(d))));
    clients.push(c);
    await once(ws, 'open');
  }
  await Promise.all(clients.map((c) => got(c, 'start')));
  return clients;
}
async function got(c, type, n = 1) {
  for (let i = 0; i < 300; i++) {
    const hits = c.log.filter((m) => m.type === type);
    if (hits.length >= n) return hits[n - 1];
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`không nhận được ${type}`);
}
const say = (c, msg) => c.ws.send(JSON.stringify(msg));

test('1vs1: chat, tiếng, đầu hàng; gói rác không làm sập server', async (t) => {
  const [a, b] = await setup(t, 1);
  a.ws.send('rác'); a.ws.send('null'); a.ws.send(Buffer.alloc(3));
  say(a, { type: 'chat', text: ' ê ' });
  assert.deepEqual(await got(b, 'chat'), { type: 'chat', id: 0, text: 'ê' });
  a.ws.send(Buffer.from([1, 2, 3, 4]));
  say(a, { type: 'surrender' });
  assert.equal((await got(b, 'end')).winner, 1);
  assert.deepEqual(b.audio, [Buffer.from([0, 1, 2, 3, 4])]);
  assert.equal(a.audio.length, 0);
});

test('2vs2: bị loại thì câm, cả đội rớt hết mới thua', async (t) => {
  const [a, b, c] = await setup(t, 2); // a và c cùng đội
  say(a, { type: 'surrender' });
  await got(b, 'out');
  say(a, { type: 'chat', text: 'còn cay' });
  say(c, { type: 'chat', text: 'tao cân hết' });
  assert.equal((await got(b, 'chat')).id, 2);
  assert.ok(!b.log.some((m) => m.type === 'end'));
  c.ws.close();
  assert.equal((await got(b, 'out', 2)).reason, 'left');
  assert.equal((await got(b, 'end')).winner, 1);
});

test('im lặng quá giờ là thua', async (t) => {
  const [a, b] = await setup(t, 1, 600);
  const talk = setInterval(() => say(a, { type: 'chat', text: 'nói đi' }), 350);
  t.after(() => clearInterval(talk));
  assert.deepEqual(await got(a, 'out'), { type: 'out', id: 1, reason: 'silent' });
  assert.equal((await got(b, 'end')).winner, 0);
});

test('rời hàng chờ, phòng riêng và gói quá lớn', async (t) => {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const sockets = [];
  t.after(() => { sockets.forEach((ws) => ws.terminate()); server.close(); });
  const open = async (room = '') => {
    const c = { log: [], ws: new WebSocket(`ws://localhost:${server.address().port}/?size=1&room=${room}`) };
    sockets.push(c.ws);
    c.ws.on('message', (d) => c.log.push(JSON.parse(d)));
    await once(c.ws, 'open');
    return c;
  };
  const a = await open();
  a.ws.close(); await once(a.ws, 'close');
  const b = await open();
  assert.equal((await got(b, 'queue')).waiting, 1);
  const friend = await open('abc123');
  assert.equal((await got(friend, 'queue')).waiting, 1); // phòng riêng không dính người lạ
  assert.ok(!b.log.some((m) => m.type === 'start'));
  await open('abc123');
  await got(friend, 'start');
  const c = await open();
  await got(b, 'start');
  c.ws.send(Buffer.alloc(9000));
  assert.equal((await got(b, 'end')).winner, 0);
});
