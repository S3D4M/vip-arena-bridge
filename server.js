// جسر تيك توك -> ساحة الأساطير VIP
// الاستخدام:  node server.js prnk911      (أو node server.js --mock للتجربة بدون بث)
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { WebSocketServer } = require('ws');

const args = process.argv.slice(2);
const MOCK = args.includes('--mock');
const USER = (args.find(a => !a.startsWith('--')) || process.env.TIKTOK_USER || 'prnk911').replace(/^@/, '');
const CONTROL_KEY = process.env.CONTROL_KEY || ''; // اختياري: رمز سري لأوامر لوحة التحكم (مهم عند الاستضافة على الإنترنت)
const PORT = +process.env.PORT || 3000;
let SIGN_KEY = process.env.EULER_API_KEY || undefined; // optional free key from eulerstream.com (raises limits)
try { if (!SIGN_KEY) SIGN_KEY = fs.readFileSync(path.join(__dirname, 'euler-key.txt'), 'utf8').trim() || undefined; } catch {}
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

// ---------- صوت بشري طبيعي (أصوات Microsoft Edge العصبية) ----------
let MsEdgeTTS = null, TTS_FORMAT = null;
try { ({ MsEdgeTTS, OUTPUT_FORMAT: TTS_FORMAT } = require('msedge-tts')); } catch {}
const crypto = require('crypto');
const TTS_VOICE = process.env.TTS_VOICE || 'ar-SA-HamedNeural';
const cacheDir = path.join(__dirname, 'tts-cache');
try { fs.mkdirSync(cacheDir, { recursive: true }); } catch {}
const ttsStats = { ok: 0, failed: 0, fromCache: 0, lastError: '' };
let ttsAlive = true, ttsMinute = [], ttsFails = 0;
const xmlEsc = s => s.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
async function synth(text, voice) {
  const key = crypto.createHash('sha1').update(voice + '|' + text).digest('hex');
  const file = path.join(cacheDir, key + '.mp3');
  if (fs.existsSync(file)) { ttsStats.fromCache++; return file; }
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 6000, synthesisTimeoutMs: 8000 });
  await tts.setMetadata(voice, TTS_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(xmlEsc(text));
  const chunks = [];
  await new Promise((res, rej) => { audioStream.on('data', d => chunks.push(d)); audioStream.on('end', res); audioStream.on('close', res); audioStream.on('error', rej); });
  try { tts.close && tts.close(); } catch {}
  const buf = Buffer.concat(chunks);
  if (buf.length < 500) throw new Error('empty audio');
  fs.writeFileSync(file, buf);
  return file;
}
function serveAudio(req, res, file) {
  const st = fs.statSync(file), range = req.headers.range; // يحتاج الآيفون دعم Range
  const head = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
    const a = m[1] ? +m[1] : 0, b = Math.min(m[2] ? +m[2] : st.size - 1, st.size - 1);
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 });
    fs.createReadStream(file, { start: a, end: b }).pipe(res);
  } else {
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  }
}
async function handleTTS(req, res) {
  try {
    if (!MsEdgeTTS) throw new Error('msedge-tts not installed (run npm install)');
    const q = new URL(req.url, 'http://x').searchParams;
    const text = String(q.get('t') || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160);
    let voice = q.get('v') || TTS_VOICE;
    if (!/^[a-z]{2}-[A-Z]{2}-\w+Neural$/.test(voice)) voice = TTS_VOICE;
    if (!text) throw new Error('no text');
    const now = Date.now(); ttsMinute = ttsMinute.filter(t => now - t < 60000);
    if (ttsMinute.length >= 90) { res.writeHead(429); return res.end('slow down'); }
    ttsMinute.push(now);
    const file = await synth(text, voice);
    ttsStats.ok++; ttsFails = 0;
    serveAudio(req, res, file);
  } catch (e) {
    ttsStats.failed++; ttsFails++; ttsStats.lastError = String((e && e.message) || e).slice(0, 120);
    if (ttsFails === 3) log('Neural voice failing, the game falls back to the browser voice. Reason:', ttsStats.lastError);
    if (!res.headersSent) res.writeHead(502);
    res.end('tts failed');
  }
}

// ---------- HTTP: يقدّم صفحة اللعبة ----------
const page = path.join(__dirname, 'game.html');
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(page).pipe(res);
  } else if (url === '/tts') {
    handleTTS(req, res);
  } else if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const r = stats.recv, top = Object.entries(r).sort((a, b) => b[1] - a[1]).slice(0, 14);
    let hint = '';
    if (netOn && !MOCK) {
      if (!(r.chat > 0) && (r.member > 0 || r.like > 0)) hint = 'تصل أحداث الدخول/اللايك فقط ولا تصل التعليقات: غالباً تيك توك يخفي التعليقات عن الاتصال غير المسجّل. جرّب حساباً ثانياً مسجّلاً (راجع README_iPhone)';
      else if (!top.length) hint = 'متصل لكن لا يصل أي حدث بعد — جرّب تعلّق أو تدخل من حساب ثاني';
    }
    res.end(JSON.stringify({ ok: true, user: USER, tiktokConnected: netOn, msg: netMsg, authenticated: !!process.env.TT_SESSIONID, neuralVoice: { available: !!MsEdgeTTS, voice: TTS_VOICE, ...ttsStats }, pagesOpen: wss.clients.size, secondsRunning: Math.round((Date.now() - stats.since) / 1000), receivedFromTikTok: Object.fromEntries(top), sentToGame: stats.sent, lastSent: stats.last, hint }, null, 1));
  } else { res.writeHead(404); res.end('not found'); }
});

