/**
 * AI 引擎降级路径测试。
 *
 * 背景：浏览器缓存了旧版 ai-worker.js 时，新旧协议不匹配会让 AI 静默失效。
 * 这里做两件事：
 *   1. 正常情况：握手成功，走 Worker（不应出现降级警告）
 *   2. 拦截 ai-worker.js 请求 → 强制降级到主线程，三种棋的 AI 都必须照常工作
 *
 * 用法： node tests/ai_fallback.mjs [url]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'tests/shots';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9455;
mkdirSync(OUT, { recursive: true });
const profile = join(tmpdir(), 'gmk-aifb-' + Date.now());
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let PASS = 0, FAIL = 0;
const chk = (n, c, extra = '') => {
  if (c) { PASS++; console.log('  \u001b[32m✓\u001b[0m ' + n); }
  else { FAIL++; console.log('  \u001b[31m✗\u001b[0m ' + n + '  ' + extra); }
};

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0; const pending = new Map(); const listeners = [];
    ws.onopen = () => resolve({
      send(method, params, sessionId) {
        const mid = ++id;
        return new Promise((res, rej) => { pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params: params || {}, sessionId })); });
      },
      on(fn) { listeners.push(fn); },
      close() { try { ws.close(); } catch (e) {} }
    });
    ws.onerror = () => reject(new Error('WS 连接失败'));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
      else if (m.method) listeners.forEach(f => f(m));
    };
  });
}

const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--window-size=1600,1000', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 60; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); const j = await r.json(); if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; } } catch (e) {}
}
if (!wsUrl) { console.error('无法连接 Edge'); edge.kill(); process.exit(1); }

const browser = await connect(wsUrl);
let warns = [];
browser.on((m) => {
  if (m.method === 'Runtime.consoleAPICalled' && /warn|error/.test(m.params.type)) {
    warns.push(m.params.args.map(a => a.description || a.value).join(' '));
  }
});
const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
const page = { send: (m, p) => browser.send(m, p, sessionId) };
await page.send('Runtime.enable');
await page.send('Page.enable');
await page.send('Network.enable');
await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

const ev = async (e) => {
  const r = await page.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
  return r.result.value;
};
async function waitFor(expr, tries = 50, gap = 400) {
  for (let i = 0; i < tries; i++) { try { if (await ev(expr)) return true; } catch (e) {} await sleep(gap); }
  return false;
}
async function clickAt(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  await sleep(150);
}
const moves = async () => parseInt(await ev(`document.getElementById('mvCount').textContent`), 10);

async function leaveIfInRoom() {
  if (await ev(`!document.getElementById('viewRoom').hidden`)) {
    await ev(`document.getElementById('btnLeave').click()`);
    await sleep(600);
    await ev(`(function(){var b=document.getElementById('cfYes'); if(b) b.click();})()`);
    await sleep(1500);
  }
}

/** 开一局人机，落一手，等 AI 应手 */
async function playAi(gameId, cellOf) {
  await leaveIfInRoom();
  await waitFor(`!document.getElementById('viewLobby').hidden`);
  await waitFor(`!!document.querySelector('[data-game="${gameId}"]')`);
  await ev(`document.querySelector('[data-game="${gameId}"]').click()`);
  await sleep(800);
  await ev(`document.querySelector('[data-act="ai"]').click()`);
  await sleep(600);
  await ev(`document.getElementById('aiGo').click()`);
  if (!(await waitFor(`!document.getElementById('viewRoom').hidden`, 40, 400))) {
    return { ok: false, why: '没进入房间' };
  }
  await sleep(1500);

  const geo = await ev(`(function(){var c=document.getElementById('board');var r=c.getBoundingClientRect();return {left:r.left,top:r.top,w:r.width};})()`);
  const pts = cellOf(geo);
  for (const pt of (Array.isArray(pts[0]) ? pts : [pts])) {
    await clickAt(pt[0], pt[1]);
    await sleep(500);
  }
  await sleep(1500);
  if ((await moves()) < 1) { return { ok: false, why: '人类落子失败' }; }

  let waited = 0;
  while (waited < 20000) {
    if ((await moves()) >= 2) { return { ok: true, count: await moves() }; }
    await sleep(600);
    waited += 600;
  }
  return { ok: false, why: 'AI 没有应手（' + (await moves()) + ' 手）' };
}

