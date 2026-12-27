import test from 'node:test';
import assert from 'node:assert/strict';
import { dayNumber, intervalFor, isDue, newSchedule, nextMemory, preview } from '../js/fsrs.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} 应接近 ${b}`);

// 期望值由官方实现 ts-fsrs 5.4.2 生成：[间隔天数, 评分, 稳定度, 难度]
test('记忆状态与 FSRS-6 官方实现一致', () => {
  const steps = [
    [0, 3, 2.3065, 2.1181], [2, 3, 10.9643, 2.1112], [8, 1, 1.4875, 7.3922],
    [0, 3, 1.5226, 7.3801], [3, 2, 4.1223, 8.246], [6, 4, 15.814, 7.6451],
  ];
  let m = null;
  for (const [t, g, S, D] of steps) {
    m = nextMemory(m, t, g);
    near(m.S, S);
    near(m.D, D);
  }
});

test('同一天再次选吃力不会降低稳定度', () => {
  assert.ok(nextMemory({ S: 20, D: 5 }, 0, 2).S >= 20);
});

test('复习间隔随目标记得率变化', () => {
  assert.deepEqual([0.8, 0.9, 0.95].map((r) => intervalFor(10, r)), [33, 10, 4]);
});

test('四种评分的间隔依次变长，忘了当天再来', () => {
  let sch = newSchedule();
  for (const day of [100, 103, 110, 140]) {
    const p = preview(sch, day, 0.9);
    assert.equal(p[1].due, day);
    assert.ok(isDue(p[1], day));
    assert.ok(p[2].due < p[3].due && p[3].due < p[4].due);
    sch = p[3];
  }
  assert.equal(sch.reps, 4);
  assert.equal(sch.intro, 100);
});

test('凌晨四点前算前一天', () => {
  const at = (h) => dayNumber(new Date(2026, 4, 10, h).getTime());
  assert.equal(at(3), at(5) - 1);
});
