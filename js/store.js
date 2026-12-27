// 本地数据：IndexedDB 持久化，内存里保留一份供界面同步读取
import { dayNumber, isDue, newSchedule, recallNow } from './fsrs.js';

const DB_NAME = 'memorizer';
const STORES = ['decks', 'items', 'logs', 'meta'];

export const DEFAULTS = {
  newPerDay: 10,
  retention: 0.9,
  theme: 'auto',
  font: 'song',
  size: 20,
  rate: 0.9,
  lastBackup: 0,
};

export const state = {
  decks: new Map(),
  items: new Map(),
  logs: new Map(),
  settings: { ...DEFAULTS },
  volatile: false, // 浏览器不允许本地存储时为 true
};

let db = null;
let onError = () => {};
let onExternal = () => {};
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DB_NAME);

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

const wrap = (req) =>
  new Promise((ok, fail) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });

function openDb() {
  return new Promise((ok, fail) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name)) {
          req.result.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
    req.onblocked = () => fail(new Error('blocked'));
  });
}

async function load() {
  const tx = db.transaction(STORES, 'readonly');
  const [decks, items, logs, meta] = await Promise.all(
    STORES.map((name) => wrap(tx.objectStore(name).getAll())),
  );
  state.decks = new Map(decks.map((d) => [d.id, d]));
  state.items = new Map(items.map((i) => [i.id, i]));
  state.logs = new Map(logs.map((l) => [l.id, l]));
  state.settings = { ...DEFAULTS, ...(meta.find((m) => m.id === 'settings') || {}) };
}

export async function open(handlers = {}) {
  onError = handlers.onError || onError;
  onExternal = handlers.onExternal || onExternal;
  try {
    db = await openDb();
    db.onversionchange = () => db.close();
    await load();
  } catch (err) {
    console.error(err);
    db = null;
    state.volatile = true;
  }
  if (channel && db) {
    channel.onmessage = async () => {
      await load();
      onExternal();
    };
  }
}

// 所有写入都走这里：先改内存，再在同一个事务里落盘
export async function commit({ decks = [], items = [], logs = [], meta = [], remove = {}, clear = false }) {
  const puts = { decks, items, logs, meta };
  if (clear) for (const name of ['decks', 'items', 'logs']) state[name].clear();
  for (const name of ['decks', 'items', 'logs']) {
    for (const row of puts[name]) state[name].set(row.id, row);
    for (const id of remove[name] || []) state[name].delete(id);
  }
  if (!db) return;
  try {
    const tx = db.transaction(STORES, 'readwrite');
    const done = new Promise((ok, fail) => {
      tx.oncomplete = ok;
      tx.onerror = () => fail(tx.error);
      tx.onabort = () => fail(tx.error);
    });
    for (const name of STORES) {
      const os = tx.objectStore(name);
      if (clear && name !== 'meta') os.clear();
      for (const row of puts[name]) os.put(row);
      for (const id of remove[name] || []) os.delete(id);
    }
    await done;
    channel?.postMessage('changed');
  } catch (err) {
    console.error(err);
    onError(err);
  }
}

export function saveSettings(patch) {
  Object.assign(state.settings, patch);
  return commit({ meta: [{ ...state.settings, id: 'settings' }] });
}

// ---------- 内容 ----------

export const deckList = () => [...state.decks.values()].sort((a, b) => a.order - b.order);

export const itemsOf = (deckId) =>
  [...state.items.values()]
    .filter((i) => !deckId || i.deckId === deckId)
    .sort((a, b) => a.order - b.order);

const nextOrder = (rows) => [...rows].reduce((n, r) => Math.max(n, r.order), 0) + 1;

export function makeDeck(name) {
  return { id: uid(), name: name.trim() || '未命名', order: nextOrder(state.decks.values()), createdAt: Date.now() };
}

export function makeItems(deckId, drafts) {
  const base = nextOrder(state.items.values());
  const now = Date.now();
  return drafts.map((d, i) => ({
    id: uid(),
    deckId,
    title: d.title,
    body: d.body,
    order: base + i,
    createdAt: now,
    updatedAt: now,
    sch: newSchedule(),
    weak: {},
    stage: 0,
  }));
}

export function removeItems(ids) {
  const gone = new Set(ids);
  const logs = [...state.logs.values()].filter((l) => gone.has(l.itemId)).map((l) => l.id);
  return commit({ remove: { items: ids, logs } });
}

export function removeDeck(deckId) {
  const items = itemsOf(deckId).map((i) => i.id);
  const gone = new Set(items);
  const logs = [...state.logs.values()].filter((l) => gone.has(l.itemId)).map((l) => l.id);
  return commit({ remove: { decks: [deckId], items, logs } });
}

