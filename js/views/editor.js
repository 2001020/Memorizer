import { SEPARATORS, analyze, guessMode, guessSeparator, mask, parseImport, stripMarks } from '../text.js';
import { commit, deckList, makeDeck, makeItems, state } from '../store.js';
import { ask, choose, fill, h, icon, pickFile, readText, segments, toast } from '../ui.js';

const DRAFT = 'memorizer-draft';
const readDraft = () => {
  try { return JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch { return {}; }
};
const writeDraft = (d) => {
  try { d ? localStorage.setItem(DRAFT, JSON.stringify(d)) : localStorage.removeItem(DRAFT); } catch { /* 存不下草稿时忽略 */ }
};

const MODE_LABEL = { whole: '整篇一条', para: '每段一条', lines: '每行一条', blocks: '空行分题' };
const MODE_HINT = {
  whole: '全部文字作为一条来背。',
  para: '长文章按段落拆开，逐段背更快。',
  lines: '每行写“题目 分隔符 答案”，适合单词和短问答。',
  blocks: '题目占一行，答案写在下面，题与题之间空一行。',
};
const SEP_LABEL = { '\t': '制表符', ' ': '空格', ' - ': '短横线' };

// 把选中的文字包成 {{重点}}，再点一次取消
function markSelection(area) {
  const { selectionStart: a, selectionEnd: b, value } = area;
  if (a === b) return toast('先选中要考的词，再点标为重点');
  const picked = value.slice(a, b);
  const next = /\{\{|\}\}/.test(picked) ? picked.replace(/\{\{|\}\}/g, '') : `{{${picked.trim()}}}`;
  area.setRangeText(next, a, b, 'select');
  area.dispatchEvent(new Event('input'));
  area.focus();
}

function deckField(value, onpick) {
  const select = h('select', { class: 'input', 'aria-label': '放进哪一本' });
  const list = (v) => {
    fill(select, 
      ...deckList().map((d) => h('option', { value: d.id, selected: d.id === v }, d.name)),
      h('option', { value: '+', selected: !v }, deckList().length ? '新建背诵本' : '新建：我的背诵本'));
  };
  let last = value;
  list(value);
  select.addEventListener('change', async () => {
    if (select.value === '+' && deckList().length) {
      const name = await ask('新建背诵本', '名称', '', '新建');
      if (name) {
        const deck = makeDeck(name);
        await commit({ decks: [deck] });
        last = deck.id;
      }
      list(last);
    } else last = select.value;
    onpick(last);
  });
  return h('label', { class: 'field' }, h('span', null, '背诵本'), select);
}

function areaField(value, placeholder, oninput) {
  const area = h('textarea', { class: 'input body', value, placeholder, 'aria-label': '内容', oninput: (e) => oninput(e.target.value) });
  area.setAttribute('spellcheck', 'false');
  return area;
}

export function add({ query, go }) {
  const saved = readDraft();
  const asked = query.get('deck');
  const draft = { title: '', raw: '', mode: '', sep: '', ...saved };
  draft.deckId = (asked && state.decks.has(asked) && asked) || (state.decks.has(saved.deckId) && saved.deckId) || deckList()[0]?.id || '';

  const options = h('div', { class: 'field' });
  const preview = h('section', { class: 'preview' });
  const saveBtn = h('button', { class: 'btn film-btn big', type: 'button', onclick: save });
  const titleField = h('label', { class: 'field' }, h('span', null, '标题'),
    h('input', { class: 'input', type: 'text', value: draft.title, maxLength: 80, placeholder: '不填会自动取第一句', oninput: (e) => { draft.title = e.target.value; refresh(); } }));
  const area = areaField(draft.raw, '粘贴或输入要背的内容', (v) => { draft.raw = v; refresh(); });

  const effective = () => {
    const mode = draft.mode || guessMode(draft.raw);
    return { mode, sep: draft.sep || guessSeparator(draft.raw) };
  };

  let result = { items: [], skipped: 0 };
  function refresh() {
    writeDraft(draft.raw || draft.title ? draft : null);
    const { mode, sep } = effective();
    result = parseImport(draft.raw, { mode, sep, title: draft.title });
    titleField.hidden = mode === 'lines' || mode === 'blocks';
    fill(options, 
      h('span', null, '怎么拆分'),
      segments('怎么拆分', Object.keys(MODE_LABEL).map((v) => ({ value: v, label: MODE_LABEL[v] })), mode, (v) => { draft.mode = v; refresh(); }),
      h('p', { class: 'hint left' }, MODE_HINT[mode]),
      mode === 'lines' && h('label', { class: 'inline' }, '题目和答案之间用',
        h('select', { class: 'input', onchange: (e) => { draft.sep = e.target.value; refresh(); } },
          h('option', { value: '', selected: !draft.sep }, `自动识别${sep ? `（${SEP_LABEL[sep] || sep}）` : ''}`),
          [...SEPARATORS, ' '].map((x) => h('option', { value: x, selected: draft.sep === x }, SEP_LABEL[x] || x))),
        '隔开'));
    const n = result.items.length;
    saveBtn.textContent = n ? `存入 ${n} 条` : '存入';
    saveBtn.disabled = !n;
    fill(preview, 
      h('h2', null, n ? `会存成 ${n} 条` : '预览'),
      result.skipped > 0 && h('p', { class: 'warn' }, `有 ${result.skipped} 处没有找到题目和答案，不会存入。`),
      n
        ? h('ul', { class: 'rows' }, result.items.slice(0, 6).map((i) =>
            h('li', { class: 'row static' }, h('span', { class: 'row-main' },
              h('strong', { class: 'fade' }, stripMarks(i.title)), h('small', { class: 'clip' }, stripMarks(i.body).slice(0, 160))))))
        : h('p', { class: 'quiet' }, '贴入内容后，这里会显示拆分结果。'),
      n > 6 && h('p', { class: 'quiet' }, `还有 ${n - 6} 条`));
  }

  async function save() {
    if (!result.items.length) return;
    saveBtn.disabled = true;
    let deck = state.decks.get(draft.deckId);
    const decks = [];
    if (!deck) {
      deck = makeDeck('我的背诵本');
      decks.push(deck);
    }
    const drafts = result.items.map((i) => ({ title: stripMarks(i.title), body: i.body }));
    await commit({ decks, items: makeItems(deck.id, drafts) });
    writeDraft(null);
    navigator.storage?.persist?.();
    toast(`已存入 ${drafts.length} 条`);
    go(`#/deck/${deck.id}`);
  }

  async function fromFile() {
    const file = await pickFile('.txt,.md,.csv,.tsv,text/*');
    if (!file) return;
    if (file.size > 3e6) return toast('文件太大了，请拆成 3 MB 以内');
    draft.raw = (await readText(file)).replace(/\r\n?/g, '\n');
    draft.title ||= file.name.replace(/\.[^.]+$/, '').slice(0, 80);
    draft.mode = '';
    area.value = draft.raw;
    titleField.querySelector('input').value = draft.title;
    refresh();
  }

  refresh();
  return h('div', { class: 'page editor' },
    h('header', { class: 'page-head' }, h('h1', null, '添加内容')),
    h('div', { class: 'editor-form' },
      deckField(draft.deckId, (v) => { draft.deckId = v; refresh(); }),
      titleField,
      h('div', { class: 'field' },
        h('div', { class: 'field-head' }, h('span', null, '内容'),
          h('div', { class: 'acts' },
            h('button', { class: 'btn small', type: 'button', onclick: () => markSelection(area) }, icon('mark'), '标为重点'),
            h('button', { class: 'btn small', type: 'button', onclick: fromFile }, icon('file'), '从文件读取'))),
        area),
      options),
    h('div', { class: 'editor-side' }, preview, h('div', { class: 'save-bar' }, saveBtn)));
}

export function edit({ id, query, go }) {
  const item = state.items.get(id);
  const target = query.get('back') || '';
  const back = target.startsWith('#/') ? target : item ? `#/item/${id}` : '#/library';
  if (!item) {
    return h('div', { class: 'page' }, h('div', { class: 'empty' },
      h('p', null, '这条内容已经不在了。'), h('a', { class: 'btn primary', href: '#/library' }, '回到内容')));
  }
  const draft = { title: item.title, body: item.body, deckId: item.deckId };
  const preview = h('section', { class: 'preview' });
  const saveBtn = h('button', { class: 'btn film-btn big', type: 'button', onclick: save }, '保存');
  const refresh = () => {
    saveBtn.disabled = !draft.body.trim();
    const doc = analyze(draft.body);
    const parts = mask(doc, doc.keys.length ? 'some' : 'none');
    fill(preview, 
      h('h2', null, `一共 ${doc.units.length} 句`),
      h('ol', { class: 'units' }, doc.units.map((u, i) =>
        h('li', null, parts[i].map((p) => (p.hidden ? h('b', { class: 'key' }, p.text) : p.text))))));
  };
  const area = areaField(draft.body, '要背的内容', (v) => { draft.body = v; refresh(); });

  async function save() {
    if (!draft.body.trim()) return;
    await commit({
      items: [{ ...item, ...draft, title: draft.title.trim() || '未命名', body: draft.body.trim(), updatedAt: Date.now() }],
    });
    toast('已保存');
    go(back);
  }

  refresh();
  return h('div', { class: 'page editor' },
    h('header', { class: 'page-head' }, h('h1', null, '修改')),
    h('div', { class: 'editor-form' },
      deckField(draft.deckId, (v) => { draft.deckId = v; }),
      h('label', { class: 'field' }, h('span', null, '标题或题目'),
        h('input', { class: 'input', type: 'text', value: draft.title, maxLength: 300, oninput: (e) => { draft.title = e.target.value; } })),
      h('div', { class: 'field' },
        h('div', { class: 'field-head' }, h('span', null, '内容'),
          h('button', { class: 'btn small', type: 'button', onclick: () => markSelection(area) }, icon('mark'), '标为重点')),
        area)),
    h('div', { class: 'editor-side' }, preview,
      h('div', { class: 'save-bar' },
        h('button', {
          class: 'btn', type: 'button',
          onclick: async () => {
            const changed = draft.title !== item.title || draft.body !== item.body || draft.deckId !== item.deckId;
            if (changed && !(await choose('不保存就离开？', '刚才的修改会丢掉。', [{ label: '不保存', value: 1 }]))) return;
            go(back);
          },
        }, '取消'),
        saveBtn)));
}
