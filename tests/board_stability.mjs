/**
 * 回归测试：棋盘尺寸必须稳定。
 *
 * 曾经的 bug：右侧栏 `lg:col-span-2` + `xl:col-start-3` 只覆盖了 grid-column-start，
 * end 仍是 span 2 → 在 xl 下跨到第 4 列，凭空撑出一个隐式列；
 * 右边聊天/棋谱内容一变，隐式列宽度就变，中间的棋盘被一路挤窄（「每次操作棋盘小一点」）。
 * 这个用例在多种 devicePixelRatio 下反复操作，确保棋盘盒尺寸不再变化。
 *
 * 用法： node tests/board_stability.mjs [url]
 */
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9411;
const profile = join(tmpdir(), 'gmk-stable-' + Date.now());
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
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 60; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); const j = await r.json(); if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; } } catch (e) {}
}
if (!wsUrl) { console.error('无法连接 Edge'); edge.kill(); process.exit(1); }

const browser = await connect(wsUrl);
const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
const page = { send: (m, p) => browser.send(m, p, sessionId) };
await page.send('Runtime.enable');
await page.send('Page.enable');

const ev = async (e) => {
  const r = await page.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result.value;
};

const MEASURE = [
  '(function(){',
  "  var box = document.getElementById('boardBox');",
  "  var cv = document.getElementById('board');",
  "  var grid = box.parentElement.parentElement;",
  "  var r = box.getBoundingClientRect();",
  "  var cols = getComputedStyle(grid).gridTemplateColumns.split(' ');",
  "  return { box: +r.width.toFixed(2), boxH: +r.height.toFixed(2), attr: cv.width,",
  "           colCount: cols.length, cols: cols.join(' '),",
  "           ratio: +(r.width / r.height).toFixed(3) };",
  '})()'
].join('\n');

async function load(w, h, dpr) {
  await page.send('Page.navigate', { url: 'about:blank' });
  await sleep(500);
  await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await page.send('Page.navigate', { url: URL_BASE });
  for (let i = 0; i < 50; i++) { await sleep(400); try { if (await ev(`!!document.querySelector('[data-act="ai"]')`)) break; } catch (e) {} }
  await ev(`document.querySelector('[data-act="ai"]').click()`);
  for (let i = 0; i < 40; i++) { await sleep(300); if (await ev(`!!document.getElementById('aiGo')`)) break; }
  await ev(`document.getElementById('aiGo').click()`);
  for (let i = 0; i < 50; i++) { await sleep(400); if (await ev(`!document.getElementById('viewRoom').hidden`)) break; }
  await sleep(1200);
}

async function clickAt(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}

for (const [w, h, dpr] of [[1600, 1000, 1], [1600, 1000, 1.25], [1600, 1000, 1.5], [1366, 768, 1.25], [1440, 900, 2]]) {
  console.log(`\n\u001b[36m▌${w}x${h} @ dpr${dpr}\u001b[0m`);
  await load(w, h, dpr);

  const first = await ev(MEASURE);
  chk('网格没有多余的隐式列', first.colCount === 3, `实际 ${first.colCount} 列: ${first.cols}`);
  chk('棋盘盒是正方形', Math.abs(first.ratio - 1) < 0.01, `ratio=${first.ratio}`);

  const geo = await ev(`(function(){var c=document.getElementById('board');var r=c.getBoundingClientRect();return {left:r.left,top:r.top,w:r.width};})()`);
  const cell = (x, y) => {
    const step = geo.w / (15 + 1.7);
    const pad = (geo.w - step * 14) / 2;
    return [geo.left + pad + x * step, geo.top + pad + y * step];
  };

  // 真实操作：落子 + 聊天，各若干次
  for (let k = 0; k < 2; k++) {
    const p = cell(7 - k, 7 + k);
    await clickAt(p[0], p[1]);
    await sleep(2200);
  }
  for (let k = 0; k < 3; k++) {
    await ev(`(function(){document.getElementById('chatInput').value='消息${k}';document.getElementById('btnSend').click();})()`);
    await sleep(1300);
  }
  await ev(`document.getElementById('btnNum').click()`);
  await sleep(600);
  await ev(`document.getElementById('btnHeat').click()`);
  await sleep(2500);

  const last = await ev(MEASURE);
  chk('多次操作后棋盘尺寸不变', Math.abs(last.box - first.box) < 0.5, `${first.box} → ${last.box}`);
  chk('高度也同步不变', Math.abs(last.boxH - first.boxH) < 0.5, `${first.boxH} → ${last.boxH}`);
  console.log(`     棋盘 ${first.box}×${first.boxH}  →  ${last.box}×${last.boxH}   canvas 后备尺寸 ${last.attr}`);
}

console.log('\n' + '='.repeat(52));
console.log(FAIL === 0 ? `\u001b[32m全部通过：${PASS} 项\u001b[0m` : `\u001b[31m失败 ${FAIL} 项\u001b[0m / 通过 ${PASS} 项`);
console.log('='.repeat(52));

browser.close(); edge.kill(); await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
process.exit(FAIL ? 1 : 0);
