const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const AUDIO_BYTES_PER_SEC = 48_000; // PCM 16 kHz 16-bit là 32 KB/s, chừa chút dư

// shortcut: hàng chờ và phòng nằm trong RAM của một tiến trình, cần Redis khi chạy nhiều server
module.exports = function createServer(silenceMs = 60_000) {
  const server = http.createServer((req, res) => {
    if (req.url.split('?')[0] !== '/') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
  });
  const wss = new WebSocketServer({ server, maxPayload: 4096 });
  const queues = new Map(); // khóa là 'số người:mã phòng', mã rỗng là ghép người lạ
  const rooms = new Set();

  const send = (p, msg) => p.ws.readyState === 1 && p.ws.send(JSON.stringify(msg));
  const toAll = (players, msg) => players.forEach((p) => send(p, msg));
  const announceQueue = (queue, need) => toAll(queue, { type: 'queue', waiting: queue.length, need });

  function startMatch(players) {
    const room = { players, over: false };
    rooms.add(room);
    players.forEach((p, i) => Object.assign(p, { id: i, team: i % 2, room, spokeAt: Date.now() }));
    const list = players.map(({ id, team, name }) => ({ id, team, name }));
    players.forEach((p) => send(p, { type: 'start', you: p.id, silenceMs, players: list }));
  }

  function knockOut(p, reason) {
    const { room } = p;
    if (room.over || p.out) return;
    p.out = true;
    toAll(room.players, { type: 'out', id: p.id, reason });
    if (room.players.some((q) => q.team === p.team && !q.out)) return;
    room.over = true;
    rooms.delete(room);
    toAll(room.players, { type: 'end', winner: 1 - p.team });
  }

  function onAudio(p, data) {
    const now = Date.now();
    if (now - (p.audioFrom ?? 0) > 1000) Object.assign(p, { audioFrom: now, audioBytes: 0 });
    p.audioBytes += data.length;
    if (!data.length || data.length % 2 || p.audioBytes > AUDIO_BYTES_PER_SEC) return;
    p.spokeAt = now;
    const frame = Buffer.concat([Buffer.from([p.id]), data]);
    for (const q of p.room.players) {
      // Máy nào mạng chậm thì bỏ bớt tiếng thay vì dồn đống trong RAM
      if (q !== p && q.ws.readyState === 1 && q.ws.bufferedAmount < 64_000) q.ws.send(frame);
    }
  }

  function onMessage(p, data, isBinary) {
    if (!p.room || p.room.over || p.out) return;
    if (isBinary) return onAudio(p, data);
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg?.type === 'surrender') return knockOut(p, 'surrender');
    if (msg?.type !== 'chat' || typeof msg.text !== 'string') return;
    const text = msg.text.trim().slice(0, 300);
    const now = Date.now();
    if (!text || now - (p.chatAt ?? 0) < 300) return;
    p.chatAt = p.spokeAt = now;
    toAll(p.room.players, { type: 'chat', id: p.id, text });
  }

  // Mỗi kết nối là một lượt chơi: mở để xếp hàng, đóng để rời trận
  wss.on('connection', (ws, req) => {
    ws.on('error', () => {}); // 'close' luôn theo sau, dọn dẹp ở đó
    const query = new URLSearchParams(req.url.split('?')[1]);
    const size = query.get('size');
    const code = query.get('room') ?? '';
    if (!/^[1-4]$/.test(size) || !/^[a-z0-9]{0,12}$/.test(code)) return ws.close(1008);
    const key = `${size}:${code}`;
    const need = size * 2;
    const p = { ws, name: (query.get('name') ?? '').trim().slice(0, 16) || 'Vô danh', out: false };
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', (data, isBinary) => onMessage(p, data, isBinary));
    ws.on('close', () => {
      if (p.room) return knockOut(p, 'left');
      const queue = queues.get(key);
      queue.splice(queue.indexOf(p), 1);
      if (!queue.length) queues.delete(key);
      announceQueue(queue, need);
    });
    if (!queues.has(key)) queues.set(key, []);
    const queue = queues.get(key);
    queue.push(p);
    announceQueue(queue, need);
    if (queue.length < need) return;
    queues.delete(key);
    startMatch(queue);
  });

  const silenceTimer = setInterval(() => {
    for (const room of rooms)
      for (const p of room.players)
        if (Date.now() - p.spokeAt > silenceMs) knockOut(p, 'silent');
  }, Math.min(1000, silenceMs / 4));

  // Máy rớt mạng đột ngột không gửi 'close', phải ping mới biết
  const pingTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 10_000);

  server.on('close', () => { clearInterval(silenceTimer); clearInterval(pingTimer); });
  return server;
};

if (require.main === module) {
  const port = process.env.PORT || 3000;
  module.exports().listen(port, () => console.log(`Chợ mở cửa: http://localhost:${port}`));
}
