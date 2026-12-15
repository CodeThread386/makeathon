// Copies the problem statements from api/_lib/event.js into the home page, so the page
// and /register always list the same statements. Run after editing event.js:
//   node scripts/problem-statements.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { EVENT } from '../api/_lib/event.js';

const page = new URL('../P-Breadboard.dc.html', import.meta.url);
const data = EVENT.tracks.map(({ id, name, focus, statements, ownProblem }) => ({
  id, name, focus, ownProblem: !!ownProblem,
  statements: statements.map(({ id: sid, title, problem, brief }) => ({ id: sid, title, problem, brief })),
}));
// "<" is escaped so no statement text can close the script element
const json = JSON.stringify(data).replace(/</g, '\\u003c');

const html = await readFile(page, 'utf8');
const re = /(<script type="application\/json" id="mk-ps-data">)[\s\S]*?(<\/script>)/;
if (!re.test(html)) throw new Error('mk-ps-data block not found in P-Breadboard.dc.html');
await writeFile(page, html.replace(re, (_, a, b) => a + json + b));
console.log(`Wrote ${data.reduce((n, t) => n + t.statements.length, 0)} statements across ${data.length} tracks.`);
