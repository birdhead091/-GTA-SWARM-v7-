'use strict';
// GTA-SWARM multiplayer relay server. No external packages. Node >= 22.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { isUtf8 } = require('node:buffer');
// Adapted from guo11223344/guo11223344-gta-swarm @ 09d9afc.
const { RoomRelay } = require('./js/room');
const path = require('node:path');
const HOST = process.env.SWARM_HOST || '127.0.0.1';
if (!require('node:net').isIPv4(HOST)) throw Error('SWARM_HOST must be an IPv4 address');
const PORT = Number(process.env.PORT || 8080);
const MAX_PLAYERS = Math.min(8, Math.max(1, parseInt(process.env.MAX_PLAYERS, 10) || 8));
const MAX_MSG = 4096;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream'
};
const files = new Set(['/index.html', '/css/style.css', '/lib/three.min.js', '/lib/RGBELoader.js',
  '/assets/hdri/urban_street_01_1k.hdr']);
for (const name of 'core world char-rig vehicle player ai story cutscene room net ui audio main'.split(' '))
  files.add('/js/' + name + '.js');
for (const dir of 'asphalt bark bricks cotton denim fabric grass leather sand sidewalk wood'.split(' '))
  for (const map of ['ao', 'diff', 'nor_gl', 'rough']) files.add('/assets/textures/' + dir + '/' + map + '.jpg');

function resolveStatic(url) {
  if (url === '/') url = '/index.html';
  if (!files.has(url)) return null;
  const file = path.join(__dirname, url);
  try { return fs.realpathSync.native(file) === file ? file : null; } catch { return null; }
}

function allowed(req) {
  const host = req.headers.host, port = server.address().port;
  const local = HOST === '127.0.0.1' && host === 'localhost:' + port;
  return (local || host === HOST + ':' + port) &&
    (!req.headers.origin || req.headers.origin === 'http://' + host);
}

function handleHttp(req, res) {
  try {
    if (!allowed(req)) { res.writeHead(403); return res.end(); }
    const u = (req.url || '/').split('?')[0].split('#')[0];
    if (u === '/health') {
      const body = JSON.stringify({ ok: true, players: relay.size });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
      return res.end(body);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end('Method Not Allowed'); }
    const full = resolveStatic(u);
    if (!full) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') return res.end();
      const rs = fs.createReadStream(full);
      rs.on('error', () => { try { res.destroy(); } catch (e) { } });
      rs.pipe(res);
    });
  } catch (e) {
    console.error('[http]', e);
    try { res.writeHead(500); res.end('error'); } catch (e2) { }
  }
}

// ---------------------------------------------------------------- websocket
function wsFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x80 | opcode;
  return Buffer.concat([head, payload]);
}