// ---------- 今日安排 ----------

export function plan({ deckId = '', extraNew = 0 } = {}) {
  const today = dayNumber();
  const all = itemsOf(deckId);
  const learnedToday = [...state.items.values()].filter((i) => i.sch.intro === today).length;
  const quota = Math.max(0, state.settings.newPerDay - learnedToday) + extraNew;
  const due = all
    .filter((i) => isDue(i.sch, today))
    .sort((a, b) => recallNow(a.sch, today) - recallNow(b.sch, today) || a.order - b.order);
  const unseen = all.filter((i) => i.sch.state === 'new');
  return { due, fresh: unseen.slice(0, quota), unseen };
}

// 每条平均用时（毫秒），没有记录时按字数估算
export function estimateMinutes(items) {
  const spent = new Map();
  for (const l of state.logs.values()) {
    const s = spent.get(l.itemId) || { n: 0, ms: 0 };
    s.n++;
    s.ms += l.ms;
    spent.set(l.itemId, s);
  }
  const ms = items.reduce((sum, i) => {
    const s = spent.get(i.id);
    if (s) return sum + s.ms / s.n;
    const perChar = i.sch.state === 'new' ? 900 : 350;
    return sum + Math.min(12 * 60e3, 6000 + i.body.length * perChar);
  }, 0);
  return Math.max(1, Math.round(ms / 60e3));
}

export function streak() {
  const days = new Set([...state.logs.values()].map((l) => l.day));
  let d = dayNumber();
  if (!days.has(d)) d--;
  let n = 0;
  while (days.has(d)) {
    n++;
    d--;
  }
  return n;
}

export const isMastered = (i) => i.sch.state === 'review' && i.sch.S >= 21;

// ---------- 备份 ----------

export function exportData() {
  return {
    app: 'memorizer',
    version: 1,
    exportedAt: new Date().toISOString(),
    decks: [...state.decks.values()],
    items: [...state.items.values()],
    logs: [...state.logs.values()],
  };
}

const str = (v, max = 1e6) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

// 备份来自外部文件，逐字段校验后再使用
export function readBackup(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('这个文件不是有效的备份');
  }
  if (raw?.app !== 'memorizer' || !Array.isArray(raw.decks) || !Array.isArray(raw.items)) {
    throw new Error('这个文件不是默记的备份');
  }
  const decks = raw.decks
    .filter((d) => str(d?.id))
    .map((d, i) => ({ id: str(d.id, 64), name: str(d.name, 200) || '未命名', order: num(d.order, i), createdAt: num(d.createdAt) }));
  const known = new Set(decks.map((d) => d.id));
  const items = raw.items
    .filter((i) => str(i?.id) && known.has(i.deckId) && str(i.body).trim())
    .map((i, n) => {
      const s = i.sch || {};
      const valid = ['learning', 'review'].includes(s.state) && num(s.S) > 0 && num(s.D) >= 1;
      const weak = {};
      for (const [k, v] of Object.entries(i.weak || {})) if (num(v) > 0) weak[k.slice(0, 32)] = num(v);
      return {
        id: str(i.id, 64),
        deckId: i.deckId,
        title: str(i.title, 1000) || '未命名',
        body: str(i.body),
        order: num(i.order, n),
        createdAt: num(i.createdAt),
        updatedAt: num(i.updatedAt),
        sch: valid
          ? { state: s.state, S: s.S, D: Math.min(10, s.D), last: num(s.last), due: num(s.due), reps: num(s.reps), lapses: num(s.lapses), intro: num(s.intro) }
          : newSchedule(),
        weak,
        stage: Math.min(4, Math.max(0, num(i.stage) | 0)),
      };
    });
  const itemIds = new Set(items.map((i) => i.id));
  const logs = (Array.isArray(raw.logs) ? raw.logs : [])
    .filter((l) => str(l?.id) && itemIds.has(l.itemId))
    .map((l) => ({ id: str(l.id, 64), itemId: l.itemId, day: num(l.day), ts: num(l.ts), grade: Math.min(4, Math.max(1, num(l.grade, 3))), ms: num(l.ms), first: !!l.first }));
  return { decks, items, logs };
}

// 合并时同一条内容保留背诵次数更多、修改更晚的那份
export function mergeBackup(data, replace) {
  if (replace) return commit({ ...data, clear: true });
  const newer = (a, b) => !b || a.sch.reps > b.sch.reps || (a.sch.reps === b.sch.reps && a.updatedAt > b.updatedAt);
  return commit({
    decks: data.decks.filter((d) => !state.decks.has(d.id)),
    items: data.items.filter((i) => newer(i, state.items.get(i.id))),
    logs: data.logs.filter((l) => !state.logs.has(l.id)),
  });
}
