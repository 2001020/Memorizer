// 噪域：盖在被遮文字上的方块噪声层，外观参考 Phigros
// 被遮的字本身不绘制（见 app.css 的 .film）。半透明底下能看到的是“替身”：按遮挡区域的
// 大小随机挑一些乱码字符，切成小块错位后画出来。它和碎片都不取自原文，所以原文不会漏出。
// textures/ 里的两张贴图是 Phigros 的官方素材。

const PX = 2; // 一个噪域像素对应的 CSS 像素
const CELL = 2; // 轮廓方块的边长（噪域像素）
const GLOW = 5; // 辉光向外扩散的像素圈数
const PAD = 12; // 画布比正文四周多出的 CSS 像素，留给辉光
const TICK = 80; // 两帧之间的毫秒数
const DISSOLVE = 420; // 揭开时崩解的时长
const N = 128; // 碎片和火花贴图的边长
const B = 256; // 方块噪声贴图的边长
const MARGIN = 320; // 画布在屏幕上下各多画的 CSS 像素，滚动时不会露出空白
const BATCHES = 3; // 残字分几批轮流更新，省电

// 深浅两种外观看起来一致。颜色按叠在深色纸面上的样子给出，最后一位是不透明度
const LOOK = {
  fill: [101, 27, 35, 0.62],
  deep: [52, 12, 20, 0.62],
  shards: [[196, 186, 200, 0.8], [122, 84, 98, 0.8], [104, 26, 36, 0.8], [20, 8, 14, 0.8]],
  sparks: [[255, 58, 88, 0.94], [214, 44, 52, 0.94]],
  edge: [232, 78, 82, 0.93],
  hot: [255, 214, 120, 0.93],
  glow: [214, 44, 48, 1],
  ghost: 0.75, // 残字的浓度
};
const DARK_PAPER = [25, 34, 43];
const LIGHT_ALPHA = 0.88;

// 白纸会把半透明的暗红冲淡发灰，所以浅色下反推一个颜色，使叠上白纸后与深色下相同
function onWhite([r, g, b, a]) {
  const alpha = Math.max(a, LIGHT_ALPHA);
  const mix = (c, i) => Math.max(0, Math.min(255, (c * a + DARK_PAPER[i] * (1 - a) - 255 * (1 - alpha)) / alpha));
  return [mix(r, 0), mix(g, 1), mix(b, 2), alpha];
}
const PALETTE = {
  dark: LOOK,
  light: {
    fill: onWhite(LOOK.fill), deep: onWhite(LOOK.deep), shards: LOOK.shards.map(onWhite), sparks: LOOK.sparks.map(onWhite),
    edge: onWhite(LOOK.edge), hot: onWhite(LOOK.hot), glow: LOOK.glow, ghost: 0.45,
  },
};
const RINGS = [0, 0.5, 0.3, 0.17, 0.08, 0.03];

// ---------- 贴图 ----------

let blocks; // 官方方块噪声，决定轮廓错位和明暗
let dust; // 官方火花
let shards; // 细碎的竖条横条，0 表示没有碎片

async function readTexture(name, size) {
  const img = new Image();
  img.src = new URL(`../textures/${name}.png`, import.meta.url).href;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, size, size);
  return Uint8Array.from({ length: size * size }, (_, i) => data[i * 4]);
}

function makeShards() {
  let seed = 20260704;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const int = (n) => Math.floor(rand() * n);
  const tile = new Uint8Array(N * N);
  const scatter = (count, w, h, blank) => {
    for (let k = 0; k < count; k++) {
      const x = int(N);
      const y = int(N);
      const cw = 1 + int(w);
      const ch = 1 + int(h);
      const v = rand() < blank ? 0 : 1 + int(4);
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) tile[((y + j) % N) * N + ((x + i) % N)] = v;
    }
  };
  scatter(1500, 3, 5, 0.45);
  scatter(700, 5, 2, 0.5);
  return tile;
}

