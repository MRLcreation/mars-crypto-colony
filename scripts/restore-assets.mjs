// Build step: restores binary sprites that are stored in the repo as base64 text (assets-b64/<name>.webp.b64)
// into public/assets/<name>.webp before `vite build`. Lets text-only tooling commit optimised images.
// Idempotent: a file is only written when its bytes differ.
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const src = new URL('../assets-b64/', import.meta.url), dst = new URL('../public/assets/', import.meta.url);
if (!existsSync(src)) process.exit(0);
mkdirSync(dst, { recursive: true });
let n = 0;
for (const f of readdirSync(src).filter(f => f.endsWith('.b64'))) {
  const name = f.replace(/\.b64$/, ''); if (!/^[a-z0-9_]+\.(webp|png|jpg)$/.test(name)) continue;
  const buf = Buffer.from(readFileSync(new URL(f, src), 'utf8').replace(/\s+/g, ''), 'base64');
  const out = new URL(name, dst); const h = b => createHash('sha256').update(b).digest('hex');
  if (existsSync(out) && h(readFileSync(out)) === h(buf)) continue;
  writeFileSync(out, buf); n++;
}
console.log(`restore-assets: ${n} file(s) written`);
