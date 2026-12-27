import { exportData, mergeBackup, readBackup, saveSettings, state } from '../store.js';
import { choose, h, pickFile, readText, segments, toast } from '../ui.js';
import { noisy } from '../noise.js';
import { canSpeak } from '../speech.js';

export function applyAppearance() {
  const { theme, font, size } = state.settings;
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme;
  root.dataset.font = font;
  root.style.setProperty('--fs', `${size}px`);
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0f151b' : '#e8ecee';
}

async function backup() {
  const blob = new Blob([JSON.stringify(exportData())], { type: 'application/json' });
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: `默记备份-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10e3);
  await saveSettings({ lastBackup: Date.now() });
}

async function restore(refresh) {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  let data;
  try {
    data = readBackup(await readText(file));
  } catch (err) {
    return toast(err.message);
  }
  let how = 'merge';
  if (state.items.size) {
    how = await choose(`备份里有 ${data.items.length} 条内容`, '合并会保留现有内容，同一条以背得更多的为准。覆盖会先清空现有内容。', [
      { label: '覆盖', value: 'replace', kind: 'danger' },
      { label: '合并', value: 'merge' },
    ]);
    if (!how) return;
  }
  await mergeBackup(data, how === 'replace');
  toast(`已恢复 ${data.items.length} 条内容`);
  refresh();
}

export function settings({ refresh }) {
  const s = state.settings;
  const set = async (patch) => {
    await saveSettings(patch);
    applyAppearance();
    refresh();
  };
  const row = (name, note, control) =>
    h('div', { class: 'setting' }, h('div', null, h('strong', null, name), note && h('p', null, note)), control);
  const pick = (name, options, key) =>
    segments(name, options.map(([value, label]) => ({ value, label })), s[key], (v) => set({ [key]: v }));
  const slider = (name, key, min, max, step, format) => {
    const out = h('output', null, format(s[key]));
    return h('div', { class: 'slider' },
      h('input', {
        type: 'range', min, max, step, value: s[key], 'aria-label': name,
        oninput: (e) => { out.textContent = format(Number(e.target.value)); },
        onchange: (e) => set({ [key]: Number(e.target.value) }),
      }), out);
  };

  const usage = h('span');
  Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()])
    .then(([est, kept]) => {
      if (est?.usage) usage.textContent = `已占用 ${(est.usage / 1048576).toFixed(1)} MB。`;
      if (kept === false) usage.textContent += '浏览器空间不足时可能清理，建议定期备份。';
    })
    .catch(() => {});
  const ago = s.lastBackup ? Math.floor((Date.now() - s.lastBackup) / 864e5) : -1;

  return h('div', { class: 'page settings' },
    h('header', { class: 'page-head' }, h('h1', null, '设置')),
    h('section', { class: 'block' }, h('h2', null, '背诵安排'),
      row('每天新学', '每天最多加入多少条没学过的内容', slider('每天新学', 'newPerDay', 0, 60, 1, (v) => `${v} 条`)),
      row('目标记得率', '越高复习越勤，90% 适合大多数人', slider('目标记得率', 'retention', 0.8, 0.96, 0.01, (v) => `${Math.round(v * 100)}%`))),
    h('section', { class: 'block' }, h('h2', null, '显示与朗读'),
      row('外观', '', pick('外观', [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']], 'theme')),
      row('正文字体', '', pick('正文字体', [['song', '宋体'], ['kai', '楷体'], ['hei', '黑体']], 'font')),
      row('正文大小', '', pick('正文大小', [[18, '小'], [20, '中'], [23, '大'], [27, '特大']], 'size')),
      canSpeak && row('朗读速度', '', slider('朗读速度', 'rate', 0.5, 1.6, 0.1, (v) => `${v.toFixed(1)} 倍`)),
      noisy(h('div', { class: 'passage sample' }, h('p', null, '温故而知新，', h('span', { class: 'film' }, '可以为师矣'), '。')))),
    h('section', { class: 'block' }, h('h2', null, '本地数据'),
      h('p', { class: 'quiet' }, '内容和进度只存在这台设备的浏览器里，不会上传。换设备或清理浏览器前，请先导出备份。', usage),
      state.volatile && h('p', { class: 'warn' }, '浏览器禁止了本地存储，关掉页面后内容会丢失。请换用普通窗口打开。'),
      h('p', { class: 'quiet' }, ago < 0 ? '还没有备份过。' : ago === 0 ? '今天备份过。' : `上次备份在 ${ago} 天前。`),
      h('div', { class: 'acts' },
        h('button', { class: 'btn primary', type: 'button', disabled: !state.items.size, onclick: () => backup().then(() => refresh()) }, '导出备份'),
        h('button', { class: 'btn', type: 'button', onclick: () => restore(refresh) }, '从备份恢复'))),
    matchMedia('(hover: hover) and (pointer: fine)').matches && h('section', { class: 'block' }, h('h2', null, '背诵时的快捷键'),
      h('dl', { class: 'keys' },
        [['空格', '遮住或揭开下一句'], ['回车', '加大遮挡'], ['X', '这句没背出'], ['A', '全部揭开'], ['R', '只练没背出的句子'], ['1 2 3 4', '忘了、吃力、记得、熟练'], ['Z', '撤销上一条'], ['Esc', '结束']]
          .map(([k, v]) => h('div', null, h('dt', null, h('kbd', null, k)), h('dd', null, v))))));
}