// ---------- WebSocket: يوصل الأحداث واللوحة بالصفحات ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
let netOn = false, netMsg = '';
const stats = { recv: {}, sent: {}, last: [], since: Date.now() }; // recv = ما يصل من تيك توك، sent = ما نرسله للعبة
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const broadcast = (o, except) => wss.clients.forEach(c => { if (c !== except) send(c, o); });
function setNet(on, msg) { netOn = on; netMsg = msg || ''; broadcast({ k: 'net', on, msg: netMsg }); log(on ? 'CONNECTED to TikTok LIVE' : 'NOT connected -', netMsg); }

wss.on('connection', (ws, req) => {
  let k = ''; try { k = new URL(req.url, 'http://x').searchParams.get('k') || ''; } catch {}
  ws.canControl = !CONTROL_KEY || k === CONTROL_KEY;
  send(ws, { k: 'net', on: netOn, msg: netMsg });
  send(ws, { k: 'tts', on: !!MsEdgeTTS });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    // العميل يرسل فقط رسائل لوحة التحكم/الحالة (doc)، والأحداث تأتي من السيرفر فقط
    if (m && m.k === 'doc' && typeof m.p === 'string' && m.p.length < 50 && m.d && typeof m.d === 'object') {
      if (m.p === 'ctl/cmd' && !ws.canControl) return; // الأوامر تحتاج الرمز السري
      broadcast({ k: 'doc', p: m.p, d: m.d }, ws);
    }
  });
});

