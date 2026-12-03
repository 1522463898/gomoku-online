/**
 * 浏览器端冒烟测试：用 Edge + CDP 真实渲染页面，检查控制台报错、走完整流程并截图。
 *
 * 用法： node tests/browser_check.mjs [url] [outDir]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8099/';
const OUT = process.argv[3] || 'tests/shots';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9333;

mkdirSync(OUT, { recursive: true });

const profile = join(tmpdir(), 'gmk-edge-profile-' + Date.now());
const errors = [];
const logs = [];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  const edge = spawn(EDGE, [
    '--headless=new',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars',
    '--window-size=1600,1000',
    '--force-device-scale-factor=1',
    '--disable-features=Translate,MediaRouter',
    'about:blank'
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      const j = await r.json();
      if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; }
    } catch (e) { /* 还没起来 */ }
  }
  if (!wsUrl) { console.error('无法连接 Edge 调试端口'); edge.kill(); process.exit(1); }

  const browser = await connect(wsUrl);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });

  const page = {
    send: (method, params) => browser.send(method, params, sessionId)
  };

  browser.on((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push((d.exception && d.exception.description) || d.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map(a => a.description || a.value).join(' '));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push('[log] ' + msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
    }
  });

  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Page.enable');
  await page.send('Network.enable');

  await page.send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false
  });

  async function evalJs(expr, awaitPromise = true) {
    const r = await page.send('Runtime.evaluate', {
      expression: expr, awaitPromise, returnByValue: true
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' :: ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  }

  async function shot(name) {
    const r = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('  📸 ' + name + '.png');
  }

  async function click(sel) {
    const box = await evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if(!e) return null;
      e.scrollIntoView({block:'center', inline:'center'}); const r = e.getBoundingClientRect();
      return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`);
    if (!box) throw new Error('找不到元素：' + sel);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
    await sleep(120);
  }

  async function clickAt(x, y) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    await sleep(120);
  }

  let pass = 0, fail = 0;
  function check(name, cond, extra = '') {
    if (cond) { pass++; console.log('  \u001b[32m✓\u001b[0m ' + name); }
    else { fail++; console.log('  \u001b[31m✗\u001b[0m ' + name + '  ' + extra); }
  }

  /* ---------------------------------------------------------- */
  console.log('\n\u001b[36m▌1. 加载首页\u001b[0m');
  await page.send('Page.navigate', { url: URL_BASE });
  await sleep(2600);

  check('页面标题正确', (await evalJs('document.title')).includes('五子棋'));
  check('大厅视图可见', await evalJs('!document.getElementById("viewLobby").hidden'));
  check('引擎已加载', await evalJs('typeof window.GomokuEngine === "object"'));
  check('引擎可算棋', await evalJs('(function(){var E=GomokuEngine;var b=E.createBoard();b[7*15+7]=E.BLACK;var r=E.bestMove(b,E.WHITE,{maxDepth:1,time:150,noise:0});return !!(r&&r.x>=0);})()'));
  check('身份已初始化', !!(await evalJs('document.getElementById("userName").textContent')));
  check('大厅统计已填充', (await evalJs('document.getElementById("stOnline").textContent')) !== '–');
  check('房间列表已渲染', await evalJs('document.querySelectorAll("#roomList .room-item, #roomList .empty").length > 0'));
  await shot('01-lobby');

  console.log('\n\u001b[36m▌2. 注册账号\u001b[0m');
  await click('#userChip');
  await sleep(400);
  check('弹出账号弹窗', await evalJs('!document.getElementById("modalMask").hidden'));
  // 已有游客身份时先进入「升级为账号」
  if (await evalJs('!!document.getElementById("pfUp")')) {
    await click('#pfUp');
    await sleep(400);
  }
  check('出现登录/注册标签页', await evalJs('!!document.querySelector(".tabs button[data-tab=register]")'));
  await shot('02-auth-modal');

  const uname = 'ui' + Date.now().toString().slice(-8);
  await evalJs(`(()=>{document.querySelector('.tabs button[data-tab=register]').click();})()`);
  await sleep(150);
  await evalJs(`(()=>{
    document.getElementById('auUser').value=${JSON.stringify(uname)};
    document.getElementById('auPass').value='pass1234';
    document.getElementById('auNick').value='棋圣小明';
    document.getElementById('auGo').click();
  })()`);
  await sleep(1600);
  check('注册后昵称更新', (await evalJs('document.getElementById("userName").textContent')) === '棋圣小明');
  check('弹窗已关闭', await evalJs('document.getElementById("modalMask").hidden'));
  check('战绩面板已渲染', await evalJs('(document.getElementById("myPanel")||{}).textContent.indexOf("积分") >= 0'));
  await shot('03-logged-in');

  console.log('\n\u001b[36m▌3. 人机对战\u001b[0m');
  await click('[data-act="ai"]');
  await sleep(300);
  check('弹出人机配置', await evalJs('!!document.getElementById("aiGo")'));
  await shot('04-ai-modal');
  await evalJs(`(()=>{
    document.querySelector('#aiLv button[data-v="1"]').click();
    document.getElementById('aiGo').click();
  })()`);
  await sleep(2600);

  check('进入对局视图', await evalJs('!document.getElementById("viewRoom").hidden'));
  check('房间号已显示', /^[A-Z0-9]{6}$/.test(await evalJs('document.getElementById("roomCodeText").textContent')));
  check('玩家卡渲染出 AI', (await evalJs('document.getElementById("playerCards").textContent')).includes('AI'));
  check('棋盘 canvas 有尺寸', await evalJs('document.getElementById("board").width > 300'));
  // 徽标现在会带上游戏名，例如「五子棋 · 对局中」
  const badge = await evalJs('document.getElementById("roomStatusBadge").textContent');
  check('状态为对局中', badge.includes('对局中'), badge);
  check('徽标带游戏名', badge.includes('五子棋'), badge);
  await shot('05-room-empty');

  // 落子：棋盘中心 (7,7)
  await evalJs(`document.getElementById('board').scrollIntoView({block:'center'})`);
  await sleep(300);
  const geo = await evalJs(`(()=>{const c=document.getElementById('board');const r=c.getBoundingClientRect();return {left:r.left,top:r.top,w:r.width,h:r.height};})()`);
  const cell = (x, y) => {
    const size = geo.w;
    const step = size / (15 + 1.7);
    const pad = (size - step * 14) / 2;
    return [geo.left + pad + x * step, geo.top + pad + y * step];
  };

  let p = cell(7, 7);
  await clickAt(p[0], p[1]);
  await sleep(1200);
  let mc = await evalJs('document.getElementById("mvCount").textContent');
  check('人类落子成功（手数 ≥ 1）', parseInt(mc) >= 1, 'moveCount=' + mc);

  // 等 AI 应手（Worker 首次加载 + 思考，给足时间）
  let waited = 0;
  while (waited < 20000) {
    mc = await evalJs('document.getElementById("mvCount").textContent');
    if (parseInt(mc) >= 2) break;
    await sleep(600);
    waited += 600;
  }
  check('AI 自动应手（手数 ≥ 2）', parseInt(mc) >= 2, 'moveCount=' + mc + ' waited=' + waited + 'ms');
  check('棋谱列表已渲染', await evalJs('document.querySelectorAll("#moves .mv").length >= 2'));
  check('胜率面板已出数', (await evalJs('document.getElementById("wrB").textContent')) !== '--');
  check('胜率柱状图有宽度', parseFloat(await evalJs('document.getElementById("barB").style.width')) >= 0);
  check('AI 推荐落点已显示', !(await evalJs('document.getElementById("wrBest").hidden')));
  await shot('06-room-playing');

  console.log('\n\u001b[36m▌4. 观战与分享\u001b[0m');
  check('邀请链接可复制', await evalJs('!!document.getElementById("btnCopyLink")'));
  check('分享链接指向本房间', (await evalJs('location.hash')).indexOf('#/room/') === 0, await evalJs('location.hash'));
  check('观战席面板存在', await evalJs('!!document.getElementById("specPanel")'));
  check('我的角色标记正确', (await evalJs('document.getElementById("roleBadge").textContent')).includes('我执'));

  console.log('\n\u001b[36m▌5. 辅助功能\u001b[0m');
  await click('#btnNum');
  check('显示手数可切换', await evalJs('document.getElementById("btnNum").classList.contains("active")'));
  await click('#btnHint');
  await sleep(2200);
  check('提示功能有反馈', (await evalJs('document.getElementById("toasts").textContent')).length > 0 ||
        (await evalJs('document.getElementById("hintLine").textContent')).length > 0);
  await shot('07-hint');

  console.log('\n\u001b[36m▌6. 聊天\u001b[0m');
  await evalJs(`(()=>{document.getElementById('chatInput').value='测试一下聊天';document.getElementById('btnSend').click();})()`);
  await sleep(1500);
  check('消息已显示', (await evalJs('document.getElementById("chatList").textContent')).includes('测试一下聊天'));
  await shot('08-chat');

  console.log('\n\u001b[36m▌7. 移动端布局\u001b[0m');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 860, deviceScaleFactor: 2, mobile: true });
  await sleep(900);
  check('移动端棋盘仍可见', await evalJs('document.getElementById("board").getBoundingClientRect().width > 200'));
  await shot('09-mobile');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(600);

  /* ------------------------------------------------ 观战：独立浏览器上下文 ------------------------------------------------ */
  console.log('\n\u001b[36m▌8. 观战（独立会话打开同一房间）\u001b[0m');
  const roomCode = await evalJs('document.getElementById("roomCodeText").textContent');
  const { browserContextId } = await browser.send('Target.createBrowserContext', {});
  const { targetId: specTarget } = await browser.send('Target.createTarget', {
    url: 'about:blank', browserContextId
  });
  const { sessionId: specSession } = await browser.send('Target.attachToTarget', { targetId: specTarget, flatten: true });
  const spec = { send: (m, p) => browser.send(m, p, specSession) };
  browser.on((msg) => {
    if (msg.sessionId !== specSession) return;
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push('[观战页] ' + ((msg.params.exceptionDetails.exception || {}).description || msg.params.exceptionDetails.text));
    }
  });
  await spec.send('Runtime.enable');
  await spec.send('Page.enable');
  await spec.send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false
  });
  await spec.send('Page.navigate', { url: URL_BASE + '#/room/' + roomCode });

  const specEval = async (expr) => {
    const r = await spec.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  const specShot = async (name) => {
    const r = await spec.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('  📸 ' + name + '.png');
  };

  // 等观战页真正进入房间（单进程开发服务器加载较慢）
  let specReady = false;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const badge = await specEval('(document.getElementById("roleBadge")||{}).textContent || ""');
      if (badge.indexOf('观战') >= 0) { specReady = true; break; }
    } catch (e) { /* 还没加载完 */ }
  }
  check('观战页成功进入房间', specReady);

  check('观战者进入同一房间', (await specEval('document.getElementById("roomCodeText").textContent')) === roomCode);
  check('身份标记为观战', (await specEval('document.getElementById("roleBadge").textContent')).includes('观战'));
  check('观战者看到相同手数', (await specEval('document.getElementById("mvCount").textContent')) === mc);
  check('观战者能看到胜率', (await specEval('document.getElementById("wrB").textContent')) !== '--');
  check('观战者不能落子', await specEval('document.getElementById("board").classList.contains("locked")'));
  check('观战者无认输按钮', await specEval('document.getElementById("btnResign").disabled'));
  await sleep(2600);
  check('房主看到观战席有人', parseInt(await evalJs('document.getElementById("specCount").textContent')) >= 1);
  await specShot('10-spectator');

  await browser.send('Target.closeTarget', { targetId: specTarget });
  await browser.send('Target.disposeBrowserContext', { browserContextId });

  /* ---------------------------------------------------------- */
  console.log('\n' + '='.repeat(52));
  const real = errors.filter(e => !/favicon/i.test(e));
  if (real.length) {
    console.log('\u001b[31m控制台错误 ' + real.length + ' 条：\u001b[0m');
    real.slice(0, 12).forEach(e => console.log('   • ' + String(e).slice(0, 260)));
    fail += real.length;
  } else {
    console.log('\u001b[32m控制台无报错\u001b[0m');
  }
  console.log(fail === 0 ? `\u001b[32m浏览器测试全部通过：${pass} 项\u001b[0m` : `\u001b[31m失败 ${fail} 项\u001b[0m / 通过 ${pass} 项`);
  console.log('='.repeat(52));

  browser.close();
  edge.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  process.exit(fail ? 1 : 0);
}

/* 极简 CDP 客户端（Node 22 自带 WebSocket，无需依赖） */
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    const listeners = [];
    ws.onopen = () => resolve({
      send(method, params, sessionId) {
        const mid = ++id;
        return new Promise((res, rej) => {
          pending.set(mid, { res, rej });
          ws.send(JSON.stringify({ id: mid, method, params: params || {}, sessionId }));
        });
      },
      on(fn) { listeners.push(fn); },
      close() { try { ws.close(); } catch (e) {} }
    });
    ws.onerror = (e) => reject(new Error('WebSocket 连接失败'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message)); else p.res(msg.result);
      } else if (msg.method) {
        listeners.forEach(fn => fn(msg));
      }
    };
  });
}

main().catch(e => { console.error('测试崩溃：', e); process.exit(1); });
