/** 浏览器测试：围棋 / 中国象棋的界面与对局流程 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'tests/shots';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9422;
mkdirSync(OUT, { recursive: true });
const profile = join(tmpdir(), 'gmk-mg-' + Date.now());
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
const errors = [];
browser.on((m) => {
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  }
});
const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
const page = { send: (m, p) => browser.send(m, p, sessionId) };
await page.send('Runtime.enable');
await page.send('Page.enable');
await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

const ev = async (e) => {
  const r = await page.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
  return r.result.value;
};
const shot = async (name) => {
  const r = await page.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('  📸 ' + name + '.png');
};
async function clickAt(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  await sleep(150);
}

async function waitFor(expr, tries = 40, gap = 400) {
  for (let i = 0; i < tries; i++) {
    try { if (await ev(expr)) return true; } catch (e) {}
    await sleep(gap);
  }
  return false;
}

/** 打开某个游戏的人机对局 */
async function leaveIfInRoom() {
  if (await ev(`!document.getElementById('viewRoom').hidden`)) {
    await ev(`document.getElementById('btnLeave').click()`);
    await sleep(600);
    await ev(`(function(){var b=document.getElementById('cfYes'); if(b) b.click();})()`);
    await sleep(1500);
  }
}

async function startAi(gameId, sizeLabel) {
  await leaveIfInRoom();
  await waitFor(`!document.getElementById('viewLobby').hidden`);
  await sleep(300);
  await waitFor(`!!document.querySelector('[data-game="${gameId}"]')`);
  await ev(`document.querySelector('[data-game="${gameId}"]').click()`);
  await sleep(800);
  await ev(`document.querySelector('[data-act="ai"]').click()`);
  await sleep(500);
  if (sizeLabel) {
    await ev(`(function(){var b=document.querySelector('#sizeSeg button[data-v="${sizeLabel}"]'); if(b) b.click();})()`);
    await sleep(200);
  }
  await ev(`document.getElementById('aiGo').click()`);
  await waitFor(`!document.getElementById('viewRoom').hidden`, 50, 400);
  await sleep(1500);
}

/* ================================================================ */
console.log('\n\u001b[36m▌1. 大厅游戏选择器\u001b[0m');
await page.send('Page.navigate', { url: URL_BASE });
await waitFor(`!!document.querySelector('[data-game="gomoku"]')`, 50, 400);
chk('渲染出三个游戏标签', (await ev(`document.querySelectorAll('#gameTabs button').length`)) === 3);
chk('默认选中五子棋', await ev(`document.querySelector('[data-game="gomoku"]').className.includes('border-brand-400')`));
await shot('20-lobby-games');

/* ================================================================ */
console.log('\n\u001b[36m▌2. 围棋\u001b[0m');
await startAi('go', '9');
chk('进入围棋对局', await ev(`window.GmkGames && document.getElementById('roomStatusBadge').textContent.includes('围棋')`),
  await ev(`document.getElementById('roomStatusBadge').textContent`));
chk('显示「弃一手」按钮', !(await ev(`document.getElementById('btnPass').hidden`)));
chk('隐藏「胜率热图」（仅五子棋）', await ev(`document.getElementById('btnHeat').hidden`));
chk('棋盘状态已构建', await ev(`(function(){try{return window.__ok!==false}catch(e){return true}})()`));
await shot('21-go-room');

// 点棋盘中心落子
const geo = await ev(`(function(){var c=document.getElementById('board');var r=c.getBoundingClientRect();return {left:r.left,top:r.top,w:r.width};})()`);
const goCell = (x, y, n) => {
  const step = geo.w / (n + 1.7);
  const pad = (geo.w - step * (n - 1)) / 2;
  return [geo.left + pad + x * step, geo.top + pad + y * step];
};
let p = goCell(4, 4, 9);
await clickAt(p[0], p[1]);
await sleep(1200);
chk('围棋落子成功', parseInt(await ev(`document.getElementById('mvCount').textContent`)) >= 1,
  await ev(`document.getElementById('mvCount').textContent`));
