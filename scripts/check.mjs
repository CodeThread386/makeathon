// npm run check — catches a broken file reference or a mistyped route before it is deployed. No network, no database.
//   1. every .js/.mjs file parses (server, api, admin console, scripts)
//   2. vercel.json is valid JSON and each rewrite points at a file that exists
//   3. server.js serves the same pages as vercel.json does
//   4. every local file a page, stylesheet or module refers to exists
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const bad = (msg) => problems.push(msg);

// 1. syntax
function jsFiles(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = join(dir, e.name);
    if (e.isDirectory()) return jsFiles(rel);
    return /\.(m?js)$/.test(e.name) ? [rel] : [];
  });
}
const scripts = ['server.js', ...['api', 'admin', 'portal', 'scripts'].flatMap(jsFiles)];
for (const file of scripts) {
  const r = spawnSync(process.execPath, ['--check', join(ROOT, file)], { encoding: 'utf8' });
  if (r.status !== 0) bad(`${file} does not parse:\n${r.stderr.trim()}`);
}

// 2. vercel.json rewrites
const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
const rewrites = Object.fromEntries((vercel.rewrites || []).map((r) => [r.source, r.destination]));
for (const [source, dest] of Object.entries(rewrites)) {
  if (!existsSync(join(ROOT, dest))) bad(`vercel.json: ${source} points at ${dest}, which does not exist`);
}

// 3. server.js PAGES must match vercel.json (the local server mirrors the deployed routes)
const block = /const PAGES = \{([\s\S]*?)\};/.exec(readFileSync(join(ROOT, 'server.js'), 'utf8'));
const pages = Object.fromEntries([...(block?.[1] || '').matchAll(/'([^']+)':\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
for (const key of new Set([...Object.keys(pages), ...Object.keys(rewrites)])) {
  if (pages[key] !== rewrites[key]) bad(`route ${key}: server.js has ${pages[key] ?? 'nothing'}, vercel.json has ${rewrites[key] ?? 'nothing'}`);
}

// 4. local references. A page is served from the route's URL, so ./x means /x for pages at the site root.
const SKIP = /^(https?:|mailto:|tel:|data:|javascript:|blob:|#|%23)|[{}$<>\s]/; // %23 = an SVG gradient id inside a data URI
const REFS = [/(?:src|href|poster)="([^"]+)"/g, /url\(\s*["']?([^"')]+?)["']?\s*\)/g, /\bfrom\s+'([^']+)'/g];
function refsOf(file, urlDir) {
  const text = readFileSync(join(ROOT, file), 'utf8');
  for (const re of REFS) {
    for (const m of text.matchAll(re)) {
      const ref = m[1].split(/[?#]/)[0];
      if (!ref || SKIP.test(m[1]) || ref.startsWith('/api/') || ref in rewrites) continue;
      const target = ref.startsWith('/') ? ref : join(urlDir, ref);
      const path = join(ROOT, target);
      if (!existsSync(path)) bad(`${file}: ${m[1]} -> ${relative(ROOT, path) || target} does not exist`);
      else if (statSync(path).isDirectory() && !existsSync(join(path, 'index.html'))) bad(`${file}: ${m[1]} is a folder with no index.html`);
    }
  }
}
for (const file of readdirSync(ROOT).filter((f) => f.endsWith('.html'))) refsOf(file, '/');
refsOf('admin/console.html', '/');
refsOf('archive/index.html', '/archive');
for (const file of ['css/portal.css', 'css/event.css', 'css/screen.css', 'admin/console.css']) refsOf(file, '/' + dirname(file));
for (const file of jsFiles('admin')) refsOf(file, '/admin');
for (const file of jsFiles('portal')) refsOf(file, '/portal'); // module imports are relative to the file

if (problems.length) {
  console.error(problems.map((p) => '✗ ' + p).join('\n'));
  process.exit(1);
}
console.log(`✓ ${scripts.length} scripts parse, ${Object.keys(rewrites).length} routes match, every local file reference resolves`);