class Conn {
  constructor(socket, onMessage, onClose) {
    this.socket = socket; this.onMessage = onMessage; this.onClose = onClose;
    this.buf = Buffer.alloc(0);
    this.frags = []; this.fragLen = 0;
    this.closed = false; this.closing = false;
    socket.on('data', (d) => this.onData(d));
    socket.on('error', () => this.finish());
    socket.on('close', () => this.finish());
    socket.on('end', () => { try { socket.end(); } catch (e) { } });
  }
  finish() {
    if (this.closed) return;
    this.closed = true;
    try { this.socket.destroy(); } catch (e) { }
    try { this.onClose(); } catch (e) { console.error('[onClose]', e); }
  }
  onData(d) {
    if (this.closed || this.closing) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    try { this.parse(); } catch (e) { console.error('[ws parse]', e && e.message); this.close(1002); }
    // guard: unparsed buffer cannot grow unbounded
    if (this.buf.length > MAX_MSG + 16 && !this.closing) this.close(1009);
  }
  parse() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2 || this.closed || this.closing) return;
      const fin = (b[0] & 0x80) !== 0, rsv = b[0] & 0x70, op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, off = 2;
      if (op === 2) return this.close(1003);
      if (rsv) return this.close(1002);
      if (!masked) return this.close(1002);
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(MAX_MSG)) return this.close(1009);
        len = Number(big); off = 10;
      }
      if (len > MAX_MSG) return this.close(1009);
      if (op >= 8 && (len > 125 || !fin)) return this.close(1002);
      if (b.length < off + 4 + len) return; // wait for more bytes
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = b[off + 4 + i] ^ mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      if (op === 0x8) { // close
        this.close(1000); return;
      } else if (op === 0x9) { this.sendRaw(wsFrame(0xA, payload)); }
      else if (op === 0xA) { /* pong */ }
      else if (op === 0x1 || op === 0x0) {
        if (op === 0x0) {
          if (!this.frags.length) return this.close(1002);
        } else {
          if (this.frags.length) return this.close(1002);
        }
        this.fragLen += len;
        if (this.frags.length >= 64 || this.fragLen > MAX_MSG) return this.close(1009);
        this.frags.push(payload);
        if (fin) {
          const msg = this.frags.length === 1 ? this.frags[0] : Buffer.concat(this.frags);
          this.frags = []; this.fragLen = 0;
          if (!isUtf8(msg)) return this.close(1007);
          this.onMessage(msg.toString('utf8'));
        }
      } else return this.close(1002);
    }
  }
  sendRaw(buf) {
    if (this.closed || this.closing) return;
    if (this.socket.writableLength > 1 << 20) return this.close(1013);
    try { this.socket.write(buf); } catch { this.finish(); }
  }
  send(str) {
    this.sendRaw(wsFrame(0x1, Buffer.from(str, 'utf8')));
  }
  close(code) {
    if (this.closed || this.closing) return;
    this.closing = true;
    try {
      const p = Buffer.alloc(2); p.writeUInt16BE(code || 1000, 0);
      this.socket.write(wsFrame(0x8, p));
      this.socket.end();
    } catch (e) { }
    setTimeout(() => this.finish(), 300).unref();
  }
}

const env = { tod: 0.35, rain: 0, rainTarget: 0, rainHold: 60 };
const relay = new RoomRelay({ max: MAX_PLAYERS, getEnv: () => env });
relay.start();
let lastEnv = Date.now();
setInterval(() => {
  const now = Date.now(), dt = (now - lastEnv) / 1000; lastEnv = now;
  env.tod = (env.tod + dt / 240) % 1;
  env.rainHold -= dt;
  if (env.rainHold <= 0) {
    env.rainTarget = Math.random() < 0.6 ? 0 : Math.round(Math.random() * 100) / 100;
    env.rainHold = 60 + Math.random() * 180;
  }
  const dr = env.rainTarget - env.rain, step = 0.02 * dt;
  env.rain = Math.abs(dr) <= step ? env.rainTarget : env.rain + Math.sign(dr) * step;
}, 1000);

const server = http.createServer(handleHttp);
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  const key = req.headers['sec-websocket-key'];
  if (!allowed(req) || req.method !== 'GET' || req.url !== '/ws' ||
      relay.clients.size >= 2 * MAX_PLAYERS + 4 ||
      !/^[a-zA-Z0-9+/]{22}==$/.test(key) || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      req.headers['sec-websocket-version'] !== '13') return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const conn = new Conn(socket, text => client.receive(text), () => client.close());
  const client = relay.addClient(text => conn.send(text), () => conn.close(1008));
  if (head.length) conn.onData(head);
});
server.listen(PORT, HOST, () => {
  const port = server.address().port;
  console.log('http://' + HOST + ':' + port + '/');
  console.log('SERVER_READY port=' + port);
});
server.on('error', (e) => { console.error('Server error:', e.code === 'EADDRINUSE' ? 'port ' + PORT + ' is already in use (set PORT=xxxx)' : e.message); process.exit(1); });
