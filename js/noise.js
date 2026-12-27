// 噪域：盖在被遮文字上的方块噪声层，外观参考 Phigros
// 被遮的字本身不绘制（见 app.css 的 .film），这里的碎片由随机数生成，与原文无关，
// 所以底色可以半透明，而不会有字透出来。textures/ 里的两张贴图是 Phigros 的官方素材。

const PX = 2; // 一个噪域像素对应的 CSS 像素
const CELL = 2; // 轮廓方块的边长（噪域像素）
const GLOW = 5; // 辉光向外扩散的像素圈数
const PAD = 12; // 画布比正文四周多出的 CSS 像素，留给辉光
const TICK = 80; // 两帧之间的毫秒数
const DISSOLVE = 420; // 揭开时崩解的时长
const N = 128; // 碎片和火花贴图的边长
const B = 256; // 方块噪声贴图的边长
const MAX_ROWS = 8000;

// 深浅两种外观看起来一致。颜色按叠在深色纸面上的样子给出，最后一位是不透明度
const LOOK = {
  fill: [66, 11, 19, 0.75],
  deep: [34, 6, 12, 0.75],
  shards: [[196, 186, 200, 0.8], [122, 84, 98, 0.8], [104, 26, 36, 0.8], [20, 8, 14, 0.8]],
  sparks: [[255, 58, 88, 0.94], [214, 44, 52, 0.94]],
  edge: [232, 78, 82, 0.93],
  hot: [255, 214, 120, 0.93],
  glow: [214, 44, 48, 1],
};
const DARK_PAPER = [25, 34, 43];
const LIGHT_ALPHA = 0.92;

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
    edge: onWhite(LOOK.edge), hot: onWhite(LOOK.hot), glow: LOOK.glow,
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

// ---------- 单块噪域 ----------

const blend = (p, q, k) => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k, p[3] + (q[3] - p[3]) * k];

let mask = new Uint8Array(0);

// 把一个矩形画进共享缓冲；gone 为崩解进度 0 到 1
function paint(out, W, y0, y1, box, t, gone, hot, colors) {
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
      const o = (Y * W + X) * 4;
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

class Field {
  constructor(host) {
    this.host = host;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'noise';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d');
    this.films = [...host.querySelectorAll('.film')].map((el) => ({ el, off: 0, boxes: [] }));
    this.stale = true;
    this.waited = 0;
    this.painted = false;
    this.hot = false;
    this.observer = new ResizeObserver(() => { this.stale = true; });
  }

  measure() {
    const { host, canvas } = this;
    const base = host.getBoundingClientRect();
    const px = Math.max(PX, Math.ceil((base.height + PAD * 2) / MAX_ROWS));
    const W = Math.ceil((base.width + PAD * 2) / px);
    const H = Math.ceil((base.height + PAD * 2) / px);
    const left = base.left - PAD;
    const top = base.top - PAD;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
      canvas.style.width = `${W * px}px`;
      canvas.style.height = `${H * px}px`;
      this.image = this.ctx.createImageData(W, H);
    }
    this.px = px;
    const size = parseFloat(getComputedStyle(host).fontSize);
    for (const f of this.films) {
      f.boxes = [...f.el.getClientRects()].filter((r) => r.width > 1).map((r) => {
        const height = size * 1.7;
        const y = r.top + r.height / 2 - height / 2;
        const x0 = Math.ceil((r.left - left) / px) + 1;
        const x1 = Math.floor((r.right - left) / px) - 1;
        return { x: x0, y: Math.round((y - top) / px), w: Math.max(2, x1 - x0), h: Math.round(height / px) };
      });
    }
    this.stale = false;
  }

  // 返回 false 表示不再需要绘制
  draw(now, still) {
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

    const before = this.films.length;
    this.films = this.films.filter((f) => {
      if (!f.el.classList.contains('off')) return true;
      f.off ||= now;
      return !still && now - f.off < DISSOLVE;
    });
    changed ||= before !== this.films.length || this.films.some((f) => f.el.closest('.speaking')) || this.hot;
    if (still && !changed) return true; // 减少动态效果时只在内容变化后重画

    const { width: W, height: H } = this.canvas;
    if (!W || !H) return true;
    // 只重画看得见的部分；首次把整段都画好，滚动时不会出现空白
    const top = this.canvas.getBoundingClientRect().top;
    const from = this.painted ? Math.max(0, Math.floor(-top / this.px) - 8) : 0;
    const to = this.painted ? Math.min(H, Math.ceil((innerHeight - top) / this.px) + 8) : H;
    if (from < to) {
      const out = this.image.data;
      out.fill(0, from * W * 4, to * W * 4);
      const colors = PALETTE[theme];
      this.hot = false;
      const t = still ? 6 : now / 1000;
      for (const f of this.films) {
        const gone = f.off ? Math.min(1, (now - f.off) / DISSOLVE) : 0;
        const hot = !!f.el.closest('.speaking');
        this.hot ||= hot;
        for (const box of f.boxes) {
          if (box.y + box.h + GLOW < from || box.y - GLOW > to) continue;
          paint(out, W, Math.max(from, 0), Math.min(to, H), box, t, gone, hot, colors);
        }
      }
      this.ctx.putImageData(this.image, 0, 0, 0, from, W, to - from);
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

function loop(now) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const melting = [...fields].some((f) => f.films.some((x) => x.off || x.el.classList.contains('off')));
  if (now - last >= TICK || melting || [...fields].some((f) => f.stale)) {
    last = now;
    for (const f of fields) {
      if (f.draw(now, still)) continue;
      f.stop();
      fields.delete(f);
    }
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
