/* ==========================================================================
   中国象棋模块
   棋盘 9 列 × 10 行，一维数组 index = y*9 + x
   棋子：'.' 空；大写 = 红方（玩家 0，下方）；小写 = 黑方（玩家 1，上方）
     K/k 帅将  A/a 仕士  B/b 相象  N/n 马  R/r 车  C/c 炮  P/p 兵卒
   走法：[fx, fy, tx, ty]
   ========================================================================== */
(function () {
  'use strict';

  // Web Worker 里没有 window，统一用 HOST 访问宿主全局
  var HOST = (typeof window !== 'undefined') ? window : self;

  var G = HOST.GmkGames;
  var W = 9, H = 10;

  var INIT = [
    'rnbakabnr',
    '.........',
    '.c.....c.',
    'p.p.p.p.p',
    '.........',
    '.........',
    'P.P.P.P.P',
    '.C.....C.',
    '.........',
    'RNBAKABNR'
  ].join('').split('');

  var NAMES = {
    K: ['帅', '将'], A: ['仕', '士'], B: ['相', '象'], N: ['马', '马'],
    R: ['车', '车'], C: ['炮', '炮'], P: ['兵', '卒']
  };
  var CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

  function at(b, x, y) {
    if (x < 0 || x >= W || y < 0 || y >= H) { return '#'; }
    return b[y * W + x];
  }
  function isRed(ch) { return ch !== '.' && ch >= 'A' && ch <= 'Z'; }
  function sideOf(ch) { return (ch === '.' || ch === '') ? -1 : (isRed(ch) ? 0 : 1); }
  function inPalace(x, y, side) {
    if (x < 3 || x > 5) { return false; }
    return side === 0 ? (y >= 7 && y <= 9) : (y >= 0 && y <= 2);
  }
  function ownHalf(y, side) { return side === 0 ? (y >= 5) : (y <= 4); }

  /** 伪合法着法（不考虑自己是否被将军） */
  function pseudo(b, x, y) {
    var ch = at(b, x, y);
    if (ch === '.' || ch === '#') { return []; }
    var side = sideOf(ch), t = ch.toUpperCase(), out = [];

    function add(tx, ty) {
      if (tx < 0 || tx >= W || ty < 0 || ty >= H) { return false; }
      var target = b[ty * W + tx];
      if (target !== '.' && sideOf(target) === side) { return false; }
      out.push([tx, ty]);
      return target === '.';
    }

    var i, dx, dy, tx, ty;
    if (t === 'K') {
      var kd = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (i = 0; i < 4; i++) {
        tx = x + kd[i][0]; ty = y + kd[i][1];
        if (inPalace(tx, ty, side)) { add(tx, ty); }
      }
    } else if (t === 'A') {
      var ad = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (i = 0; i < 4; i++) {
        tx = x + ad[i][0]; ty = y + ad[i][1];
        if (inPalace(tx, ty, side)) { add(tx, ty); }
      }
    } else if (t === 'B') {
      var bd = [[2, 2], [2, -2], [-2, 2], [-2, -2]];
      for (i = 0; i < 4; i++) {
        dx = bd[i][0]; dy = bd[i][1];
        tx = x + dx; ty = y + dy;
        if (tx < 0 || tx >= W || ty < 0 || ty >= H) { continue; }
        if (!ownHalf(ty, side)) { continue; }                 // 象不过河
        if (b[(y + dy / 2) * W + (x + dx / 2)] !== '.') { continue; }   // 塞象眼
        add(tx, ty);
      }
    } else if (t === 'N') {
      var nd = [[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]];
      for (i = 0; i < 8; i++) {
        dx = nd[i][0]; dy = nd[i][1];
        tx = x + dx; ty = y + dy;
        if (tx < 0 || tx >= W || ty < 0 || ty >= H) { continue; }
        var lx = x + (Math.abs(dx) === 2 ? dx / 2 : 0);
        var ly = y + (Math.abs(dy) === 2 ? dy / 2 : 0);
        if (b[ly * W + lx] !== '.') { continue; }             // 蹩马腿
        add(tx, ty);
      }
    } else if (t === 'R') {
      var rd = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (i = 0; i < 4; i++) {
        dx = rd[i][0]; dy = rd[i][1];
        tx = x + dx; ty = y + dy;
        while (add(tx, ty)) { tx += dx; ty += dy; }
      }
    } else if (t === 'C') {
      var cd = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (i = 0; i < 4; i++) {
        dx = cd[i][0]; dy = cd[i][1];
        tx = x + dx; ty = y + dy;
        while (tx >= 0 && tx < W && ty >= 0 && ty < H && b[ty * W + tx] === '.') {
          out.push([tx, ty]);
          tx += dx; ty += dy;
        }
        if (tx < 0 || tx >= W || ty < 0 || ty >= H) { continue; }
        tx += dx; ty += dy;                                   // 跳过炮架
        while (tx >= 0 && tx < W && ty >= 0 && ty < H) {
          var tg = b[ty * W + tx];
          if (tg !== '.') {
            if (sideOf(tg) !== side) { out.push([tx, ty]); }
            break;
          }
          tx += dx; ty += dy;
        }
      }
    } else if (t === 'P') {
      var fy = side === 0 ? -1 : 1;
      add(x, y + fy);
      if (!ownHalf(y, side)) {                                // 过河可横走
        add(x - 1, y);
        add(x + 1, y);
      }
    }
    return out;
  }

  function kingPos(b, side) {
    var want = side === 0 ? 'K' : 'k';
    for (var i = 0; i < W * H; i++) {
      if (b[i] === want) { return [i % W, Math.floor(i / W)]; }
    }
    return null;
  }

  /** 将帅照面 */
  function kingsFace(b) {
    var r = kingPos(b, 0), k = kingPos(b, 1);
    if (!r || !k || r[0] !== k[0]) { return false; }
    var x = r[0];
    var y1 = Math.min(r[1], k[1]), y2 = Math.max(r[1], k[1]);
    for (var y = y1 + 1; y < y2; y++) {
      if (b[y * W + x] !== '.') { return false; }
    }
    return true;
  }

  function attacked(b, tx, ty, bySide) {
    for (var i = 0; i < W * H; i++) {
      var ch = b[i];
      if (ch === '.' || sideOf(ch) !== bySide) { continue; }
      var fx = i % W, fy = Math.floor(i / W);
      var ms = pseudo(b, fx, fy);
      for (var m = 0; m < ms.length; m++) {
        if (ms[m][0] === tx && ms[m][1] === ty) { return true; }
      }
    }
    return false;
  }

  function inCheck(b, side) {
    if (kingsFace(b)) { return true; }
    var k = kingPos(b, side);
    if (!k) { return true; }
    return attacked(b, k[0], k[1], side === 0 ? 1 : 0);
  }

  function doMove(b, fx, fy, tx, ty) {
    var nb = b.slice();
    nb[ty * W + tx] = nb[fy * W + fx];
    nb[fy * W + fx] = '.';
    return nb;
  }

  function legalMoves(b, side) {
    var out = [];
    for (var i = 0; i < W * H; i++) {
      var ch = b[i];
      if (ch === '.' || sideOf(ch) !== side) { continue; }
      var fx = i % W, fy = Math.floor(i / W);
      var ms = pseudo(b, fx, fy);
      for (var m = 0; m < ms.length; m++) {
        var nb = doMove(b, fx, fy, ms[m][0], ms[m][1]);
        if (!inCheck(nb, side)) { out.push([fx, fy, ms[m][0], ms[m][1]]); }
      }
    }
    return out;
  }

  /* ================= 记谱 ================= */
  function moveLabel(b, mv, index) {
    var fx = mv[0], fy = mv[1], tx = mv[2], ty = mv[3];
    var ch = at(b, fx, fy);
    if (ch === '.' || ch === '#') { return '?'; }
    var side = sideOf(ch);
    var name = NAMES[ch.toUpperCase()][side];

    // 纵线编号：红方从右往左数（x=8 是一），黑方从左往右数（x=0 是 1）
    function file(x) {
      return side === 0 ? CN[8 - x] : String(x + 1);
    }
    // 同一纵线上有两个同名子 → 用 前/后 代替纵线号
    var sameFile = 0;
    for (var y = 0; y < H; y++) {
      if (b[y * W + fx] === ch) { sameFile++; }
    }
    var prefix;
    if (sameFile > 1) {
      // 红方「前」靠近对方（y 小），黑方「前」也靠近对方（y 大）
      var isFront = side === 0 ? (fy <= 4) : (fy >= 5);
      prefix = name + (isFront ? '前' : '后');
    } else {
      prefix = name + file(fx);
    }

    if (fy === ty) {
      return prefix + '平' + file(tx);
    }
    var forward = side === 0 ? (ty < fy) : (ty > fy);
    var act = forward ? '进' : '退';
    var t = ch.toUpperCase();
    if (t === 'N' || t === 'B' || t === 'A') {
      return prefix + act + file(tx);                       // 斜走记目标纵线
    }
    var steps = Math.abs(ty - fy);
    return prefix + act + (side === 0 ? CN[steps - 1] : String(steps));
  }

  /* ================= AI ================= */
  var VAL = { K: 100000, R: 900, N: 420, C: 460, B: 200, A: 200, P: 100 };

  /** 位置价值：让兵/卒更愿意往前拱、马炮往中间靠 */
  function posBonus(ch, x, y, side) {
    var t = ch.toUpperCase();
    var b = 0;
    if (t === 'P') {
      var crossed = !ownHalf(y, side);
      b += crossed ? 90 : 0;
      b += (side === 0 ? (9 - y) : y) * 6;
    } else if (t === 'N' || t === 'C') {
      b += (4 - Math.abs(x - 4)) * 6;
    } else if (t === 'R') {
      b += (4 - Math.abs(x - 4)) * 3;
    }
    return b;
  }

  function evalBoard(b) {
    var s = 0;
    for (var i = 0; i < W * H; i++) {
      var ch = b[i];
      if (ch === '.') { continue; }
      var side = sideOf(ch);
      var v = VAL[ch.toUpperCase()] + posBonus(ch, i % W, Math.floor(i / W), side);
      s += side === 0 ? v : -v;                            // 正分 = 红优
    }
    return s;
  }

  function orderMoves(b, moves) {
    return moves.map(function (m) {
      var cap = at(b, m[2], m[3]);
      return { m: m, s: cap === '.' ? 0 : VAL[cap.toUpperCase()] };
    }).sort(function (a, c) { return c.s - a.s; }).map(function (o) { return o.m; });
  }

  var ABORT = { abort: true };

  function negamax(b, depth, alpha, beta, side, ctx) {
    if (ctx.nodes++ % 1024 === 0 && Date.now() > ctx.deadline) { throw ABORT; }
    var moves = legalMoves(b, side);
    if (!moves.length) {
      return -99000 - depth;                               // 无着可走 = 负
    }
    if (depth <= 0) {
      var e = evalBoard(b);
      return side === 0 ? e : -e;
    }
    moves = orderMoves(b, moves);
    var best = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      var nb = doMove(b, m[0], m[1], m[2], m[3]);
      var v = -negamax(nb, depth - 1, -beta, -alpha, side === 0 ? 1 : 0, ctx);
      if (v > best) { best = v; }
      if (best > alpha) { alpha = best; }
      if (alpha >= beta) { break; }
    }
    return best;
  }

  var DEPTH = [1, 2, 3, 4];

  function pickMove(b, side, level, seed) {
    var depth = DEPTH[level] === undefined ? 3 : DEPTH[level];
    var ctx = { nodes: 0, deadline: Date.now() + [300, 700, 1800, 3000][level] };
    var moves = legalMoves(b, side);
    if (!moves.length) { return null; }

    var rnd = (seed === undefined || seed === null)
      ? Math.random : HOST.GomokuEngine.makeRng(seed);

    moves = orderMoves(b, moves);
    var best = [], bestScore = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      var nb = doMove(b, m[0], m[1], m[2], m[3]);
      var v;
      try {
        v = -negamax(nb, depth - 1, -Infinity, Infinity, side === 0 ? 1 : 0, ctx);
      } catch (e) {
        if (e !== ABORT) { throw e; }
        break;
      }
      if (v > bestScore) { bestScore = v; best = [m]; }
      else if (v === bestScore) { best.push(m); }
    }
    if (!best.length) { best = moves; }

    // 低难度时故意在几个不错的着法里随机，避免总是同一步
    var pool = best;
    if (level <= 1 && rnd() < 0.35) {
      pool = moves.slice(0, Math.min(moves.length, 4));
    }
    return pool[Math.floor(rnd() * pool.length) % pool.length];
  }

  /* ================= 模块接口 ================= */
  G.chess = {
    id: 'chess',
    name: '中国象棋',
    sizes: [9],
    defaultSize: 9,
    layout: 'cell',
    passable: false,
    twoStep: true,                                     // 先点棋子再点落点

    /** 这个格子上的子能不能被 side 选中 */
    selectable: function (st, x, y, side) {
      var ch = at(st.board, x, y);
      return ch !== '.' && ch !== '#' && sideOf(ch) === side;
    },

    /** 选中某子后，它能走到哪些点 */
    targets: function (st, sel, side) {
      if (!sel) { return []; }
      var ms = legalMoves(st.board, side);
      var out = [];
      for (var i = 0; i < ms.length; i++) {
        if (ms[i][0] === sel.x && ms[i][1] === sel.y) { out.push([ms[i][2], ms[i][3]]); }
      }
      return out;
    },

    build: function (n, moves) {
      var b = INIT.slice();
      var legal = [];
      for (var i = 0; i < moves.length; i++) {
        var m = moves[i];
        var side = i % 2;
        var ch = at(b, m[0], m[1]);
        if (ch === '.' || sideOf(ch) !== side) { break; }
        var ok = false;
        var ps = pseudo(b, m[0], m[1]);
        for (var k = 0; k < ps.length; k++) {
          if (ps[k][0] === m[2] && ps[k][1] === m[3]) { ok = true; break; }
        }
        if (!ok) { break; }
        var nb = doMove(b, m[0], m[1], m[2], m[3]);
        if (inCheck(nb, side)) { break; }
        b = nb;
        legal.push(m);
      }
      return { n: 9, board: b, moves: legal, last: legal.length ? legal[legal.length - 1] : null };
    },

    validate: function (st, mv, side) {
      if (mv.length < 4) { return { ok: false, error: '走法格式不对' }; }
      var ch = at(st.board, mv[0], mv[1]);
      if (ch === '.' || ch === '#') { return { ok: false, error: '起点没有棋子' }; }
      if (sideOf(ch) !== side) { return { ok: false, error: '这不是你的棋子' }; }
      var ms = legalMoves(st.board, side);
      for (var i = 0; i < ms.length; i++) {
        if (ms[i][0] === mv[0] && ms[i][1] === mv[1] && ms[i][2] === mv[2] && ms[i][3] === mv[3]) {
          return { ok: true };
        }
      }
      return { ok: false, error: '这一步走不了' };
    },

    apply: function (st, mv, side) {
      return {
        n: 9,
        board: doMove(st.board, mv[0], mv[1], mv[2], mv[3]),
        moves: st.moves.concat([mv]),
        last: mv
      };
    },

    result: function (st) {
      var side = st.moves.length % 2;
      if (!kingPos(st.board, side)) { return side === 0 ? 1 : 0; }
      if (!legalMoves(st.board, side).length) { return side === 0 ? 1 : 0; }
      return null;
    },

    moves: function (st, side) { return legalMoves(st.board, side); },
    inCheck: function (st, side) { return inCheck(st.board, side); },

    /** 黑方胜率：物质差 → 概率（再叠一点搜索深度） */
    evaluate: function (st) {
      var count = st.moves.length;
      if (count === 0) { return { blackWin: 0.5, forced: '', best: null }; }
      var side = count % 2;
      var ctx = { nodes: 0, deadline: Date.now() + 400 };
      var best = null, score = null;
      var ms = orderMoves(st.board, legalMoves(st.board, side));
      for (var i = 0; i < Math.min(ms.length, 26); i++) {
        var m = ms[i];
        var nb = doMove(st.board, m[0], m[1], m[2], m[3]);
        var v;
        try {
          v = -negamax(nb, 2, -Infinity, Infinity, side === 0 ? 1 : 0, ctx);
        } catch (e) { if (e !== ABORT) { throw e; } break; }
        var redView = side === 0 ? v : -v;
        if (score === null || redView > score) { score = redView; best = { x: m[2], y: m[3], from: [m[0], m[1]], move: m }; }
      }
      if (score === null) { score = evalBoard(st.board); }
      var p = 1 / (1 + Math.exp(-score / 420));            // 黑方胜率 = 1 - 红方胜率
      return {
        blackWin: Math.max(0.02, Math.min(0.98, 1 - p)),
        forced: inCheck(st.board, side) ? 'check' : '',
        best: best,
        bestMove: best && best.move ? best.move : null
      };
    },

    ai: function (st, side, level, seed) {
      var m = pickMove(st.board, side, level, seed);
      return m;
    },

    moveLabel: function (mv, i, st) {
      // 用「走这步之前」的棋盘算记谱，所以要回退一手
      var before = INIT.slice();
      for (var k = 0; k < i; k++) {
        var q = st.moves[k];
        before = doMove(before, q[0], q[1], q[2], q[3]);
      }
      return moveLabel(before, mv, i);
    },

    hintOf: function (mv) { return { x: mv[2], y: mv[3], from: [mv[0], mv[1]] }; },

    /* ---------------- 绘制 ---------------- */
    draw: function (ctx, geo, st, view) {
      var s = geo.size, step = geo.step, r = geo.r;
      G.wood(ctx, s);

      var x0 = geo.x0, y0 = geo.y0;
      var xEnd = x0 + 8 * step, yEnd = y0 + 9 * step;
      var lw = Math.max(1, s / 720);

      ctx.strokeStyle = 'rgba(52,30,8,.78)';
      ctx.lineWidth = lw;

      // 横线 10 条
      for (var y = 0; y < 10; y++) {
        var py = y0 + y * step;
        ctx.beginPath();
        ctx.moveTo(x0, py);
        ctx.lineTo(xEnd, py);
        ctx.stroke();
      }
      // 竖线 9 条（中间 7 条在河界断开）
      for (var x = 0; x < 9; x++) {
        var px = x0 + x * step;
        ctx.beginPath();
        if (x === 0 || x === 8) {
          ctx.moveTo(px, y0);
          ctx.lineTo(px, yEnd);
        } else {
          ctx.moveTo(px, y0);
          ctx.lineTo(px, y0 + 4 * step);
          ctx.moveTo(px, y0 + 5 * step);
          ctx.lineTo(px, yEnd);
        }
        ctx.stroke();
      }
      // 外框加粗
      ctx.lineWidth = lw * 2;
      ctx.strokeRect(x0, y0, 8 * step, 9 * step);

      // 九宫斜线
      ctx.lineWidth = lw;
      [[3, 0], [5, 0], [3, 7], [5, 7]].forEach(function (c) {
        var a = [x0 + c[0] * step, y0 + c[1] * step];
        var b = [x0 + (c[0] === 3 ? 5 : 3) * step, y0 + (c[1] + 2) * step];
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      });

      // 河界文字
      ctx.fillStyle = 'rgba(60,36,10,.45)';
      ctx.font = '600 ' + (step * 0.42).toFixed(1) + 'px "PingFang SC","Microsoft YaHei",serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var midY = y0 + 4.5 * step;
      ctx.fillText('楚 河', x0 + 1.8 * step, midY);
      ctx.fillText('汉 界', x0 + 6.2 * step, midY);

      // 棋子
      for (var yy = 0; yy < 10; yy++) {
        for (var xx = 0; xx < 9; xx++) {
          var ch = st.board[yy * 9 + xx];
          if (ch === '.') { continue; }
          drawPiece(ctx, x0 + xx * step, y0 + yy * step, r, ch);
        }
      }

      // 最后一手：起止两个圈
      if (st.last && st.last.length >= 4) {
        [[st.last[0], st.last[1]], [st.last[2], st.last[3]]].forEach(function (c, idx) {
          var p = [x0 + c[0] * step, y0 + c[1] * step];
          ctx.beginPath();
          ctx.arc(p[0], p[1], r * 1.16, 0, Math.PI * 2);
          ctx.strokeStyle = idx === 1 ? 'rgba(255,86,86,.95)' : 'rgba(37,200,221,.8)';
          ctx.lineWidth = Math.max(2, r * 0.13);
          ctx.setLineDash(idx === 1 ? [] : [r * 0.4, r * 0.3]);
          ctx.stroke();
          ctx.setLineDash([]);
        });
      }

      // 选中框 + 可走点
      if (view.sel) {
        var sp = [x0 + view.sel.x * step, y0 + view.sel.y * step];
        ctx.beginPath();
        ctx.arc(sp[0], sp[1], r * 1.22, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(37,200,221,.95)';
        ctx.lineWidth = Math.max(2, r * 0.16);
        ctx.stroke();
        (view.targets || []).forEach(function (t) {
          var tp = [x0 + t[0] * step, y0 + t[1] * step];
          ctx.beginPath();
          if (st.board[t[1] * 9 + t[0]] !== '.') {
            ctx.arc(tp[0], tp[1], r * 1.15, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(242,85,90,.85)';
            ctx.lineWidth = Math.max(2, r * 0.13);
            ctx.stroke();
          } else {
            ctx.arc(tp[0], tp[1], r * 0.24, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(37,200,221,.75)';
            ctx.fill();
          }
        });
      }

      // AI 提示
      if (view.hint && view.hint.from) {
        var hp = [x0 + view.hint.from[0] * step, y0 + view.hint.from[1] * step];
        ctx.beginPath();
        ctx.arc(hp[0], hp[1], r * 1.2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(37,200,221,.95)';
        ctx.lineWidth = Math.max(2, r * 0.14);
        ctx.stroke();
        var tp = [x0 + view.hint.x * step, y0 + view.hint.y * step];
        ctx.beginPath();
        ctx.arc(tp[0], tp[1], r * 1.05, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(37,200,221,.95)';
        ctx.setLineDash([r * 0.4, r * 0.3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  };

  function drawPiece(ctx, cx, cy, r, ch) {
    var side = sideOf(ch);
    var name = NAMES[ch.toUpperCase()][side];

    ctx.save();
    ctx.shadowColor = 'rgba(40,22,4,.45)';
    ctx.shadowBlur = r * 0.35;
    ctx.shadowOffsetY = r * 0.12;
    var g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.36, r * 0.1, cx, cy, r * 1.05);
    g.addColorStop(0, '#fffdf6');
    g.addColorStop(0.62, '#f6e9cd');
    g.addColorStop(1, '#e0c89b');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = side === 0 ? 'rgba(190,40,40,.75)' : 'rgba(40,40,50,.75)';
    ctx.lineWidth = Math.max(1.2, r * 0.1);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
    ctx.strokeStyle = side === 0 ? 'rgba(190,40,40,.35)' : 'rgba(40,40,50,.32)';
    ctx.lineWidth = Math.max(1, r * 0.05);
    ctx.stroke();

    ctx.fillStyle = side === 0 ? '#b52626' : '#232633';
    ctx.font = '700 ' + (r * 1.18).toFixed(1) + 'px "STKaiti","KaiTi","PingFang SC","Microsoft YaHei",serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, cx, cy + r * 0.04);
  }

  G.chessInternal = {
    legalMoves: legalMoves, inCheck: inCheck, pseudo: pseudo,
    INIT: INIT, evalBoard: evalBoard, sideOf: sideOf
  };
})();
