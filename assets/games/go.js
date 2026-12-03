/* ==========================================================================
   围棋模块
   棋盘编码：0 空 / 1 黑 / 2 白（与玩家 0/1 对应，即 棋子值 = 玩家 + 1）
   走法：[x, y]；x = -1 表示弃一手
   ========================================================================== */
(function () {
  'use strict';

  // Web Worker 里没有 window，统一用 HOST 访问宿主全局
  var HOST = (typeof window !== 'undefined') ? window : self;

  var G = HOST.GmkGames;
  var BLACK = 0, WHITE = 1;

  /* ================= 规则 ================= */

  function nb(x, y, n) {
    var o = [];
    if (x > 0) { o.push([x - 1, y]); }
    if (x < n - 1) { o.push([x + 1, y]); }
    if (y > 0) { o.push([x, y - 1]); }
    if (y < n - 1) { o.push([x, y + 1]); }
    return o;
  }

  /** 棋串：{stones:[[x,y]..], libs:气数} */
  function group(board, n, x, y) {
    var color = board[y * n + x];
    if (color === 0) { return { stones: [], libs: 0 }; }
    var seen = {}, stack = [[x, y]], stones = [], libSet = {};
    seen[y * n + x] = 1;
    while (stack.length) {
      var c = stack.pop();
      stones.push(c);
      var ns = nb(c[0], c[1], n);
      for (var i = 0; i < ns.length; i++) {
        var idx = ns[i][1] * n + ns[i][0];
        var v = board[idx];
        if (v === 0) { libSet[idx] = 1; }
        else if (v === color && !seen[idx]) { seen[idx] = 1; stack.push(ns[i]); }
      }
    }
    var libs = 0;
    for (var k in libSet) { if (libSet.hasOwnProperty(k)) { libs++; } }
    return { stones: stones, libs: libs };
  }

  /** 清掉某方所有无气棋串（原地修改），返回被提坐标 */
  function captureDead(board, n, color) {
    var dead = [], checked = {};
    for (var i = 0; i < n * n; i++) {
      if (board[i] !== color || checked[i]) { continue; }
      var g = group(board, n, i % n, Math.floor(i / n));
      for (var s = 0; s < g.stones.length; s++) {
        checked[g.stones[s][1] * n + g.stones[s][0]] = 1;
      }
      if (g.libs === 0) {
        for (var d = 0; d < g.stones.length; d++) {
          board[g.stones[d][1] * n + g.stones[d][0]] = 0;
          dead.push(g.stones[d]);
        }
      }
    }
    return dead;
  }

  function hash(board) {
    var s = '';
    for (var i = 0; i < board.length; i++) { s += board[i]; }
    var h = 5381;
    for (var k = 0; k < s.length; k++) { h = ((h << 5) + h + s.charCodeAt(k)) | 0; }
    return h;
  }

  function komi(n) { return n >= 19 ? 7.5 : (n >= 13 ? 6.5 : 5.5); }

  /** 在 state 上尝试一手（不修改原 state） */
  function tryMove(st, mv, player) {
    var n = st.n, x = mv[0], y = mv[1];
    var board = Int8Array.from(st.board);
    var hist = st.hist.slice();

    if (x === -1) {                                   // 弃一手
      return {
        ok: true, state: {
          n: n, board: board, cap: st.cap.slice(), passes: st.passes + 1,
          hist: hist, last: null, moves: st.moves
        }
      };
    }
    if (x < 0 || x >= n || y < 0 || y >= n) {
      return { ok: false, error: '落子位置超出棋盘' };
    }
    if (board[y * n + x] !== 0) {
      return { ok: false, error: '这里已经有子了' };
    }

    var color = player + 1;
    board[y * n + x] = color;
    var dead = captureDead(board, n, color === 1 ? 2 : 1);

    var own = group(board, n, x, y);
    if (own.libs === 0) {
      return { ok: false, error: '这一手是自杀（自己没气了）' };
    }

    // 打劫：提了且仅提一子、自己只剩一口气 → 是劫形，再看局面是否与两手前重复
    var isKo = dead.length === 1 && own.libs === 1;
    var h = hash(board);
    if (isKo && hist.length >= 2 && h === hist[hist.length - 2]) {
      return { ok: false, error: '打劫：不能立刻提回，请先找劫材' };
    }

    var cap = st.cap.slice();
    if (dead.length) { cap[player] += dead.length; }
    hist.push(h);
    if (hist.length > 12) { hist = hist.slice(-12); }

    return {
      ok: true,
      state: { n: n, board: board, cap: cap, passes: 0, hist: hist, last: [x, y, player], moves: st.moves },
      captured: dead
    };
  }

  /** 中国规则数子 */
  function score(st) {
    var n = st.n, board = st.board;
    var black = 0, white = 0, terr = [0, 0], seen = {};
    for (var i = 0; i < n * n; i++) {
      if (board[i] === 1) { black++; continue; }
      if (board[i] === 2) { white++; continue; }
      if (seen[i]) { continue; }
      var stack = [[i % n, Math.floor(i / n)]], region = [], touch = [false, false, false];
      seen[i] = 1;
      while (stack.length) {
        var c = stack.pop();
        region.push(c);
        var ns = nb(c[0], c[1], n);
        for (var k = 0; k < ns.length; k++) {
          var idx = ns[k][1] * n + ns[k][0];
          var v = board[idx];
          if (v === 0) {
            if (!seen[idx]) { seen[idx] = 1; stack.push(ns[k]); }
          } else {
            touch[v] = true;
          }
        }
      }
      if (touch[1] && !touch[2]) { terr[0] += region.length; }
      else if (touch[2] && !touch[1]) { terr[1] += region.length; }
    }
    var k2 = komi(n);
    return {
      black: black, white: white, terrB: terr[0], terrW: terr[1],
      scoreB: black + terr[0], scoreW: white + terr[1] + k2, komi: k2
    };
  }

  /* ================= 模块接口 ================= */

  G.go = {
    id: 'go',
    name: '围棋',
    sizes: [9, 13, 19],
    defaultSize: 9,
    layout: 'intersection',
    passable: true,

    build: function (n, moves) {
      var st = { n: n, board: new Int8Array(n * n), cap: [0, 0], passes: 0, hist: [], last: null, moves: moves };
      for (var i = 0; i < moves.length; i++) {
        var r = tryMove(st, moves[i], i % 2);
        if (!r.ok) { break; }
        st = r.state;
      }
      st.moves = moves;
      return st;
    },

    validate: function (st, mv) {
      return tryMove(st, mv, 0).ok ? { ok: true } : tryMove(st, mv, 0);
    },

    apply: function (st, mv, side) {
      var r = tryMove(st, mv, side);
      return r.ok ? r.state : st;
    },

    /** 连续两次弃手 → 数子定胜负 */
    result: function (st) {
      if (st.passes < 2) { return null; }
      var s = score(st);
      if (s.scoreB > s.scoreW) { return 0; }
      if (s.scoreW > s.scoreB) { return 1; }
      return 2;
    },

    score: score,

    info: function (st) {
      var s = score(st);
      return { cap: st.cap, passes: st.passes, komi: s.komi, score: s };
    },

    /** 黑方胜率：用「子 + 地」的目差映射成概率 */
    evaluate: function (st) {
      var count = 0;
      for (var i = 0; i < st.board.length; i++) { if (st.board[i]) { count++; } }
      if (count === 0) { return { blackWin: 0.5, forced: '', best: null }; }
      var s = score(st);
      var diff = s.scoreB - s.scoreW;
      var p = 1 / (1 + Math.exp(-diff / 8));
      return { blackWin: Math.max(0.02, Math.min(0.98, p)), forced: '', best: null, score: s };
    },

    ai: function (st, side, level, seed) {
      return pickMove(st, side, level, seed);
    },

    moveLabel: function (mv, i, st) {
      return mv[0] === -1 ? '弃一手' : G.coordName(mv[0], mv[1], st.n);
    },

    hintOf: function (mv) { return mv[0] === -1 ? null : { x: mv[0], y: mv[1] }; },

    /* ---------------- 绘制 ---------------- */
    draw: function (ctx, geo, st, view) {
      var s = geo.size, n = st.n, step = geo.step, r = geo.r;

      G.wood(ctx, s);

      var lw = Math.max(1, s / 760);
      ctx.strokeStyle = 'rgba(58,36,12,.55)';
      ctx.lineWidth = lw;
      for (var i = 0; i < n; i++) {
        var p = geo.x0 + i * step, q = geo.y0 + i * step;
        ctx.beginPath(); ctx.moveTo(geo.x0, q); ctx.lineTo(geo.x0 + step * (n - 1), q); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p, geo.y0); ctx.lineTo(p, geo.y0 + step * (n - 1)); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(48,28,8,.75)';
      ctx.lineWidth = lw * 1.9;
      ctx.strokeRect(geo.x0, geo.y0, step * (n - 1), step * (n - 1));

      // 星位：9 路 5 个 / 13 路 5 个 / 19 路 9 个
      var stars = [];
      if (n === 9)      { stars = [[2, 2], [6, 2], [4, 4], [2, 6], [6, 6]]; }
      else if (n === 13) { stars = [[3, 3], [9, 3], [6, 6], [3, 9], [9, 9]]; }
      else               { stars = [[3, 3], [9, 3], [15, 3], [3, 9], [9, 9], [15, 9], [3, 15], [9, 15], [15, 15]]; }
      ctx.fillStyle = 'rgba(44,26,8,.8)';
      stars.forEach(function (q) {
        var c = G.xy(geo, q[0], q[1]);
        ctx.beginPath();
        ctx.arc(c[0], c[1], Math.max(2, step * 0.09), 0, Math.PI * 2);
        ctx.fill();
      });

      // 坐标
      var fs = Math.max(7, step * 0.3);
      ctx.font = '600 ' + fs.toFixed(1) + 'px ui-monospace, monospace';
      ctx.fillStyle = 'rgba(66,42,14,.6)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (var k = 0; k < n; k++) {
        ctx.fillText(String(n - k), geo.x0 - step * 0.66, geo.y0 + k * step);
        ctx.fillText(String(n - k), geo.x0 + step * (n - 1) + step * 0.66, geo.y0 + k * step);
        ctx.fillText(String.fromCharCode(65 + k).replace('I', 'J'), geo.x0 + k * step, geo.y0 + step * (n - 1) + step * 0.7);
      }

      // 棋子
      for (var y = 0; y < n; y++) {
        for (var x = 0; x < n; x++) {
          var v = st.board[y * n + x];
          if (!v) { continue; }
          var pos = G.xy(geo, x, y);
          G.stone(ctx, pos[0], pos[1], r, v - 1);
        }
      }

      if (st.last) {
        var lp = G.xy(geo, st.last[0], st.last[1]);
        ctx.beginPath();
        ctx.arc(lp[0], lp[1], r * 0.34, 0, Math.PI * 2);
        ctx.fillStyle = st.last[2] === BLACK ? 'rgba(255,120,120,.95)' : 'rgba(220,50,60,.92)';
        ctx.fill();
      }

      G.drawHint(ctx, geo, view.hint, r);

      if (view.hover && view.canPlay) {
        var hp = G.xy(geo, view.hover.x, view.hover.y);
        ctx.beginPath();
        ctx.arc(hp[0], hp[1], r * 0.92, 0, Math.PI * 2);
        ctx.fillStyle = view.turn === BLACK ? 'rgba(10,14,26,.42)' : 'rgba(255,255,255,.5)';
        ctx.fill();
      }
    }
  };

  /* ================= AI ================= */

  /**
   * 启发式走子。围棋的搜索太难，这里用「战术优先 + 位置评估」的组合，
   * 目标是「能陪人下、会吃子、会救子、不乱填自己的眼」。
   */
  function pickMove(st, side, level, seed) {
    var n = st.n, board = st.board;
    var rnd = seed === undefined || seed === null ? Math.random : HOST.GomokuEngine.makeRng(seed);
    var skill = [0.35, 0.6, 0.85, 1.0][level] || 0.85;

    var me = side + 1, op = me === 1 ? 2 : 1;
    var cands = [];

    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (board[y * n + x] !== 0) { continue; }
        var sc = scorePoint(st, x, y, side, me, op, n);
        if (sc === null) { continue; }
        cands.push({ x: x, y: y, s: sc });
      }
    }
    if (!cands.length) { return [-1, -1]; }

    cands.sort(function (a, b) { return b.s - a.s; });

    // 低难度：在前几名里随机；高难度：基本取最优，只留一点随机性避免千篇一律
    var top = Math.max(1, Math.round(cands.length * (1 - skill) * 0.25) + 1);
    top = Math.min(top, Math.min(cands.length, 6));
    if (cands[0].s < -400 && rnd() < 0.6) {
      return [-1, -1];                                  // 没什么好点就弃一手
    }
    var pick = cands[Math.floor(rnd() * top) % top];
    return [pick.x, pick.y];
  }

  function scorePoint(st, x, y, side, me, op, n) {
    var board = st.board;
    var trial = Int8Array.from(board);
    trial[y * n + x] = me;
    var dead = captureDead(trial, n, op);

    var own = group(trial, n, x, y);
    if (own.libs === 0) { return null; }                 // 自杀

    // 打劫禁着
    if (dead.length === 1 && own.libs === 1) {
      var h = hash(trial);
      if (st.hist.length >= 2 && h === st.hist[st.hist.length - 2]) { return null; }
    }

    var s = 0;

    // 1. 提子
    s += dead.length * 320;

    // 2. 救自己快死的棋
    var dirs = nb(x, y, n);
    for (var i = 0; i < dirs.length; i++) {
      var nx = dirs[i][0], ny = dirs[i][1];
      if (board[ny * n + nx] !== me) { continue; }
      var g0 = group(board, n, nx, ny);
      if (g0.libs === 1) { s += 260; }                   // 接上自己被打吃的棋
      else if (g0.libs === 2) { s += 60; }
    }

    // 3. 打吃对方
    for (var j = 0; j < dirs.length; j++) {
      var ox = dirs[j][0], oy = dirs[j][1];
      if (board[oy * n + ox] !== op) { continue; }
      var og = group(board, n, ox, oy);
      var after = group(trial, n, ox, oy);
      if (og.libs === 2 && after.libs === 1) { s += 150; }
    }

    // 4. 不要把自己走成单气（除非提了子）
    if (own.libs === 1 && dead.length === 0) { s -= 220; }

    // 5. 不要填自己的眼
    if (isOwnEye(board, n, x, y, me) && dead.length === 0) { s -= 900; }

    // 6. 位置：靠边减分，靠近已有棋子加分（中盘才开始往外走）
    var cx = (n - 1) / 2, cy = (n - 1) / 2;
    var edge = Math.min(x, y, n - 1 - x, n - 1 - y);
    s += edge * 6;
    if (st.moves.length < n * 2) {
      var dist = Math.abs(x - cx) + Math.abs(y - cy);
      s -= dist * 4;                                     // 开局占中间
    } else {
      s += (own.libs >= 3 ? 20 : 0);
    }

    // 7. 略微随机，避免每局一模一样
    s += Math.random() * 12;
    return s;
  }

  /** 这一点是不是自己的单点眼（填进去等于自毁） */
  function isOwnEye(board, n, x, y, me) {
    var ns = nb(x, y, n);
    for (var i = 0; i < ns.length; i++) {
      if (board[ns[i][1] * n + ns[i][0]] !== me) { return false; }
    }
    // 四个斜角里至少要有三个是自己的，避免把「虎口」误判成眼
    var diag = [[x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x + 1, y + 1]];
    var own = 0, off = 0;
    for (var k = 0; k < diag.length; k++) {
      var dx = diag[k][0], dy = diag[k][1];
      if (dx < 0 || dx >= n || dy < 0 || dy >= n) { off++; continue; }
      if (board[dy * n + dx] === me) { own++; }
    }
    return own + off >= 3;
  }

  G.goInternal = { group: group, captureDead: captureDead, score: score, komi: komi };
})();
