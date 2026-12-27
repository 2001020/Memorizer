import { dateOfDay, dayNumber, isDue, newSchedule, recallNow } from '../fsrs.js';
import { analyze, stripMarks } from '../text.js';
import { commit, deckList, itemsOf, makeDeck, plan, removeDeck, removeItems, state } from '../store.js';
import { ask, choose, dueLabel, fill, h, icon, meter, span, toast } from '../ui.js';
import { addSamples } from './today.js';

const average = (items, today) =>
  items.length ? items.reduce((s, i) => s + recallNow(i.sch, today), 0) / items.length : 0;

const matches = (item, q) => item.title.toLowerCase().includes(q) || stripMarks(item.body).toLowerCase().includes(q);

function itemRow(item, today, { active = false, deckName = '' } = {}) {
  const text = stripMarks(item.body).replace(/\s+/g, ' ');
  return h('li', null,
    h('a', { class: `row${active ? ' active' : ''}`, href: `#/item/${item.id}`, 'aria-current': active ? 'true' : null },
      h('span', { class: 'row-main' },
        h('strong', { class: 'fade' }, item.title),
        h('small', { class: 'fade' }, deckName ? `${deckName}：${text}`.slice(0, 80) : text.slice(0, 80))),
      h('span', { class: 'row-side' },
        h('span', { class: isDue(item.sch, today) ? 'due' : '' }, dueLabel(item.sch, today)),
        meter(recallNow(item.sch, today), '现在能记住'))));
}

function searchBox(placeholder, onquery) {
  return h('label', { class: 'search' }, icon('search'),
    h('input', { type: 'search', placeholder, 'aria-label': placeholder, oninput: (e) => onquery(e.target.value.trim().toLowerCase()) }));
}

export async function createDeck(go) {
  const name = await ask('新建背诵本', '名称', '', '新建');
  if (!name) return null;
  const deck = makeDeck(name);
  await commit({ decks: [deck] });
  if (go) go(`#/deck/${deck.id}`);
  return deck;
}

export function library({ go }) {
  const today = dayNumber();
  const decks = deckList();
  const list = h('div');
  const draw = (q) => {
    if (q) {
      const hits = itemsOf().filter((i) => matches(i, q));
      fill(list, 
        hits.length
          ? h('ul', { class: 'rows boxed' }, hits.slice(0, 100).map((i) => itemRow(i, today, { deckName: state.decks.get(i.deckId)?.name })))
          : h('p', { class: 'quiet' }, '没有找到。换个词试试。'));
      return;
    }
    fill(list, 
      decks.length
        ? h('ul', { class: 'decks' }, decks.map((d) => {
            const items = itemsOf(d.id);
            const { due, unseen } = plan({ deckId: d.id });
            return h('li', null, h('a', { class: 'deck', href: `#/deck/${d.id}` },
              h('strong', null, d.name),
              h('span', { class: 'counts' },
                h('span', null, `共 ${items.length} 条`),
                unseen.length > 0 && h('span', null, `未学 ${unseen.length}`),
                due.length > 0 && h('em', null, `复习 ${due.length}`)),
              meter(average(items, today), '现在能记住')));
          }))
        : h('div', { class: 'empty' },
            h('p', null, '还没有背诵本。添加内容时会自动建立，也可以先放几条示例看看。'),
            h('div', { class: 'acts' },
              h('a', { class: 'btn primary', href: '#/add' }, '添加内容'),
              h('button', { class: 'btn', type: 'button', onclick: () => addSamples(go) }, '放入示例'))));
  };
  draw('');
  return h('div', { class: 'page library' },
    h('header', { class: 'page-head' },
      h('h1', null, '内容'),
      h('div', { class: 'acts' },
        h('button', { class: 'btn', type: 'button', onclick: () => createDeck(go) }, '新建背诵本'),
        h('a', { class: 'btn primary', href: '#/add' }, '添加内容'))),
    state.items.size > 0 && searchBox('搜索全部内容', draw),
    list);
}

