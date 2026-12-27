import { deckList, open, plan } from './store.js';
import { closeDialogs, fill, h, icon, toast } from './ui.js';
import { today } from './views/today.js';
import { deck, library } from './views/library.js';
import { add, edit } from './views/editor.js';
import { progress } from './views/progress.js';
import { applyAppearance, settings } from './views/settings.js';
import { study } from './views/study.js';

const NAV = [
  ['today', '#/', '今日'],
  ['library', '#/library', '内容'],
  ['add', '#/add', '添加'],
  ['progress', '#/progress', '进度'],
  ['settings', '#/settings', '设置'],
];

const ROUTES = {
  '': { view: today, tab: 'today', title: '今日' },
  library: { view: library, tab: 'library', title: '内容' },
  deck: { view: (c) => deck({ ...c, id: c.arg }), tab: 'library', title: '内容' },
  item: { view: (c) => deck({ ...c, itemId: c.arg }), tab: 'library', title: '内容' },
  edit: { view: (c) => edit({ ...c, id: c.arg }), tab: 'library', title: '修改', live: true },
  add: { view: add, tab: 'add', title: '添加内容', live: true },
  progress: { view: progress, tab: 'progress', title: '进度' },
  settings: { view: settings, tab: 'settings', title: '设置' },
  study: { view: study, tab: '', title: '背诵', live: true },
};

const main = document.getElementById('main');
const nav = document.getElementById('nav');
let mounted = null;
let route = null;
let owner = null;

function drawNav(tab, hash) {
  const { due } = plan();
  fill(nav, 
    h('a', { class: 'brand', href: '#/', tabIndex: -1 }, h('i', { class: 'logo', 'aria-hidden': 'true' }), '默记'),
    h('div', { class: 'tabs' },
      NAV.map(([key, href, label]) =>
        h('a', { href, class: `tab tab-${key}`, 'aria-current': key === tab ? 'page' : null },
          icon(key), h('span', null, label),
          key === 'today' && due.length > 0 && h('em', { 'aria-label': `${due.length} 条要复习` }, due.length > 99 ? '99+' : String(due.length))))),
    h('div', { class: 'nav-decks' },
      deckList().map((d) =>
        h('a', { class: 'fade', href: `#/deck/${d.id}`, 'aria-current': hash === `#/deck/${d.id}` ? 'true' : null }, d.name))));
}

function render(keepScroll) {
  const hash = location.hash || '#/';
  const [path, qs = ''] = hash.slice(1).split('?');
  const [, name = '', arg = ''] = path.split('/');
  route = ROUTES[name] || ROUTES[''];
  const scroll = scrollY;
  closeDialogs();
  mounted?.cleanup?.();
  mounted = route.view({ arg, query: new URLSearchParams(qs), ...pageActions() });
  document.body.dataset.route = name || 'today';
  document.title = `${route.title} - 默记`;
  main.replaceChildren(mounted);
  drawNav(route.tab, hash);
  scrollTo(0, keepScroll ? scroll : 0);
}

function go(hash) {
  if ((location.hash || '#/') === hash) render(false);
  else location.hash = hash;
}

// 每个页面拿到自己的一份：保存等异步操作完成时，如果已经离开该页面就不再刷新或跳转
function pageActions() {
  const mine = {};
  owner = mine;
  return {
    go: (hash) => { if (owner === mine) go(hash); },
    refresh: () => { if (owner === mine) render(true); },
  };
}

// 图表悬停提示
const tip = document.getElementById('tip');
function showTip(e) {
  const target = e.target.closest?.('[data-tip]');
  if (!target) { tip.hidden = true; return; }
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const w = tip.offsetWidth;
  tip.style.left = `${Math.min(innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2))}px`;
  tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 6)}px`;
}
document.addEventListener('pointerover', showTip);
document.addEventListener('pointerdown', showTip);
addEventListener('scroll', () => { tip.hidden = true; }, { passive: true, capture: true });

function registerWorker() {
  if (!('serviceWorker' in navigator)) return;
  const offer = (worker) =>
    toast('有新版本', { label: '更新', sticky: true, run: () => worker.postMessage('activate') });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
  }).catch((err) => console.warn('离线缓存未启用', err));
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (had) location.reload();
    had = true;
  });
}

let lastDay = new Date().toDateString();
document.addEventListener('visibilitychange', () => {
  const now = new Date().toDateString();
  if (!document.hidden && now !== lastDay) {
    lastDay = now;
    if (!route.live) render(true);
  }
});

await open({
  onError: () => toast('没有保存成功，可能是存储空间不够。请先导出备份'),
  onExternal: () => { if (!route.live) render(true); },
});
applyAppearance();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyAppearance);
addEventListener('hashchange', () => render(false));
render(false);
registerWorker();
