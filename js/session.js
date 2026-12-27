// 一轮背诵的状态：队列、评分、撤销
import { dayNumber, preview } from './fsrs.js';
import { analyze, stripMarks, weight } from './text.js';
import { commit, itemsOf, plan, state, uid } from './store.js';

let session = null;
export const current = () => session;
export const endSession = () => { session = null; };

// 每复习三条穿插一条新内容，避免新内容堆在最后
function interleave(due, fresh) {
  const out = [];
  const rest = [...fresh];
  due.forEach((item, i) => {
    out.push(item);
    if (i % 3 === 2 && rest.length) out.push(rest.shift());
  });
  return out.concat(rest);
}

export const weakItems = () => {
  const hot = [];
  for (const item of itemsOf()) {
    if (!Object.keys(item.weak).length) continue;
    const doc = analyze(item.body);
    const units = doc.units.filter((u) => item.weak[u.id] > 0);
    if (units.length) hot.push({ item, doc, units });
  }
  return hot;
};

function buildQueue({ mode, deckId, itemId, extra }) {
  if (itemId) return state.items.has(itemId) ? [state.items.get(itemId)] : [];
  if (mode === 'practice') return itemsOf(deckId);
  if (mode === 'weak') return weakItems().map((w) => w.item);
  const { due, fresh } = plan({ deckId, extraNew: extra });
  return interleave(due, fresh);
}

export function ensureSession(key, opts) {
  if (session && session.key === key && !session.finished) return session;
  const queue = buildQueue(opts).map((i) => i.id);
  session = {
    key, ...opts, queue, total: queue.length, done: 0, startedAt: Date.now(),
    grades: [0, 0, 0, 0, 0], history: [], finished: queue.length === 0, card: null,
  };
  return session;
}

const SHORT_WEIGHT = 24;

// 当前这一条的工作状态；编辑后回来会重新分析文本
export function openCard() {
  const s = session;
  while (s.queue.length && !state.items.has(s.queue[0])) {
    s.queue.shift();
    s.total--;
  }
  if (!s.queue.length) {
    s.finished = true;
    s.card = null;
    return null;
  }
  const item = state.items.get(s.queue[0]);
  if (s.card?.id === item.id && s.card.body === item.body) return s.card;
  const doc = analyze(item.body);
  const short = doc.units.length <= 1 && weight(stripMarks(item.body)) <= SHORT_WEIGHT;
  const learning = s.mode === 'due' && item.sch.state === 'new';
  let stage = 'all';
  if (s.mode === 'weak') stage = 'weak';
  else if (learning) stage = short ? 'none' : LADDER[item.stage] || 'none';
  s.card = {
    id: item.id, body: item.body, doc, short, learning, stage,
    missed: new Set(), checked: false, seed: item.sch.reps, startedAt: Date.now(), away: 0,
  };
  return s.card;
}

export const LADDER = ['none', 'some', 'most', 'first', 'all'];

export function saveStage(card) {
  const item = state.items.get(card.id);
  const stage = LADDER.indexOf(card.stage);
  if (session.mode === 'due' && item && item.sch.state === 'new' && stage >= 0 && item.stage !== stage) {
    commit({ items: [{ ...item, stage }] });
  }
}

export function suggest(card, accuracy) {
  if (accuracy != null) return accuracy >= 0.97 ? 3 : accuracy >= 0.8 ? 2 : 1;
  const ratio = card.missed.size / Math.max(1, card.doc.units.length);
  return ratio === 0 ? 3 : ratio <= 0.4 && card.doc.units.length > 1 ? 2 : 1;
}

export const previewFor = (item) => preview(item.sch, dayNumber(), state.settings.retention);

// 没背出的句子记两分，背出一次减一分，减到零就不再算薄弱
function nextWeak(item, card, tested) {
  const weak = {};
  for (const u of card.doc.units) {
    const old = item.weak[u.id] || 0;
    const v = card.missed.has(u.id) ? Math.min(3, old + 2) : tested.has(u.id) ? old - 1 : old;
    if (v > 0) weak[u.id] = v;
  }
  return weak;
}

const REQUEUE_GAP = 3;

// grade 为 null 表示通练或专练，只记薄弱句，不改排期
export function finishCard(grade) {
  const s = session;
  const card = s.card;
  const item = state.items.get(card.id);
  const tested = new Set(
    card.doc.units.filter((u) => card.stage !== 'weak' || card.checked || item.weak[u.id]).map((u) => u.id),
  );
  const next = { ...item, weak: nextWeak(item, card, tested) };
  const snapshot = { item, logId: null, queue: [...s.queue], done: s.done, grades: [...s.grades] };
  const logs = [];
  s.queue.shift();
  if (grade) {
    next.sch = previewFor(item)[grade];
    next.stage = 0;
    const log = {
      id: uid(), itemId: item.id, day: dayNumber(), ts: Date.now(), grade,
      ms: Math.min(12 * 60e3, Date.now() - card.startedAt - card.away), first: item.sch.state === 'new',
    };
    logs.push(log);
    snapshot.logId = log.id;
    s.grades[grade]++;
  }
  if (grade === 1) s.queue.splice(Math.min(REQUEUE_GAP, s.queue.length), 0, item.id);
  else s.done++;
  s.history.push(snapshot);
  s.card = null;
  if (!s.queue.length) s.finished = true;
  return commit({ items: [next], logs });
}

export function undo() {
  const s = session;
  const last = s?.history.pop();
  if (!last) return null;
  Object.assign(s, { queue: last.queue, done: last.done, grades: last.grades, card: null, finished: false });
  return commit({ items: [last.item], remove: { logs: last.logId ? [last.logId] : [] } });
}