function detail(item, { go, refresh }) {
  const today = dayNumber();
  const doc = analyze(item.body);
  const weakCount = doc.units.filter((u) => item.weak[u.id] > 0).length;
  const lines = [];
  for (const u of doc.units) {
    const el = h('span', { class: `unit${item.weak[u.id] > 0 ? ' missed' : ''}` });
    let p = u.s;
    for (const [a, b] of doc.keys.filter(([a, b]) => b > u.s && a < u.e)) {
      const s = Math.max(a, u.s);
      const e = Math.min(b, u.e);
      el.append(doc.plain.slice(p, s), h('b', { class: 'key' }, doc.plain.slice(s, e)));
      p = e;
    }
    el.append(doc.plain.slice(p, u.e));
    (lines[u.line] ||= h('p')).append(el);
  }
  const s = item.sch;
  const due = dateOfDay(s.due);
  const fact = (k, v) => h('div', null, h('dt', null, k), h('dd', null, v));

  return h('article', { class: 'detail' },
    h('div', { class: 'sheet' },
      h('div', { class: 'sheet-head' }, h('h1', null, item.title)),
      h('div', { class: 'sheet-body' }, h('div', { class: 'passage' }, lines)),
      weakCount > 0 && h('p', { class: 'note' }, `画线的 ${weakCount} 句最近没背出`)),
    h('dl', { class: 'facts' },
      fact('状态', dueLabel(s, today)),
      s.state === 'review' && fact('复习日期', `${due.m} 月 ${due.d} 日`),
      s.reps > 0 && fact('背过', `${s.reps} 次`),
      s.state === 'review' && fact('大约能记住', span(Math.max(1, Math.round(s.S))))),
    h('div', { class: 'acts' },
      h('a', { class: 'btn film-btn', href: `#/study?item=${item.id}` }, '背这一条'),
      h('a', { class: 'btn', href: `#/edit/${item.id}?back=${encodeURIComponent(`#/item/${item.id}`)}` }, '修改'),
      s.reps > 0 && h('button', {
        class: 'btn', type: 'button',
        onclick: async () => {
          if (!(await choose('从头开始背？', '这一条的复习安排和薄弱句会清空，内容不变。', [{ label: '从头开始', value: 1 }]))) return;
          await commit({ items: [{ ...item, sch: newSchedule(), weak: {}, stage: 0 }] });
          refresh();
        },
      }, '从头开始'),
      h('button', {
        class: 'btn danger', type: 'button',
        onclick: async () => {
          if (!(await choose(`删除“${item.title}”？`, '内容和背诵记录都会删除，不能恢复。', [{ label: '删除', value: 1, kind: 'danger-fill' }]))) return;
          await removeItems([item.id]);
          toast('已删除');
          go(`#/deck/${item.deckId}`);
        },
      }, '删除')));
}

export function deck({ id, itemId, go, refresh }) {
  const item = itemId ? state.items.get(itemId) : null;
  const d = state.decks.get(item ? item.deckId : id);
  if (!d || (itemId && !item)) {
    return h('div', { class: 'page' }, h('div', { class: 'empty' },
      h('p', null, '这里的内容已经不在了。'), h('a', { class: 'btn primary', href: '#/library' }, '回到内容')));
  }
  const today = dayNumber();
  const items = itemsOf(d.id);
  const { due, fresh } = plan({ deckId: d.id });
  const ready = due.length + fresh.length;
  const list = h('ul', { class: 'rows boxed' });
  const draw = (q) => {
    const hits = q ? items.filter((i) => matches(i, q)) : items;
    fill(list, (hits.length
      ? hits.map((i) => itemRow(i, today, { active: i.id === itemId }))
      : [h('li', { class: 'quiet pad' }, items.length ? '没有找到。换个词试试。' : '这本还是空的。')]));
  };
  draw('');

  const rename = async () => {
    const name = await ask('重命名', '名称', d.name, '保存');
    if (!name) return;
    await commit({ decks: [{ ...d, name }] });
    refresh();
  };
  const drop = async () => {
    if (!(await choose(`删除“${d.name}”？`, `里面的 ${items.length} 条内容和背诵记录都会删除，不能恢复。`, [{ label: '删除', value: 1, kind: 'danger-fill' }]))) return;
    await removeDeck(d.id);
    toast('已删除');
    go('#/library');
  };

  return h('div', { class: `page split${item ? ' has-item' : ''}` },
    h('div', { class: 'split-list' },
      h('a', { class: 'back', href: '#/library' }, icon('back'), '内容'),
      h('header', { class: 'page-head' }, h('h1', null, d.name)),
      h('div', { class: 'acts' },
        ready > 0 && h('a', { class: 'btn film-btn', href: `#/study?deck=${d.id}` }, `背 ${ready} 条`),
        items.length > 0 && h('a', { class: 'btn', href: `#/study?mode=practice&deck=${d.id}`, title: '从头到尾过一遍，不影响复习安排' }, '顺序通练'),
        h('a', { class: `btn${items.length ? '' : ' primary'}`, href: `#/add?deck=${d.id}` }, '添加')),
      items.length > 6 && searchBox('在这本里搜索', draw),
      list,
      h('div', { class: 'acts minor' },
        h('button', { class: 'btn small', type: 'button', onclick: rename }, '重命名'),
        h('button', { class: 'btn small danger', type: 'button', onclick: drop }, '删除这本'))),
    h('div', { class: 'split-detail' },
      item
        ? [h('a', { class: 'back', href: `#/deck/${d.id}` }, icon('back'), d.name), detail(item, { go, refresh })]
        : h('p', { class: 'quiet center' }, items.length ? '选一条查看' : '')));
}
