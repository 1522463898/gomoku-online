/* ==========================================================================
   游戏模块公共部分：棋盘几何计算 + 小工具
   每个游戏模块都暴露同一套接口（见 gomoku.js / go.js / chess.js）
   ========================================================================== */
(function () {
  'use strict';

  // Web Worker 里没有 window，统一用 HOST 访问宿主全局
  var HOST = (typeof window !== 'undefined') ? window : self;

  var G = HOST.GmkGames = HOST.GmkGames || {};

  /**
   * 计算棋盘几何。
   *   layout = 'intersection'：棋子落在交叉点上（五子棋、围棋）
   *   layout = 'cell'        ：棋子落在格子里（象棋）
   * 返回 {size, cols, rows, step, padX, padY, x0, y0, r}
   *   x0/y0 是第 0 列/行 的基准坐标（交点或格子中心）
   */
  G.geo = function (size, cols, rows, layout) {
    if (layout === 'cell') {
      var step = size / (Math.max(cols, rows) + 1.6);
      var bw = step * cols;
      var bh = step * rows;
      return {
        size: size, cols: cols, rows: rows, step: step, layout: layout,
        x0: (size - bw) / 2 + step / 2,
        y0: (size - bh) / 2 + step / 2,
        padX: (size - bw) / 2,
        padY: (size - bh) / 2,
        r: step * 0.42
      };
    }
    var st = size / (Math.max(cols, rows) + 1.7);
    return {
      size: size, cols: cols, rows: rows, step: st, layout: 'intersection',
      x0: (size - st * (cols - 1)) / 2,
      y0: (size - st * (rows - 1)) / 2,
      padX: (size - st * (cols - 1)) / 2,
      padY: (size - st * (rows - 1)) / 2,
      r: st * 0.44
    };
  };

  /** 交点/格子中心 → 像素坐标 */
  G.xy = function (geo, x, y) {
    return [geo.x0 + x * geo.step, geo.y0 + y * geo.step];
  };

  /** 像素 → 最近的交点/格子（越界返回 null） */
  G.cellAt = function (geo, px, py) {
    var x = Math.round((px - geo.x0) / geo.step);
    var y = Math.round((py - geo.y0) / geo.step);
    if (x < 0 || x >= geo.cols || y < 0 || y >= geo.rows) {
      return null;
    }
    if (geo.layout === 'intersection') {
      var p = G.xy(geo, x, y);
      var d = Math.sqrt((px - p[0]) * (px - p[0]) + (py - p[1]) * (py - p[1]));
      if (d > geo.step * 0.62) {
        return null;
      }
    }
    return { x: x, y: y };
  };

  /** 木质棋盘底色（三个游戏共用） */
  G.wood = function (ctx, s) {
    var g = ctx.createLinearGradient(0, 0, s, s);
    g.addColorStop(0, '#e9cd9b');
    g.addColorStop(0.42, '#dcb87f');
    g.addColorStop(0.72, '#d0a765');
    g.addColorStop(1, '#c0954f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);

    ctx.save();
    ctx.globalAlpha = 0.055;
    ctx.strokeStyle = '#5c3a15';
    for (var i = 0; i < 14; i++) {
      var y0 = (i / 14) * s + (i % 3) * 7;
      ctx.lineWidth = 1 + (i % 4) * 0.7;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.bezierCurveTo(s * 0.3, y0 + 16, s * 0.6, y0 - 14, s, y0 + 6);
      ctx.stroke();
    }
    ctx.restore();

    var v = ctx.createRadialGradient(s * 0.5, s * 0.45, s * 0.22, s * 0.5, s * 0.5, s * 0.8);
    v.addColorStop(0, 'rgba(255,255,255,.10)');
    v.addColorStop(0.65, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(72,42,10,.30)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, s, s);
  };

  /** 黑白棋子（五子棋 / 围棋共用） */
  G.stone = function (ctx, cx, cy, r, color) {
    ctx.save();
    ctx.shadowColor = 'rgba(40,22,4,.5)';
    ctx.shadowBlur = r * 0.42;
    ctx.shadowOffsetY = r * 0.16;
    var g = ctx.createRadialGradient(cx - r * 0.36, cy - r * 0.42, r * 0.08, cx, cy, r * 1.08);
    if (color === 0) {
      g.addColorStop(0, '#7c869b');
      g.addColorStop(0.32, '#333c52');
      g.addColorStop(1, '#080c18');
    } else {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.52, '#f2f5fb');
      g.addColorStop(1, '#bcc6da');
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx - r * 0.32, cy - r * 0.36, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = color === 0 ? 'rgba(255,255,255,.30)' : 'rgba(255,255,255,.92)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = color === 0 ? 'rgba(255,255,255,.13)' : 'rgba(30,40,60,.16)';
    ctx.lineWidth = Math.max(1, r * 0.07);
    ctx.stroke();
  };

  /** 坐标文字（五子棋/围棋用：字母 + 数字） */
  var LET = 'ABCDEFGHJKLMNOPQRST';
  G.coordName = function (x, y, n) {
    return (LET[x] || '?') + (n - y);
  };
})();
