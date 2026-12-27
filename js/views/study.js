import { dayNumber } from '../fsrs.js';
import { compare, mask } from '../text.js';
import { plan, state } from '../store.js';
import {
  LADDER, current, endSession, ensureSession, finishCard, openCard, previewFor, saveStage, suggest, undo,
} from '../session.js';
import { noisy } from '../noise.js';
import { canSpeak, speakLoop, stopSpeaking } from '../speech.js';
import { fill, h, icon, segments, span, toast } from '../ui.js';

const STAGE_NAME = { none: '原文', some: '少遮', most: '多遮', first: '首字', all: '全遮', weak: '弱句' };
const GRADES = [[1, '忘了'], [2, '吃力'], [3, '记得'], [4, '熟练']];

export function study({ query, go }) {
  const opts = {
    mode: query.get('mode') || 'due',
    deckId: query.get('deck') || '',
    itemId: query.get('item') || '',
    extra: Number(query.get('extra')) || 0,
  };
  const s = ensureSession(query.toString(), opts);
  const scheduled = s.mode === 'due';

  const root = h('div', { class: 'study' });
  const live = h('div', { class: 'sr-only', 'aria-live': 'polite' });
  const bar = h('header', { class: 'study-bar' });
  const paper = h('section', { class: 'study-paper' });
  const controls = h('footer', { class: 'study-controls' });
  root.append(bar, paper, controls, live);

  let card;
  let pieces = []; // [{ el, unit, hidden }]
  let writing = false;
  let checked = null; // 默写比对结果
  let speaking = false;
  let lastUnit = -1;
  let hiddenAt = 0;

  const leave = () => {
    stopSpeaking();
    endSession();
    go(s.deckId ? `#/deck/${s.deckId}` : s.itemId ? `#/item/${s.itemId}` : s.mode === 'weak' ? '#/progress' : '#/');
  };

  // ---------- 遮挡与揭开 ----------

  const remaining = () => pieces.filter((p) => p.hidden);

  function reveal(piece) {
    if (!piece?.hidden) return;
    piece.hidden = false;
    piece.el.classList.add('off');
    piece.el.removeAttribute('role');
    piece.el.removeAttribute('aria-label');
    live.textContent = piece.el.textContent;
    lastUnit = piece.unit;
  }

  function revealNext() {
    const next = remaining()[0];
    if (!next) return;
    pieces.filter((p) => p.unit === next.unit).forEach(reveal);
    const after = remaining()[0];
    (after || next).el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    settle();
  }

  function settle() {
    if (!remaining().length && (card.stage === 'all')) card.checked = true;
    drawControls();
  }

  function toggleMissed(i) {
    const u = card.doc.units[i];
    if (!u) return;
    if (card.missed.has(u.id)) card.missed.delete(u.id);
    else card.missed.add(u.id);
    paper.querySelector(`[data-unit="${i}"]`)?.classList.toggle('missed', card.missed.has(u.id));
    drawControls();
  }

  function setStage(stage, only) {
    card.stage = stage;
    card.only = only || null;
    lastUnit = -1;
    writing = false;
    checked = null;
    saveStage(card);
    draw();
  }

  // ---------- 正文 ----------

  function drawText(item) {
    const weak = card.only ? Object.fromEntries([...card.only].map((id) => [id, 1])) : item.weak;
    const masked = mask(card.doc, card.stage, { seed: card.seed, weak });
    pieces = [];
    const lines = [];
    card.doc.units.forEach((u, i) => {
      const unit = h('span', { class: `unit${card.missed.has(u.id) ? ' missed' : ''}`, 'data-unit': i });
      const canMark = (card.stage === 'all' || card.stage === 'weak') && !card.short;
      for (const part of masked[i]) {
        if (!part.hidden) {
          unit.append(part.text);
          continue;
        }
        const el = h('span', { class: 'film', role: 'button', 'aria-label': '已遮住，点按揭开' }, part.text);
        const piece = { el, unit: i, hidden: true };
        el.addEventListener('click', (e) => {
          if (!piece.hidden) return;
          e.stopPropagation();
          reveal(piece);
          settle();
        });
        pieces.push(piece);
        unit.append(el);
      }
      if (canMark) {
        unit.addEventListener('click', () => {
          if (!pieces.some((p) => p.unit === i && p.hidden) && pieces.some((p) => p.unit === i)) toggleMissed(i);
        });
      }
      (lines[u.line] ||= h('p')).append(unit);
    });
    return noisy(h('div', { class: 'passage', lang: 'zh-CN' }, lines));
  }

  function drawWriting() {
    if (checked) {
      return h('div', { class: 'passage diff' },
        checked.parts.map((p) => h(p.type === 'miss' ? 'mark' : p.type === 'extra' ? 'del' : 'span', { class: p.type }, p.text)));
    }
    const area = h('textarea', {
      class: 'write', placeholder: '凭记忆写下来，标点可以不写', 'aria-label': '默写', autocapitalize: 'off', value: card.typed || '',
      oninput: (e) => { card.typed = e.target.value; },
      onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) check(); },
    });
    area.setAttribute('spellcheck', 'false');
    setTimeout(() => area.focus(), 0);
    return area;
  }

  function check() {
    if (!(card.typed || '').trim()) return toast('先写一点再对照');
    checked = compare(card.doc, card.typed);
    card.missed = new Set(checked.missed);
    card.checked = true;
    draw();
  }

  function stageTabs(item) {
    const list = card.short ? ['none', 'all'] : [...LADDER];
    if (!card.short && (Object.keys(item.weak).some((id) => card.doc.units.some((u) => u.id === id)) || card.stage === 'weak')) list.push('weak');
    return segments('遮挡程度', list.map((v) => ({ value: v, label: STAGE_NAME[v] })), writing ? '' : card.stage, (v) => {
      if (v === 'some' || v === 'most') card.seed++;
      setStage(v);
    }, 'stages');
  }

  function drawPaper() {
    const item = state.items.get(card.id);
    const deck = state.decks.get(item.deckId);
    paper.className = `study-paper${card.short ? ' is-short' : ''}`;
    fill(paper, 
      h('div', { class: 'sheet' },
        h('div', { class: 'sheet-head' },
          h('p', { class: 'eyebrow' }, deck?.name || ''),
          h('h1', null, item.title)),
        h('div', { class: 'sheet-body' }, writing ? drawWriting() : drawText(item))),
    );
    paper.scrollTop = 0;
  }

  // ---------- 控制区 ----------

  const button = (label, kind, onclick, extra = {}) => {
    const { key, sub, ...props } = extra;
    return h('button', { class: `btn ${kind}`, type: 'button', onclick, ...props },
      h('span', null, label), sub && h('small', null, sub), key && h('kbd', null, key));
  };

  function gradeButtons(item) {
    if (!scheduled) return [button('下一条', 'primary big', () => grade(null), { key: '空格' })];
    const next = previewFor(item);
    const best = suggest(card, checked?.accuracy);
    return [
      h('div', { class: 'grades', role: 'group', 'aria-label': '这次背得怎么样' },
        GRADES.map(([g, label]) =>
          button(label, g === best ? 'primary' : '', () => grade(g), {
            sub: g === 1 ? '稍后再来' : `${span(next[g].due - next[g].last)}后`, key: String(g),
          }))),
    ];
  }

  function drawControls() {
    const item = state.items.get(card.id);
    const left = remaining().length;
    const rows = [stageTabs(item)];
    const say = (text) => rows.push(h('p', { class: 'hint' }, text));

    if (writing && !checked) {
      rows.push(button('对照原文', 'primary big', check, { key: 'Ctrl 回车' }));
      rows.push(h('div', { class: 'pair' }, button('不写了', '', () => { writing = false; draw(); })));
    } else if (checked) {
      say(`写对了 ${Math.round(checked.accuracy * 100)}%`);
      rows.push(...gradeButtons(item));
    } else if (card.stage === 'none') {
      say(card.short ? '看熟以后把答案遮住' : '先读几遍，再一步步遮住');
      rows.push(button(card.short ? '遮住答案' : '遮住一部分', 'film-btn big', () => setStage(card.short ? 'all' : 'some'), { key: '空格' }));
      if (!card.short) rows.push(h('div', { class: 'pair' }, button('直接全遮', '', () => setStage('all'))));
    } else if (['some', 'most', 'first'].includes(card.stage)) {
      const next = LADDER[LADDER.indexOf(card.stage) + 1];
      say(left ? '背出来，卡住的地方点开看' : '都揭开了，可以加大遮挡');
      rows.push(button(`加大遮挡：${STAGE_NAME[next]}`, 'film-btn big', () => setStage(next), { key: '回车' }));
      rows.push(h('div', { class: 'pair' },
        button('揭开一句', '', revealNext, { disabled: !left, key: '空格' }),
        card.stage !== 'first' && button('换一批', '', () => { card.seed++; setStage(card.stage); })));
    } else if (left) {
      const shown = lastUnit >= 0 && !card.short;
      say(shown ? '和你背的一样吗' : card.short ? '想好答案再揭开' : '先背出一句，再揭开核对');
      rows.push(button(card.short ? '揭开答案' : lastUnit < 0 ? '揭开第一句' : '揭开下一句', 'film-btn big', revealNext, { key: '空格' }));
      if (!card.short) {
        const on = shown && card.missed.has(card.doc.units[lastUnit].id);
        rows.push(h('div', { class: 'pair' },
          button(on ? '已记为没背出' : '这句没背出', on ? 'on' : '', () => toggleMissed(lastUnit), { disabled: !shown, key: 'X' }),
          button('全部揭开', '', () => { remaining().forEach(reveal); settle(); }, { key: 'A' })));
      }
    } else if (!pieces.length) {
      say('这一条已经没有薄弱句了');
      rows.push(scheduled ? button('全遮再背一遍', 'film-btn big', () => setStage('all'), { key: '空格' }) : button('下一条', 'primary big', () => grade(null), { key: '空格' }));
    } else {
      const n = card.missed.size;
      if (card.short) say('答对了吗');
      else say(n ? `有 ${n} 句没背出` : '没背出的句子，点一下做记号');
      if (scheduled && !card.checked) rows.push(button('全遮再背一遍', 'film-btn big', () => setStage('all'), { key: '空格' }));
      else rows.push(...gradeButtons(item));
      if (n && !card.short) {
        rows.push(h('div', { class: 'pair' }, button('只练没背出的句子', '', () => { const only = new Set(card.missed); setStage('weak', only); }, { key: 'R' })));
      }
    }
    fill(controls, ...rows);
  }

  // ---------- 顶栏 ----------

  function tool(name, label, onclick, props = {}) {
    return h('button', { class: 'tool', type: 'button', title: label, 'aria-label': label, onclick, ...props }, icon(name), h('span', null, label));
  }

  function toggleSpeak() {
    if (speaking) {
      stopSpeaking();
      speaking = false;
      clearSpeaking();
      return drawBar();
    }
    const texts = card.doc.units.map((u) => card.doc.plain.slice(u.s, u.e));
    speaking = true;
    drawBar();
    speakLoop(texts, (i) => {
      clearSpeaking();
      paper.querySelector(`[data-unit="${i}"]`)?.classList.add('speaking');
    }, () => {
      speaking = false;
      stopSpeaking();
      clearSpeaking();
      drawBar();
      toast('这台设备没有可用的朗读语音');
    });
  }
  const clearSpeaking = () => paper.querySelectorAll('.speaking').forEach((el) => el.classList.remove('speaking'));

  function drawBar() {
    fill(bar, 
      tool('close', '结束', leave),
      h('div', { class: 'track' },
        h('div', { class: 'track-line', role: 'progressbar', 'aria-label': '本轮进度', 'aria-valuemin': 0, 'aria-valuemax': s.total, 'aria-valuenow': s.done },
          h('i', { style: `width:${(s.done / Math.max(1, s.total)) * 100}%` })),
        h('span', null, `${s.done} / ${s.total}`)),
      h('div', { class: 'tools' },
        tool('undo', '撤销', back, { disabled: !s.history.length }),
        card && canSpeak && tool(speaking ? 'stop' : 'speak', speaking ? '停止' : '朗读', toggleSpeak),
        card && tool('write', '默写', () => { writing = !writing; checked = null; draw(); }, { 'aria-pressed': String(writing) }),
        card && tool('edit', '修改', () => { stopSpeaking(); go(`#/edit/${card.id}?back=${encodeURIComponent(location.hash)}`); })),
    );
  }

  // ---------- 流程 ----------

  function resetSpeech() {
    if (speaking) stopSpeaking();
    speaking = false;
  }

  function grade(g) {
    resetSpeech();
    finishCard(g);
    advance();
  }

  function back() {
    resetSpeech();
    undo();
    advance();
  }

  function advance() {
    writing = false;
    checked = null;
    lastUnit = -1;
    card = openCard();
    draw();
  }

  function draw() {
    drawBar();
    if (!card) return drawEnd();
    root.classList.remove('is-end');
    drawPaper();
    drawControls();
  }

  function drawEnd() {
    root.classList.add('is-end');
    const { fresh, unseen, due } = plan({ deckId: s.deckId });
    const minutes = Math.max(1, Math.round((Date.now() - s.startedAt) / 60e3));
    const tomorrow = [...state.items.values()].filter((i) => i.sch.state === 'review' && i.sch.due === dayNumber() + 1).length;
    const nothing = !s.done;
    paper.className = 'study-paper';
    fill(paper, 
      h('div', { class: 'sheet end' },
        h('h1', null, nothing ? '现在没有要背的' : '这一轮背完了'),
        !nothing && h('p', null, `背了 ${s.done} 条，用了 ${minutes} 分钟。`),
        !nothing && scheduled && h('dl', { class: 'tally' },
          GRADES.map(([g, label]) => h('div', null, h('dt', null, label), h('dd', null, String(s.grades[g]))))),
        h('p', { class: 'quiet' }, tomorrow ? `明天有 ${tomorrow} 条要复习。` : '明天暂时没有要复习的。')),
    );
    const more = due.length + fresh.length;
    fill(controls, 
      scheduled && more
        ? button(`继续背 ${more} 条`, 'film-btn big', () => { endSession(); go(`#/study${s.deckId ? `?deck=${s.deckId}` : ''}`); })
        : scheduled && unseen.length
          ? button(`再学 ${Math.min(5, unseen.length)} 条新的`, 'film-btn big', () => { endSession(); go(`#/study?extra=5${s.deckId ? `&deck=${s.deckId}` : ''}`); })
          : '',
      h('div', { class: 'pair' }, button('回到首页', scheduled && (more || unseen.length) ? '' : 'primary', () => { endSession(); go('#/'); })),
    );
  }

  function onkey(e) {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if (/^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName)) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.key === 'Escape') return leave();
    const key = e.key.toLowerCase();
    if (key === 'z' && s.history.length) return back();
    if (!card) return;
    const tapped = (sel) => {
      const el = controls.querySelector(sel);
      if (el && !el.disabled) el.click();
    };
    const byKey = (label) => [...controls.querySelectorAll('kbd')].find((k) => k.textContent === label)?.parentElement;
    if (key === ' ' || key === 'enter') {
      e.preventDefault();
      const target = byKey(key === ' ' ? '空格' : '回车');
      if (target && !target.disabled) target.click();
      else tapped('.big, .grades .primary');
    } else {
      const target = byKey(key.toUpperCase());
      if (target && !target.disabled) target.click();
    }
  }

  // 切到后台的时间不计入背诵用时
  function onvisible() {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && card) {
      card.away += Date.now() - hiddenAt;
      hiddenAt = 0;
    }
  }

  document.addEventListener('keydown', onkey);
  document.addEventListener('visibilitychange', onvisible);
  root.cleanup = () => {
    document.removeEventListener('keydown', onkey);
    document.removeEventListener('visibilitychange', onvisible);
    stopSpeaking();
  };

  advance();
  return root;
}

export const hasSession = () => !!current() && !current().finished;
