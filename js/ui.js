// 界面基础件：建节点、图标、提示条、对话框

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && !k.startsWith('aria') && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return fill(el, ...kids);
}

// 替换全部子节点，忽略条件渲染留下的空值
export function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== ''));
  return el;
}

const PATHS = {
  today: 'M5 4h14v16H5z M8.5 9h7 M8.5 13h7 M8.5 17h3.5',
  library: 'M5 4v16 M9 4v16 M13 4.5l5.5 15',
  add: 'M12 5v14 M5 12h14',
  progress: 'M5 20V11 M12 20V4 M19 20v-6',
  settings: 'M4 7h9 M17 7h3 M15 5v4 M4 17h3 M11 17h9 M9 15v4',
  close: 'M6 6l12 12 M18 6L6 18',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  undo: 'M8 5L4 9l4 4 M4 9h10a5.5 5.5 0 010 11h-3',
  speak: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z M15.5 9a4.5 4.5 0 010 6 M18 6.5a8 8 0 010 11',
  stop: 'M7 7h10v10H7z',
  write: 'M4.5 19.5l1-4.5L16 4.5l3.5 3.5L9 18.5z M13.5 7l3.5 3.5',
  edit: 'M5 5h8 M5 10h5 M5 15h3 M11 19l.8-3.2L18.5 9l2.4 2.4-6.7 6.8z',
  search: 'M10.5 4.5a6 6 0 100 12 6 6 0 000-12z M15 15l4.5 4.5',
  file: 'M12 15V4 M8 8l4-4 4 4 M5 14v6h14v-6',
  mark: 'M5 19h14 M8 15l8.5-9.5',
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

let toastTimer;
export function toast(message, action) {
  const box = document.getElementById('toast');
  clearTimeout(toastTimer);
  const hide = () => box.replaceChildren();
  box.replaceChildren(
    h('div', { class: 'toast' },
      h('span', null, message),
      action && h('button', { class: 'toast-act', type: 'button', onclick: () => { hide(); action.run(); } }, action.label)),
  );
  if (!action?.sticky) toastTimer = setTimeout(hide, action ? 6000 : 3000);
}

function dialog(build) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dialog' });
    const finish = (value) => {
      dlg.close();
      dlg.remove();
      resolve(value);
    };
    dlg.dismiss = () => finish(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) finish(null); });
    dlg.append(build(finish));
    document.body.append(dlg);
    dlg.showModal();
  });
}

export const closeDialogs = () => document.querySelectorAll('dialog').forEach((d) => d.dismiss());

// 返回被点按钮的 value，取消返回 null
export const choose = (title, text, options) =>
  dialog((finish) =>
    h('div', { class: 'dialog-in' },
      h('h2', null, title),
      text && h('p', null, text),
      h('div', { class: 'dialog-acts' },
        h('button', { class: 'btn', type: 'button', onclick: () => finish(null) }, '取消'),
        options.map((o) =>
          h('button', { class: `btn ${o.kind || 'primary'}`, type: 'button', onclick: () => finish(o.value) }, o.label)))));

export const ask = (title, label, value = '', ok = '确定') =>
  dialog((finish) => {
    const input = h('input', { class: 'input', type: 'text', value, maxLength: 60, required: true, autofocus: true });
    return h('form', {
      class: 'dialog-in',
      onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) finish(input.value.trim()); },
    },
      h('h2', null, title),
      h('label', { class: 'field' }, h('span', null, label), input),
      h('div', { class: 'dialog-acts' },
        h('button', { class: 'btn', type: 'button', onclick: () => finish(null) }, '取消'),
        h('button', { class: 'btn primary', type: 'submit' }, ok)));
  });

export const segments = (label, options, value, onpick, cls = '') =>
  h('div', { class: `segments ${cls}`, role: 'radiogroup', 'aria-label': label },
    options.map((o) =>
      h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(o.value === value), onclick: () => onpick(o.value),
      }, o.label)));

export function meter(value, label) {
  const pct = Math.round(value * 100);
  return h('span', { class: 'meter', role: 'img', 'aria-label': `${label} ${pct}%`, style: `--v:${pct}%` });
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', () => resolve(input.files[0] || null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

// 兼容 UTF-8 与常见的 GB18030 中文文本
export async function readText(file) {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 2));
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('gb18030').decode(buf);
  }
}

export function dueLabel(sch, today) {
  if (sch.state === 'new') return '还没学';
  const days = sch.due - today;
  if (sch.state === 'learning' || days <= 0) return '今天要背';
  return days === 1 ? '明天复习' : `${span(days)}后复习`;
}

export function span(days) {
  if (days < 30) return `${days} 天`;
  if (days < 365) return `${Math.round(days / 30)} 个月`;
  return `${(days / 365).toFixed(1).replace(/\.0$/, '')} 年`;
}
