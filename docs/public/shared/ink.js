/*!
 * Ink —— 手写笔迹引擎（框架无关，零依赖）
 * 从 ai-scratch-paper 的 ScratchPaper.vue 里抽出来的「书写能力」，
 * 去掉了套索裁剪、多页、贴图、背景模式切换等产品功能，只保留：
 *   落笔 → 压感笔画 → 橡皮 → 撤销/重做 → 导出 PNG → 序列化
 *
 * 用法：
 *   var ink = Ink.create({ container: el });          // 自动建 canvas 并铺满容器
 *   ink.setTool('pen' | 'eraser-point' | 'eraser-stroke');
 *   ink.undo(); ink.redo(); ink.clear();
 *   var data = ink.toJSON();   ink.load(data); 
 *   ink.on('change', function () { 存进 IndexedDB });
 *
 * 坐标系：笔迹存「逻辑坐标」（默认 1000×1414），跟屏幕像素无关，
 *        换设备、换抽屉宽度都按比例还原，不会变形。
 * 笔迹格式：{ t:'p'|'e', c:'#333', w:2.4, p:[[x, y, 压力], ...] }
 *          t = pen / eraser；坐标保留 1 位小数，压力 2 位，省同步流量。
 */
(function (root, factory) {
  var Ink = factory();
  if (typeof module === 'object' && module.exports) module.exports = Ink;
  if (root) root.Ink = Ink;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ============ 常量 ============ */

  var DEFAULTS = {
    width: 1000,          // 逻辑页宽（笔迹坐标基准）
    height: 1414,         // 逻辑页高（A4 比例，改成 1400 也行）
    color: '#1f2430',
    size: 3,              // 基础笔宽（逻辑单位）。1000 宽的页面上约等于 0.3% 页宽
    tool: 'pen',          // pen | eraser-point | eraser-stroke
    bg: 'blank',          // blank | grid | dark
    penOnly: false,       // true = 只认触控笔，手指不画（防手掌误触）
    readOnly: false,
    minMove: 0.6,         // 采点最小间距（逻辑单位），太密没意义只费流量
    maxDpr: 3,            // 最高按 3 倍分辨率渲染，再高只是浪费
    maxHistory: 200,
    gridStep: 40,
    shapeSnap: true,       // 一笔成形：抬手时把歪的一笔换成直线/矩形/椭圆
    exportScale: 2
  };

  var ERASER_POINT_SCALE = 4;   // 点擦的笔宽 = 笔宽 × 4

  /* ============ 绘制原语（纯函数，便于复用） ============ */

  /** 压力 → 实际线宽。0.5 为中性，压得重更粗 */
  function widthOf(stroke, pressure) {
    var pr = typeof pressure === 'number' && pressure > 0 ? pressure : 0.5;
    return Math.max(0.4, (stroke.w || 2.4) * (0.5 + pr));
  }

  /** 单点（点一下）→ 一个圆点 */
  function paintDot(ctx, stroke, pt) {
    var w = widthOf(stroke, pt[2]);
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], w / 2, 0, Math.PI * 2);
    ctx.fillStyle = stroke.t === 'e' ? '#000' : stroke.c || '#333';
    ctx.fill();
  }

  /** 画第 i 段（i 从 1 开始）。二次曲线过渡中点，线头线尾圆润 */
  function paintSegment(ctx, stroke, i) {
    var pts = stroke.p;
    var a = pts[i - 1];
    var b = pts[i];
    ctx.lineWidth = widthOf(stroke, b[2]);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    var mx = (a[0] + b[0]) / 2;
    var my = (a[1] + b[1]) / 2;
    ctx.quadraticCurveTo(a[0], a[1], mx, my);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  /** 整笔画完（重绘时用） */
  function paintStroke(ctx, stroke) {
    if (!stroke || !stroke.p || !stroke.p.length) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = stroke.t === 'e' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = stroke.t === 'e' ? 'rgba(0,0,0,1)' : stroke.c || '#333';
    if (stroke.p.length === 1) paintDot(ctx, stroke, stroke.p[0]);
    for (var i = 1; i < stroke.p.length; i++) paintSegment(ctx, stroke, i);
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ---------- 一笔成形 ----------
     抬手时跑一次：歪的一笔能不能认成直线 / 矩形 / 椭圆。
     判据都按笔画自身尺寸归一，和屏幕分辨率、笔宽无关。
     认不出就返回 null，保留手绘。 */
  function snapShape(stroke) {
    var pts = stroke.p;
    if (!pts || pts.length < 6) return null;      // 点、短撇不参与

    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var path = 0, i, dx, dy;
    for (i = 0; i < pts.length; i++) {
      var x = pts[i][0], y = pts[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (i) {
        dx = x - pts[i - 1][0];
        dy = y - pts[i - 1][1];
        path += Math.sqrt(dx * dx + dy * dy);
      }
    }
    var w = maxX - minX, h = maxY - minY;
    var diag = Math.sqrt(w * w + h * h);
    if (diag < 26) return null;                       // 一笔太短，别自作聪明

    var p0 = pts[0], pn = pts[pts.length - 1];
    var chord = Math.sqrt(Math.pow(pn[0] - p0[0], 2) + Math.pow(pn[1] - p0[1], 2));

    /* 成形后的粗细要跟原来那一笔一致：
       手写的线宽随压力在 0.5~1.5 倍之间浮动，如果图形统一按 0.5 描，
       横线会比旁边的字粗一截（看着像换了一支笔）。所以先算出这一笔的
       平均有效线宽，反解成压力值，图形上每个点都用它。 */
    var sw = stroke.w || 2.4, sumW = 0;
    for (i = 0; i < pts.length; i++) sumW += widthOf(stroke, pts[i][2]);
    var avgPr = sumW / pts.length / sw - 0.5;
    if (!(avgPr > 0.05)) avgPr = 0.05;
    if (avgPr > 0.95) avgPr = 0.95;

    var mk = function (points) {
      var out = [], j;
      for (j = 0; j < points.length; j++) out.push([points[j][0], points[j][1], avgPr]);
      return { t: 'p', c: stroke.c, w: stroke.w, shape: 1, pr: round(avgPr, 3), p: out };
    };

    if (chord > diag * 0.25) {
      // 不闭合：够直才算直线（V 字、勾、撇都过不了这一关）
      if (chord / path > 0.94) {
        return mk([[p0[0], p0[1], 0.5], [pn[0], pn[1], 0.5]]);
      }
      return null;
    }

    // 闭合：贴着外接矩形的四条边 → 矩形
    if (diag < 70) return null;   // 小圈多半是字的部件（口/日），不改成图形
    var tol = Math.max(4, Math.min(w, h) * 0.08);
    var onEdge = 0;
    for (i = 0; i < pts.length; i++) {
      var px = pts[i][0], py = pts[i][1];
      if (Math.abs(px - minX) <= tol || Math.abs(px - maxX) <= tol ||
          Math.abs(py - minY) <= tol || Math.abs(py - maxY) <= tol) onEdge++;
    }
    if (onEdge / pts.length > 0.85 && w > 24 && h > 24) {
      return mk([[minX, minY, 0.5], [maxX, minY, 0.5], [maxX, maxY, 0.5], [minX, maxY, 0.5], [minX, minY, 0.5]]);
    }

    // 闭合且「到中心差不多远」→ 圆 / 椭圆
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    var sum = 0, sum2 = 0, r;
    for (i = 0; i < pts.length; i++) {
      dx = pts[i][0] - cx;
      dy = pts[i][1] - cy;
      r = Math.sqrt(dx * dx + dy * dy);
      sum += r;
      sum2 += r * r;
    }
    var mean = sum / pts.length;
    if (mean < 12) return null;
    var sd = Math.sqrt(Math.max(0, sum2 / pts.length - mean * mean));
    if (sd / mean < 0.16) {
      var rx = w / 2 || 1, ry = h / 2 || 1, out = [], N = 64;
      for (i = 0; i <= N; i++) {
        var a = i / N * Math.PI * 2;
        out.push([round(cx + Math.cos(a) * rx, 1), round(cy + Math.sin(a) * ry, 1), 0.5]);
      }
      return mk(out);
    }
    return null;
  }

  /** 点到线段的距离平方（整笔擦的命中判定用） */
  function dist2ToSegment(px, py, ax, ay, bx, by) {
    var dx = bx - ax;
    var dy = by - ay;
    var len2 = dx * dx + dy * dy;
    var t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    var cx = ax + t * dx - px;
    var cy = ay + t * dy - py;
    return cx * cx + cy * cy;
  }

  function round(v, n) {
    var k = Math.pow(10, n);
    return Math.round(v * k) / k;
  }

  /* ============ Ink ============ */

  function Ink(opts) {
    if (!(this instanceof Ink)) return new Ink(opts);
    opts = opts || {};

    this.opts = {};
    for (var k in DEFAULTS) this.opts[k] = k in opts ? opts[k] : DEFAULTS[k];

    this.doc = {
      width: this.opts.width,
      height: this.opts.height,
      strokes: []
    };

    this._handlers = {};
    this._undo = [];
    this._redo = [];
    this._live = null;        // 正在画的那一笔
    this._pointerId = null;
    this._penTap = false;     // 这一笔是不是「笔尖点一下」
    this._cssW = 0;
    this._dpr = 1;
    this._k = 1;
    this.sel = [];          // 框选中的笔画下标
    this._lasso = null;     // 正在画的套索
    this._drag = null;      // 正在拖动的选中块

    this._mount(opts);
  }

  /* ---------- 挂载与布局 ---------- */

  Ink.prototype._mount = function (opts) {
    var self = this;
    var host = opts.container || null;
    var canvas = opts.canvas || null;
    var doc = (typeof document !== 'undefined') ? document : null;

    if (!canvas) {
      if (!doc) throw new Error('Ink: 非浏览器环境必须传 canvas');
      canvas = doc.createElement('canvas');
      /* 两层：底下画白纸+网格，上面只画笔迹（永远是透明的）。
         橡皮用 destination-out 只擦笔迹层，擦出来的洞能看见下面的格子，
         而不是把纸擦成一块白斑。 */
      var stack = doc.createElement('div');
      stack.style.position = 'relative';
      stack.style.lineHeight = '0';
      this._bgCanvas = doc.createElement('canvas');
      var bs = this._bgCanvas.style;
      bs.position = 'absolute';
      bs.left = '0';
      bs.top = '0';
      bs.width = '100%';
      bs.height = '100%';
      bs.pointerEvents = 'none';
      bs.zIndex = '0';
      /* 笔迹层必须是定位元素且 z-index 更高：不然绝对定位的背景层会盖在它上面 */
      canvas.style.position = 'relative';
      canvas.style.zIndex = '1';
      /* 第三层：只画套索和选中高亮。它有独立 canvas，
         所以既不会进笔迹模型，也不会被 toDataURL 导出。 */
      this._ovCanvas = doc.createElement('canvas');
      var os = this._ovCanvas.style;
      os.position = 'absolute';
      os.left = '0';
      os.top = '0';
      os.width = '100%';
      os.height = '100%';
      os.pointerEvents = 'none';
      os.zIndex = '2';
      stack.appendChild(this._bgCanvas);
      stack.appendChild(canvas);
      stack.appendChild(this._ovCanvas);
      if (host) host.appendChild(stack);
      this._stack = stack;
    }
    this.canvas = canvas;
    this.host = host || canvas.parentNode || null;
    this.ctx = canvas.getContext('2d');
    this.bgCtx = this._bgCanvas ? this._bgCanvas.getContext('2d') : null;
    this._ovCtx = this._ovCanvas ? this._ovCanvas.getContext('2d') : null;

    canvas.style.display = 'block';
    this._applyTouchAction();
    canvas.style.webkitUserSelect = 'none';
    canvas.style.userSelect = 'none';

    // 只认 pointer 事件；pointerleave 不结束笔画（用 setPointerCapture 兜住出界）
    this._onDown = function (e) { self._pointerDown(e); };
    this._onMove = function (e) { self._pointerMove(e); };
    this._onUp = function (e) { self._pointerUp(e); };
    canvas.addEventListener('pointerdown', this._onDown);
    canvas.addEventListener('pointermove', this._onMove);
    canvas.addEventListener('pointerup', this._onUp);
    canvas.addEventListener('pointercancel', this._onUp);

    this._onResize = function () { self.relayout(); };
    if (typeof ResizeObserver !== 'undefined' && this.host) {
      this._ro = new ResizeObserver(this._onResize);
      this._ro.observe(this.host);
    }
    if (typeof window !== 'undefined') window.addEventListener('resize', this._onResize);

    this.relayout();
  };

  /** （重新）计算画布像素尺寸与坐标缩放，然后整页重绘 */
  Ink.prototype.relayout = function () {
    var doc = this.doc;
    var host = this.host;
    var cssW = host && host.clientWidth ? host.clientWidth : doc.width;
    if (!cssW || cssW < 1) cssW = doc.width;

    // 高度按逻辑比例算，不取整：取整会让 x / y 两个方向的缩放不一致，
    // 页底的笔迹就会偏一点点
    var cssH = cssW * doc.height / doc.width;
    var dpr = Math.min(
      this.opts.maxDpr,
      (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    );
    var pxW = Math.max(1, Math.round(cssW * dpr));
    var pxH = Math.max(1, Math.round(cssH * dpr));

    var c = this.canvas;
    c.style.width = '100%';
    c.style.height = cssH + 'px';
    if (c.width !== pxW) c.width = pxW;
    if (c.height !== pxH) c.height = pxH;
    if (this._bgCanvas) {
      if (this._bgCanvas.width !== pxW) this._bgCanvas.width = pxW;
      if (this._bgCanvas.height !== pxH) this._bgCanvas.height = pxH;
    }
    if (this._ovCanvas && (this._ovCanvas.width !== pxW || this._ovCanvas.height !== pxH)) {
      this._ovCanvas.width = pxW;
      this._ovCanvas.height = pxH;
    }

    this._cssW = cssW;
    this._dpr = dpr;
    this._k = pxW / doc.width;

    this._paintBgAll();
    this.redraw();
    this._emit('resize', { width: cssW, height: cssH });
  };

  /* ---------- 绘制 ---------- */

  Ink.prototype._paintBg = function (ctx) {
    var doc = this.doc;
    var bg = this.opts.bg;
    if (bg !== 'blank') {
      ctx.fillStyle = bg === 'dark' ? '#111119' : '#ffffff';
      ctx.fillRect(0, 0, doc.width, doc.height);
    }
    if (bg === 'grid' || bg === 'dark') {
      var step = this.opts.gridStep;
      ctx.strokeStyle = bg === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
      ctx.lineWidth = 1;
      var x, y;
      for (x = 0; x <= doc.width; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, doc.height);
        ctx.stroke();
      }
      for (y = 0; y <= doc.height; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(doc.width, y);
        ctx.stroke();
      }
    }
  };

  /** 把白纸/网格铺到背景层。笔迹层不碰它，所以擦笔迹不会擦掉格子 */
  Ink.prototype._paintBgAll = function () {
    var c = this._bgCanvas;
    if (!c || !this.bgCtx) return;
    var ctx = this.bgCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if (!this._k) return;
    ctx.setTransform(this._k, 0, 0, this._k, 0, 0);
    this._paintBg(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  /** 整页重绘：只在 载入 / 撤销 / 改尺寸 / 换背景 时用，落笔不走这里 */
  Ink.prototype.redraw = function () {
    var ctx = this.ctx;
    var c = this.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if (!this._k) return;
    ctx.setTransform(this._k, 0, 0, this._k, 0, 0);
    if (!this._bgCanvas) this._paintBg(ctx);   /* 只有一张 canvas 的老用法：背景仍画在一起 */
    var strokes = this.doc.strokes;
    for (var i = 0; i < strokes.length; i++) paintStroke(ctx, strokes[i]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this._paintOv();
  };

  /* ---------- 坐标与事件 ---------- */

  Ink.prototype._toDoc = function (evt) {
    var rect = this.canvas.getBoundingClientRect();
    var w = rect.width || 1;
    var h = rect.height || 1;
    var x = (evt.clientX - rect.left) / w * this.doc.width;
    var y = (evt.clientY - rect.top) / h * this.doc.height;
    // 手指/笔划出画布时别把坐标记到天边去，留一点余量即可
    var padX = 100;
    var padY = 100;
    if (x < -padX) x = -padX;
    if (x > this.doc.width + padX) x = this.doc.width + padX;
    if (y < -padY) y = -padY;
    if (y > this.doc.height + padY) y = this.doc.height + padY;
    var p = evt.pressure;
    if (!(p > 0)) p = 0.5;
    if (r(p) === 0) p = 0.5;
    return [r(x), r(y), r(p, 2)];
  };

  function r(v, n) { return round(v, n || 1); }

  Ink.prototype._pointerDown = function (evt) {
    if (this.opts.readOnly) return;
    // 框选要用手指圈（只认笔时手指被放去滚纸，这里放行）
    if (this.opts.penOnly && evt.pointerType !== 'pen' && this.opts.tool !== 'select') return;
    if (evt.pointerType === 'mouse' && evt.button !== 0) return;   // 只认左键

    evt.preventDefault();
    try { this.canvas.setPointerCapture(evt.pointerId); } catch (e) { /* 老浏览器忽略 */ }

    var pt = this._toDoc(evt);

    if (this.opts.tool === 'select') { this._selDown(pt, evt.pointerId); return; }

    // 整笔擦：点中哪条删哪条，不产生新笔迹
    if (this.opts.tool === 'eraser-stroke') {
      this._eraseAt(pt[0], pt[1]);
      return;
    }

    var isEraser = this.opts.tool === 'eraser-point';
    var stroke = {
      t: isEraser ? 'e' : 'p',
      c: this.opts.color,
      w: isEraser ? this.opts.size * ERASER_POINT_SCALE : this.opts.size,
      p: [pt]
    };

    this._live = stroke;
    this._pointerId = evt.pointerId;
    this._penTap = evt.pointerType === 'pen';

    // 先画个点，落笔即有反馈（手感的关键）
    var ctx = this.ctx;
    ctx.setTransform(this._k, 0, 0, this._k, 0, 0);
    ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
    ctx.fillStyle = isEraser ? '#000' : stroke.c;
    paintDot(ctx, stroke, pt);
    ctx.globalCompositeOperation = 'source-over';
  };

  Ink.prototype._pointerMove = function (evt) {
    if (!this._pointerId) { this._selHover(evt); return; }   /* 没按下：只换光标 */
    if (evt.pointerId !== this._pointerId) return;
    if (this.opts.tool === 'select') { this._selMove(evt); return; }
    if (!this._live) return;
    evt.preventDefault();

    // 关键：一帧内的合并事件全部取出，120Hz 笔迹才不掉点
    var list = (evt.getCoalescedEvents && evt.getCoalescedEvents()) || null;
    if (!list || !list.length) list = [evt];

    var ctx = this.ctx;
    ctx.setTransform(this._k, 0, 0, this._k, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    var stroke = this._live;
    ctx.globalCompositeOperation = stroke.t === 'e' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = stroke.t === 'e' ? 'rgba(0,0,0,1)' : stroke.c;

    var minMove = this.opts.minMove;
    var pts = stroke.p;
    for (var i = 0; i < list.length; i++) {
      var pt = this._toDoc(list[i]);
      var last = pts[pts.length - 1];
      var dx = pt[0] - last[0];
      var dy = pt[1] - last[1];
      if (dx * dx + dy * dy < minMove * minMove) continue;
      pts.push(pt);
      // 增量绘制：只画这一小段，不做整页重绘
      paintSegment(ctx, stroke, pts.length - 1);
    }
    ctx.globalCompositeOperation = 'source-over';
  };

  Ink.prototype._pointerUp = function (evt) {
    if (evt.pointerId !== this._pointerId) return;
    if (this.opts.tool === 'select') { this._selUp(); return; }
    if (!this._live) return;
    var stroke = this._live;
    this._live = null;
    this._pointerId = null;
    try { this.canvas.releasePointerCapture(evt.pointerId); } catch (e) { /* 忽略 */ }

    // 只有「一个点」的处理：
    //   橡皮点一下要留下擦痕（否则屏幕上闪现又消失，很奇怪）
    //   笔尖点一下是真实笔意（小数点、i 的点），保留
    //   手指/鼠标误触不留痕
    var isTap = stroke.p.length < 2;
    if (isTap && stroke.t !== 'e' && !this._penTap) {
      this.redraw();
      return;
    }
    this._penTap = false;

    // 一笔成形：抬手时把歪歪扭扭的一笔换成标准图形（页面上可以关）
    var snapped = null;
    if (this.opts.shapeSnap && stroke.t === 'p') snapped = snapShape(stroke);
    if (snapped) stroke = snapped;

    this.doc.strokes.push(stroke);
    // 把 stroke 一起存进历史：撤销后再重做要靠它把这一笔放回去
    this._undo.push({ op: 'add', index: this.doc.strokes.length - 1, stroke: stroke });
    this._trimHistory();
    this._redo.length = 0;

    this._emit('stroke', stroke);
    this._emit('change', this.doc.strokes.length);
    // 成形是把笔画中途换掉了，画布上还留着刚才手绘的毛刺，重绘一次擦干净
    if (snapped) this.redraw();
  };

  /* ---------- 橡皮（整笔擦） ---------- */

  Ink.prototype._eraseAt = function (x, y) {
    var strokes = this.doc.strokes;
    var hitPad = Math.max(6, this.opts.size * 2);
    for (var i = strokes.length - 1; i >= 0; i--) {
      var s = strokes[i];
      if (s.t === 'e' || !s.p) continue;
      var reach = hitPad + (s.w || 2);
      var pts = s.p;
      // 先用包围盒粗筛，避免每笔都逐点算
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var j = 0; j < pts.length; j++) {
        if (pts[j][0] < minX) minX = pts[j][0];
        if (pts[j][0] > maxX) maxX = pts[j][0];
        if (pts[j][1] < minY) minY = pts[j][1];
        if (pts[j][1] > maxY) maxY = pts[j][1];
      }
      if (x < minX - reach || x > maxX + reach || y < minY - reach || y > maxY + reach) continue;

      var hit = false;
      if (pts.length === 1) {
        var dx = pts[0][0] - x, dy = pts[0][1] - y;
        hit = dx * dx + dy * dy <= reach * reach;
      } else {
        for (var m = 1; m < pts.length && !hit; m++) {
          if (dist2ToSegment(x, y, pts[m - 1][0], pts[m - 1][1], pts[m][0], pts[m][1]) <= reach * reach) hit = true;
        }
      }
      if (hit) {
        strokes.splice(i, 1);
        this._undo.push({ op: 'remove', index: i, stroke: s });
        this._trimHistory();
        this._redo.length = 0;
        this.redraw();
        this._emit('change', strokes.length);
        return true;
      }
    }
    return false;
  };

  /* ---------- 框选 ----------
     套索圈住的笔画可以被删、换色、拖动。选中只存下标，
     高亮和套索画在独立的覆盖层上，既不进笔迹模型，也不会被导出。 */

  function cloneStroke(s) {
    var p = [];
    for (var i = 0; i < s.p.length; i++) {
      var q = s.p[i];
      p.push([q[0], q[1], q[2] === undefined ? 0.5 : q[2]]);
    }
    var o = { t: s.t, c: s.c, w: s.w, p: p };
    if (s.shape) o.shape = s.shape;
    return o;
  }

  /* 射线法：点是否在多边形内 */
  function pointInPoly(x, y, poly) {
    var inside = false, n = poly.length;
    for (var i = 0, j = n - 1; i < n; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  /* 线段相交（快速排斥 + 跨立） */
  function segCross(a, b, c, d) {
    function cr(o, p, q) {
      var v = (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
      return v > 0 ? 1 : (v < 0 ? -1 : 0);
    }
    var o1 = cr(a, b, c), o2 = cr(a, b, d), o3 = cr(c, d, a), o4 = cr(c, d, b);
    return o1 * o2 < 0 && o3 * o4 < 0;
  }

  Ink.prototype.selectCount = function () { return this.sel.length; };

  /* 页面切页时用来还原某一页之前的选中；不过滤的话会删错笔，所以这里严格校验下标 */
  Ink.prototype.getSelection = function () { return this.sel.slice(); };

  Ink.prototype.setSelection = function (arr) {
    var out = [], s = this.doc.strokes;
    for (var i = 0; arr && i < arr.length; i++) {
      var k = arr[i];
      if (typeof k === 'number' && k >= 0 && k < s.length && out.indexOf(k) < 0) out.push(k);
    }
    this.sel = out;
    this._drag = null;
    this._lasso = null;
    this._paintOv();
    return out.length;
  };

  Ink.prototype.clearSelection = function (quiet) {
    var had = this.sel.length;
    this.sel = [];
    this._drag = null;
    this._lasso = null;
    this._paintOv();
    if (had && !quiet) this._emit('select', 0);
    return had > 0;
  };

  /* 选中笔画的下标（顺手去掉越界的） */
  Ink.prototype._selStrokes = function () {
    var out = [], s = this.doc.strokes;
    for (var i = 0; i < this.sel.length; i++) {
      var k = this.sel[i];
      if (s[k]) out.push(k);
    }
    return out;
  };

  Ink.prototype._selBBox = function () {
    var idx = this._selStrokes();
    if (!idx.length) return null;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < idx.length; i++) {
      var p = this.doc.strokes[idx[i]].p || [];
      for (var j = 0; j < p.length; j++) {
        if (p[j][0] < minX) minX = p[j][0];
        if (p[j][0] > maxX) maxX = p[j][0];
        if (p[j][1] < minY) minY = p[j][1];
        if (p[j][1] > maxY) maxY = p[j][1];
      }
    }
    if (minX === Infinity) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  };

  /* 套索套中的笔画：点落在多边形内，或者线段和多边形边相交 */
  Ink.prototype._hitLasso = function (poly) {
    var out = [], s = this.doc.strokes;
    for (var i = 0; i < s.length; i++) {
      var st = s[i];
      if (!st.p || !st.p.length) continue;
      var hit = false, j;
      for (j = 0; j < st.p.length && !hit; j++) {
        if (pointInPoly(st.p[j][0], st.p[j][1], poly)) hit = true;
      }
      for (j = 1; j < st.p.length && !hit; j++) {
        var a = [st.p[j - 1][0], st.p[j - 1][1]], b = [st.p[j][0], st.p[j][1]];
        for (var k = 0; k < poly.length; k++) {
          if (segCross(a, b, poly[k], poly[(k + 1) % poly.length])) { hit = true; break; }
        }
      }
      if (hit) out.push(i);
    }
    return out;
  };

  Ink.prototype._clearOv = function () {
    if (!this._ovCtx) return;
    var c = this._ovCanvas;
    this._ovCtx.setTransform(1, 0, 0, 1, 0, 0);
    this._ovCtx.clearRect(0, 0, c.width, c.height);
  };

  Ink.prototype._paintOv = function () {
    if (!this._ovCtx || !this._k) return;
    this._clearOv();
    var ctx = this._ovCtx, i, j, k = this._k;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    /* 套索轨迹 */
    if (this._lasso && this._lasso.length > 1) {
      ctx.beginPath();
      ctx.moveTo(this._lasso[0][0], this._lasso[0][1]);
      for (i = 1; i < this._lasso.length; i++) ctx.lineTo(this._lasso[i][0], this._lasso[i][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(102,126,234,.09)';
      ctx.fill();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(102,126,234,.95)';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    /* 选中笔画：外面套一圈半透明蓝 */
    var idx = this._selStrokes();
    if (idx.length) {
      ctx.strokeStyle = 'rgba(102,126,234,.8)';
      ctx.globalAlpha = 0.22;
      for (i = 0; i < idx.length; i++) {
        var st = this.doc.strokes[idx[i]], p = st.p;
        if (!p || !p.length) continue;
        ctx.lineWidth = (st.w || 2) + 5;
        ctx.beginPath();
        ctx.moveTo(p[0][0], p[0][1]);
        if (p.length === 1) ctx.lineTo(p[0][0] + 0.6, p[0][1]);
        for (j = 1; j < p.length; j++) ctx.lineTo(p[j][0], p[j][1]);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      var bb = this._selBBox();
      if (bb) {
        ctx.setLineDash([6, 5]);
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(102,126,234,.9)';
        ctx.strokeRect(bb.x - 8, bb.y - 8, bb.w + 16, bb.h + 16);
        ctx.setLineDash([]);
        /* 四角小白块：拖它就是等比缩放 */
        var hs = this._handleR(), cs = this._handlePts(bb);
        ctx.lineWidth = 1.4 / k;
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = 'rgba(102,126,234,.95)';
        for (i = 0; i < cs.length; i++) {
          ctx.beginPath();
          ctx.rect(cs[i][0] - hs, cs[i][1] - hs, hs * 2, hs * 2);
          ctx.fill();
          ctx.stroke();
        }
        /* 顶边上方一根杆 + 圆把手：拖它旋转 */
        var rk = this._rotKnob(bb);
        ctx.strokeStyle = 'rgba(102,126,234,.9)';
        ctx.lineWidth = 1.4 / k;
        ctx.beginPath();
        ctx.moveTo(bb.x + bb.w / 2, bb.y - 8);
        ctx.lineTo(rk[0], rk[1]);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(rk[0], rk[1], this._handleR() * 1.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  /* 角柄做成固定屏幕尺寸（半径约 5px），不随画布缩放变大 */
  Ink.prototype._handleR = function () { return 5 / (this._k || 1); };

  Ink.prototype._handlePts = function (bb) {
    return [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x + bb.w, bb.y + bb.h], [bb.x, bb.y + bb.h]];
  };

  /* 旋转把手：顶边中点上方的圆点，屏幕尺寸固定 */
  Ink.prototype._rotKnob = function (bb) {
    return [bb.x + bb.w / 2, bb.y - 26 / (this._k || 1)];
  };

  Ink.prototype._hitRot = function (pt, bb) {
    if (!bb) return false;
    var rk = this._rotKnob(bb), tol = this._handleR() * 2.6;
    var dx = pt[0] - rk[0], dy = pt[1] - rk[1];
    return dx * dx + dy * dy <= tol * tol;
  };

  /* 命中哪个角柄；-1 表示没点中 */
  Ink.prototype._hitHandle = function (pt, bb) {
    if (!bb) return -1;
    var cs = this._handlePts(bb), tol = this._handleR() * 2.2;
    for (var i = 0; i < cs.length; i++) {
      if (Math.abs(pt[0] - cs[i][0]) <= tol && Math.abs(pt[1] - cs[i][1]) <= tol) return i;
    }
    return -1;
  };

  /* 悬停只改光标：角柄上斜向缩放、框内 move、其余十字 */
  Ink.prototype._selHover = function (evt) {
    if (!this.canvas) return;
    if (this.opts.tool !== 'select') { this.canvas.style.cursor = ''; return; }
    var bb = this._selBBox();
    if (!bb) { this.canvas.style.cursor = 'crosshair'; return; }
    var pt = this._toDoc(evt);
    if (this._hitRot(pt, bb)) { this.canvas.style.cursor = 'grab'; return; }
    var hi = this._hitHandle(pt, bb);
    if (hi === 0 || hi === 2) { this.canvas.style.cursor = 'nwse-resize'; return; }
    if (hi === 1 || hi === 3) { this.canvas.style.cursor = 'nesw-resize'; return; }
    var inside = pt[0] >= bb.x - 12 && pt[0] <= bb.x + bb.w + 12 &&
                 pt[1] >= bb.y - 12 && pt[1] <= bb.y + bb.h + 12;
    this.canvas.style.cursor = inside ? 'move' : 'crosshair';
  };

  /** 移动时吸附到网格（默认关） */
  Ink.prototype.setGridSnap = function (on) {
    this.opts.gridSnap = !!on;
    return this;
  };

  Ink.prototype._selDown = function (pt, pid) {
    this._pointerId = pid;
    var bb = this._selBBox();
    var items = [], i;
    for (i = 0; i < this.sel.length; i++) {
      var s = this.doc.strokes[this.sel[i]];
      if (s) items.push({ i: this.sel[i], from: cloneStroke(s) });
    }

    /* 旋转把手：绕包围盒中心转 */
    if (this._hitRot(pt, bb) && items.length) {
      this._drag = {
        mode: 'rotate',
        pivot: [bb.x + bb.w / 2, bb.y + bb.h / 2],
        a0: Math.atan2(pt[1] - (bb.y + bb.h / 2), pt[0] - (bb.x + bb.w / 2)),
        items: items,
        moved: false
      };
      return;
    }

    /* 角柄：等比缩放，锚点落在对角上 */
    var hi = this._hitHandle(pt, bb);
    if (hi >= 0 && items.length) {
      var cs = this._handlePts(bb);
      var an = cs[(hi + 2) % 4];        /* 锚点必须是正对角那只角 */
      this._drag = { mode: 'scale', anchor: an, base: [pt[0], pt[1]], items: items, moved: false };
      return;
    }

    /* 框内：整块拖动 */
    if (bb && pt[0] >= bb.x - 12 && pt[0] <= bb.x + bb.w + 12 &&
        pt[1] >= bb.y - 12 && pt[1] <= bb.y + bb.h + 12) {
      this._drag = { mode: 'move', start: pt, bb: bb, items: items, moved: false };
      return;
    }
    this._drag = null;
    this._lasso = [pt];
    this._paintOv();
  };

  Ink.prototype._selMove = function (evt) {
    evt.preventDefault();
    var list = (evt.getCoalescedEvents && evt.getCoalescedEvents()) || null;
    if (!list || !list.length) list = [evt];

    if (this._lasso) {
      for (var i = 0; i < list.length; i++) {
        var p = this._toDoc(list[i]);
        var last = this._lasso[this._lasso.length - 1];
        var dx = p[0] - last[0], dy = p[1] - last[1];
        if (dx * dx + dy * dy >= 9) this._lasso.push(p);
      }
      this._paintOv();
      return;
    }
    var dg = this._drag;
    if (!dg) return;
    var pt = this._toDoc(evt);

    if (dg.mode === 'rotate') {
      var a1 = Math.atan2(pt[1] - dg.pivot[1], pt[0] - dg.pivot[0]);
      var dAng = a1 - dg.a0;
      /* 接近 15 的倍数就吸附，画正的横竖斜最省事 */
      var dDeg = dAng * 180 / Math.PI;
      var near = Math.round(dDeg / 15) * 15;
      if (Math.abs(dDeg - near) < 2.5) dDeg = near;
      dAng = dDeg * Math.PI / 180;
      if (Math.abs(dAng) > 0.008) dg.moved = true;
      if (!dg.moved) return;
      var ca = Math.cos(dAng), sa = Math.sin(dAng);
      for (var k3 = 0; k3 < dg.items.length; k3++) {
        var dst3 = this.doc.strokes[dg.items[k3].i];
        if (!dst3) continue;
        var src3 = dg.items[k3].from, np3 = [];
        for (var j3 = 0; j3 < src3.p.length; j3++) {
          var q3 = src3.p[j3];
          var rx = q3[0] - dg.pivot[0], ry = q3[1] - dg.pivot[1];
          np3.push([
            round(dg.pivot[0] + rx * ca - ry * sa, 1),
            round(dg.pivot[1] + rx * sa + ry * ca, 1),
            q3[2] === undefined ? 0.5 : q3[2]
          ]);
        }
        dst3.p = np3;
      }
      this.redraw();
      return;
    }

    if (dg.mode === 'scale') {
      var vx = dg.base[0] - dg.anchor[0], vy = dg.base[1] - dg.anchor[1];
      var len2 = vx * vx + vy * vy;
      if (len2 < 1) return;
      /* 等比：把指针投影到「锚点 → 原角」这条线上，长度比就是缩放比 */
      var sc = ((pt[0] - dg.anchor[0]) * vx + (pt[1] - dg.anchor[1]) * vy) / len2;
      if (!(sc > 0)) return;
      sc = Math.max(0.1, Math.min(20, sc));
      if (Math.abs(sc - 1) > 0.01) dg.moved = true;
      if (!dg.moved) return;
      for (var k2 = 0; k2 < dg.items.length; k2++) {
        var dst2 = this.doc.strokes[dg.items[k2].i];
        if (!dst2) continue;
        var src2 = dg.items[k2].from, np2 = [];
        for (var j2 = 0; j2 < src2.p.length; j2++) {
          var q2 = src2.p[j2];
          np2.push([
            round(dg.anchor[0] + (q2[0] - dg.anchor[0]) * sc, 1),
            round(dg.anchor[1] + (q2[1] - dg.anchor[1]) * sc, 1),
            q2[2] === undefined ? 0.5 : q2[2]
          ]);
        }
        dst2.p = np2;
      }
      this.redraw();
      return;
    }

    var mx = pt[0] - dg.start[0], my = pt[1] - dg.start[1];
    if (Math.abs(mx) + Math.abs(my) > 0.8) dg.moved = true;
    if (!dg.moved) return;
    if (this.opts.gridSnap && dg.bb) {
      var gs = this.opts.gridStep || 40;
      mx = Math.round((dg.bb.x + mx) / gs) * gs - dg.bb.x;
      my = Math.round((dg.bb.y + my) / gs) * gs - dg.bb.y;
    }
    for (var k = 0; k < dg.items.length; k++) {
      var it = dg.items[k], dst = this.doc.strokes[it.i];
      if (!dst) continue;
      var np = [];
      for (var j = 0; j < it.from.p.length; j++) {
        var q = it.from.p[j];
        np.push([round(q[0] + mx, 1), round(q[1] + my, 1), q[2] === undefined ? 0.5 : q[2]]);
      }
      dst.p = np;
    }
    this.redraw();      /* 整页重绘：拖动不能走增量绘制 */
  };

  Ink.prototype._selUp = function () {
    var pid = this._pointerId;
    this._pointerId = null;
    try { if (pid !== null && pid !== undefined) this.canvas.releasePointerCapture(pid); } catch (e) { /* 忽略 */ }

    if (this._drag) {
      var d = this._drag;
      this._drag = null;
      if (d.moved) {
        var items = [];
        for (var i = 0; i < d.items.length; i++) {
          var cur = this.doc.strokes[d.items[i].i];
          if (!cur) continue;
          items.push({ i: d.items[i].i, from: d.items[i].from, to: cloneStroke(cur) });
        }
        if (items.length) {
          this._undo.push({ op: 'edit', items: items });
          this._trimHistory();
          this._redo.length = 0;
          this._emit('change', this.doc.strokes.length);
        }
      }
      this._paintOv();
      return;
    }

    if (!this._lasso) return;
    var poly = this._lasso;
    this._lasso = null;
    this.sel = poly.length > 2 ? this._hitLasso(poly) : [];
    this._paintOv();
    this._emit('select', this.sel.length);
  };

  /* 删掉选中的笔画（一次撤销全回来） */
  Ink.prototype.deleteSelection = function () {
    var idx = this._selStrokes();
    if (!idx.length) return false;
    idx.sort(function (a, b) { return a - b; });
    var items = [];
    for (var i = idx.length - 1; i >= 0; i--) {
      var st = this.doc.strokes.splice(idx[i], 1)[0];
      items.push({ index: idx[i], stroke: st });
    }
    items.reverse();     /* 升序存，撤销时按升序插回原位 */
    this._undo.push({ op: 'removeMany', items: items });
    this._trimHistory();
    this._redo.length = 0;
    this.sel = [];
    this.redraw();
    this._emit('change', this.doc.strokes.length);
    this._emit('select', 0);
    return true;
  };

  /* 给选中的笔画换颜色 */
  Ink.prototype.recolorSelection = function (color) {
    var idx = this._selStrokes();
    if (!idx.length || !color) return false;
    var items = [];
    for (var i = 0; i < idx.length; i++) {
      var s = this.doc.strokes[idx[i]];
      var before = cloneStroke(s);
      var after = cloneStroke(s);
      after.c = color;
      this.doc.strokes[idx[i]] = after;
      items.push({ i: idx[i], from: before, to: after });
    }
    this._undo.push({ op: 'edit', items: items });
    this._trimHistory();
    this._redo.length = 0;
    this.redraw();
    this._emit('change', this.doc.strokes.length);
    return true;
  };

  /* ---------- 撤销 / 重做（按笔存，不存整页快照） ---------- */

  Ink.prototype._trimHistory = function () {
    var max = this.opts.maxHistory;
    while (this._undo.length > max) this._undo.shift();
  };

  Ink.prototype.undo = function () {
    var e = this._undo.pop();
    if (!e) return false;
    var strokes = this.doc.strokes;
    this.clearSelection();
    if (e.op === 'removeMany') {
      for (var mi = 0; mi < e.items.length; mi++) strokes.splice(e.items[mi].index, 0, e.items[mi].stroke);
      this._redo.push(e);
    } else if (e.op === 'edit') {
      for (var ei = 0; ei < e.items.length; ei++) {
        if (strokes[e.items[ei].i]) strokes[e.items[ei].i] = e.items[ei].from;
      }
      this._redo.push(e);
    } else if (e.op === 'add') {
      if (e.index < strokes.length) strokes.splice(e.index, 1);
      this._redo.push(e);
    } else if (e.op === 'remove') {
      strokes.splice(e.index, 0, e.stroke);
      this._redo.push(e);
    } else if (e.op === 'clear') {
      this.doc.strokes = e.strokes.slice();
      this._redo.push({ op: 'clear', strokes: e.strokes });
    }
    this.redraw();
    this._emit('change', this.doc.strokes.length);
    return true;
  };

  Ink.prototype.redo = function () {
    var e = this._redo.pop();
    if (!e) return false;
    var strokes = this.doc.strokes;
    this.clearSelection();
    if (e.op === 'removeMany') {
      for (var mi = e.items.length - 1; mi >= 0; mi--) strokes.splice(e.items[mi].index, 1);
      this._undo.push(e);
    } else if (e.op === 'edit') {
      for (var ei = 0; ei < e.items.length; ei++) {
        if (strokes[e.items[ei].i]) strokes[e.items[ei].i] = e.items[ei].to;
      }
      this._undo.push(e);
    } else if (e.op === 'add') {
      if (!e.stroke) return false;
      strokes.splice(e.index, 0, e.stroke);
      this._undo.push(e);
    } else if (e.op === 'remove') {
      strokes.splice(e.index, 1);
      this._undo.push(e);
    } else if (e.op === 'clear') {
      this._undo.push({ op: 'clear', strokes: strokes.slice() });
      this.doc.strokes = [];
    }
    this.redraw();
    this._emit('change', this.doc.strokes.length);
    return true;
  };

  Ink.prototype.canUndo = function () { return this._undo.length > 0; };
  Ink.prototype.canRedo = function () { return this._redo.length > 0; };

  /* ---------- 状态 ---------- */

  Ink.prototype.setTool = function (tool) {
    this.opts.tool = tool || 'pen';
    if (this.opts.tool !== 'select') this.clearSelection();
    if (this.canvas) this.canvas.style.cursor = this.opts.tool === 'select' ? 'crosshair' : '';
    this._applyTouchAction();
    this._emit('tool', this.opts.tool);
    return this;
  };
  /** 框选时手指要能画套索，所以不能把纵向滚动留给页面 */
  Ink.prototype._applyTouchAction = function () {
    if (!this.canvas) return;
    if (this.opts.tool === 'select') this.canvas.style.touchAction = 'none';
    else this.canvas.style.touchAction = this.opts.penOnly ? 'pan-y' : 'none';
  };
  Ink.prototype.setColor = function (color) {
    this.opts.color = color;
    return this;
  };
  Ink.prototype.setSize = function (size) {
    this.opts.size = Math.max(0.5, Number(size) || 2.4);
    return this;
  };
  Ink.prototype.setPenOnly = function (on) {
    this.opts.penOnly = !!on;
    // 和 _mount 保持一致：只认笔时手指可以上下滚纸
    this._applyTouchAction();
    return this;
  };
  Ink.prototype.setReadOnly = function (on) {
    this.opts.readOnly = !!on;
    return this;
  };
  /** 'blank' | 'grid' | 'dark' */
  /** 一笔成形开关 */
  Ink.prototype.setShapeSnap = function (v) {
    this.opts.shapeSnap = !!v;
    return this;
  };

  Ink.prototype.setBg = function (bg) {
    this.opts.bg = bg || 'blank';
    this._paintBgAll();
    this.redraw();
    return this;
  };
  Ink.prototype.getBg = function () { return this.opts.bg; };

  Ink.prototype.isEmpty = function () { return this.doc.strokes.length === 0; };
  Ink.prototype.strokeCount = function () { return this.doc.strokes.length; };

  Ink.prototype.clear = function () {
    if (!this.doc.strokes.length) return false;
    var backup = this.doc.strokes.slice();
    this.doc.strokes = [];
    this.sel = [];
    this._drag = null;
    this._lasso = null;
    this._undo.push({ op: 'clear', strokes: backup });
    this._trimHistory();
    this._redo.length = 0;
    this.redraw();
    this._emit('change', 0);
    return true;
  };

  /* ---------- 序列化 ---------- */

  Ink.prototype.toJSON = function () {
    return {
      v: 1,
      w: this.doc.width,
      h: this.doc.height,
      strokes: this.doc.strokes
    };
  };

  Ink.prototype.load = function (data) {
    var d = data || {};
    if (d.w && d.h) {
      this.doc.width = d.w;
      this.doc.height = d.h;
    }
    var src = Array.isArray(d.strokes) ? d.strokes : [];
    var out = [];
    for (var i = 0; i < src.length; i++) {
      var s = src[i];
      if (!s || !Array.isArray(s.p) || !s.p.length) continue;
      out.push({
        t: s.t === 'e' ? 'e' : 'p',
        c: s.c || this.opts.color,
        w: Number(s.w) > 0 ? Number(s.w) : this.opts.size,
        p: s.p
      });
    }
    this.doc.strokes = out;
    this.sel = [];
    this._drag = null;
    this._lasso = null;
    this._undo.length = 0;
    this._redo.length = 0;
    this.relayout();
    this._emit('change', out.length);
    return this;
  };

  /* ---------- 导出 ---------- */

  /**
   * 导出 PNG dataURL
   * @param {{scale?:number, bg?:string|null, transparent?:boolean}} opt
   */
  Ink.prototype.toDataURL = function (opt) {
    opt = opt || {};
    var scale = opt.scale || this.opts.exportScale;
    var doc = this.doc;
    var off = (typeof document !== 'undefined') ? document.createElement('canvas') : null;
    if (!off) return '';
    off.width = Math.max(1, Math.round(doc.width * scale));
    off.height = Math.max(1, Math.round(doc.height * scale));
    var ctx = off.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    var bg = opt.bg === undefined ? (this.opts.bg === 'dark' ? '#111119' : '#ffffff') : opt.bg;
    if (!opt.transparent && bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, doc.width, doc.height);
    }
    if (this.opts.bg === 'grid' && !opt.transparent) {
      ctx.strokeStyle = 'rgba(0,0,0,0.07)';
      ctx.lineWidth = 1;
      for (var x = 0; x <= doc.width; x += this.opts.gridStep) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, doc.height); ctx.stroke();
      }
      for (var y = 0; y <= doc.height; y += this.opts.gridStep) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(doc.width, y); ctx.stroke();
      }
    }
    for (var i = 0; i < doc.strokes.length; i++) paintStroke(ctx, doc.strokes[i]);
    return off.toDataURL('image/png');
  };

  /* ---------- 事件 ---------- */

  Ink.prototype.on = function (name, fn) {
    (this._handlers[name] || (this._handlers[name] = [])).push(fn);
    return this;
  };

  Ink.prototype.off = function (name, fn) {
    var list = this._handlers[name];
    if (!list) return this;
    if (!fn) { delete this._handlers[name]; return this; }
    var i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
    return this;
  };

  Ink.prototype._emit = function (name, payload) {
    var list = this._handlers[name];
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload); } catch (e) { /* 单个回调出错不连累绘制 */ }
    }
  };

  /* ---------- 销毁 ---------- */

  Ink.prototype.destroy = function () {
    var c = this.canvas;
    if (c) {
      c.removeEventListener('pointerdown', this._onDown);
      c.removeEventListener('pointermove', this._onMove);
      c.removeEventListener('pointerup', this._onUp);
      c.removeEventListener('pointercancel', this._onUp);
    }
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (typeof window !== 'undefined') window.removeEventListener('resize', this._onResize);
    this._handlers = {};
    this._live = null;
    if (this._stack && this._stack.parentNode) this._stack.parentNode.removeChild(this._stack);
    this._stack = null;
    this._bgCanvas = null;
    this.bgCtx = null;
    this._ovCanvas = null;
    this._ovCtx = null;
  };

  /* ---------- 工厂 ---------- */

  Ink.create = function (opts) { return new Ink(opts); };
  Ink.version = '1.0.0';

  return Ink;
});
