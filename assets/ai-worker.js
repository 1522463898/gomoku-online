/* ==========================================================================
   引擎后台线程：按游戏分发 AI 走子与胜率评估，避免阻塞界面
   ========================================================================== */
'use strict';

importScripts('engine.js', 'games/common.js', 'games/gomoku.js', 'games/go.js', 'games/chess.js');

// 版本号：改了通信协议就 +1。主线程会握手校验，
// 这样即使浏览器缓存了旧 Worker，也能被识别出来并自动绕过。
var WORKER_VERSION = 4;

var G = self.GmkGames;
if (!G || !self.GomokuEngine) {
  throw new Error('引擎加载失败');
}

// 主动报版本
self.postMessage({ type: 'hello', v: WORKER_VERSION });

function mod(game) {
  var m = G[game];
  if (!m) { throw new Error('未知游戏：' + game); }
  return m;
}

self.onmessage = function (ev) {
  var d = ev.data || {};
  var id = d.id;
  try {
    // 兼容旧版主线程发来的 {board, side} —— 双方版本不一致时也不至于直接报错
    if (!d.state && d.board) {
      d.state = { n: 15, board: d.board, moves: [], last: null };
      d.game = 'gomoku';
    }
    if (d.v !== WORKER_VERSION) {
      self.postMessage({ id: id, ok: false, error: 'Worker 协议版本不符（' + d.v + ' ≠ ' + WORKER_VERSION + '）', stack: '' });
      return;
    }
    var g = mod(d.game || 'gomoku');

    if (d.type === 'move') {
      var mv = g.ai(d.state, d.side, d.level, d.seed);
      self.postMessage({ id: id, ok: true, type: 'move', move: mv });
      return;
    }

    if (d.type === 'eval') {
      var r = g.evaluate(d.state);
      if (r && r.best && g.moveLabel) {
        try {
          var bm = r.bestMove || [r.best.x, r.best.y];
          r.bestLabel = g.moveLabel(bm, (d.state.moves || []).length, d.state);
        } catch (e) { /* 记谱失败不影响胜率 */ }
      }
      self.postMessage({ id: id, ok: true, type: 'eval', eval: r });
      return;
    }

    if (d.type === 'heat') {
      var pr = self.GomokuEngine.pointProbs(d.state.board, d.side, { depth: 2, time: 900, width: 60 });
      self.postMessage({ id: id, ok: true, type: 'heat', heat: { moves: pr.moves, blackWin: pr.blackWin } });
      return;
    }

    self.postMessage({ id: id, ok: false, error: '未知任务类型' });
  } catch (err) {
    self.postMessage({
      id: id, ok: false,
      error: String((err && err.message) || err),
      stack: String((err && err.stack) || '')     // 带上堆栈，否则线上只能看到一句 message
    });
  }
};
