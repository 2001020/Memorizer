// 根据站点文件内容生成缓存版本号，写入 sw.js。改完代码后运行 npm run stamp
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const sw = new URL('sw.js', root);

export function versionOf() {
  const source = readFileSync(sw, 'utf8').replace(/const VERSION = '[^']*'/, "const VERSION = ''");
  const files = [...source.matchAll(/'(\.\/[^']+)'/g)].map((m) => m[1]);
  const hash = createHash('sha256').update(source);
  for (const f of files) hash.update(f).update(readFileSync(new URL(f, root)));
  return hash.digest('hex').slice(0, 12);
}

export const stampedVersion = () => /const VERSION = '([^']*)'/.exec(readFileSync(sw, 'utf8'))[1];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = versionOf();
  writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const VERSION = '[^']*'/, `const VERSION = '${version}'`));
  console.log(version);
}
