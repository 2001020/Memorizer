// FSRS-6 间隔重复算法（纯函数，不依赖界面与存储）
// 评分：1 忘了，2 吃力，3 记得，4 熟练

export const WEIGHTS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

const W = WEIGHTS;
const DECAY = -W[20];
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
const S_MIN = 0.001;
const MAX_INTERVAL = 3650;
const DAY_START_HOUR = 4; // 凌晨 4 点前仍算前一天

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function dayNumber(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(d.getHours() - DAY_START_HOUR);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
}

export function dateOfDay(day) {
  const d = new Date(day * 864e5);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay() };
}

export function retrievability(elapsedDays, stability) {
  if (!stability) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

export function intervalFor(stability, retention) {
  const days = (stability / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
  return clamp(Math.round(days), 1, MAX_INTERVAL);
}

const initDifficulty = (g) => W[4] - Math.exp(W[5] * (g - 1)) + 1;

export function nextMemory(memory, elapsedDays, g) {
  if (!memory) return { S: Math.max(W[g - 1], S_MIN), D: clamp(initDifficulty(g), 1, 10) };
  const { S, D } = memory;
  const damped = D + (-W[6] * (g - 3) * (10 - D)) / 9;
  const nextD = clamp(W[7] * initDifficulty(4) + (1 - W[7]) * damped, 1, 10);

  let nextS;
  if (elapsedDays < 1) {
    let gain = Math.pow(S, -W[19]) * Math.exp(W[17] * (g - 3 + W[18]));
    if (g >= 2) gain = Math.max(gain, 1);
    nextS = S * gain;
  } else {
    const R = retrievability(elapsedDays, S);
    if (g === 1) {
      const forget =
        W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - R));
      nextS = Math.min(forget, S / Math.exp(W[17] * W[18]));
    } else {
      const hard = g === 2 ? W[15] : 1;
      const easy = g === 4 ? W[16] : 1;
      nextS =
        S *
        (1 +
          Math.exp(W[8]) *
            (11 - D) *
            Math.pow(S, -W[9]) *
            (Math.exp(W[10] * (1 - R)) - 1) *
            hard *
            easy);
    }
  }
  return { S: clamp(nextS, S_MIN, 36500), D: nextD };
}

export function newSchedule() {
  return { state: 'new', S: 0, D: 0, last: 0, due: 0, reps: 0, lapses: 0, intro: 0 };
}

// 四种评分各自会得到的排期；界面上显示的间隔与实际写入的完全一致
export function preview(sch, today, retention) {
  const memory = sch.state === 'new' ? null : { S: sch.S, D: sch.D };
  const elapsed = memory ? Math.max(0, today - sch.last) : 0;
  const out = {};
  let floor = 1;
  for (const g of [1, 2, 3, 4]) {
    const m = nextMemory(memory, elapsed, g);
    let days = 0;
    if (g > 1) {
      days = Math.max(intervalFor(m.S, retention), floor);
      floor = Math.min(days + 1, MAX_INTERVAL);
    }
    out[g] = {
      state: g === 1 ? 'learning' : 'review',
      S: m.S,
      D: m.D,
      last: today,
      due: today + days,
      reps: sch.reps + 1,
      lapses: sch.lapses + (g === 1 && sch.state === 'review' ? 1 : 0),
      intro: sch.intro || today,
    };
  }
  return out;
}

export const isDue = (sch, today) =>
  sch.state === 'learning' || (sch.state === 'review' && sch.due <= today);

export function recallNow(sch, today) {
  if (sch.state === 'new') return 0;
  if (sch.state === 'learning') return 0.3;
  return retrievability(today - sch.last, sch.S);
}