// 贴图读不出来时不报错，继续用 app.css 里的实色遮挡
const ready = Promise.all([readTexture('block-noise', B), readTexture('spark', N)]).then(([a, b]) => {
  blocks = a;
  dust = b;
  shards = makeShards();
  return true;
}).catch((err) => {
  console.warn('噪域贴图没有载入，改用实色遮挡', err);
  return false;
});

const at = (tile, x, y) => tile[(y & (N - 1)) * N + (x & (N - 1))];
// 方块噪声按镜像方式延伸，和原效果一致
const fold = (v) => { const m = Math.floor(v) & (B * 2 - 1); return m < B ? m : B * 2 - 1 - m; };
const noiseAt = (x, y) => blocks[fold(y) * B + fold(x)];

// ---------- 替身文字 ----------

// 乱码：编码错乱时常见的字、残缺笔画、制表符和符号。不放圆点类字符
const DECOY = {
  cjk: '锟拷鎴戜滑绋嬪簭鐨勫瓧绗﹁鍙栭敊璇閿涘鈧娴犺丨丿亅乀冂凵匚卩冖厶宀彡爻屮丱╳╬╪╫┼╟╢◇#%&@§¤¥ÐæßÞ',
  latin: 'ÃÂÐÑæßþÞøØŁðœ¤§¥£¶#@%&$┼╪╫╳◇<>{}|~^',
};

const GHOST = 'rgb(236 200 208)';

