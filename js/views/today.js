import { dateOfDay, dayNumber } from '../fsrs.js';
import { analyze, mask } from '../text.js';
import { commit, deckList, estimateMinutes, itemsOf, makeDeck, makeItems, plan, state, streak } from '../store.js';
import { SAMPLE_DECK, SAMPLE_ITEMS } from '../samples.js';
import { noisy } from '../noise.js';
import { h } from '../ui.js';
import { forecast } from './progress.js';

const WEEK = '日一二三四五六';

export async function addSamples(go) {
  const deck = makeDeck(SAMPLE_DECK);
  await commit({ decks: [deck], items: makeItems(deck.id, SAMPLE_ITEMS) });
  go(`#/deck/${deck.id}`);
}

// 首页纸面：下一条内容只露出每小句的第一个字
function peek(item, covered) {
  const doc = analyze(item.body);
  const parts = mask(doc, covered ? 'first' : 'none', {});
  const lines = [];
  doc.units.slice(0, 5).forEach((u, i) => {
    (lines[u.line] ||= h('p')).append(
      ...parts[i].map((p) => (p.hidden ? h('span', { class: 'film' }, p.text) : p.text)));
  });
  return noisy(h('div', { class: 'passage peek', 'aria-hidden': 'true' }, lines.filter(Boolean)));
}

function welcome(go) {
  return h('div', { class: 'page today' },
    h('div', { class: 'sheet hero' },
      h('div', { class: 'hero-text' },
        h('h1', null, '把要背的贴进来'),
        h('p', null, '课文、单词、问答题都可以。默记会一步步遮住原文，陪你背熟，再按遗忘规律安排复习。')),
      noisy(h('div', { class: 'passage peek', 'aria-hidden': 'true' },
        h('p', null, '学而', h('span', { class: 'film' }, '时习之'), '，不亦', h('span', { class: 'film' }, '说乎'), '？'),
        h('p', null, '有朋', h('span', { class: 'film' }, '自远方来'), '，不亦', h('span', { class: 'film' }, '乐乎'), '？'))),
      h('div', { class: 'hero-acts' },
        h('a', { class: 'btn film-btn big', href: '#/add' }, '添加内容'),
        h('button', { class: 'btn', type: 'button', onclick: () => addSamples(go) }, '先放几条示例试试'))));
}

export function today({ go }) {
  if (!state.items.size) return welcome(go);
  const day = dayNumber();
  const date = dateOfDay(day);
  const { due, fresh, unseen } = plan();
  const list = [...due, ...fresh];
  const days = streak();
  const next = list[0];
  const rest = next || itemsOf().filter((i) => i.sch.last === day).pop() || itemsOf()[0];

  const hero = h('div', { class: `sheet hero${next ? '' : ' clear'}` },
    h('div', { class: 'hero-text' },
      h('p', { class: 'eyebrow' }, `${date.m} 月 ${date.d} 日，星期${WEEK[date.w]}`),
      next
        ? h('h1', null, h('b', null, String(list.length)), ' 条要背')
        : h('h1', null, '今天背完了'),
      next
        ? h('p', null, [due.length && `复习 ${due.length} 条`, fresh.length && `新学 ${fresh.length} 条`].filter(Boolean).join('，') + `，大约 ${estimateMinutes(list)} 分钟`)
        : h('p', null, unseen.length ? `还有 ${unseen.length} 条没学过的，想多背可以提前学。` : '到期的内容会自动出现在这里。')),
    h('div', { class: 'hero-peek' },
      h('p', { class: 'peek-title' }, next ? `先背：${rest.title}` : rest.title),
      peek(rest, !!next)),
    h('div', { class: 'hero-acts' },
      next
        ? h('a', { class: 'btn film-btn big', href: '#/study' }, '开始背诵')
        : unseen.length
          ? h('a', { class: 'btn film-btn big', href: '#/study?extra=5' }, `再学 ${Math.min(5, unseen.length)} 条新的`)
          : h('a', { class: 'btn big', href: '#/add' }, '添加内容')));

  const rows = deckList()
    .map((d) => ({ d, p: plan({ deckId: d.id }) }))
    .filter((r) => r.p.due.length || r.p.unseen.length);

  return h('div', { class: 'page today' },
    hero,
    h('div', { class: 'side' },
      state.volatile && h('p', { class: 'warn' }, '浏览器禁止了本地存储，关掉页面后内容会丢失。请换用普通窗口打开。'),
      days > 0 && h('p', { class: 'streak' }, '已经连续背了 ', h('b', null, String(days)), ' 天'),
      rows.length > 0 && state.decks.size > 1 && h('section', { class: 'block' },
        h('h2', null, '按背诵本'),
        h('ul', { class: 'rows' },
          rows.map(({ d, p }) =>
            h('li', null, h('a', { class: 'row', href: p.due.length || p.fresh.length ? `#/study?deck=${d.id}` : `#/deck/${d.id}` },
              h('span', { class: 'row-main' }, h('strong', { class: 'fade' }, d.name)),
              h('span', { class: 'counts' },
                p.due.length > 0 && h('em', null, `复习 ${p.due.length}`),
                p.unseen.length > 0 && h('span', null, `未学 ${p.unseen.length}`))))))),
      h('section', { class: 'block' }, h('h2', null, '接下来七天的复习量'), forecast(7))));
}