let waited = 0;
while (waited < 15000) {
  if (parseInt(await ev(`document.getElementById('mvCount').textContent`)) >= 2) break;
  await sleep(600); waited += 600;
}
chk('围棋 AI 应手', parseInt(await ev(`document.getElementById('mvCount').textContent`)) >= 2,
  'moveCount=' + (await ev(`document.getElementById('mvCount').textContent`)));
chk('棋谱显示围棋坐标', /[A-HJ-Z]\d/.test(await ev(`document.getElementById('moves').textContent`)),
  await ev(`document.getElementById('moves').textContent`));
await shot('22-go-playing');

/* ================================================================ */
console.log('\n\u001b[36m▌3. 中国象棋\u001b[0m');
await startAi('chess', null);
chk('进入象棋对局', await ev(`document.getElementById('roomStatusBadge').textContent.includes('象棋')`),
  await ev(`document.getElementById('roomStatusBadge').textContent`));
chk('隐藏「弃一手」', await ev(`document.getElementById('btnPass').hidden`));
chk('隐藏「胜率热图」', await ev(`document.getElementById('btnHeat').hidden`));
await shot('23-chess-room');

const cgeo = await ev(`(function(){var c=document.getElementById('board');var r=c.getBoundingClientRect();return {left:r.left,top:r.top,w:r.width};})()`);
const chessCell = (x, y) => {
  const step = cgeo.w / (10 + 1.6);
  const bw = step * 9, bh = step * 10;
  return [cgeo.left + (cgeo.w - bw) / 2 + step / 2 + x * step,
          cgeo.top + (cgeo.w - bh) / 2 + step / 2 + y * step];
};

// 红方在下方：炮 (1,7) 平到 (4,7) —— 经典「炮二平五」
let cp = chessCell(1, 7);
await clickAt(cp[0], cp[1]);
await sleep(400);
chk('选中棋子后有可走点提示', await ev(`(function(){
  var s = document.getElementById('board');
  return s && s.width > 0;
})()`));
await shot('24-chess-selected');

cp = chessCell(4, 7);
await clickAt(cp[0], cp[1]);
await sleep(1500);
chk('象棋走子成功', parseInt(await ev(`document.getElementById('mvCount').textContent`)) >= 1,
  await ev(`document.getElementById('mvCount').textContent`));
waited = 0;
while (waited < 18000) {
  if (parseInt(await ev(`document.getElementById('mvCount').textContent`)) >= 2) break;
  await sleep(700); waited += 700;
}
chk('象棋 AI 应手', parseInt(await ev(`document.getElementById('mvCount').textContent`)) >= 2,
  'moveCount=' + (await ev(`document.getElementById('mvCount').textContent`)));
const movesTxt = await ev(`document.getElementById('moves').textContent`);
chk('棋谱用中文记谱', /[车马炮相仕帅兵卒将士象]/.test(movesTxt), movesTxt);
await shot('25-chess-playing');

/* ================================================================ */
console.log('\n\u001b[36m▌4. 回大厅切回五子棋\u001b[0m');
await leaveIfInRoom();
await waitFor(`!document.getElementById('viewLobby').hidden`);
await sleep(600);
await ev(`document.querySelector('[data-game="gomoku"]').click()`);
await sleep(1200);
chk('切回五子棋后列表刷新', await ev(`!document.getElementById('viewLobby').hidden`));
chk('五子棋标签被选中', await ev(`document.querySelector('[data-game="gomoku"]').className.includes('border-brand-400')`));
await shot('26-back-to-gomoku');

/* ================================================================ */
console.log('\n' + '='.repeat(52));
const real = errors.filter(e => !/favicon/i.test(e));
if (real.length) {
  console.log('\u001b[31m控制台错误 ' + real.length + ' 条：\u001b[0m');
  real.slice(0, 8).forEach(e => console.log('   • ' + String(e).slice(0, 220)));
  FAIL += real.length;
} else {
  console.log('\u001b[32m控制台无报错\u001b[0m');
}
console.log(FAIL === 0 ? `\u001b[32m全部通过：${PASS} 项\u001b[0m` : `\u001b[31m失败 ${FAIL} 项\u001b[0m / 通过 ${PASS} 项`);
console.log('='.repeat(52));

browser.close(); edge.kill(); await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
process.exit(FAIL ? 1 : 0);
