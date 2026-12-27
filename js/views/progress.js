import { dateOfDay, dayNumber } from '../fsrs.js';
import { isMastered, state, streak } from '../store.js';
import { weakItems } from '../session.js';
import { h } from '../ui.js';

const WEEK = '日一二三四五六';
const label = (day) => {
  const d = dateOfDay(day);
  return `${d.m} 月 ${d.d} 日`;
};

// 未来几天的复习量，单一数据系列，数值直接标在柱顶
export function forecast(n) {
  const today = dayNumber();
  const counts = Array(n).fill(0);
  for (const i of state.items.values()) {
    if (i.sch.state === 'new') continue;
    const at = i.sch.state === 'learning' ? 0 : Math.max(0, i.sch.due - today);
    if (at < n) counts[at]++;
  }
  const max = Math.max(...counts);
  if (!max) return h('p', { class: 'quiet' }, '学过的内容会按天排在这里，现在还没有。');
  return h('div', { class: 'bars', role: 'list' },
    counts.map((c, i) => {
      const d = dateOfDay(today + i);
      const name = i === 0 ? '今天' : n > 7 ? String(d.d) : `周${WEEK[d.w]}`;
      return h('div', { class: 'bar', role: 'listitem', 'aria-label': `${label(today + i)}，${c} 条`, 'data-tip': `${label(today + i)}，${c} 条` },
        h('span', { class: 'bar-n' }, c ? String(c) : ''),
        h('i', { style: `height:${c ? Math.max(4, (c / max) * 100) : 0}%` }),
        h('span', { class: 'bar-x' }, name));
    }));
}

// 每天背诵次数，单色由浅到深
function heatmap(weeks) {
  const today = dayNumber();
  const counts = new Map();
  for (const l of state.logs.values()) counts.set(l.day, (counts.get(l.day) || 0) + 1);
  const start = today - dateOfDay(today).w - (weeks - 1) * 7;
  const max = Math.max(8, ...[...counts].filter(([d]) => d >= start).map(([, n]) => n));
  const level = (n) => (n ? Math.min(4, Math.ceil((n / max) * 4)) : 0);
  const cols = [];
  let lastMonth = 0;
  for (let w = 0; w < weeks; w++) {
    const first = dateOfDay(start + w * 7);
    const showMonth = first.m !== lastMonth && (w === 0 ? first.d <= 21 : true);
    lastMonth = first.m;
    cols.push(h('div', { class: 'heat-col' },
      h('span', { class: 'heat-m' }, showMonth ? `${first.m}月` : ''),
      Array.from({ length: 7 }, (_, d) => {
        const day = start + w * 7 + d;
        if (day > today) return h('i', { class: 'void' });
        const n = counts.get(day) || 0;
        const text = n ? `${label(day)}，背了 ${n} 次` : `${label(day)}，没有背`;
        return h('i', { class: `l${level(n)}`, 'data-tip': text });
      })));
  }
  return h('div', { class: 'heat', role: 'img', 'aria-label': `最近 ${weeks} 周背诵记录，共 ${[...counts].filter(([d]) => d >= start).reduce((s, [, n]) => s + n, 0)} 次`, style: `--weeks:${weeks}` }, cols);
}

function weakBlock() {
  const hot = weakItems();
  const flat = hot
    .flatMap(({ item, doc, units }) => units.map((u) => ({ item, text: doc.plain.slice(u.s, u.e), n: item.weak[u.id] })))
    .sort((a, b) => b.n - a.n);
  return h('section', { class: 'block' },
    h('div', { class: 'block-head' },
      h('h2', null, '薄弱句'),
      flat.length > 0 && h('a', { class: 'btn small', href: '#/study?mode=weak' }, `专练这 ${flat.length} 句`)),
    flat.length
      ? h('ul', { class: 'rows' }, flat.slice(0, 8).map((w) =>
          h('li', null, h('a', { class: 'row', href: `#/item/${w.item.id}` },
            h('span', { class: 'row-main' }, h('strong', { class: 'wrap' }, w.text), h('small', null, w.item.title))))))
      : h('p', { class: 'quiet' }, '背的时候标过没背出的句子会集中到这里，背对两次就会移走。'));
}

export function progress() {
  const today = dayNumber();
  const items = [...state.items.values()];
  const logs = [...state.logs.values()];
  const recent = logs.filter((l) => l.day > today - 30 && !l.first);
  const kept = recent.length ? Math.round((recent.filter((l) => l.grade > 1).length / recent.length) * 100) : null;
  const minutes = Math.round(logs.filter((l) => l.day > today - 7).reduce((s, l) => s + l.ms, 0) / 60e3);
  const learned = items.filter((i) => i.sch.state !== 'new');
  const mastered = items.filter(isMastered).length;
  const weeks = innerWidth < 480 ? 16 : innerWidth < 900 ? 24 : 30;
  const tile = (name, value, unit, note) =>
    h('div', { class: 'tile' }, h('dt', null, name), h('dd', null, h('b', null, value), unit), h('p', null, note));

  return h('div', { class: 'page progress' },
    h('header', { class: 'page-head' }, h('h1', null, '进度')),
    h('dl', { class: 'tiles' },
      tile('连续背诵', String(streak()), ' 天', minutes ? `近 7 天背了 ${minutes} 分钟` : '背完一条就开始计算'),
      tile('已经学过', String(learned.length), ' 条', `一共 ${items.length} 条`),
      tile('记牢了', String(mastered), ' 条', '能记住三周以上'),
      tile('复习记得率', kept == null ? '暂无' : String(kept), kept == null ? '' : '%', '最近 30 天的复习')),
    h('section', { class: 'block' }, h('h2', null, '每天背诵次数'), heatmap(weeks),
      h('p', { class: 'legend' }, '少', [0, 1, 2, 3, 4].map((l) => h('i', { class: `l${l}` })), '多')),
    h('div', { class: 'two' },
      h('section', { class: 'block' }, h('h2', null, '接下来两周的复习量'), forecast(14)),
      weakBlock()));
}
