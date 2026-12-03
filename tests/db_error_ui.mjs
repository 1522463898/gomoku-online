/** 临时验证：数据库未初始化时，前端是否弹出可操作的提示弹窗 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'tests/shots';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9344;
mkdirSync(OUT, { recursive: true });

const profile = join(tmpdir(), 'gmk-edge-banner-' + Date.now());
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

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
  '--window-size=1500,950', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });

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
await page.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
await page.send('Page.navigate', { url: URL_BASE });
await sleep(4000);

const ev = async (e) => (await page.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
const visible = await ev('!document.getElementById("modalMask").hidden');
const text = await ev('document.getElementById("modalBody").textContent || ""');
const hasInstallLink = await ev('!!document.querySelector("#modalBody a[href*=install]")');
const hasCheckLink = await ev('!!document.querySelector("#modalBody a[href*=check]")');
const roomListMsg = await ev('(document.getElementById("roomList")||{}).textContent || ""');

const shot = await page.send('Page.captureScreenshot', { format: 'png' });
writeFileSync(join(OUT, '11-db-not-ready.png'), Buffer.from(shot.data, 'base64'));

let pass = 0, fail = 0;
const chk = (n, c, extra = '') => { c ? (pass++, console.log('  \u001b[32m✓\u001b[0m ' + n)) : (fail++, console.log('  \u001b[31m✗\u001b[0m ' + n + '  ' + extra)); };
chk('弹出数据库提示弹窗', visible);
chk('提示里有具体原因', text.includes('还没有建表') || text.includes('数据库'), text.slice(0, 80));
chk('有「去安装向导」按钮', hasInstallLink);
chk('有「环境自检」按钮', hasCheckLink);
chk('房间列表也显示了错误', roomListMsg.length > 0 && !roomListMsg.includes('加载中'), roomListMsg.slice(0, 60));
console.log('  📸 11-db-not-ready.png');
console.log(fail === 0 ? `\u001b[32m通过 ${pass} 项\u001b[0m` : `\u001b[31m失败 ${fail} 项\u001b[0m / 通过 ${pass} 项`);

browser.close(); edge.kill(); await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
process.exit(fail ? 1 : 0);
