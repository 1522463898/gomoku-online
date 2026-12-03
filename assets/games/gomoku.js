/* ==========================================================================
   五子棋模块（复用 assets/engine.js 的搜索与胜率评估）
   ========================================================================== */
(function () {
  'use strict';

  // Web Worker 里没有 window，统一用 HOST 访问宿主全局
  var HOST = (typeof window !== 'undefined') ? window : self;

  var G = HOST.GmkGames;
  var E = HOST.GomokuEngine;
  var EMPTY = -1, BLACK = 0, WHITE = 1;
  var E_EMPTY = 0, E_BLACK = 1, E_WHITE = 2;

  function toEngine(board) {
    var out = new Int8Array(board.length);
    for (var i = 0; i < board.length; i++) {
      out[i] = board[i] < 0 ? E_EMPTY : (board[i] === BLACK ? E_BLACK : E_WHITE);
    }
    return out;
  }
  function toEngineSide(s) { return s === BLACK ? E_BLACK : E_WHITE; }

  var AI_OPTS = {
    0: { maxDepth: 1, time: 150,  noise: 0.55, q: 0, vcf: false },
    1: { maxDepth: 3, time: 500,  noise: 0.18, q: 4, vcf: true },
    2: { maxDepth: 5, time: 1500, noise: 0.02, q: 6, vcf: true, vct: true, vcfDef: true },
    3: { maxDepth: 7, time: 2600, noise: 0,    q: 8, vcf: true, vct: true, vctLimit: 60000, vcfDef: true }
  };

  G.gomoku = {
    id: 'gomoku',
    name: '五子棋',
    sizes: [15],
    defaultSize: 15,
    layout: 'intersection',
    passable: false,

    /** 从走法列表重建局面 */
    build: function (n, moves) {
      var board = new Int8Array(n * n);
      board.fill(EMPTY);
      var last = null;
      for (var i = 0; i < moves.length; i++) {
        var m = moves[i];
        var p = i % 2;
        board[m[1] * n + m[0]] = p;
        last = [m[0], m[1], p];
      }
      return { n: n, board: board, last: last, winCells: null };
    },

    /** 本地合法性预判（服务端仍会权威校验） */
    validate: function (st, mv, side) {
      var x = mv[0], y = mv[1];
      if (x < 0 || x >= st.n || y < 0 || y >= st.n) {
        return { ok: false, error: '落子位置超出棋盘' };
      }
      if (st.board[y * st.n + x] !== EMPTY) {
        return { ok: false, error: '这里已经有子了' };
      }
      return { ok: true };
    },

    /** 本地落子（乐观渲染用） */
    apply: function (st, mv, side) {
      var b = Int8Array.from(st.board);
      b[mv[1] * st.n + mv[0]] = side;
      return { n: st.n, board: b, last: [mv[0], mv[1], side], winCells: st.winCells };
    },

    /** 胜负判定：返回 null / 0 / 1 / 2 */
    result: function (st) {
      var last = st.last;
      if (!last) { return null; }
      var line = winLine(st.board, st.n, last[0], last[1], last[2]);
      if (line) { st.winCells = line; return last[2]; }
      for (var i = 0; i < st.board.length; i++) {
        if (st.board[i] === EMPTY) { return null; }
      }
      return 2;
    },

    /** 黑方胜率 0..1 */
    evaluate: function (st) {
      var count = 0;
      for (var i = 0; i < st.board.length; i++) { if (st.board[i] !== EMPTY) { count++; } }
      if (count === 0) { return 0.5; }
      var side = count % 2;                       // 轮到谁走
      var r = E.analyze(toEngine(st.board), toEngineSide(side), { time: 340, depth: 2 });
      var best = E.bestMove(toEngine(st.board), toEngineSide(side), { maxDepth: 2, time: 170, noise: 0, vcf: true, q: 4 });
      return {
        blackWin: r.blackWin,
        forced: r.forced || '',
        best: { x: best.x, y: best.y },
        bestMove: [best.x, best.y]
      };
    },

    ai: function (st, side, level, seed) {
      var opts = AI_OPTS[level] || AI_OPTS[2];
      var b = toEngine(st.board);
      var res;
      if (seed === undefined || seed === null) {
        res = E.bestMove(b, toEngineSide(side), opts);
      } else {
        var orig = Math.random, rng = E.makeRng(seed);
        Math.random = rng;
        try { res = E.bestMove(b, toEngineSide(side), opts); } finally { Math.random = orig; }
      }
      return [res.x, res.y];
    },

    moveLabel: function (mv, i, st) {
      return G.coordName(mv[0], mv[1], st.n);
    },

    hintOf: function (mv) { return { x: mv[0], y: mv[1] }; },

    /* ---------------- 绘制 ---------------- */
    draw: function (ctx, geo, st, view) {
      var s = geo.size, n = st.n, step = geo.step, r = geo.r;

      G.wood(ctx, s);

      // 网格
      var lw = Math.max(1, s / 760);
      ctx.strokeStyle = 'rgba(58,36,12,.52)';
      ctx.lineWidth = lw;
      for (var i = 0; i < n; i++) {
        var p = geo.x0 + i * step;
        var p2 = geo.y0 + i * step;
        ctx.beginPath(); ctx.moveTo(geo.x0, p2); ctx.lineTo(geo.x0 + step * (n - 1), p2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p, geo.y0); ctx.lineTo(p, geo.y0 + step * (n - 1)); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(48,28,8,.72)';
      ctx.lineWidth = lw * 1.9;
      ctx.strokeRect(geo.x0, geo.y0, step * (n - 1), step * (n - 1));

      // 星位
      ctx.fillStyle = 'rgba(44,26,8,.78)';
      var stars = n === 15
        ? [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]]
        : [[3, 3], [3, n - 4], [n - 4, 3], [n - 4, n - 4], [7, 7]];
      stars.forEach(function (q) {
        if (q[0] >= n || q[1] >= n) { return; }
        var c = G.xy(geo, q[0], q[1]);
        ctx.beginPath();
        ctx.arc(c[0], c[1], Math.max(2, step * 0.1), 0, Math.PI * 2);
        ctx.fill();
      });

      // 坐标
      var fs = Math.max(8, step * 0.3);
      ctx.font = '600 ' + fs.toFixed(1) + 'px ui-monospace, monospace';
      ctx.fillStyle = 'rgba(66,42,14,.62)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (var k = 0; k < n; k++) {
        var c2 = geo.x0 + k * step;
        ctx.fillText(String.fromCharCode(65 + k).replace('I', 'J'), c2, geo.y0 + step * (n - 1) + step * 0.66);
        ctx.fillText(String(n - k), geo.x0 - step * 0.62, geo.y0 + k * step);
      }

      // 胜率热图
      if (view.heat && view.heat.moves) {
        for (var hi = 0; hi < view.heat.moves.length; hi++) {
          var hm = view.heat.moves[hi];
          if (st.board[hm.y * n + hm.x] !== EMPTY) { continue; }
          var hpos = G.xy(geo, hm.x, hm.y);
          var hd = Math.abs(hm.prob - 0.5) * 2;
          if (hd < 0.05) { continue; }
          ctx.beginPath();
          ctx.arc(hpos[0], hpos[1], r * (0.45 + 0.45 * hd), 0, Math.PI * 2);
          ctx.fillStyle = 'hsla(' + (hm.prob > 0.5 ? 190 : 0) + ',92%,58%,' + (0.10 + 0.42 * hd).toFixed(3) + ')';
          ctx.fill();
        }
      }

      // 棋子
      for (var y = 0; y < n; y++) {
        for (var x = 0; x < n; x++) {
          var v = st.board[y * n + x];
          if (v === EMPTY) { continue; }
          var pos = G.xy(geo, x, y);
          G.stone(ctx, pos[0], pos[1], r, v);
        }
      }

      // 手数
      if (view.showNum && view.moves) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '600 ' + (step * 0.36).toFixed(1) + 'px ui-monospace, monospace';
        for (var mi = 0; mi < view.moves.length; mi++) {
          var mp = G.xy(geo, view.moves[mi][0], view.moves[mi][1]);
          ctx.fillStyle = (mi % 2) === BLACK ? 'rgba(255,255,255,.86)' : 'rgba(20,26,46,.82)';
          ctx.fillText(String(mi + 1), mp[0], mp[1] + 0.5);
        }
      }

      // 最后一手
      if (st.last) {
        var lp = G.xy(geo, st.last[0], st.last[1]);
        ctx.beginPath();
        ctx.arc(lp[0], lp[1], r * 0.34, 0, Math.PI * 2);
        ctx.fillStyle = st.last[2] === BLACK ? 'rgba(255,120,120,.95)' : 'rgba(220,50,60,.92)';
        ctx.fill();
      }

      drawWinLine(ctx, geo, st.winCells, r);
      drawHint(ctx, geo, view.hint, r);
      drawHover(ctx, geo, view, r);
    }
  };

  /* ---------------- 共用的绘制小工具 ---------------- */
  function drawWinLine(ctx, geo, cells, r) {
    if (!cells || cells.length < 2) { return; }
    var a = G.xy(geo, cells[0][0], cells[0][1]);
    var b = G.xy(geo, cells[cells.length - 1][0], cells[cells.length - 1][1]);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,86,86,.9)';
    ctx.lineWidth = r * 0.28;
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(255,86,86,.95)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.restore();
    for (var i = 0; i < cells.length; i++) {
      var p = G.xy(geo, cells[i][0], cells[i][1]);
      ctx.beginPath();
      ctx.arc(p[0], p[1], r * 1.02, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,214,110,.95)';
      ctx.lineWidth = Math.max(2, r * 0.16);
      ctx.stroke();
    }
  }

  function drawHint(ctx, geo, hint, r) {
    if (!hint) { return; }
    var p = G.xy(geo, hint.x, hint.y);
    ctx.save();
    ctx.strokeStyle = 'rgba(37,200,221,.95)';
    ctx.lineWidth = Math.max(2, r * 0.2);
    ctx.setLineDash([r * 0.5, r * 0.4]);
    ctx.beginPath();
    ctx.arc(p[0], p[1], r * 0.95, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawHover(ctx, geo, view, r) {
    if (!view.hover || !view.canPlay) { return; }
    var p = G.xy(geo, view.hover.x, view.hover.y);
    ctx.beginPath();
    ctx.arc(p[0], p[1], r * 0.92, 0, Math.PI * 2);
    ctx.fillStyle = view.turn === BLACK ? 'rgba(10,14,26,.42)' : 'rgba(255,255,255,.5)';
    ctx.fill();
  }

  G.drawWinLine = drawWinLine;
  G.drawHint = drawHint;

  /* ---------------- 五子连珠判定 ---------------- */
  function winLine(board, n, x, y, p) {
    var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (var d = 0; d < 4; d++) {
      var dx = dirs[d][0], dy = dirs[d][1];
      var cells = [[x, y]];
      for (var sgn = -1; sgn <= 1; sgn += 2) {
        var cx = x + dx * sgn, cy = y + dy * sgn;
        while (cx >= 0 && cx < n && cy >= 0 && cy < n && board[cy * n + cx] === p) {
          cells.push([cx, cy]);
          cx += dx * sgn;
          cy += dy * sgn;
        }
      }
      if (cells.length >= 5) { return cells; }
    }
    return null;
  }
  G.winLine = winLine;
})();