// ---------- تحويل أحداث تيك توك ----------
function who(u) {
  u = u || {};
  const name = String(u.nickname || u.uniqueId || '').trim().slice(0, 24) || 'مجهول';
  const lists = [
    u.profilePictureUrls,
    u.urlList,
    u.profilePicture && (u.profilePicture.urls || u.profilePicture.mUrls || u.profilePicture.urlList || u.profilePicture.url),
    u.avatarThumb && (u.avatarThumb.urls || u.avatarThumb.mUrls || u.avatarThumb.urlList || u.avatarThumb.url),
    u.profilePictureUrl,
    u.avatarLarger
  ];
  const a = lists.flatMap(x => Array.isArray(x) ? x : (typeof x === 'string' ? [x] : [])).find(Boolean);
  const avatar = typeof a === 'string' && /^https:\/\/[^\s"'<>]+$/.test(a) ? a : undefined;
  const hd = typeof u.uniqueId === 'string' && /^[\w.]{1,30}$/.test(u.uniqueId) ? u.uniqueId : undefined;
  return { user: name, avatar, handle: hd };
}
let lastJoin = 0, lastTotalLikes = 0;
function emit(type, u, count, text) {
  if (type === 'join') { const n = Date.now(); if (n - lastJoin < 300) return; lastJoin = n; } // منع الإغراق
  const e = Object.assign({ type }, who(u));
  if (count > 1) e.count = Math.min(count, 1000);
  if (text) e.text = String(text).slice(0, 120);
  bump(stats.sent, type); stats.last.push(type + ' x' + (e.count || 1)); if (stats.last.length > 10) stats.last.shift();
  broadcast({ k: 'event', e });
}

let conn = null, retryT = null, connecting = false;
function scheduleRetry() {
  if (retryT) return;
  retryT = setTimeout(() => { retryT = null; start(); }, 15000);
}
function explain(e) {
  const lines = [String((e && e.message) || e)];
  const r = e && e.config && e.config.requestErrs;
  let all = lines[0];
  if (Array.isArray(r)) r.forEach(x => {
    const url = ((x && x.config && x.config.url) || '').replace(/^https?:\/\//, '').slice(0, 70);
    const st = x && ((x.response && x.response.status) || x.statusCode || x.status);
    const line = ' - ' + (url ? url + ' : ' : '') + String((x && x.message) || x) + (st ? ' (HTTP ' + st + ')' : '');
    lines.push(line); all += ' ' + line;
  });
  let hint = 'Make sure @' + USER + ' is LIVE right now, then wait for the next try.';
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ECONNRESET|certificate/i.test(all)) hint = 'No internet/DNS problem, or a VPN/antivirus/firewall is blocking Node.js. Try another network or disable the VPN.';
  else if (/429|rate|limit|too many/i.test(all)) hint = 'Rate limited. Get a FREE key at eulerstream.com and put it alone in a file named euler-key.txt next to server.js.';
  else if (/401|403|api key|unauthor|forbidden|captcha|block/i.test(all)) hint = 'Blocked/unauthorized. Get a FREE key at eulerstream.com, put it alone in a file named euler-key.txt next to server.js, then restart.';
  else if (/offline|not live|isn.t hosting|not hosting/i.test(all)) hint = '@' + USER + ' is not LIVE right now. Start the LIVE first.';
  return { text: lines.join('\n'), hint };
}
async function start() {
  if (connecting) return; connecting = true;
  try {
    if (conn) { Promise.resolve(conn.disconnect()).catch(() => {}); conn = null; }
    const { TikTokLiveConnection, WebcastEvent, ControlEvent } = require('tiktok-live-connector');
    lastTotalLikes = 0;
    const opts = SIGN_KEY ? { signApiKey: SIGN_KEY } : {};
    if (process.env.TT_SESSIONID && process.env.TT_IDC) { // اختياري: حساب ثانوي مسجّل لقراءة التعليقات
      opts.authenticateWs = true;
      opts.session = { cookie: { type: 'cookie', value: { sessionId: process.env.TT_SESSIONID, ttTargetIdc: process.env.TT_IDC } } };
    }
    conn = new TikTokLiveConnection(USER, opts);
    conn.on(ControlEvent.DECODED_DATA, ev => bump(stats.recv, String(ev).replace(/^Webcast|Message$/g, '').toLowerCase()));
    conn.on(ControlEvent.DISCONNECTED, () => { setNet(false, 'Disconnected, retrying in 15s...'); scheduleRetry(); });
    conn.on(WebcastEvent.STREAM_END, () => { setNet(false, 'Stream ended'); scheduleRetry(); });
    conn.on(ControlEvent.ERROR, () => {}); // errors are reported once in the catch below
    conn.on(WebcastEvent.CHAT, d => emit('comment', d.user, 1, d.comment));
    conn.on(WebcastEvent.MEMBER, d => emit('join', d.user));
    conn.on(WebcastEvent.LIKE, d => {
      // نعتمد الفرق في إجمالي اللايكات حتى لا يضيع شي لو سقطت رسائل
      const tot = Number(d.totalLikeCount) || 0;
      let c = Number(d.likeCount) || 1;
      if (tot && lastTotalLikes && tot > lastTotalLikes) c = Math.max(c, tot - lastTotalLikes);
      if (tot > lastTotalLikes) lastTotalLikes = tot;
      emit('like', d.user, c);
    });
    conn.on(WebcastEvent.SHARE, d => emit('share', d.user));
    conn.on(WebcastEvent.FOLLOW, d => emit('follow', d.user));
    conn.on(WebcastEvent.GIFT, d => {
      const gt = d.giftDetails && d.giftDetails.giftType;
      if (gt === 1 && !d.repeatEnd) return;          // سلسلة هدايا لم تنتهِ بعد
      emit('gift', d.user, d.repeatCount || 1);
    });
    const st = await conn.connect();
    log('Connected to room', st && st.roomId);
    setNet(true, 'live');
  } catch (e) {
    const why = explain(e);
    console.log('\n----- COULD NOT CONNECT TO TIKTOK -----\n' + why.text + '\n=> ' + why.hint + '\n(retrying in 15 seconds)\n');
    setNet(false, why.hint);
    scheduleRetry();
  }
  connecting = false;
}

// ---------- وضع تجريبي بدون بث ----------
function mock() {
  const N = ['سلمى', 'أبو فهد', 'ليلى', 'Zed', 'ملك', 'حمزة', 'نور', 'Rana'], T = ['comment', 'like', 'like', 'gift', 'share', 'follow', 'join'];
  setNet(true, 'mock');
  const TXT = ['سلام عليكم', 'تابعوا الحساب', 'كيف اصير ضيف؟', 'شكرا لك', 'ما شاء الله', 'هلا والله', 'متى الدعوة؟', 'تابعني'];
  setInterval(() => {
    const ty = T[Math.random() * T.length | 0], i = Math.random() * 30 | 0;
    emit(ty, { nickname: N[Math.random() * N.length | 0] + i, uniqueId: 'user' + (1000 + i) }, 1 + (Math.random() * 3 | 0), ty === 'comment' ? TXT[Math.random() * TXT.length | 0] : undefined);
  }, 700);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n=== VIP Arena bridge ===');
  console.log('TikTok account: @' + USER, MOCK ? '(MOCK mode)' : '', SIGN_KEY ? '(Euler key loaded)' : '(no Euler key)');
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  [...ips, 'localhost'].forEach(ip => {
    console.log('  GAME    :', `http://${ip}:${PORT}/`);
    console.log('  CONTROL :', `http://${ip}:${PORT}/#control`);
  });
  console.log('');
  MOCK ? mock() : start();
});
process.on('unhandledRejection', e => log('Warning:', (e && e.message) || e));