const gomokuCell = (g) => { const st = g.w / (15 + 1.7), pad = (g.w - st * 14) / 2; return [g.left + pad + 7 * st, g.top + pad + 7 * st]; };
const goCell = (g) => { const st = g.w / (9 + 1.7), pad = (g.w - st * 8) / 2; return [g.left + pad + 4 * st, g.top + pad + 4 * st]; };
const chessCell = (g) => {
  const st = g.w / (10 + 1.6), bw = st * 9, bh = st * 10;
  const ox = g.left + (g.w - bw) / 2 + st / 2, oy = g.top + (g.w - bh) / 2 + st / 2;
  return [[ox + 1 * st, oy + 7 * st], [ox + 4 * st, oy + 7 * st]];   // 炮二平五：先选子再落点
};

/* ================================================================ */
console.log('\n\u001b[36m▌1. 正常情况：Worker 握手成功\u001b[0m');
await page.send('Page.navigate', { url: URL_BASE });
await waitFor(`!!document.querySelector('[data-act="ai"]')`);
warns = [];
let r = await playAi('gomoku', gomokuCell);
chk('五子棋 AI 应手（Worker 模式）', r.ok, r.why || '');
const workerWarns = warns.filter(w => /Worker|降级|握手/.test(w));
chk('没有出现 Worker 降级警告', workerWarns.length === 0, workerWarns.join(' | ').slice(0, 200));

/* ================================================================ */
console.log('\n\u001b[36m▌2. 禁用 Worker → 强制降级到主线程\u001b[0m');
// 直接把 Worker 构造函数换掉，比拦网络请求可靠得多
const injected = await page.send('Page.addScriptToEvaluateOnNewDocument', {
  source: 'window.Worker = function () { throw new Error("Worker 已被测试禁用"); };' });
await page.send('Page.navigate', { url: URL_BASE });
await waitFor(`!!document.querySelector('[data-act="ai"]')`);
warns = [];

for (const [gid, fn, label] of [['gomoku', gomokuCell, '五子棋'], ['go', goCell, '围棋'], ['chess', chessCell, '中国象棋']]) {
  const res = await playAi(gid, fn);
  chk(`${label} AI 在降级模式下仍能应手`, res.ok, res.why || '');
}

const downgraded = warns.some(w => /Worker/.test(w));
chk('确实走了降级路径（有 Worker 相关警告）', downgraded, warns.join(' | ').slice(0, 200));
const iterErr = warns.filter(w => /not iterable/.test(w));
chk('没有出现 "not iterable" 错误', iterErr.length === 0, iterErr.join(' | ').slice(0, 200));

/* ================================================================ */
console.log('\n\u001b[36m▌3. 恢复 Worker\u001b[0m');
// 移除注入的脚本，恢复真实 Worker
await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.identifier });
await page.send('Page.navigate', { url: URL_BASE });
await waitFor(`!!document.querySelector('[data-act="ai"]')`);
warns = [];
r = await playAi('gomoku', gomokuCell);
chk('恢复后 AI 正常', r.ok, r.why || '');
chk('恢复后不再降级', warns.filter(w => /Worker/.test(w)).length === 0, warns.join(' | ').slice(0, 200));

console.log('\n' + '='.repeat(52));
console.log(FAIL === 0 ? `\u001b[32m全部通过：${PASS} 项\u001b[0m` : `\u001b[31m失败 ${FAIL} 项\u001b[0m / 通过 ${PASS} 项`);
console.log('='.repeat(52));

browser.close(); edge.kill(); await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
process.exit(FAIL ? 1 : 0);