// 一长条替身文字，各区域从不同位置取用。只用到区域宽度、字号和文字种类
function makeStrip(width, size, family, kind) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width + size * 40);
  canvas.height = Math.ceil(size * 1.7);
  const ctx = canvas.getContext('2d');
  ctx.font = `${size}px ${family}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = GHOST;
  let seed = 20260704;
  const step = kind === 'cjk' ? size : size * 0.5;
  for (let x = 0; x < canvas.width; x += step) {
    seed = (seed * 16807) % 2147483647;
    ctx.fillText(DECOY[kind][seed % DECOY[kind].length], x, size * 0.85);
  }
  return canvas;
}

// 把替身文字切块错位，画进残字层。oy 是画布顶端所在的行
function paintGhost(ctx, strip, box, oy, size, t, strength) {
  const x0 = box.x * PX;
  const y0 = (box.y - oy) * PX;
  const w = box.w * PX;
  const h = Math.min(box.h * PX, strip.height);
  ctx.clearRect(x0, y0, w, box.h * PX);
  if (strength <= 0) return;
  const cell = Math.max(3, Math.round(size * 0.36));
  const row = Math.ceil(h / 5);
  const from = (Math.imul(box.x + box.y * 977, 0x9e3779b1) >>> 8) % Math.max(1, Math.floor(strip.width - w));
  ctx.globalAlpha = strength;
  for (let j = 0; j * row < h; j++) {
    for (let i = 0; i * cell < w; i++) {
      const u = box.x * 1.7 + i * 8;
      const v = box.y * 1.7 + j * 8;
      const a = noiseAt(u + t * 5, v + t * 5) / 255 - 0.5;
      const b = noiseAt(u - t * 5, v + t * 5) / 255 - 0.5;
      const cw = Math.min(cell, w - i * cell);
      const ch = Math.min(row, h - j * row);
      const sx = Math.round(Math.min(strip.width - cw, Math.max(0, from + i * cell + (a - b) * size * 1.5)));
      const sy = Math.round(Math.min(strip.height - ch, Math.max(0, j * row + (a + b) * size * 0.7)));
      ctx.drawImage(strip, sx, sy, cw, ch, x0 + i * cell, y0 + j * row, cw, ch);
    }
  }
}

// ---------- 单块噪域 ----------

const blend = (p, q, k) => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k, p[3] + (q[3] - p[3]) * k];

let mask = new Uint8Array(0);

// 把一个矩形画进缓冲；oy 是缓冲第一行对应的行号，gone 为崩解进度 0 到 1
function paint(out, W, oy, y0, y1, box, t, gone, hot, colors) {
  const { x, y, w, h } = box;
  const G = GLOW + 1;
  const bw = w + G * 2;
  const bh = h + G * 2;
  if (mask.length < bw * bh) mask = new Uint8Array(bw * bh * 2);
  mask.fill(GLOW + 1, 0, bw * bh);

  // 轮廓：每格去取错位后的位置，落在矩形内才算噪域。左右不越界，免得压到旁边露出的字
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const reachX = Math.min(10, cols * 0.6);
  const drift = t * 10; // 两份噪声沿相反方向漂移，速度约为原效果的一半，免得干扰阅读
  const gx = x >> 1;
  const gy = y >> 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = noiseAt((gx + c) * 2.27 + drift, (gy + r) * 1.93 + drift) / 255 - 0.5;
      const b = noiseAt((gx + c) * 2.27 - drift, (gy + r) * 1.93 + drift) / 255 - 0.5;
      const sx = c + 0.5 + (a - b) * reachX;
      const sy = r + 0.5 + (a + b) * 5;
      if (sx < 0 || sx >= cols || sy < 1 || sy >= rows - 1) continue;
      if (gone && noiseAt((gx + c) * 5 + 17, (gy + r) * 7 + 90) / 255 < 0.15 + gone * 0.8) continue;
      for (let j = r * CELL; j < Math.min(h, (r + 1) * CELL); j++) {
        for (let i = c * CELL; i < Math.min(w, (c + 1) * CELL); i++) mask[(j + G) * bw + i + G] = 0;
      }
    }
  }

  // 到噪域的棋盘距离：1 是描边，再往外是辉光
  for (let j = 1; j < bh; j++) {
    for (let i = 1; i < bw - 1; i++) {
      const k = j * bw + i;
      const d = Math.min(mask[k - 1], mask[k - bw], mask[k - bw - 1], mask[k - bw + 1]) + 1;
      if (d < mask[k]) mask[k] = d;
    }
  }
  for (let j = bh - 2; j >= 0; j--) {
    for (let i = bw - 2; i > 0; i--) {
      const k = j * bw + i;
      const d = Math.min(mask[k + 1], mask[k + bw], mask[k + bw + 1], mask[k + bw - 1]) + 1;
      if (d < mask[k]) mask[k] = d;
    }
  }

  const { fill, deep, sparks, edge, glow } = colors;
  const slide = t * 6;
  for (let j = Math.max(0, y0 - y + G); j < Math.min(bh, y1 - y + G); j++) {
    for (let i = 0; i < bw; i++) {
      const X = x + i - G;
      const Y = y + j - G;
      const d = mask[j * bw + i];
      if (d > GLOW || X < 0 || X >= W) continue;
      const o = ((Y - oy) * W + X) * 4;
      let color;
      let strength = 1;
      if (d > 1) {
        color = glow;
        strength = Math.min(1, RINGS[d] * (hot ? 1.8 : 1) * (1 - gone));
      } else if (d === 1) {
        color = hot ? colors.hot : edge;
      } else {
        // 内部：按 3 像素一格错位取样
        const qx = Math.floor(X / 3);
        const qy = Math.floor(Y / 3);
        const a = noiseAt(qx * 0.64 + slide, qy * 0.43 + slide);
        const b = noiseAt(qx * 0.64 - slide, qy * 0.43 + slide);
        const mid = (a + b) / 510;
        const shard = a + b > 268 ? at(shards, X + ((a - b) >> 2), Y + ((a + b) >> 3)) : 0;
        color = shard ? colors.shards[shard - 1] : blend(fill, deep, mid);
        // 火花：噪声把取样点甩到贴图别处，明暗随噪声变化
        const spark = at(dust, X + Math.round((a - b) * 0.85), Y + Math.round((a + b - 255) * 0.85));
        const heat = Math.min(1, (spark / 255) * mid * 7);
        if (heat > 0.2) color = blend(color, sparks[spark & 1], heat);
      }
      const alpha = Math.round(color[3] * strength * 255);
      if (alpha <= out[o + 3]) continue; // 相邻两行的辉光重叠时取较亮的
      out[o] = color[0];
      out[o + 1] = color[1];
      out[o + 2] = color[2];
      out[o + 3] = alpha;
    }
  }
}

// ---------- 一段正文对应一张画布 ----------

const layer = () => {
  const canvas = document.createElement('canvas');
  return [canvas, canvas.getContext('2d')];
};

// 行列都以噪域像素计。画布只盖住屏幕附近的若干行，随滚动换位置，长文也不费力
class Field {
  constructor(host) {
    this.host = host;
    [this.canvas, this.ctx] = layer();
    this.canvas.className = 'noise';
    this.canvas.setAttribute('aria-hidden', 'true');
    [this.grid, this.gridCtx] = layer(); // 低分辨率的方块层，放大后贴到画布上
    [this.ghost, this.ghostCtx] = layer(); // 残字层
    this.films = [...host.querySelectorAll('.film')].map((el) => ({ el, off: 0, boxes: [] }));
    this.kind = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(host.textContent) ? 'cjk' : 'latin';
    this.stale = true;
    this.waited = 0;
    this.painted = false;
    this.hot = false;
    this.batch = 0;
    this.observer = new ResizeObserver(() => { this.stale = true; });
  }

  measure() {
    const { host, canvas, grid, ghost } = this;
    const base = host.getBoundingClientRect();
    const W = Math.ceil((base.width + PAD * 2) / PX);
    this.total = Math.ceil((base.height + PAD * 2) / PX);
    const H = Math.min(this.total, Math.ceil((innerHeight + MARGIN * 2) / PX));
    if (grid.width !== W || grid.height !== H || canvas.width !== W * PX) {
      grid.width = W;
      grid.height = H;
      canvas.width = ghost.width = W * PX; // 不按屏幕倍率加密：残字带像素感，也省下大半填充量
      canvas.height = ghost.height = H * PX;
      this.image = this.gridCtx.createImageData(W, H);
    }
    const style = getComputedStyle(host);
    const size = parseFloat(style.fontSize);
    const height = size * 1.7;
    let widest = 0;
    for (const f of this.films) {
      f.boxes = [...f.el.getClientRects()].filter((r) => r.width > 1).map((r) => {
        const x0 = Math.ceil((r.left - base.left + PAD) / PX) + 1;
        const x1 = Math.floor((r.right - base.left + PAD) / PX) - 1;
        const w = Math.max(2, x1 - x0);
        widest = Math.max(widest, w * PX);
        return { x: x0, y: Math.round((r.top + r.height / 2 - height / 2 - base.top + PAD) / PX), w, h: Math.round(height / PX) };
      });
    }
    this.size = size;
    this.strip = makeStrip(widest, size, style.fontFamily, this.kind);
    this.origin = -1;
    this.stale = false;
  }

  // 屏幕上看得见的行
  view() {
    const top = this.host.getBoundingClientRect().top - PAD;
    const from = Math.min(this.total, Math.max(0, Math.floor(-top / PX) - 8));
    return [from, Math.max(from, Math.min(this.total, Math.ceil((innerHeight - top) / PX) + 8))];
  }

  covers([from, to]) {
    return this.origin >= 0 && (from === to || (from >= this.origin && to <= this.origin + this.grid.height));
  }

  // 看得见的行超出画布时，把画布挪过去
  place(view) {
    if (this.covers(view)) return false;
    const [from, to] = view;
    const H = this.grid.height;
    this.origin = Math.max(0, Math.min(this.total - H, Math.round((from + to - H) / 2)));
    this.canvas.style.top = `${this.origin * PX - PAD}px`;
    return true;
  }

  // 返回 false 表示不再需要绘制
  draw(now, still, beat) {
    // 还没插进页面就等一等，已经从页面移除就结束
    if (!this.host.isConnected) return !this.painted && ++this.waited < 60;
    if (!this.canvas.isConnected) {
      this.host.append(this.canvas);
      this.host.classList.add('noisy');
      this.observer.observe(this.host);
    }
    const theme = getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'dark' : 'light';
    let changed = this.stale || theme !== this.theme;
    this.theme = theme;
    if (this.stale) this.measure();
    const { width: W, height: H } = this.grid;
    if (!W || !H) return true;

    const view = this.view();
    const moved = this.place(view);
    const { ctx, ghostCtx, origin } = this;

    const before = this.films.length;
    this.films = this.films.filter((f) => {
      if (!f.el.classList.contains('off')) return true;
      f.off ||= now;
      if (!still && now - f.off < DISSOLVE) return true;
      for (const b of f.boxes) ghostCtx.clearRect(b.x * PX, (b.y - origin) * PX, b.w * PX, b.h * PX);
      return false;
    });
    changed ||= moved || before !== this.films.length || this.films.some((f) => f.el.closest('.speaking')) || this.hot;
    if (still && !changed) return true; // 减少动态效果时只在内容变化后重画

    // 平时只重画看得见的行，挪动后整张重画
    const [from, to] = moved ? [origin, origin + H] : view;
    if (from < to) {
      const out = this.image.data;
      out.fill(0, (from - origin) * W * 4, (to - origin) * W * 4);
      const colors = PALETTE[theme];
      const t = still ? 6 : now / 1000;
      this.hot = false;
      if (moved) ghostCtx.clearRect(0, 0, W * PX, H * PX);
      if (beat) this.batch = (this.batch + 1) % BATCHES;
      let k = 0;
      for (const f of this.films) {
        const gone = f.off ? Math.min(1, (now - f.off) / DISSOLVE) : 0;
        const hot = !!f.el.closest('.speaking');
        this.hot ||= hot;
        for (const box of f.boxes) {
          k++;
          if (box.y + box.h + GLOW < from || box.y - GLOW > to) continue;
          paint(out, W, origin, from, to, box, t, gone, hot, colors);
          if (moved || gone || (beat && k % BATCHES === this.batch)) paintGhost(ghostCtx, this.strip, box, origin, this.size, t, 1 - gone);
        }
      }
      const y = from - origin;
      const h = to - from;
      this.gridCtx.putImageData(this.image, 0, 0, 0, y, W, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, y * PX, W * PX, h * PX);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.grid, 0, y, W, h, 0, y * PX, W * PX, h * PX);
      // 残字只落在噪域已经占据的地方
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = colors.ghost;
      ctx.drawImage(this.ghost, 0, y * PX, W * PX, h * PX, 0, y * PX, W * PX, h * PX);
      this.painted = true;
    }
    return this.films.length > 0;
  }

  stop() {
    this.observer.disconnect();
  }
}

const fields = new Set();
let running = false;
let last = 0;

let scrolled = false;
addEventListener('scroll', () => { scrolled = true; }, { capture: true, passive: true });
addEventListener('resize', () => { for (const f of fields) f.stale = true; });

function loop(now) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const beat = now - last >= TICK;
  const melting = [...fields].some((f) => f.films.some((x) => x.off || x.el.classList.contains('off')));
  if (beat || melting || scrolled || [...fields].some((f) => f.stale)) {
    if (beat) last = now;
    for (const f of fields) {
      // 滚动中只补画露出的部分，不加快动画
      if (!beat && !melting && !f.stale && f.painted && f.covers(f.view())) continue;
      if (f.draw(now, still, beat)) continue;
      f.stop();
      fields.delete(f);
    }
    scrolled = false;
  }
  running = fields.size > 0;
  if (running) requestAnimationFrame(loop);
}

// 给一段正文里的所有 .film 加上噪域，返回原节点，方便直接插进页面
export function noisy(host) {
  if (!host.querySelector('.film')) return host;
  ready.then((ok) => {
    if (!ok) return;
    fields.add(new Field(host));
    if (running) return;
    running = true;
    requestAnimationFrame(loop);
  });
  return host;
}
