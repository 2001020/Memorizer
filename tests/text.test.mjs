import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, compare, guessMode, mask, parseImport } from '../js/text.js';

const POEM = '床前明月光，疑是地上霜。\n举头望明月，低头思故乡。';
const cut = (body) => {
  const doc = analyze(body);
  return doc.units.map((u) => doc.plain.slice(u.s, u.e));
};
const show = (doc, stage, opts) =>
  mask(doc, stage, opts).map((u) => u.map((p) => (p.hidden ? '_'.repeat([...p.text].length) : p.text)).join(''));

test('按句切分，长句在逗号处再切，文字不丢', () => {
  assert.deepEqual(cut(POEM), ['床前明月光，疑是地上霜。', '举头望明月，低头思故乡。']);
  assert.deepEqual(cut('Mr. Smith paid 3.5 dollars. Then he left.'), ['Mr. Smith paid 3.5 dollars.', 'Then he left.']);
  const long = '越明年，政通人和，百废具兴，乃重修岳阳楼，增其旧制，刻唐贤今人诗赋于其上，属予作文以记之。';
  assert.ok(cut(long).length > 1);
  assert.equal(cut(long).join(''), long);
});

test('各档遮挡拼回去都等于原文', () => {
  const doc = analyze(`${POEM}\nTo be, or not to be: that is the question.`);
  for (const stage of ['none', 'some', 'most', 'first', 'all', 'weak']) {
    const joined = mask(doc, stage, { seed: 3, weak: { [doc.units[0].id]: 2 } }).flat().map((p) => p.text).join('');
    assert.equal(joined, doc.units.map((u) => doc.plain.slice(u.s, u.e)).join(''), stage);
  }
});

test('首字、全遮、弱句', () => {
  const doc = analyze(POEM);
  assert.equal(show(doc, 'first')[0], '床____，疑____。');
  assert.equal(show(doc, 'all')[0], '___________。');
  assert.deepEqual(show(doc, 'weak', { weak: { [doc.units[1].id]: 1 } }), ['床前明月光，疑是地上霜。', '___________。']);
  assert.equal(show(analyze('To be or not'), 'first')[0], 'T_ b_ o_ n__');
});

test('有重点时少遮只遮重点', () => {
  assert.deepEqual(show(analyze('产物是{{有机物}}和氧气。'), 'some'), ['产物是___和氧气。']);
});

test('默写比对忽略标点和大小写，找出漏写错写', () => {
  const doc = analyze(POEM);
  assert.equal(compare(doc, POEM.replace(/[，。\n]/g, '')).accuracy, 1);
  assert.equal(compare(analyze('To be, or not'), 'to be OR not').accuracy, 1);
  const r = compare(doc, '窗前明月光疑是地上霜');
  assert.deepEqual(r.missed, [doc.units[1].id]);
  assert.ok(r.parts.some((p) => p.type === 'extra' && p.text === '窗'));
  assert.equal(r.parts.filter((p) => p.type !== 'extra').map((p) => p.text).join(''), doc.plain);
});

test('自动识别导入方式', () => {
  const cases = [
    ['abandon 放弃\nability 能力', 'lines', 2],
    ['abandon\t放弃\nability\t能力', 'lines', 2],
    ['首都：北京\n最长的河：长江\n最高峰：珠穆朗玛峰', 'lines', 3],
    ['什么是法？\n国家制定的规范\n\n什么是宪法？\n国家根本大法', 'blocks', 2],
    [`静夜思\n${POEM}`, 'whole', 1],
  ];
  for (const [raw, mode, n] of cases) {
    assert.equal(guessMode(raw), mode, raw);
    assert.equal(parseImport(raw, { mode }).items.length, n);
  }
  assert.equal(parseImport(`静夜思\n${POEM}`, { mode: 'whole' }).items[0].title, '静夜思');
});

test('找不到答案的行会计数而不是静默丢掉', () => {
  const r = parseImport('a=1\nb=2\nc=3\n没有答案', { mode: 'lines' });
  assert.equal(r.items.length, 3);
  assert.equal(r.skipped, 1);
});
