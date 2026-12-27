// 文本处理：重点标记、切句、挖空、默写比对、批量导入解析（纯函数）

const SENTENCE_END = /[。！？!?；;]/;
const CLOSER = /[”’"'）)】》」』\]]/;
const COMMA = /[，、：,:]/;
const PUNCT = /[\p{P}\p{S}\s]/u;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]|[\ud840-\ud87f][\udc00-\udfff]/;

const isPunct = (ch) => PUNCT.test(ch);

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function rng(seed) {
  let a = parseInt(hash(String(seed)), 36) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// {{重点}} -> 纯文本 + 重点区间
export function parseMarks(body) {
  const keys = [];
  let plain = '';
  let last = 0;
  for (const m of body.matchAll(/\{\{([^{}]+)\}\}/g)) {
    plain += body.slice(last, m.index);
    keys.push([plain.length, plain.length + m[1].length]);
    plain += m[1];
    last = m.index + m[0].length;
  }
  return { plain: plain + body.slice(last), keys };
}

export const stripMarks = (body) => parseMarks(body).plain;

// 视觉长度：汉字算 1，拉丁字母约 0.4
export function weight(s) {
  let n = 0;
  for (const ch of s) n += CJK.test(ch) ? 1 : isPunct(ch) ? 0.1 : 0.4;
  return n;
}

function isLatinStop(text, i, end) {
  if (text[i] !== '.') return false;
  const next = i + 1 < end ? text[i + 1] : ' ';
  if (!/[\s”’"')\]]/.test(next)) return false;
  const word = /([A-Za-z]+)$/.exec(text.slice(Math.max(0, i - 12), i));
  return !(word && (word[1].length === 1 || /^(Mr|Mrs|Ms|Dr|St|vs|etc|No)$/.test(word[1])));
}

const LONG = 30;
const CHUNK = 20;
const SHORT = 6;

// 一段文字切成便于逐句回忆的单元，返回 [起, 止] 区间
function cutLine(text, start, end) {
  const sentences = [];
  let s = start;
  for (let i = start; i < end; i++) {
    if (SENTENCE_END.test(text[i]) || isLatinStop(text, i, end)) {
      let j = i + 1;
      while (j < end && (SENTENCE_END.test(text[j]) || CLOSER.test(text[j]))) j++;
      sentences.push([s, j]);
      s = j;
      i = j - 1;
    }
  }
  if (text.slice(s, end).trim()) sentences.push([s, end]);

  const units = [];
  for (const [a, b] of sentences) {
    if (weight(text.slice(a, b)) <= LONG) {
      units.push([a, b]);
      continue;
    }
    let from = a;
    let cut = -1;
    for (let i = a; i < b; i++) {
      if (!COMMA.test(text[i])) continue;
      if (/\d/.test(text[i - 1] || '') && /\d/.test(text[i + 1] || '')) continue;
      if (cut > from && weight(text.slice(from, i + 1)) > CHUNK) {
        units.push([from, cut]);
        from = cut;
      }
      if (weight(text.slice(from, i + 1)) >= SHORT) cut = i + 1;
    }
    if (cut > from && weight(text.slice(from, b)) > CHUNK && weight(text.slice(cut, b)) >= SHORT) {
      units.push([from, cut]);
      from = cut;
    }
    units.push([from, b]);
  }
  return units;
}

// 返回 { plain, keys, units: [{ s, e, line, id }], lines }
export function analyze(body) {
  const { plain, keys } = parseMarks(body.replace(/\r\n?/g, '\n'));
  const units = [];
  const seen = new Map();
  let pos = 0;
  let line = 0;
  for (const raw of plain.split('\n')) {
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed) {
      for (const [a, b] of cutLine(plain, pos + lead, pos + lead + trimmed.length)) {
        let s = a;
        while (s < b && /\s/.test(plain[s])) s++;
        const base = hash([...plain.slice(s, b)].filter((c) => !isPunct(c)).join(''));
        const n = seen.get(base) || 0;
        seen.set(base, n + 1);
        units.push({ s, e: b, line, id: n ? `${base}_${n}` : base });
      }
      line++;
    }
    pos += raw.length + 1;
  }
  return { plain, keys, units, lines: line };
}

let segmenter;
function words(text) {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl !== 'undefined' && Intl.Segmenter
        ? new Intl.Segmenter('zh', { granularity: 'word' })
        : null;
  }
  if (segmenter) {
    return [...segmenter.segment(text)].map((x) => ({ s: x.index, e: x.index + x.segment.length }));
  }
  const out = [];
  for (const m of text.matchAll(/[A-Za-z0-9'’-]+|[\u3400-\u9fff]{1,2}|[\s\S]/gu)) {
    out.push({ s: m.index, e: m.index + m[0].length });
  }
  return out;
}

// 把 [s,e) 按隐藏区间切成片段
function slice(plain, s, e, hides) {
  const merged = [];
  for (const [a, b] of hides.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const lastRange = merged[merged.length - 1];
    if (lastRange && a <= lastRange[1]) lastRange[1] = Math.max(lastRange[1], b);
    else merged.push([a, b]);
  }
  const parts = [];
  let p = s;
  for (const [a, b] of merged) {
    if (a > p) parts.push({ text: plain.slice(p, a), hidden: false });
    parts.push({ text: plain.slice(a, b), hidden: true });
    p = b;
  }
  if (p < e) parts.push({ text: plain.slice(p, e), hidden: false });
  return parts;
}

function trimTail(plain, s, e) {
  let b = e;
  while (b > s && isPunct(plain[b - 1])) b--;
  let a = s;
  while (a < b && isPunct(plain[a])) a++;
  return b > a ? [a, b] : [s, e];
}

const RATIO = { some: 0.35, most: 0.7 };

// 遮挡方案：stage 为 none / some / most / first / all / weak
export function mask(doc, stage, { seed = 0, weak = {} } = {}) {
  const { plain, keys, units } = doc;
  const random = rng(`${seed}/${stage}/${plain.length}`);
  return units.map((u) => {
    const text = plain.slice(u.s, u.e);
    const isWeak = weak[u.id] > 0;
    if (stage === 'none' || (stage === 'weak' && !isWeak)) return slice(plain, u.s, u.e, []);
    if (stage === 'all' || stage === 'weak') return slice(plain, u.s, u.e, [trimTail(plain, u.s, u.e)]);

    if (stage === 'first') {
      const hides = [];
      for (const m of text.matchAll(/[^\p{P}\p{S}\s]+/gu)) {
        const chars = [...m[0]];
        const a = u.s + m.index;
        // 拉丁单词留首字母，汉字小句留第一个字
        if (chars.length > 1) hides.push([a + chars[0].length, a + m[0].length]);
      }
      return slice(plain, u.s, u.e, hides);
    }

    const hides = keys
      .map(([a, b]) => [Math.max(a, u.s), Math.min(b, u.e)])
      .filter(([a, b]) => b > a);
    if (stage === 'most' || !keys.length) {
      const ratio = Math.min(0.9, RATIO[stage] + (isWeak ? 0.25 : 0));
      const list = words(text)
        .filter((w) => !isPunct(text[w.s]))
        .map((w) => ({ ...w, len: w.e - w.s, r: random() * (w.e - w.s > 1 ? 1 : 0.45) }))
        .sort((x, y) => y.r - x.r);
      const total = list.reduce((n, w) => n + w.len, 0);
      let hidden = 0;
      for (const w of list) {
        if (hidden && hidden + w.len > total * ratio + 1) continue;
        if (hidden >= total * ratio) break;
        hides.push([u.s + w.s, u.s + w.e]);
        hidden += w.len;
      }
    }
    return slice(plain, u.s, u.e, hides);
  });
}

// ---------- 默写比对 ----------

function normalize(text) {
  const chars = [];
  let i = 0;
  for (const ch of text) {
    if (!isPunct(ch)) chars.push({ c: ch.normalize('NFKC').toLowerCase(), i, len: ch.length });
    i += ch.length;
  }
  return chars;
}

function lcsRow(a, b) {
  let prev = new Uint32Array(b.length + 1);
  let cur = new Uint32Array(b.length + 1);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      cur[j + 1] = a[i].c === b[j].c ? prev[j] + 1 : Math.max(prev[j + 1], cur[j]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev;
}

// Hirschberg 线性空间最长公共子序列，输出 a 与 b 中匹配的下标对
function lcsPairs(a, b, ao, bo, out) {
  let s = 0;
  while (s < a.length && s < b.length && a[s].c === b[s].c) out.push([ao + s, bo + s++]);
  let t = 0;
  while (t < a.length - s && t < b.length - s && a[a.length - 1 - t].c === b[b.length - 1 - t].c) t++;
  const A = a.slice(s, a.length - t);
  const B = b.slice(s, b.length - t);
  if (A.length && B.length) {
    if (A.length === 1) {
      const j = B.findIndex((x) => x.c === A[0].c);
      if (j >= 0) out.push([ao + s, bo + s + j]);
    } else {
      const mid = A.length >> 1;
      const left = lcsRow(A.slice(0, mid), B);
      const right = lcsRow(A.slice(mid).reverse(), B.slice().reverse());
      let best = -1;
      let k = 0;
      for (let j = 0; j <= B.length; j++) {
        const v = left[j] + right[B.length - j];
        if (v > best) [best, k] = [v, j];
      }
      lcsPairs(A.slice(0, mid), B.slice(0, k), ao + s, bo + s, out);
      lcsPairs(A.slice(mid), B.slice(k), ao + s + mid, bo + s + k, out);
    }
  }
  for (let i = t; i > 0; i--) out.push([ao + a.length - i, bo + b.length - i]);
}

// 返回 { parts: [{ type: ok|miss|extra, text }], accuracy, missed: [unitId] }
export function compare(doc, input) {
  const target = normalize(doc.plain);
  const typed = normalize(input);
  const pairs = [];
  lcsPairs(target, typed, 0, 0, pairs);
  const matched = new Map(pairs);

  const parts = [];
  const push = (type, text) => {
    const tail = parts[parts.length - 1];
    if (tail && tail.type === type) tail.text += text;
    else if (text) parts.push({ type, text });
  };
  let ti = 0;
  let pos = 0;
  const okAt = new Set();
  target.forEach((ch, i) => {
    const hit = matched.has(i);
    if (hit) {
      for (; ti < matched.get(i); ti++) push('extra', typed[ti].c);
      ti++;
      okAt.add(ch.i);
    }
    if (ch.i > pos) push(parts.length ? parts[parts.length - 1].type === 'miss' && !hit ? 'miss' : 'ok' : 'ok', doc.plain.slice(pos, ch.i));
    push(hit ? 'ok' : 'miss', doc.plain.slice(ch.i, ch.i + ch.len));
    pos = ch.i + ch.len;
  });
  for (; ti < typed.length; ti++) push('extra', typed[ti].c);
  if (pos < doc.plain.length) push('ok', doc.plain.slice(pos));

  const missed = doc.units
    .filter((u) => {
      const own = target.filter((c) => c.i >= u.s && c.i < u.e);
      return own.length && own.filter((c) => okAt.has(c.i)).length / own.length < 0.8;
    })
    .map((u) => u.id);
  const accuracy = target.length ? pairs.length / Math.max(target.length, typed.length) : 0;
  return { parts, accuracy, missed };
}

// ---------- 批量导入 ----------

export const MODES = ['whole', 'para', 'lines', 'blocks'];
export const SEPARATORS = ['\t', '|', '｜', '：', ':', '=', ' - ', '，', ','];

const splitAt = (line, sep) => {
  if (sep === ' ') {
    const m = /^(\S+)\s+(.+)$/.exec(line);
    return m && [m[1], m[2]];
  }
  const i = line.indexOf(sep);
  if (i <= 0) return null;
  const a = line.slice(0, i).trim();
  const b = line.slice(i + sep.length).trim();
  return a && b ? [a, b] : null;
};

const nonEmptyLines = (raw) => raw.split('\n').map((l) => l.trim()).filter(Boolean);
const toBlocks = (raw) => raw.split(/\n[ \t\u3000]*\n+/).map((b) => b.trim()).filter(Boolean);

export function guessSeparator(raw) {
  const lines = nonEmptyLines(raw);
  if (!lines.length) return '';
  const usable = (sep, limit) =>
    lines.filter((l) => {
      const p = splitAt(l, sep);
      return p && weight(p[0]) <= limit;
    }).length / lines.length;
  for (const sep of SEPARATORS) {
    const strict = sep === '，' || sep === ',';
    if (usable(sep, strict ? 8 : 30) >= (strict ? 1 : 0.7)) return sep;
  }
  const latinCjk = lines.filter((l) => /^[A-Za-z'’-]+\s+\S/.test(l) && CJK.test(l)).length;
  return latinCjk / lines.length >= 0.8 ? ' ' : '';
}

export function guessMode(raw) {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  const lines = nonEmptyLines(text);
  if (lines.length >= 2) {
    const sep = guessSeparator(text);
    const strongSep = ['\t', '|', '｜', '=', ' '].includes(sep);
    if (sep && (strongSep || (lines.length >= 3 && lines.every((l) => weight(l) <= 60) && !/[，,]/.test(sep)))) {
      return 'lines';
    }
  }
  const blocks = toBlocks(text);
  if (blocks.length >= 2) {
    const qa = blocks.filter((b) => {
      const [head, ...rest] = b.split('\n');
      return rest.length && weight(head) <= 40 && (/[?？：:]$/.test(head.trim()) || !SENTENCE_END.test(head.trim().slice(-1)));
    }).length;
    if (qa / blocks.length >= 0.8) return 'blocks';
    if (weight(text) > 400) return 'para';
  }
  return weight(text) > 500 && lines.length >= 3 ? 'para' : 'whole';
}

export function autoTitle(body) {
  const line = nonEmptyLines(stripMarks(body))[0] || '';
  const clause = line.split(/[。！？!?；;，,：:]/).find((x) => x.trim()) || line;
  return [...clause.trim()].slice(0, 16).join('') || '未命名';
}

const looksLikeTitle = (line, rest) =>
  rest.length > 0 && weight(line) <= 20 && !/[。！？!?；;，,]$/.test(line) && weight(line) < weight(rest.join('')) / 2;

// 返回 { items: [{ title, body }], skipped }
export function parseImport(raw, { mode, title = '', sep = '' }) {
  const text = raw.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '').trim();
  if (!text) return { items: [], skipped: 0 };
  const name = title.trim();

  if (mode === 'lines') {
    const by = sep || guessSeparator(text);
    const items = [];
    let skipped = 0;
    for (const line of nonEmptyLines(text)) {
      const p = by && splitAt(line, by);
      if (p) items.push({ title: p[0], body: p[1] });
      else skipped++;
    }
    return { items, skipped };
  }

  if (mode === 'blocks') {
    const items = [];
    let skipped = 0;
    for (const block of toBlocks(text)) {
      const [head, ...rest] = block.split('\n');
      const body = rest.join('\n').trim();
      if (body) items.push({ title: head.trim(), body });
      else skipped++;
    }
    return { items, skipped };
  }

  let heading = name;
  let main = text;
  if (!heading) {
    const [first, ...rest] = text.split('\n');
    if (looksLikeTitle(first.trim(), rest)) {
      heading = first.trim();
      main = rest.join('\n').trim();
    }
  }
  if (mode === 'para') {
    const blocks = toBlocks(main);
    const parts = blocks.length > 1 ? blocks : nonEmptyLines(main);
    const base = heading || autoTitle(main);
    return {
      items: parts.map((body, i) => ({
        title: parts.length > 1 ? `${base}（${i + 1}/${parts.length}）` : base,
        body,
      })),
      skipped: 0,
    };
  }
  return { items: [{ title: heading || autoTitle(main), body: main }], skipped: 0 };
}
