import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { stampedVersion, versionOf } from '../tools/stamp.mjs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const files = ['index.html', 'manifest.webmanifest', 'sw.js', 'icons/icon.svg', 'css/app.css',
  ...readdirSync(new URL('js/', root), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)];

test('界面里没有间隔点，也没有长得像它的字符和写法', () => {
  const dots = /[\u00b7\u0387\u16eb\u2022\u2024\u2026\u2027\u2219\u22c5\u22ef\u25cf\u25e6\u30fb\uff65]|&middot;|&bull;|&#183;|\\u00b7|\\b7|text-overflow:\s*ellipsis|list-style:\s*disc/i;
  for (const f of files) assert.equal(dots.exec(read(f))?.[0], undefined, f);
});

test('离线缓存清单完整，版本号是最新的', () => {
  const listed = [...read('sw.js').matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]);
  for (const f of listed) assert.ok(existsSync(new URL(f, root)), `${f} 不存在`);
  const textures = readdirSync(new URL('textures/', root)).map((f) => `textures/${f}`);
  for (const f of [...files.filter((x) => x !== 'sw.js'), ...textures]) assert.ok(listed.includes(f), `${f} 没有列入 sw.js`);
  assert.equal(stampedVersion(), versionOf(), '请先运行 npm run stamp');
});
