/* ==========================================================================
   五子棋 · 联机对战   —— 前端主逻辑
   样式全部走 Tailwind（见 tailwind.config.js / assets/src/input.css）
   ========================================================================== */
(function () {
  'use strict';

  var E = window.GomokuEngine;
  var N = 15, BLACK = 0, WHITE = 1, EMPTY = -1;
  var LET = 'ABCDEFGHIJKLMNO';

  /* 引擎内部编码与后端不同：引擎 EMPTY=0 / BLACK=1 / WHITE=2
     后端与界面统一用 EMPTY=-1 / BLACK=0 / WHITE=1，跨界时转换 */
  var E_EMPTY = 0, E_BLACK = 1, E_WHITE = 2;

  function newBoard() {
    var b = new Int8Array(N * N);
    b.fill(EMPTY);
    return b;
  }
  function toEngineBoard(b) {
    var out = new Int8Array(b.length);
    for (var i = 0; i < b.length; i++) {
      out[i] = b[i] < 0 ? E_EMPTY : (b[i] === BLACK ? E_BLACK : E_WHITE);
    }
    return out;
  }
  function toEngineSide(s) { return s === BLACK ? E_BLACK : E_WHITE; }
  /** 统一走引擎线程：把「当前游戏 + 局面 + 轮次」打包过去 */
  function engCall(type, side, extra, timeout) {
    return Engine.send(type, Object.assign({
      game: S.gameId,
      state: S.gst,
      side: side
    }, extra || {}), timeout);
  }

  /* AI 思考时间刻意压短一些 —— 在线对局里这段时间是「死等」，
     而引擎有 VCF/VCT 战术前置，降到 1.5s 以内棋力几乎不损失。 */
  var AI_OPTS = {
    0: { label: '简单', maxDepth: 1, time: 150,  noise: 0.55, q: 0, vcf: false },
    1: { label: '普通', maxDepth: 3, time: 500,  noise: 0.18, q: 4, vcf: true },
    2: { label: '困难', maxDepth: 5, time: 1500, noise: 0.02, q: 6, vcf: true, vct: true, vcfDef: true },
    3: { label: '大师', maxDepth: 7, time: 2600, noise: 0,    q: 8, vcf: true, vct: true, vctLimit: 60000, vcfDef: true }
  };

  var TURN_PILL = 'turn-pill inline-flex items-center gap-2.5 rounded-full border border-line '
    + 'bg-white px-4 py-1.5 text-[13px] font-semibold text-ink shadow-glass';
  var EMPTY_BOX = 'py-6 text-center text-[13px] text-ink-faint';

  /* ================================================================ 工具 */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function coord(x, y) { return LET[x] + (N - y); }
  function pct(p) { return (p * 100).toFixed(1) + '%'; }

  function timeAgo(ts) {
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    return Math.floor(s / 86400) + ' 天前';
  }

  function toast(msg, kind) {
    var box = document.createElement('div');
    box.className = 'toast' + (kind === 'err' ? ' toast-err' : kind === 'ok' ? ' toast-ok' : '');
    box.innerHTML = '<i class="fa-solid ' + (kind === 'err' ? 'fa-circle-exclamation' : kind === 'ok' ? 'fa-circle-check' : 'fa-circle-info')
      + ' mr-2 opacity-80"></i>' + esc(msg);
    $('toasts').appendChild(box);
    setTimeout(function () {
      box.classList.add('toast-out');
      setTimeout(function () { box.remove(); }, 240);
    }, kind === 'err' ? 3400 : 2200);
  }

  function seedFor(code, ply) {
    var h = 2166136261;
    for (var i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h ^ Math.imul(ply + 1, 2654435761)) | 0;
  }

  /* ================================================================ 接口 */
  var API = {
    call: function (action, params) {
      return fetch('api.php?action=' + encodeURIComponent(action), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params || {})
      }).then(function (r) {
        return r.json().catch(function () { throw new Error('返回内容无法解析'); });
      }).then(function (j) {
        if (!j.ok) {
          if (j.need_login) openAuth('login');
          if (j.need_install) showInstallBanner(j);
          if (j.room_gone) onRoomGone(j.error);
          throw new Error(j.error || '操作失败');
        }
        return j;
      });
    },
    quiet: function (action, params) {
      return API.call(action, params).catch(function () { return null; });
    }
  };

  /* ================================================================ 状态 */
  var S = {
    me: null,
    view: 'lobby',
    room: null,
    chat: [],
    chatSeq: 0,
    version: -1,
    gameId: 'gomoku',
    pickGame: 'gomoku',
    games: [],
    gst: null,
    sel: null,
    targets: null,
    hover: null,
    hint: null,
    showNum: false,
    heatOn: false,
    heat: null,
    rates: [{ ply: 0, p: 0.5 }],
    evaluating: false,
    evalFor: -1,
    aiBusy: false,
    pending: null,
    rematchBusy: false,
    followed: null,
    roomGone: false,
    gen: 0,
    overlayClosed: false,
    lobbyTimer: null,
    shareUrl: '',
    spectators: [],
    timerHandle: null
  };

  /* ================================================================ 引擎线程 */
  /*
   * 引擎版本号：改了 ai-worker.js 的通信协议就 +1。
   * 主线程会跟 Worker 做一次握手，版本不一致就直接走主线程，
   * 避免「浏览器缓存了旧 Worker」导致 AI 静默失效。
   */
  var ENGINE_VERSION = 4;

  /* ================================================================ 引擎线程 */
  var Engine = (function () {
    var w = null, seq = 0, pending = {}, disabled = false;
    var workerVersion = null, helloResolve = null, hsPromise = null;

    try {
      w = new Worker('assets/ai-worker.js?v=' + ENGINE_VERSION);
      w.onmessage = function (ev) {
        var d = ev.data || {};
        if (d.type === 'hello') {              // 握手：确认 Worker 版本
          workerVersion = d.v;
          if (helloResolve) { helloResolve(); }
          return;
        }
        var p = pending[d.id];
        if (!p) { return; }
        delete pending[d.id];
        clearTimeout(p.timer);
        if (d.ok) { p.resolve(d); return; }
        var err = new Error(d.error || '引擎错误');
        if (d.stack) { err.stack = d.error + '\n' + d.stack; }
        p.reject(err);
      };
      w.onerror = function () { disabled = true; if (helloResolve) { helloResolve(); } };
    } catch (e) {
      disabled = true;
      console.warn('[gomoku] 无法创建 AI Worker，AI 将在主线程计算：', (e && e.message) || e);
    }

    /** 握手：等 Worker 报版本。超时 / 版本不符 → 走主线程 */
    function handshake() {
      if (hsPromise) { return hsPromise; }
      hsPromise = new Promise(function (resolve) {
        if (!w) { resolve(false); return; }
        var done = false;
        var timer = setTimeout(function () {
          if (done) { return; }
          done = true;
          disabled = true;
          console.warn('[gomoku] AI Worker 握手超时，改用主线程计算');
          resolve(false);
        }, 3000);
        helloResolve = function () {
          if (done) { return; }
          done = true;
          clearTimeout(timer);
          if (workerVersion !== ENGINE_VERSION) {
            disabled = true;
            console.warn('[gomoku] AI Worker 版本过旧（' + workerVersion + ' ≠ ' + ENGINE_VERSION
              + '），已改用主线程计算。请强制刷新页面（Ctrl+F5 / Cmd+Shift+R）以启用 Worker。');
            resolve(false);
          } else {
            resolve(true);
          }
        };
        if (workerVersion !== null) { helloResolve(); }
      });
      return hsPromise;
    }

    /**
     * 主线程降级实现 —— 必须和 ai-worker.js 走同一套「按游戏分发」逻辑，
     * 否则 Worker 不可用时（旧浏览器 / 环境限制 / 缓存了旧脚本）AI 会直接失效。
     */
    function inline(type, payload) {
      var g = (window.GmkGames && (window.GmkGames[payload.game] || window.GmkGames.gomoku));
      if (!g) { throw new Error('游戏模块未加载：' + payload.game); }

      if (type === 'move') {
        return { type: 'move', move: g.ai(payload.state, payload.side, payload.level, payload.seed) };
      }
      if (type === 'eval') {
        var r = g.evaluate(payload.state);
        if (r && r.best && g.moveLabel) {
          try {
            var bm = r.bestMove || [r.best.x, r.best.y];
            r.bestLabel = g.moveLabel(bm, (payload.state.moves || []).length, payload.state);
          } catch (e) { /* 记谱失败不影响胜率 */ }
        }
        return { type: 'eval', eval: r };
      }
      // 热图目前只有五子棋有
      var pr = E.pointProbs(gomokuEngineBoard(payload.state.board), payload.side,
                            { depth: 2, time: 700, width: 50 });
      return { type: 'heat', heat: { moves: pr.moves, blackWin: pr.blackWin } };
    }

    /** 五子棋内部局面（-1/0/1）→ 引擎局面（0/1/2） */
    function gomokuEngineBoard(board) {
      var out = new Int8Array(board.length);
      for (var i = 0; i < board.length; i++) {
        out[i] = board[i] < 0 ? 0 : board[i] + 1;
      }
      return out;
    }

    function runInline(type, payload) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try { resolve(inline(type, payload)); } catch (e) { reject(e); }
        }, 16);
      });
    }

    return {
      version: ENGINE_VERSION,
      send: function (type, payload, timeoutMs) {
        return handshake().then(function (ok) {
          if (!ok) { return runInline(type, payload); }
          return new Promise(function (resolve, reject) {
            var id = ++seq;
            var t = setTimeout(function () {
              delete pending[id];
              reject(new Error('引擎超时'));
            }, timeoutMs || 15000);
            pending[id] = { resolve: resolve, reject: reject, timer: t };
            w.postMessage(Object.assign({ id: id, type: type, v: ENGINE_VERSION }, payload));
          }).catch(function (err) {
            // Worker 中途挂掉 → 永久降级到主线程，保证功能不丢
            if (String(err && err.message) !== '引擎超时') {
              disabled = true;
              console.warn('[gomoku] AI Worker 不可用，已降级到主线程：', (err && err.stack) || (err && err.message));
              return runInline(type, payload);
            }
            throw err;
          });
        });
      }
    };
  })();

  /* ================================================================ 棋盘绘制 */
  /* ================================================================
     棋盘渲染层
     所有游戏相关的绘制都委托给 window.GmkGames[gameId]，这里只负责
     画布尺寸、几何计算、事件分发和命中测试。
     ================================================================ */
  var B = {
    cv: null, ctx: null, dpr: 1, size: 0, geo: null,

    init: function () {
      this.cv = $('board');
      this.ctx = this.cv.getContext('2d');
      var self = this;
      this.cv.addEventListener('mousemove', function (e) { self.onMove(e); });
      this.cv.addEventListener('mouseleave', function () { S.hover = null; self.draw(); });
      this.cv.addEventListener('click', function (e) { self.onClick(e); });
      this.cv.addEventListener('touchstart', function (e) {
        var t = e.touches[0];
        S.hover = self.cellAt(t.clientX, t.clientY);
        self.draw();
      }, { passive: true });

      // 尺寸变化统一由 ResizeObserver 驱动，不在每次状态更新时手工测量
      if (window.ResizeObserver) {
        this.ro = new ResizeObserver(function () {
          if (self.resize()) self.draw();
        });
        this.ro.observe($('boardBox'));
      }
      window.addEventListener('resize', function () {
        if (self.resize()) self.draw();
        drawChart();
      });
    },

    /** 当前游戏模块 */
    game: function () {
      return window.GmkGames[S.gameId] || window.GmkGames.gomoku;
    },

    resize: function () {
      var box = $('boardBox');
      if (!box) { return false; }
      var rect = box.getBoundingClientRect();
      var s = Math.max(220, Math.floor(Math.min(rect.width, rect.height)));
      var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      if (s === this.size && dpr === this.dpr && this.cv.width) { return false; }
      this.dpr = dpr;
      this.size = s;
      this.cv.width = Math.floor(s * dpr);
      this.cv.height = Math.floor(s * dpr);
      this.geo = null;
      return true;
    },

    /** 按当前游戏与棋盘尺寸算几何（带缓存） */
    geometry: function () {
      var g = this.game();
      var n = (S.room && S.room.boardSize) || g.defaultSize;
      var cols = g.layout === 'cell' ? 9 : n;
      var rows = g.layout === 'cell' ? 10 : n;
      var key = this.size + ':' + cols + 'x' + rows + ':' + g.layout;
      if (!this.geo || this.geo._key !== key) {
        this.geo = window.GmkGames.geo(this.size, cols, rows, g.layout);
        this.geo._key = key;
      }
      return this.geo;
    },

    toLocal: function (clientX, clientY) {
      var rect = this.cv.getBoundingClientRect();
      if (!rect.width) { return null; }
      return {
        x: (clientX - rect.left) * (this.size / rect.width),
        y: (clientY - rect.top) * (this.size / rect.height)
      };
    },

    cellAt: function (clientX, clientY) {
      var p = this.toLocal(clientX, clientY);
      return p ? window.GmkGames.cellAt(this.geometry(), p.x, p.y) : null;
    },

    canPlay: function () {
      var r = S.room;
      if (!r || r.status !== 1) { return false; }
      if (r.mySide < 0) { return false; }
      if (S.pending) { return false; }
      return r.turn === r.mySide;
    },

    onMove: function (e) {
      var c = this.canPlay() ? this.cellAt(e.clientX, e.clientY) : null;
      var changed = (!!c !== !!S.hover) || (c && S.hover && (c.x !== S.hover.x || c.y !== S.hover.y));
      S.hover = c;
      if (changed) { this.draw(); }
    },

    onClick: function (e) {
      var r = S.room;
      if (!r) { return; }
      if (!this.canPlay()) {
        if (r.mySide < 0) { toast('观战模式：只能看，不能下'); }
        else if (r.status === 1) { toast('还没轮到你'); }
        return;
      }
      var c = this.cellAt(e.clientX, e.clientY);
      if (!c) { return; }
      var g = this.game();

      // 象棋是两步走：先点自己的子，再点落点
      if (g.twoStep) {
        if (S.sel) {
          var mv = [S.sel.x, S.sel.y, c.x, c.y];
          if (g.validate(S.gst, mv, r.mySide).ok) {
            S.sel = null;
            S.targets = null;
            doPlace(mv);
            return;
          }
        }
        if (g.selectable && g.selectable(S.gst, c.x, c.y, r.mySide)) {
          S.sel = c;
          S.targets = g.targets ? g.targets(S.gst, c, r.mySide) : [];
        } else {
          S.sel = null;
          S.targets = null;
        }
        this.draw();
        return;
      }

      var v = g.validate(S.gst, [c.x, c.y], r.turn);
      if (!v.ok) { toast(v.error); return; }
      doPlace([c.x, c.y]);
    },

    draw: function () {
      if (!this.size) { this.resize(); }
      var ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.size, this.size);
      if (!S.gst) { return; }
      var r = S.room;
      this.game().draw(ctx, this.geometry(), S.gst, {
        hover: S.hover,
        showNum: S.showNum,
        hint: S.hint,
        canPlay: this.canPlay(),
        turn: r ? r.turn : 0,
        moves: (r && r.moves) || [],
        sel: S.sel,
        targets: S.targets,
        heat: S.heatOn ? S.heat : null
      });
    }
  };

  /* ================================================================ 胜率曲线 */
  function drawChart() {
    var cv = $('chart');
    if (!cv) return;
    var w = cv.clientWidth || 260, h = cv.clientHeight || 74;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.floor(w * dpr);
    cv.height = Math.floor(h * dpr);
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var pts = S.rates, padT = 6, padB = 6, usable = h - padT - padB;

    ctx.strokeStyle = 'rgba(31,45,90,.10)';
    ctx.lineWidth = 1;
    [0.5, 0.25, 0.75].forEach(function (p) {
      var y = padT + (1 - p) * usable;
      ctx.setLineDash(p === 0.5 ? [] : [3, 4]);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    });
    ctx.setLineDash([]);

    if (pts.length < 2) {
      ctx.fillStyle = 'rgba(31,45,90,.30)';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('落子后开始记录胜率', w / 2, h / 2 + 4);
      return;
    }

    var dx = w / Math.max(1, pts.length - 1);
    function yOf(p) { return padT + (1 - p) * usable; }

    var grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(79,95,232,.26)');
    grad.addColorStop(1, 'rgba(79,95,232,0)');
    ctx.beginPath();
    ctx.moveTo(0, yOf(pts[0].p));
    for (var i = 1; i < pts.length; i++) ctx.lineTo(i * dx, yOf(pts[i].p));
    ctx.lineTo((pts.length - 1) * dx, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, yOf(pts[0].p));
    for (var j = 1; j < pts.length; j++) ctx.lineTo(j * dx, yOf(pts[j].p));
    ctx.strokeStyle = '#4f5fe8';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(79,95,232,.45)';
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.arc((pts.length - 1) * dx, yOf(pts[pts.length - 1].p), 3.4, 0, Math.PI * 2);
    ctx.fillStyle = '#4f5fe8';
    ctx.fill();
  }

  /* ================================================================ 界面渲染 */
  function renderTopbar() {
    var u = S.me;
    $('userAvatar').textContent = u ? (u.name || '?').slice(0, 1) : '?';
    $('userName').textContent = u ? u.name : '未登录';
    $('userSub').textContent = u
      ? (u.isGuest ? '游客身份 · 点击升级' : ('@' + u.username + ' · ' + u.rating + ' 分'))
      : '点击登录 / 注册';

    var mid = $('topbarMid');
    mid.innerHTML = '';
    if (S.view === 'room' && S.room) {
      var cls = S.room.status === 1 ? 'pill pill-play' : S.room.status === 0 ? 'pill pill-wait' : 'pill';
      mid.innerHTML = '<span class="' + cls + '">'
        + (S.room.status === 1 ? '对局中' : S.room.status === 0 ? '等待对手' : '已结束') + '</span>'
        + '<span class="pill">房号 ' + esc(S.room.code) + '</span>'
        + (S.room.mySide < 0 ? '<span class="pill pill-ai"><i class="fa-solid fa-eye"></i>观战中</span>' : '');
    }
  }

  function renderLobby(data) {
    if (data.games) { S.games = data.games; renderGameTabs(); }
    var st = data.stats || {};
    $('stOnline').textContent = st.online || 0;
    $('stPlaying').textContent = st.playing || 0;
    $('stWaiting').textContent = st.waiting || 0;
    $('stToday').textContent = st.todayGames || 0;

    var list = $('roomList');
    list.innerHTML = '';
    if (!data.rooms || !data.rooms.length) {
      list.innerHTML = '<div class="' + EMPTY_BOX + '">暂时没有公开房间，创建一个吧</div>';
    } else {
      data.rooms.forEach(function (r) {
        var item = document.createElement('div');
        item.className = 'room-item';
        var lv = ['简单', '普通', '困难', '大师'][r.aiLevel] || '困难';
        item.innerHTML =
          '<div class="relative h-[34px] w-[34px] shrink-0">'
          + '<i class="absolute left-0 top-0 block h-[22px] w-[22px] rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,.5)]"></i>'
          + '<i class="absolute bottom-0 right-0 block h-[22px] w-[22px] rounded-full border border-line2 bg-white"></i>'
          + '</div>'
          + '<div class="min-w-0">'
          +   '<div class="flex items-center gap-2"><span class="pill">' + esc(r.gameName || '五子棋') + '</span>'
          +   '<span class="truncate text-[13.5px] font-semibold text-ink">' + esc(r.title) + '</span></div>'
          +   '<div class="mt-0.5 flex flex-wrap gap-2 text-[12px] text-ink-muted">'
          +     '<span class="text-ink-soft">' + esc(r.blackName) + ' <i class="fa-solid fa-circle text-[7px] text-ink"></i> vs <i class="fa-solid fa-circle text-[7px] text-line2"></i> ' + esc(r.whiteName) + '</span>'
          +     (r.vsAi ? '<span><i class="fa-solid fa-robot mr-1 text-viol-500"></i>' + lv + '</span>' : '')
          +     (r.status === 1 ? '<span>第 ' + r.moveCount + ' 手</span>' : '')
          +     (r.spectators > 0 ? '<span><i class="fa-solid fa-eye mr-1"></i>' + r.spectators + '</span>' : '')
          +   '</div>'
          + '</div>'
          + '<div class="flex flex-col items-end gap-1.5">'
          +   '<span class="pill ' + (r.status === 1 ? 'pill-play' : 'pill-wait') + '">' + (r.status === 1 ? '对局中' : '等待中') + '</span>'
          +   '<span class="pill font-mono">' + esc(r.code) + '</span>'
          + '</div>';
        item.addEventListener('click', function () { enterRoom(r.code); });
        list.appendChild(item);
      });
    }
    renderMyPanel();
  }

  /** 大厅顶部的游戏切换标签 */
  function renderGameTabs() {
    var box = $('gameTabs');
    if (!box) { return; }
    var games = S.games || [];
    if (!games.length) { box.innerHTML = ''; return; }
    box.innerHTML = games.map(function (g) {
      var on = g.id === S.pickGame;
      return '<button data-game="' + g.id + '" class="flex items-center gap-2 rounded-full border px-4 py-2 text-[13px] transition '
        + (on ? 'border-brand-400 bg-brand-50 font-semibold text-brand-600 shadow-glow'
              : 'border-line bg-white text-ink-muted hover:border-brand-300 hover:text-brand-600') + '">'
        + '<i class="' + g.icon + '"></i>' + esc(g.name)
        + '<small class="text-[11px] opacity-70">' + esc(g.tag) + '</small></button>';
    }).join('');
    box.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        S.pickGame = b.dataset.game;
        renderGameTabs();
        loadLobby();
      };
    });
  }

  function pickGameMeta() {
    for (var i = 0; i < (S.games || []).length; i++) {
      if (S.games[i].id === S.pickGame) { return S.games[i]; }
    }
    return { id: 'gomoku', name: '五子棋', sizes: [15], default: 15 };
  }

  /** 多尺寸游戏（围棋）才显示棋盘大小选择 */
  function sizeSegHtml(g) {
    if (!g.sizes || g.sizes.length < 2) { return ''; }
    return '<div class="mb-3"><label class="field-label">棋盘</label><div class="seg" id="sizeSeg">'
      + g.sizes.map(function (n) {
          return '<button data-v="' + n + '"' + (n === g.default ? ' class="on"' : '') + '>' + n + ' 路</button>';
        }).join('')
      + '</div></div>';
  }

  function renderLeaderboard(list) {
    var box = $('lbList');
    if (!list || !list.length) {
      box.innerHTML = '<div class="px-3 py-5 text-center text-[12.5px] leading-relaxed text-ink-faint">'
        + '还没有上榜的账号<br><span class="text-[11.5px]">排行榜只统计<strong class="font-semibold">正式账号</strong>之间的人人对战，'
        + '游客和人机对局不计入</span></div>';
      return;
    }
    box.innerHTML = list.map(function (u, i) {
      var medal = i === 0 ? 'text-gold-400' : i === 1 ? 'text-ink-soft' : i === 2 ? 'text-[#c98a4b]' : 'text-ink-muted';
      var bg = i < 3 ? 'bg-gold-400/10' : '';
      var wr = u.games > 0 ? (u.winRate * 100).toFixed(0) + '%' : '--';
      return '<div class="grid grid-cols-[26px_1fr_auto] items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 ' + bg + '">'
        + '<span class="text-center text-[12px] font-bold ' + medal + '">' + u.rank + '</span>'
        + '<span class="truncate text-[13px] text-ink">' + esc(u.name)
        + '<small class="ml-1.5 text-[11px] text-ink-muted">' + u.wins + '胜' + u.losses + '负 · 胜率 ' + wr + '</small></span>'
        + '<span class="text-[12.5px] font-bold tabular-nums text-brand-600">' + u.rating + '</span>'
        + '</div>';
    }).join('');
  }

  function renderMyPanel() {
    var box = $('myPanel');
    var u = S.me;
    if (!u) { box.innerHTML = '<div class="' + EMPTY_BOX + '">登录后可查看战绩</div>'; return; }

    var wr = u.games > 0 ? (u.winRate * 100).toFixed(1) : '--';
    var pvp = u.games ? (u.winRate * 100) : 0;
    var pve = u.aiGames ? (u.aiWinRate * 100) : 0;

    box.innerHTML =
      '<div class="grid grid-cols-3 gap-2">'
      + '<div class="rounded-xl bg-surface px-1.5 py-2.5 text-center"><b class="block text-[19px] font-bold tabular-nums">' + u.rating + '</b><span class="text-[11px] text-ink-muted">积分</span></div>'
      + '<div class="rounded-xl bg-surface px-1.5 py-2.5 text-center"><b class="block text-[19px] font-bold tabular-nums text-emerald-600">' + u.wins + '</b><span class="text-[11px] text-ink-muted">胜</span></div>'
      + '<div class="rounded-xl bg-surface px-1.5 py-2.5 text-center"><b class="block text-[19px] font-bold tabular-nums text-rose-500">' + u.losses + '</b><span class="text-[11px] text-ink-muted">负</span></div>'
      + '</div>'
      + '<div class="mt-3"><div class="wr-bar">'
      + '<i style="width:' + pvp.toFixed(1) + '%;background:linear-gradient(90deg,#22c55e,#6ee7a0)"></i>'
      + '<i style="width:' + (100 - pvp).toFixed(1) + '%;background:linear-gradient(90deg,#ff8b8b,#f2555a)"></i>'
      + '</div><div class="mt-1.5 flex justify-between text-[11.5px] text-ink-muted"><span>对战胜率 ' + wr + '%</span><span>' + u.games + ' 局</span></div></div>'
      + '<div class="mt-3"><div class="wr-bar">'
      + '<i style="width:' + pve.toFixed(1) + '%;background:linear-gradient(90deg,#8b5cff,#c0a8ff)"></i>'
      + '<i style="width:' + (100 - pve).toFixed(1) + '%;background:#e4e9f4"></i>'
      + '</div><div class="mt-1.5 flex justify-between text-[11.5px] text-ink-muted"><span>人机胜率 ' + (u.aiGames ? pve.toFixed(1) : '--') + '%</span><span>' + u.aiGames + ' 局</span></div></div>'
      + (u.bestStreak > 1 ? '<div class="mt-2 text-center text-[11.5px] text-ink-muted"><i class="fa-solid fa-fire mr-1 text-gold-400"></i>最高连胜 ' + u.bestStreak + ' 场</div>' : '')
      + '<div class="mt-3.5 flex max-h-[240px] flex-col gap-1.5 overflow-y-auto" id="histBox"></div>';

    API.call('my_games').then(function (r) {
      var hb = $('histBox');
      if (!hb) return;
      if (!r.games.length) { hb.innerHTML = '<div class="py-2.5 text-center text-[13px] text-ink-muted">还没有对局记录</div>'; return; }
      var reasonMap = { resign: '对手认输', timeout: '超时', abandon: '掉线', draw: '和棋', five: '五连' };
      hb.innerHTML = r.games.slice(0, 12).map(function (g) {
        var t = g.result === 'win' ? '胜' : g.result === 'loss' ? '负' : '和';
        return '<div class="flex items-center gap-2.5 rounded-lg bg-surface px-2 py-1.5 text-[12.5px]">'
          + '<span class="hist-res hist-' + g.result + '">' + t + '</span>'
          + '<span class="flex-1 truncate text-ink-soft">' + (g.vsAi ? '<i class="fa-solid fa-robot mr-1 text-viol-500"></i>' : '') + esc(g.opponent)
          + '<small class="ml-1.5 text-ink-muted">(' + (reasonMap[g.reason] || '结束') + ')</small></span>'
          + '<span class="text-[11px] text-ink-muted">' + timeAgo(g.createdAt) + '</span>'
          + '</div>';
      }).join('');
    }).catch(function () {});
  }

  /* ---------------- 房间面板 ---------------- */
  function renderPlayers() {
    var r = S.room, box = $('playerCards');
    if (!r) { box.innerHTML = ''; return; }

    box.innerHTML = [BLACK, WHITE].map(function (side) {
      var p = side === BLACK ? r.black : r.white;
      var isTurn = r.status === 1 && r.turn === side;
      var isWinner = r.status === 2 && r.winner === side;
      var cls = 'player' + (isTurn ? ' player-active' : '') + (isWinner ? ' player-winner' : '');
      var stone = '<span class="block h-6 w-6 shrink-0 rounded-full ' + (side === BLACK ? 'stone-b' : 'stone-w') + '"></span>';
      var sideTxt = side === BLACK ? '黑方 · 先行' : '白方 · 后行';

      if (!p) {
        return '<div class="' + cls + '"><div class="flex items-center gap-2.5">' + stone
          + '<div class="min-w-0 flex-1"><div class="truncate text-sm font-semibold text-ink-muted"><i class="fa-solid fa-user-plus mr-1.5"></i>等待加入…</div>'
          + '<div class="mt-0.5 text-[11.5px] text-ink-muted">' + sideTxt + '</div></div></div></div>';
      }

      var tags = '';
      if (p.isAI) tags += '<span class="rounded-full border border-viol-400/30 bg-viol-400/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-viol-500">AI</span>';
      if (r.mySide === side) tags += '<span class="rounded-full border border-aqua-400/30 bg-aqua-400/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-aqua-400">我</span>';
      if (!p.isAI && !p.online && r.status === 1) tags += '<span class="rounded-full border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-500">离线</span>';
      if (isTurn) tags += '<span class="rounded-full border border-line bg-surface2 px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-soft">思考中</span>';

      var metrics = p.isAI ? '' :
        '<div class="mt-2.5 flex flex-wrap gap-3 text-[11.5px] text-ink-muted">'
        + '<span>对局胜率 <b class="font-semibold text-ink-soft">' + (p.games ? (p.winRate * 100).toFixed(0) + '%' : '--') + '</b></span>'
        + '<span>战绩 <b class="font-semibold text-ink-soft">' + p.wins + '/' + p.losses + '</b></span>'
        + (p.games ? '<span><b class="font-semibold text-ink-soft">' + p.games + '</b> 局</span>' : '')
        + '</div>';

      return '<div class="' + cls + '"><div class="flex items-center gap-2.5">' + stone
        + '<div class="min-w-0 flex-1">'
        + '<div class="flex min-w-0 items-center gap-2"><span class="truncate text-sm font-semibold">' + esc(p.name) + '</span>' + tags + '</div>'
        + '<div class="mt-0.5 flex flex-wrap gap-2 text-[11.5px] text-ink-muted"><span>' + (side === BLACK ? '黑方' : '白方') + '</span>'
        + (p.isAI ? '' : '<span>' + p.rating + ' 分</span>') + '</div>'
        + metrics
        + '</div></div></div>';
    }).join('');
  }

  function renderSpectators() {
    var r = S.room;
    var list = S.spectators || [];
    $('specCount').textContent = list.length;
    $('specList').innerHTML = list.length
      ? list.map(function (s) { return '<span class="spec-chip"><i class="block h-1.5 w-1.5 rounded-full bg-emerald-500"></i>' + esc(s.name) + '</span>'; }).join('')
      : '<div class="w-full py-2 text-center text-[13px] text-ink-muted">暂无观众</div>';
    $('specPanel').style.display = (r && r.allowSpectate) ? '' : 'none';
  }

  function renderMoves() {
    var r = S.room, box = $('moves');
    if (!r) return;
    $('mvCount').textContent = r.moveCount;
    if (!r.moveCount) { box.innerHTML = '<div class="col-span-full py-6 text-center text-[13px] text-ink-muted">还没有落子</div>'; return; }
    var g = B.game();
    box.innerHTML = r.moves.map(function (m, i) {
      var dot = (g.layout === 'cell') ? ''
        : '<i class="block h-2.5 w-2.5 shrink-0 rounded-full ' + (i % 2 === 0 ? 'stone-b' : 'stone-w') + '"></i>';
      var label;
      try { label = g.moveLabel(m, i, S.gst); } catch (e) { label = '?'; }
      return '<div class="mv' + (i === r.moves.length - 1 ? ' mv-last' : '') + '">'
        + dot + '<span>' + (i + 1) + '. ' + label + '</span></div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
  }

  function renderChat() {
    var box = $('chatList');
    var near = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.innerHTML = S.chat.length ? S.chat.map(function (m) {
      if (m.kind === 1) return '<div class="chat-msg chat-msg-sys">' + esc(m.text) + '</div>';
      var mine = S.me && m.userId === S.me.id;
      return '<div class="chat-msg' + (mine ? ' chat-msg-mine' : '') + '">'
        + '<span class="who">' + esc(m.name) + '</span>' + esc(m.text) + '</div>';
    }).join('') : '<div class="' + EMPTY_BOX + '">还没有人说话</div>';
    if (near) box.scrollTop = box.scrollHeight;
  }

  function renderStatus() {
    var r = S.room;
    if (!r) return;
    var pill = $('turnPill'), txt = $('turnText');
    var extra = '';
    if (r.status === 0) {
      txt.textContent = '等待对手加入';
    } else if (r.status === 2) {
      extra = ' over';
      var who = r.winner === BLACK ? '黑方' : r.winner === WHITE ? '白方' : '';
      txt.textContent = r.winner === -1 ? '本局已关闭' : (r.winner === 2 ? '和棋' : (who + '获胜'));
    } else {
      if (r.turn === WHITE) extra = ' is-white';
      var sideName = r.turn === BLACK ? '黑方' : '白方';
      txt.textContent = r.mySide === r.turn ? ('轮到你落子（' + sideName + '）') : (sideName + '思考中');
    }
    pill.className = TURN_PILL + extra;

    $('moveBadge').textContent = '第 ' + r.moveCount + ' 手';
    $('roomCodeText').textContent = r.code;
    $('roomStatusBadge').textContent = B.game().name + ' · ' + (r.status === 1 ? '对局中' : r.status === 0 ? '等待中' : '已结束');
    $('roomStatusBadge').className = 'pill' + (r.status === 1 ? ' pill-play' : r.status === 0 ? ' pill-wait' : '');

    $('roleBadge').innerHTML = r.mySide < 0
      ? '<i class="fa-solid fa-eye"></i>观战'
      : (r.mySide === BLACK ? '<i class="fa-solid fa-circle text-[8px]"></i>我执黑' : '<i class="fa-solid fa-circle text-[8px] text-ink-faint"></i>我执白');

    $('waitingVeil').hidden = r.status !== 0;
    $('btnRestart').hidden = r.status !== 2;

    var canPlay = B.canPlay();
    $('board').classList.toggle('locked', !canPlay);

    $('btnResign').disabled = !(r.status === 1 && r.mySide >= 0);
    $('btnUndo').disabled = !(r.status === 1 && r.mySide >= 0 && r.moveCount > 0);
    $('btnHint').disabled = !(r.status === 1 && r.mySide >= 0);

    // 游戏相关的按钮显隐
    var gm = B.game();
    $('btnPass').hidden = !gm.passable;
    $('btnPass').disabled = !canPlay;
    $('btnHeat').hidden = (S.gameId !== 'gomoku');
    if (S.gameId !== 'gomoku' && S.heatOn) { S.heatOn = false; $('btnHeat').classList.remove('active'); }

    var req = r.undoRequest;
    var hint = $('hintLine');
    if (req) {
      if (req.by === (S.me && S.me.id)) {
        hint.innerHTML = '<span class="text-gold-400"><i class="fa-solid fa-hourglass-half mr-1"></i>已请求悔棋 ' + req.plies + ' 手，等待对方同意…</span>';
      } else {
        hint.innerHTML = '<span class="text-gold-400">' + esc(req.name) + ' 请求悔棋 ' + req.plies + ' 手</span> '
          + '<button class="btn btn-xs btn-primary ml-2" id="undoYes">同意</button>'
          + '<button class="btn btn-xs btn-ghost ml-1.5" id="undoNo">拒绝</button>';
        var y = $('undoYes'), n = $('undoNo');
        if (y) y.onclick = function () { respondUndo(true); };
        if (n) n.onclick = function () { respondUndo(false); };
      }
    } else if (r.status === 1) {
      hint.innerHTML = r.mySide < 0
        ? '<i class="fa-solid fa-eye mr-1.5 text-aqua-400"></i>观战模式 · 你正在围观这局对局'
        : (canPlay ? '<i class="fa-solid fa-hand-pointer mr-1.5 text-brand-400"></i>点击棋盘落子' : '等待对方落子…');
    } else if (r.status === 2) {
      hint.innerHTML = '<i class="fa-solid fa-flag-checkered mr-1.5"></i>本局已结束，房间稍后自动销毁';
    } else {
      hint.innerHTML = '<i class="fa-solid fa-hourglass-half mr-1.5 text-gold-400"></i>等待对手加入房间…';
    }
  }

  function renderTimer() {
    var r = S.room, box = $('turnTimer');
    clearInterval(S.timerHandle);
    if (!r || r.status !== 1 || !r.timeLimit) { box.hidden = true; return; }
    box.hidden = false;
    var span = box.querySelector('span');
    var startLeft = (r.timeLeft !== null && r.timeLeft !== undefined) ? r.timeLeft : r.timeLimit;
    var t0 = Date.now();
    function tick() {
      var left = Math.max(0, startLeft - Math.floor((Date.now() - t0) / 1000));
      span.textContent = left + 's';
      box.classList.toggle('text-rose-500', left <= 10);
      if (left <= 0) clearInterval(S.timerHandle);
    }
    tick();
    S.timerHandle = setInterval(tick, 500);
  }

  function renderEval() {
    var p = S.rates.length ? S.rates[S.rates.length - 1].p : 0.5;
    $('wrB').textContent = pct(p);
    $('wrW').textContent = pct(1 - p);
    $('barB').style.width = (p * 100).toFixed(1) + '%';
    $('barW').style.width = ((1 - p) * 100).toFixed(1) + '%';

    var v = $('verdict'), d = p - 0.5;
    if (Math.abs(d) < 0.06) { v.textContent = '局势均衡'; v.className = 'mt-2.5 text-center text-[13.5px] font-semibold text-ink-soft'; }
    else if (d > 0) {
      v.textContent = d > 0.32 ? '黑方胜势已定' : d > 0.16 ? '黑方优势明显' : '黑方稍占上风';
      v.className = 'mt-2.5 text-center text-[13.5px] font-semibold text-brand-600';
    } else {
      v.textContent = d < -0.32 ? '白方胜势已定' : d < -0.16 ? '白方优势明显' : '白方稍占上风';
      v.className = 'mt-2.5 text-center text-[13.5px] font-semibold text-ink';
    }

    var tags = [];
    var ev = S.evalResult;
    if (ev && ev.forced) {
      var map = {
        'five-next': '下一手即可成五', 'double-four': '双四必杀', 'vcf-win': '连续冲四必胜 VCF',
        'vct-win': '威胁必胜 VCT', 'lost-to-vcf': '对手有冲四杀', 'search-win': '搜索判定必胜',
        'search-loss': '搜索判定必败', 'black-five': '黑方已成五', 'white-five': '白方已成五'
      };
      if (map[ev.forced]) tags.push('<span class="rounded-full border border-gold-400/40 bg-gold-400/15 px-2 py-0.5 text-[11px] text-gold-400"><i class="fa-solid fa-triangle-exclamation mr-1"></i>' + map[ev.forced] + '</span>');
    }
    var gi = (S.room && S.room.gameInfo) || {};
    if (S.gameId === 'go' && gi.cap) {
      tags.push('<span class="rounded-full border border-line bg-surface2 px-2 py-0.5 text-[11px] text-ink-soft">提子 黑 ' + gi.cap[0] + ' · 白 ' + gi.cap[1] + '</span>');
      if (gi.passes) { tags.push('<span class="rounded-full border border-gold-400/40 bg-gold-400/15 px-2 py-0.5 text-[11px] text-gold-400">已弃手 ' + gi.passes + '</span>'); }
    }
    if (S.gameId === 'chess' && gi.check) {
      tags.push('<span class="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-500">将军！</span>');
    }
    if (S.room && S.room.status === 1) tags.push('<span class="rounded-full border border-aqua-400/30 bg-aqua-400/10 px-2 py-0.5 text-[11px] text-aqua-400">第 ' + S.room.moveCount + ' 手</span>');
    if (S.evaluating) tags.push('<span class="rounded-full border border-line bg-surface2 px-2 py-0.5 text-[11px] text-ink-soft"><i class="fa-solid fa-spinner fa-spin mr-1"></i>分析中</span>');
    $('wrTags').innerHTML = tags.join('');

    var bestBox = $('wrBest');
    var bestTxt = '';
    if (ev && ev.bestLabel) { bestTxt = ev.bestLabel; }
    else if (ev && ev.best) {
      var bg = B.game();
      bestTxt = (bg.id === 'gomoku' || bg.id === 'go') ? coord(ev.best.x, ev.best.y) : '';
    }
    if (bestTxt && S.room && S.room.status === 1) {
      bestBox.hidden = false;
      bestBox.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles mr-1.5 text-brand-600"></i>AI 推荐：<b class="text-brand-600">'
        + esc(bestTxt) + '</b>';
    } else {
      bestBox.hidden = true;
    }
    drawChart();
  }

  /* ================================================================ 房间同步 */
  function rebuildBoard() {
    var r = S.room;
    var g = B.game();
    S.gst = g.build(r.boardSize, r.moves);
    if (r.winCells) { S.gst.winCells = r.winCells; }

    // 本地已经落子但服务器还没确认的那一手，先留在画面上，别让它闪一下不见
    if (S.pending) {
      var fresh = g.build(r.boardSize, r.moves);
      if (g.validate(fresh, S.pending.mv, S.pending.side).ok) {
        S.gst = g.apply(fresh, S.pending.mv, S.pending.side);
      } else {
        S.pending = null;   // 服务器已经确认了
      }
    }
  }

  function applyRoom(room, chat) {
    var prev = S.room;

    // 对手已经开了新的一局 → 直接跟过去
    if (room.rematchCode && S.followed !== room.rematchCode) {
      S.followed = room.rematchCode;
      S.room = room;
      toast('对手开了新的一局，正在进入…', 'ok');
      setTimeout(function () { enterRoom(room.rematchCode); }, 600);
      return;
    }

    var isNewGame = !prev || room.moveCount < prev.moveCount || (prev.status === 2 && room.status === 1);
    if (isNewGame) {
      S.rates = [{ ply: 0, p: 0.5 }];
      S.evalResult = null;
      S.evalFor = -1;
      S.hint = null;
      S.heat = null;
      S.overlayClosed = false;
      $('boardOverlay').hidden = true;
    }

    var gameChanged = S.gameId !== (room.game || 'gomoku');
    S.gameId = room.game || 'gomoku';
    S.room = room;
    S.version = room.version;
    if (gameChanged) { S.sel = null; S.targets = null; S.heat = null; S.heatOn = false; }
    rebuildBoard();

    if (chat && chat.length) {
      S.chat = S.chat.concat(chat);
      if (S.chat.length > 200) S.chat = S.chat.slice(-200);
    }

    renderTopbar();
    renderPlayers();
    renderMoves();
    renderStatus();
    renderTimer();
    renderSpectators();
    renderChat();
    B.draw();          // 尺寸交给 ResizeObserver，这里只重绘

    if (S.evalFor !== room.moveCount) runEval();
    else renderEval();

    if (room.status === 2 && !S.overlayClosed) showOverlay();
    maybeDriveAI();
  }

  /* ================================================================ 胜率评估 */
  function runEval() {
    var r = S.room;
    if (!r) return;
    var ply = r.moveCount;
    S.evalFor = ply;

    if (r.status === 2) {
      pushRate(ply, r.winner === BLACK ? 1 : r.winner === WHITE ? 0 : 0.5);
      S.evalResult = null;
      renderEval();
      return;
    }
    if (ply === 0) {
      pushRate(0, 0.5);
      S.evalResult = null;
      renderEval();
      return;
    }

    S.evaluating = true;
    renderEval();
    engCall('eval', r.turn, { opts: {} }, 12000).then(function (res) {
      if (!S.room || S.evalFor !== ply) return;
      S.evaluating = false;
      S.evalResult = res.eval;
      pushRate(ply, res.eval.blackWin);
      renderEval();
    }).catch(function () {
      S.evaluating = false;
      renderEval();
    });
  }

  function pushRate(ply, p) {
    var last = S.rates[S.rates.length - 1];
    if (last && last.ply === ply) last.p = p;
    else S.rates.push({ ply: ply, p: p });
    if (S.rates.length > 240) S.rates.shift();
  }

  /* ================================================================ 落子 */
  function doPlace(mv) {
    var r = S.room;
    if (!r) return;
    S.hint = null;
    S.sel = null;
    S.targets = null;

    // 乐观落子：立刻画上去，不等服务器往返，手感直接变成 0 延迟
    var side = r.turn;
    S.pending = { mv: mv, side: side };
    S.gst = B.game().apply(S.gst, mv, side);
    B.draw();

    API.call('place', { code: r.code, move: mv }).then(function (res) {
      S.pending = null;
      if (res.room) applyRoom(res.room);
    }).catch(function (e) {
      S.pending = null;
      toast(e.message, 'err');
      refreshState();
    });
  }

  function maybeDriveAI() {
    var r = S.room;
    if (!r || r.status !== 1 || r.aiSide < 0) return;
    if (r.turn !== r.aiSide) return;
    if (S.aiBusy || S.pending) return;
    if (r.mySide < 0) {
      var humanSide = r.aiSide === BLACK ? WHITE : BLACK;
      var human = humanSide === BLACK ? r.black : r.white;
      if (human && human.online) return; // 观战者只在人类掉线时代打
    }

    S.aiBusy = true;
    var ply = r.moveCount;
    engCall('move', r.aiSide, { level: r.aiLevel, seed: seedFor(r.code, ply) }, 25000)
      .then(function (res) {
        if (!S.room || S.room.moveCount !== ply || S.room.status !== 1 || !res.move) { S.aiBusy = false; return; }
        return API.call('place', { code: S.room.code, move: res.move, ai: 1 })
          .then(function (r2) { S.aiBusy = false; if (r2.room) applyRoom(r2.room); })
          .catch(function () { S.aiBusy = false; });
      })
      .catch(function () { S.aiBusy = false; });
  }

  /* ================================================================ 轮询 */
  function connState(cls, ms) {
    var d = $('connDot');
    d.className = 'conn' + (cls ? ' ' + cls : '');
    d.title = cls === 'off' ? '连接中断，正在重试' : cls === 'wait' ? '同步中' : '连接正常';
    var label = $('connMs');
    if (label) {
      if (typeof ms === 'number' && ms >= 0) {
        label.textContent = Math.round(ms) + ' ms';
        label.className = 'hidden text-[11px] tabular-nums sm:inline '
          + (ms > 800 ? 'text-rose-500' : ms > 300 ? 'text-amber-500' : 'text-emerald-600');
      } else {
        label.textContent = '';
        label.className = 'hidden';
      }
    }
  }

  /**
   * 长轮询。服务器会在 version 变化时立刻返回，所以延迟 ≈ 服务端轮询间隔 + 网络往返。
   * 服务端间隔由 config.php 的 poll_interval_ms 控制（默认 120ms）。
   */
  function startPoll() {
    var gen = S.gen;
    connState('wait');
    (function loop() {
      if (gen !== S.gen || !S.room) return;
      var t0 = performance.now();
      API.call('poll', { code: S.room.code, v: S.version, chat: S.chatSeq, timeout: 20 })
        .then(function (res) {
          if (gen !== S.gen) return;
          connState('', performance.now() - t0);
          if (res.chatSeq !== undefined) S.chatSeq = res.chatSeq;
          if (res.spectators) S.spectators = res.spectators;
          if (res.room) applyRoom(res.room, res.chat);
          else { renderSpectators(); renderChat(); }
          loop();
        })
        .catch(function () {
          if (gen !== S.gen) return;
          connState('off', null);
          setTimeout(loop, 700);   // 断了快点重连，别让对手等
        });
    })();
  }

  function refreshState() {
    if (!S.room) return Promise.resolve();
    return API.call('state', { code: S.room.code, chat: 0 }).then(function (res) {
      S.chat = [];
      S.chatSeq = res.chatSeq || 0;
      S.spectators = res.spectators || [];
      if (res.shareUrl) S.shareUrl = res.shareUrl;
      applyRoom(res.room, res.chat);
    }).catch(function (e) { toast(e.message, 'err'); });
  }

  /* ================================================================ 结束遮罩 */
  function showOverlay() {
    var r = S.room;
    var t = $('ovTitle'), n = $('ovNote');
    var base = 'text-2xl font-bold tracking-wider';
    var reasonMap = {
      five: '连成五子', resign: '对手认输', timeout: '超时判负',
      abandon: '对手离开/掉线', draw: '棋盘已满', idle: '长时间没有落子，房间已自动关闭'
    };
    if (r.winner === -1) { t.textContent = '本局已关闭'; t.className = base + ' text-ink-muted'; }
    else if (r.winner === 2) { t.textContent = '和棋'; t.className = base + ' text-gold-400'; }
    else if (r.mySide < 0) {
      t.textContent = (r.winner === BLACK ? '黑方' : '白方') + '获胜';
      t.className = base + ' text-aqua-400';
    } else if (r.winner === r.mySide) { t.textContent = '你赢了！'; t.className = base + ' text-aqua-400'; }
    else { t.textContent = '你输了'; t.className = base + ' text-rose-500'; }
    n.textContent = reasonMap[r.winReason] || '本局结束';
    $('boardOverlay').hidden = false;
    $('ovAgain').style.display = r.mySide >= 0 ? '' : 'none';
  }

  /* ================================================================ 房间销毁 */
  function onRoomGone(msg) {
    if (S.roomGone) return;
    S.roomGone = true;
    S.gen++;                       // 停掉轮询
    if (S.room) S.room.status = 2;
    toast(msg || '房间已销毁', 'err');
    setTimeout(function () { goLobby(); }, 1400);
  }

  /* ================================================================ 进入 / 离开房间 */
  function enterRoom(code, opts) {
    opts = opts || {};
    S.gen++;
    S.chat = [];
    S.chatSeq = 0;
    S.version = -1;
    S.spectators = [];
    S.room = null;
    S.pending = null;
    S.overlayClosed = false;
    S.roomGone = false;
    S.followed = null;
    $('boardOverlay').hidden = true;

    // 用 replaceState 改地址栏：既保留可分享的链接，又不会触发 hashchange 导致重复进房
    try { history.replaceState(null, '', '#/room/' + code); } catch (e) { location.hash = '#/room/' + code; }

    API.call('join', { code: code }).then(function (res) {
      S.view = 'room';
      $('viewLobby').hidden = true;
      $('viewRoom').hidden = false;
      stopLobbyLoop();
      S.shareUrl = res.url || (location.origin + location.pathname + '#/room/' + code);
      S.chat = res.chat || [];
      S.chatSeq = res.chatSeq || 0;
      S.spectators = res.spectators || [];
      applyRoom(res.room, res.chat);
      B.resize();
      B.draw();
      startPoll();
      if (res.joined === 'spectator') toast('已进入观战模式');
    }).catch(function (e) {
      console.error('[gomoku] 进入房间失败', e);
      toast(e.message, 'err');
      goLobby();
    });
  }

  function goLobby() {
    S.gen++;
    S.view = 'lobby';
    S.room = null;
    clearInterval(S.timerHandle);
    $('viewRoom').hidden = true;
    $('viewLobby').hidden = false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
    renderTopbar();
    startLobbyLoop();
  }

  function leaveRoom() {
    var r = S.room;

    // 对局进行中离开 = 判负，必须先确认
    if (r && r.status === 1 && r.mySide >= 0) {
      confirmDialog('确认离开对局？', '对局进行中离开会直接判你负，本局房间随即关闭。', '离开并判负', function () {
        var code = r.code;
        S.gen++;
        API.quiet('leave', { code: code });
        goLobby();
        toast('已离开，本局判负', 'err');
      });
      return;
    }

    if (r) API.quiet('leave', { code: r.code });
    goLobby();
    toast('已离开房间');
  }

  /* ================================================================ 大厅 */
  function loadLobby() {
    API.call('lobby', { game: S.pickGame }).then(function (res) {
      renderLobby(res);
      renderTopbar();
    }).catch(function (e) {
      $('roomList').innerHTML = '<div class="' + EMPTY_BOX + '">' + esc(e.message || '加载失败') + '</div>';
    });
    API.call('leaderboard').then(function (res) { renderLeaderboard(res.list); }).catch(function () {});
  }

  function startLobbyLoop() {
    stopLobbyLoop();
    loadLobby();
    S.lobbyTimer = setInterval(loadLobby, 5000);
  }
  function stopLobbyLoop() {
    if (S.lobbyTimer) { clearInterval(S.lobbyTimer); S.lobbyTimer = null; }
  }

  /* ================================================================ 弹窗 */
  function openModal(html, onMount) {
    $('modalBody').innerHTML = html;
    $('modalMask').hidden = false;
    if (onMount) onMount($('modalBody'));
  }
  function closeModal() { $('modalMask').hidden = true; $('modalBody').innerHTML = ''; }

  /**
   * 数据库没准备好时，直接把原因和入口摆出来 —— 别让用户对着转圈猜。
   */
  function showInstallBanner(info) {
    if (showInstallBanner.shown) return;
    showInstallBanner.shown = true;
    var dbLine = info.db
      ? '<div class="mb-3 rounded-[10px] border border-line bg-surface px-3 py-2 text-[12.5px] text-ink-muted">'
        + '当前连接的数据库：<code class="font-mono text-ink-soft">' + esc(info.db) + '</code>'
        + (typeof info.tables !== 'undefined' ? '<br>已存在的表：' + (info.tables && info.tables.length ? esc(info.tables.join('、')) : '（无）') : '')
        + '</div>'
      : '';
    openModal(
      '<h3 class="text-lg font-semibold"><i class="fa-solid fa-triangle-exclamation mr-2 text-amber-500"></i>数据库还没准备好</h3>'
      + '<div class="mb-3 mt-1.5 text-[13px] leading-relaxed text-ink-soft">' + esc(info.error || '数据库尚未初始化') + '</div>'
      + dbLine
      + '<div class="mt-4 flex gap-2.5">'
      + '<a class="btn btn-primary flex-1" href="' + esc(info.installUrl || 'install.php') + '">去安装向导</a>'
      + '<a class="btn flex-1" href="check.php">环境自检</a>'
      + '</div>'
    );
  }

  function openAuth(tab) {
    tab = tab || 'login';
    openModal(
      '<h3 class="text-lg font-semibold"><i class="fa-solid fa-user-astronaut mr-2 text-brand-400"></i>加入棋局</h3>'
      + '<div class="mb-4 mt-1.5 text-[13px] text-ink-muted">登录后战绩与积分会被保存，游客也能直接开打</div>'
      + '<div class="tabs"><button data-tab="login">登录</button><button data-tab="register">注册</button></div>'
      + '<div class="mb-3"><label class="field-label">用户名</label><input id="auUser" class="input" maxlength="20" autocomplete="username" placeholder="3~20 位字母 / 数字 / 下划线"></div>'
      + '<div class="mb-3"><label class="field-label">密码</label><input id="auPass" class="input" type="password" autocomplete="current-password" placeholder="至少 6 位"></div>'
      + '<div class="mb-3" id="nickField" hidden><label class="field-label">昵称</label><input id="auNick" class="input" maxlength="16" placeholder="别人看到的名字"></div>'
      + '<div class="min-h-[18px] text-[12.5px] text-rose-500" id="auErr"></div>'
      + '<div class="mt-4 flex gap-2.5"><button class="btn btn-primary flex-1" id="auGo">登录</button></div>'
      + '<div class="my-4 flex items-center gap-2.5 text-[11.5px] text-ink-muted before:h-px before:flex-1 before:bg-line2 after:h-px after:flex-1 after:bg-line2">或者</div>'
      + '<button class="btn btn-block" id="auGuest"><i class="fa-solid fa-gamepad"></i>以游客身份继续</button>',
      function (root) {
        var mode = tab;
        function paint() {
          root.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === mode); });
          $('nickField').hidden = mode !== 'register';
          $('auGo').textContent = mode === 'register' ? '注册并开始' : '登录';
          $('auErr').textContent = '';
        }
        root.querySelectorAll('.tabs button').forEach(function (b) {
          b.onclick = function () { mode = b.dataset.tab; paint(); };
        });
        paint();
        $('auGo').onclick = function () {
          var username = $('auUser').value.trim();
          var password = $('auPass').value;
          var nickname = $('auNick').value.trim();
          $('auErr').textContent = '';
          $('auGo').disabled = true;
          API.call(mode === 'register' ? 'register' : 'login', { username: username, password: password, nickname: nickname })
            .then(function (r) {
              S.me = r.user;
              closeModal();
              toast('欢迎，' + r.user.name, 'ok');
              renderTopbar();
              loadLobby();
              if (S.room) refreshState();
            })
            .catch(function (e) { var box = $('auErr'); if (box) box.textContent = e.message; })
            .then(function () { var g = $('auGo'); if (g) g.disabled = false; });
        };
        $('auPass').onkeydown = function (e) { if (e.key === 'Enter') $('auGo').click(); };
        $('auGuest').onclick = function () {
          API.call('guest').then(function (r) {
            S.me = r.user;
            closeModal();
            toast('已以游客身份进入', 'ok');
            renderTopbar();
            loadLobby();
          }).catch(function (e) { toast(e.message, 'err'); });
        };
      }
    );
  }

  function openJoinDialog() {
    openModal(
      '<h3 class="text-lg font-semibold"><i class="fa-solid fa-hashtag mr-2 text-gold-400"></i>输入房号</h3>'
      + '<div class="mb-4 mt-1.5 text-[13px] text-ink-muted">输入 6 位房号，或直接粘贴好友发来的邀请链接</div>'
      + '<div class="mb-3"><input id="jnCode" class="input input-code" maxlength="6" placeholder="ABC123" autocomplete="off"></div>'
      + '<div class="min-h-[18px] text-[12.5px] text-rose-500" id="jnErr"></div>'
      + '<div class="mt-4 flex gap-2.5"><button class="btn btn-primary flex-1" id="jnGo">进入房间</button></div>',
      function () {
        var inp = $('jnCode');
        inp.focus();
        inp.oninput = function () {
          var v = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
          var m = v.match(/ROOM([A-Z0-9]{6})/);
          if (m) v = m[1];
          inp.value = v.slice(0, 6);
        };
        function go() {
          var c = $('jnCode').value.trim();
          if (c.length < 6) { $('jnErr').textContent = '房号是 6 位字符'; return; }
          closeModal();
          enterRoom(c);
        }
        $('jnGo').onclick = go;
        inp.onkeydown = function (e) { if (e.key === 'Enter') go(); };
      }
    );
  }

  function openCreateDialog() {
    openModal(
      '<h3 class="text-lg font-semibold"><i class="fa-solid fa-link mr-2 text-brand-400"></i>创建' + esc(pickGameMeta().name) + '房间</h3>'
      + '<div class="mb-4 mt-1.5 text-[13px] text-ink-muted">生成邀请链接，好友点开即可对战</div>'
      + '<div class="mb-3"><label class="field-label">房间名（可选）</label><input id="crTitle" class="input" maxlength="24" placeholder="例如：来一局快的"></div>'
      + sizeSegHtml(pickGameMeta())
      + '<div class="mb-3"><label class="field-label">我要执</label><div class="seg" id="crSide"><button data-v="0" class="on"><i class="fa-solid fa-circle mr-1.5 text-[9px]"></i>黑（先手）</button><button data-v="1"><i class="fa-solid fa-circle mr-1.5 text-[9px] text-ink-faint"></i>白（后手）</button></div></div>'
      + '<div class="mb-3"><label class="field-label">每步限时</label><div class="seg" id="crTime"><button data-v="0" class="on">不限时</button><button data-v="30">30 秒</button><button data-v="60">60 秒</button></div></div>'
      + '<div class="flex items-center justify-between gap-3 py-2.5"><div class="text-[13px]">公开到大厅<small class="block text-[11.5px] text-ink-muted">其他人也能看到并加入</small></div><div class="switch on" id="crPublic"></div></div>'
      + '<div class="flex items-center justify-between gap-3 py-2.5"><div class="text-[13px]">允许观战<small class="block text-[11.5px] text-ink-muted">观众可以看到棋局与胜率</small></div><div class="switch on" id="crSpec"></div></div>'
      + '<div class="min-h-[18px] text-[12.5px] text-rose-500" id="crErr"></div>'
      + '<div class="mt-4 flex gap-2.5"><button class="btn btn-primary flex-1" id="crGo">创建并进入</button></div>',
      function (root) {
        segBind(root, 'crSide');
        segBind(root, 'crTime');
        segBind(root, 'sizeSeg');
        switchBind($('crPublic'));
        switchBind($('crSpec'));
        $('crGo').onclick = function () {
          $('crGo').disabled = true;
          API.call('create', {
            mode: 'open',
            game: S.pickGame,
            boardSize: +(segValue(root, 'sizeSeg') || pickGameMeta().default),
            mySide: +segValue(root, 'crSide'),
            timeLimit: +segValue(root, 'crTime'),
            isPublic: $('crPublic').classList.contains('on'),
            allowSpectate: $('crSpec').classList.contains('on'),
            title: $('crTitle').value.trim()
          }).then(function (res) { closeModal(); enterRoom(res.room.code); })
            .catch(function (e) { $('crErr').textContent = e.message; $('crGo').disabled = false; });
        };
      }
    );
  }

  function openAiDialog() {
    openModal(
      '<h3 class="text-lg font-semibold"><i class="fa-solid fa-robot mr-2 text-viol-500"></i>人机对战 · ' + esc(pickGameMeta().name) + '</h3>'
      + '<div class="mb-4 mt-1.5 text-[13px] text-ink-muted">选择一个难度，随时可以认输或重开</div>'
      + sizeSegHtml(pickGameMeta())
      + '<div class="mb-3"><label class="field-label">难度</label><div class="seg" id="aiLv">'
      + '<button data-v="0">简单</button><button data-v="1">普通</button><button data-v="2" class="on">困难</button><button data-v="3">大师</button></div></div>'
      + '<div class="mb-3"><label class="field-label">我执</label><div class="seg" id="aiSide"><button data-v="0" class="on"><i class="fa-solid fa-circle mr-1.5 text-[9px]"></i>黑（先手）</button><button data-v="1"><i class="fa-solid fa-circle mr-1.5 text-[9px] text-ink-faint"></i>白（后手）</button></div></div>'
      + '<div class="flex items-center justify-between gap-3 py-2.5"><div class="text-[13px]">公开到大厅<small class="block text-[11.5px] text-ink-muted">别人可以进来观战</small></div><div class="switch on" id="aiPublic"></div></div>'
      + '<div class="min-h-[18px] text-[12.5px] text-rose-500" id="aiErr"></div>'
      + '<div class="mt-4 flex gap-2.5"><button class="btn btn-primary flex-1" id="aiGo">开始对局</button></div>',
      function (root) {
        segBind(root, 'aiLv');
        segBind(root, 'aiSide');
        segBind(root, 'sizeSeg');
        switchBind($('aiPublic'));
        $('aiGo').onclick = function () {
          $('aiGo').disabled = true;
          var mySide = +segValue(root, 'aiSide');
          API.call('create', {
            mode: 'ai',
            game: S.pickGame,
            boardSize: +(segValue(root, 'sizeSeg') || pickGameMeta().default),
            aiLevel: +segValue(root, 'aiLv'),
            mySide: mySide,
            aiSide: mySide === 0 ? 1 : 0,
            isPublic: $('aiPublic').classList.contains('on')
          }).then(function (res) { closeModal(); enterRoom(res.room.code); })
            .catch(function (e) { $('aiErr').textContent = e.message; $('aiGo').disabled = false; });
        };
      }
    );
  }

  function confirmDialog(title, text, okText, onOk) {
    openModal(
      '<h3 class="text-lg font-semibold">' + esc(title) + '</h3>'
      + '<div class="mb-4 mt-1.5 text-[13px] text-ink-muted">' + esc(text) + '</div>'
      + '<div class="mt-4 flex gap-2.5"><button class="btn btn-ghost flex-1" id="cfNo">取消</button>'
      + '<button class="btn btn-danger flex-1" id="cfYes">' + esc(okText) + '</button></div>',
      function () {
        $('cfNo').onclick = closeModal;
        $('cfYes').onclick = function () { closeModal(); onOk(); };
      }
    );
  }

  function segBind(root, id) {
    var box = root.querySelector('#' + id);
    if (!box) return;
    box.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        box.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      };
    });
  }
  function segValue(root, id) {
    var box = root.querySelector('#' + id);
    if (!box) return 0;
    var on = box.querySelector('button.on');
    return on ? on.dataset.v : 0;
  }
  function switchBind(node) { if (node) node.onclick = function () { node.classList.toggle('on'); }; }

  /* ================================================================ 操作 */
  function respondUndo(accept) {
    API.call('undo_respond', { code: S.room.code, accept: accept })
      .then(function (res) { applyRoom(res.room); })
      .catch(function (e) { toast(e.message, 'err'); });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制到剪贴板', 'ok'); })
        .catch(function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制到剪贴板', 'ok'); }
    catch (e) { toast('复制失败，请手动复制：' + text, 'err'); }
    ta.remove();
  }

  function shareLink() {
    copyText(S.shareUrl || (location.origin + location.pathname + '#/room/' + (S.room && S.room.code)));
  }

  /* ================================================================ 事件绑定 */
  function bindEvents() {
    $('brandHome').onclick = function (e) { e.preventDefault(); if (S.view === 'room') leaveRoom(); };

    $('userChip').onclick = function () {
      if (!S.me) { openAuth('login'); return; }
      openModal(
        '<h3 class="text-lg font-semibold">' + esc(S.me.name) + '</h3>'
        + '<div class="mb-4 mt-1.5 text-[13px] text-ink-muted">' + (S.me.isGuest ? '游客身份 · 换设备可能丢失战绩' : '@' + esc(S.me.username)) + '</div>'
        + '<div class="mb-3"><label class="field-label">修改昵称</label><input id="pfNick" class="input" maxlength="16" value="' + esc(S.me.name) + '"></div>'
        + '<div class="min-h-[18px] text-[12.5px] text-rose-500" id="pfErr"></div>'
        + '<div class="mt-4 flex gap-2.5"><button class="btn btn-primary flex-1" id="pfSave">保存昵称</button></div>'
        + '<div class="my-4 flex items-center gap-2.5 text-[11.5px] text-ink-muted before:h-px before:flex-1 before:bg-line2 after:h-px after:flex-1 after:bg-line2">账号</div>'
        + (S.me.isGuest
          ? '<button class="btn btn-block" id="pfUp"><i class="fa-solid fa-arrow-up-right-dots"></i>注册 / 登录以保存战绩</button>'
          : '<button class="btn btn-block btn-danger" id="pfOut"><i class="fa-solid fa-right-from-bracket"></i>退出登录</button>'),
        function () {
          $('pfSave').onclick = function () {
            API.call('update_profile', { nickname: $('pfNick').value.trim() }).then(function (r) {
              S.me = r.user; renderTopbar(); renderMyPanel(); closeModal(); toast('昵称已更新', 'ok');
            }).catch(function (e) { $('pfErr').textContent = e.message; });
          };
          if ($('pfUp')) $('pfUp').onclick = function () { closeModal(); openAuth('register'); };
          if ($('pfOut')) $('pfOut').onclick = function () {
            API.call('logout').then(function () {
              S.me = null; closeModal(); renderTopbar(); renderMyPanel(); loadLobby();
              API.call('guest').then(function (r) { S.me = r.user; renderTopbar(); loadLobby(); });
            });
          };
        }
      );
    };

    document.querySelectorAll('.action-card').forEach(function (card) {
      card.onclick = function () {
        var act = card.dataset.act;
        if (act === 'quick') quickMatch();
        else if (act === 'ai') openAiDialog();
        else if (act === 'create') openCreateDialog();
        else if (act === 'join') openJoinDialog();
      };
    });

    $('btnRefreshLb').onclick = function () {
      API.call('leaderboard').then(function (r) { renderLeaderboard(r.list); toast('已刷新'); }).catch(function () {});
    };

    $('modalClose').onclick = closeModal;
    $('modalMask').onclick = function (e) { if (e.target === $('modalMask')) closeModal(); };
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });

    $('btnCopyCode').onclick = function () { copyText(S.room ? S.room.code : ''); };
    $('btnCopyLink').onclick = shareLink;
    $('btnCopyLink2').onclick = shareLink;
    $('btnLeave').onclick = leaveRoom;

    $('btnResign').onclick = function () {
      confirmDialog('确认认输？', '本局将立即判你负，战绩会被记录。', '认输', function () {
        API.call('resign', { code: S.room.code })
          .then(function (res) { applyRoom(res.room); })
          .catch(function (e) { toast(e.message, 'err'); });
      });
    };

    $('btnUndo').onclick = function () {
      var r = S.room;
      if (!r) return;
      var plies = Math.min(r.turn === r.mySide ? 2 : 1, r.moveCount);
      if (plies < 1) { toast('没有可以悔的棋了'); return; }
      API.call('undo_request', { code: r.code, plies: plies })
        .then(function (res) { applyRoom(res.room); if (r.aiSide >= 0) toast('已悔棋', 'ok'); })
        .catch(function (e) { toast(e.message, 'err'); });
    };

    $('btnHint').onclick = function () {
      var r = S.room;
      if (!r || r.mySide < 0) return;
      var g = B.game();
      toast('引擎思考中…');
      engCall('move', r.mySide, { level: 2 }, 12000).then(function (res) {
        var mv = res.move;
        if (!mv || mv[0] === -1) { toast('没有找到好点'); return; }
        S.hint = g.hintOf ? g.hintOf(mv) : { x: mv[0], y: mv[1] };
        B.draw();
        toast('推荐：' + g.moveLabel(mv, r.moveCount, S.gst), 'ok');
      }).catch(function (e) { toast('提示失败：' + e.message, 'err'); });
    };

    // 围棋：弃一手
    $('btnPass').onclick = function () {
      var r = S.room;
      if (!r || r.status !== 1 || r.mySide !== r.turn) return;
      confirmDialog('确认弃一手？', '连续两次弃手就会数子终局。', '弃一手', function () {
        doPlace([-1, -1]);
      });
    };

    $('btnNum').onclick = function () {
      S.showNum = !S.showNum;
      this.classList.toggle('active', S.showNum);
      B.draw();
    };

    $('btnHeat').onclick = function () {
      var r = S.room;
      if (S.gameId !== 'gomoku') { toast('热图目前只支持五子棋'); return; }
      if (!r || !r.moveCount) { toast('落子后才有热图'); return; }
      S.heatOn = !S.heatOn;
      this.classList.toggle('active', S.heatOn);
      if (S.heatOn && !S.heat) {
        toast('正在计算热图…');
        engCall('heat', r.turn, {}, 20000).then(function (res) {
          S.heat = res.heat;
          B.draw();
        }).catch(function () {
          toast('热图计算失败', 'err');
          S.heatOn = false;
          $('btnHeat').classList.remove('active');
        });
      }
      B.draw();
    };

    $('btnRestart').onclick = rematch;
    $('ovAgain').onclick = rematch;
    $('ovClose').onclick = function () { S.overlayClosed = true; $('boardOverlay').hidden = true; };

    $('btnSend').onclick = sendChat;
    $('chatInput').onkeydown = function (e) { if (e.key === 'Enter') sendChat(); };
  }

  /**
   * 「再来一局」= 开一间全新的房间（旧房间不复活）。
   * 玩家对局会把对手一起带过去并换色；对手通过旧房间的 rematchCode 自动跟过来。
   */
  function rematch() {
    var r = S.room;
    if (!r || S.rematchBusy) return;
    S.rematchBusy = true;
    toast('正在开新的一局…');
    API.call('rematch', { code: r.code }).then(function (res) {
      S.rematchBusy = false;
      if (!res.code) { toast('开房失败，请重试', 'err'); return; }
      S.overlayClosed = true;
      $('boardOverlay').hidden = true;
      enterRoom(res.code);
    }).catch(function (e) {
      S.rematchBusy = false;
      toast(e.message, 'err');
    });
  }

  function sendChat() {
    var inp = $('chatInput');
    var text = inp.value.trim();
    if (!text || !S.room) return;
    inp.value = '';
    API.call('chat', { code: S.room.code, text: text }).catch(function (e) { toast(e.message, 'err'); });
  }

  function quickMatch() {
    toast('正在匹配…');
    API.call('quick', { game: S.pickGame }).then(function (res) {
      enterRoom(res.room.code);
      if (!res.matched) setTimeout(function () { toast('已创建房间，等待对手加入'); }, 600);
    }).catch(function (e) { toast(e.message, 'err'); });
  }

  /* ================================================================ 启动 */
  function boot() {
    B.init();
    bindEvents();

    API.call('me').then(function (r) {
      S.me = r.user;
      if (!S.me && r.guestEnabled) {
        return API.call('guest').then(function (g) { S.me = g.user; });
      }
    }).catch(function () {}).then(function () {
      renderTopbar();
      route();
    });
  }

  function route() {
    var m = (location.hash || '').match(/#\/room\/([A-Za-z0-9]{4,10})/);
    if (m) enterRoom(m[1].toUpperCase());
    else goLobby();
  }

  window.addEventListener('hashchange', function () {
    var m = (location.hash || '').match(/#\/room\/([A-Za-z0-9]{4,10})/);
    if (m) {
      var code = m[1].toUpperCase();
      if (!S.room || S.room.code !== code) enterRoom(code);
    } else if (S.view === 'room') {
      leaveRoom();
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && S.room) refreshState();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
