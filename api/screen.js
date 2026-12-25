// The big screen. GET is public and returns only what an admin has put on the screen, already worked out; the screen
// asks about once a second. POST is the admin's control panel.
import QRCode from 'qrcode';
import { db } from './_lib/db.js';
import { EVENT } from './_lib/event.js';
import { HttpError, readJson, route, sha256 } from './_lib/http.js';
import { posId, requireAdmin, text } from './_lib/roles.js';
import { eventReady } from './_lib/schema.js';
import { loadScoring, standings } from './_lib/scores.js';
import { getSetting, setSetting } from './_lib/settings.js';
import { announced } from './_lib/teams.js';
import { log } from './_lib/unstop.js';

const TYPES = ['idle', 'message', 'phases', 'countdown', 'schedule', 'leaderboard', 'reveal', 'teams', 'tracks', 'call', 'stats', 'info'];
const blankState = () => ({
  v: 0, live: { type: 'idle' }, urgent: '', ticker: '', blank: false,
  rotate: { on: false, every: 15, items: [] }, countdown: { label: '', endsAt: null, remaining: 0 }, frozen: null,
});
const blankInfo = () => ({ schedule: [], wifi: { name: '', password: '' }, link: '', sponsors: [], saved: [] });

const loadState = async () => ({ ...blankState(), ...(await getSetting('screen', {})) });
const loadInfo = async () => ({ ...blankInfo(), ...(await getSetting('screen_info', {})) });

// Only known fields, at sensible lengths, whatever the request says.
function cleanContent(input) {
  const c = input || {};
  if (!TYPES.includes(c.type)) throw new HttpError(400, 'Choose what to show');
  const out = { type: c.type };
  if (c.type === 'message' || c.type === 'info') { out.title = text(c.title, 90); out.text = text(c.text, 600, { multiline: true }); }
  if (c.type === 'info') out.kind = ['wifi', 'qr', 'sponsors', 'break'].includes(c.kind) ? c.kind : 'break';
  if (c.type === 'call') { out.teamNo = text(c.teamNo, 60); out.place = text(c.place, 90); if (!out.teamNo) throw new HttpError(400, 'Which team?'); }
  if (c.type === 'teams') out.which = c.which === 'finalists' ? 'finalists' : 'shortlisted';
  if (c.type === 'leaderboard' || c.type === 'reveal') {
    out.scope = c.scope === 'overall' || c.scope == null ? 'overall' : posId(c.scope, 'round');
    out.top = Math.min(50, Math.max(1, Math.round(Number(c.top) || (c.type === 'reveal' ? 3 : 10))));
    if (c.type === 'leaderboard') out.hidden = c.hidden === true;
  }
  return out;
}

async function teamLabel(value) {
  if (!/^\d{3}$/.test(value)) return { team: value, teamNo: null };
  const [t] = await db()`SELECT name FROM teams WHERE team_no = ${Number(value)}`;
  return { team: t?.name || '', teamNo: Number(value) };
}

const scopeName = (data, scope) => (scope === 'overall' ? 'Overall' : data.phases.find((p) => p.id === scope)?.name || 'Round');
const publicRow = (r) => ({ rank: r.rank, teamNo: r.teamNo, team: r.team, score: r.score });

// Turns "show the leaderboard" into the rows to draw. `cache` keeps one request from reading the same thing twice.
async function resolve(content, state, info, cache) {
  const scoring = () => (cache.scoring ??= loadScoring());
  switch (content.type) {
    case 'message': return content;
    case 'countdown': return content;
    case 'schedule': return { type: 'schedule', items: info.schedule };
    case 'tracks': return { type: 'tracks', tracks: EVENT.tracks.map((t) => ({ name: t.name, focus: t.focus, problems: t.statements.map((s) => `${s.id} ${s.title}`) })) };
    case 'call': return { type: 'call', place: content.place, ...(await teamLabel(content.teamNo)) };
    case 'phases': {
      const { phases } = await scoring();
      const open = phases.filter((p) => p.status === 'open');
      return { type: 'phases', current: open.map((p) => p.name), next: phases.find((p) => p.status === 'draft')?.name || '' };
    }
    case 'leaderboard': {
      if (content.hidden) return { type: 'leaderboard', hidden: true, title: 'Leaderboard' };
      const data = await scoring();
      const frozen = state.frozen && state.frozen.scope === content.scope;
      const rows = frozen ? state.frozen.rows : standings(data, content.scope);
      return { type: 'leaderboard', title: scopeName(data, content.scope), frozen: Boolean(frozen), rows: rows.slice(0, content.top).map(publicRow) };
    }
    case 'reveal': {
      // only the places already revealed ever leave the server
      const rows = content.rows || [];
      const shown = Math.min(content.shown || 0, rows.length);
      return { type: 'reveal', title: content.title || 'Winners', total: rows.length, rows: rows.slice(rows.length - shown).map(publicRow) };
    }
    case 'teams': {
      if (!(await announced())) return { type: 'teams', title: content.which === 'finalists' ? 'Finalists' : 'Shortlisted teams', teams: [] };
      const all = await db()`SELECT t.id, t.name, t.team_no FROM teams t JOIN team_results r ON r.team_id = t.id AND r.status = 'shortlisted' ORDER BY t.team_no`;
      let teams = all;
      if (content.which === 'finalists') {
        const { phases } = await scoring();
        const only = [...phases].reverse().find((p) => Array.isArray(p.onlyTeams))?.onlyTeams || [];
        teams = all.filter((t) => only.includes(t.id));
      }
      return { type: 'teams', title: content.which === 'finalists' ? 'Finalists' : 'Shortlisted teams', teams: teams.map((t) => ({ teamNo: t.team_no, name: t.name })) };
    }
    case 'stats': {
      const [s] = await db()`
        SELECT (SELECT count(*) FROM participants)::int AS people, (SELECT count(*) FROM teams)::int AS teams,
               (SELECT count(*) FROM submissions)::int AS ideas, (SELECT count(*) FROM checkins)::int AS arrived,
               (SELECT count(DISTINCT team_id) FROM scorecards WHERE submitted)::int AS judged`;
      return { type: 'stats', items: [['Participants', s.people], ['Teams', s.teams], ['Ideas', s.ideas], ['Checked in', s.arrived], ['Teams judged', s.judged]] };
    }
    case 'info': {
      if (content.kind === 'wifi') return { ...content, wifi: info.wifi };
      if (content.kind === 'sponsors') return { ...content, logos: info.sponsors.map((s, i) => ({ name: s.name, src: `/api/screen?logo=${i}&h=${s.hash}` })) };
      if (content.kind === 'qr') return { ...content, link: info.link, qr: info.link ? await QRCode.toDataURL(info.link, { width: 640, margin: 2 }) : '' };
      return content;
    }
    default: return { type: 'idle' };
  }
}

async function payload(state, info, live = state.live) {
  const cache = {};
  const rotating = state.rotate.on && state.rotate.items.length > 1;
  const views = await Promise.all((rotating ? state.rotate.items : [live]).map((c) => resolve(c, state, info, cache)));
  return { views, every: state.rotate.every, urgent: state.urgent, ticker: state.ticker, blank: state.blank, countdown: state.countdown };
}

// Every open screen asks once a second and all of them get the same answer, so it is worked out at most once a second
// however many are watching. Each server instance keeps its own copy.
const KEEP_MS = 1000;
let shown = { until: 0, answer: null };
function currentScreen() {
  if (Date.now() < shown.until) return shown.answer;
  const answer = (async () => {
    const [state, info] = await Promise.all([loadState(), loadInfo()]);
    const out = await payload(state, info);
    return { tag: sha256(JSON.stringify(out)).slice(0, 16), out };
  })();
  shown = { until: Date.now() + KEEP_MS, answer };
  answer.catch(() => { if (shown.answer === answer) shown.until = 0; }); // a failure is not kept
  return answer;
}

const save = async (me, state) => {
  state.v += 1;
  await setSetting('screen', state, me);
  shown.until = 0;
};

const actions = {
  async state() {
    const [state, info, data] = await Promise.all([loadState(), loadInfo(), loadScoring()]);
    return {
      state,
      info: { ...info, sponsors: info.sponsors.map((s, i) => ({ name: s.name, src: `/api/screen?logo=${i}&h=${s.hash}` })) },
      phases: data.phases.map((p) => ({ id: p.id, name: p.name, status: p.status })),
    };
  },

  // what it would look like, without touching the screen
  async preview(me, body) {
    const [state, info] = await Promise.all([loadState(), loadInfo()]);
    let content = cleanContent(body.content);
    if (content.type === 'reveal') {
      const rows = standings(await loadScoring(), content.scope).slice(0, content.top);
      content = { ...content, rows, shown: rows.length, title: 'Winners' };
    }
    const out = await payload({ ...state, rotate: { on: false, items: [] }, blank: false, urgent: '' }, info, content);
    return { screen: { ...out, now: Date.now() } };
  },

  async setLive(me, body) {
    const state = await loadState();
    let content = cleanContent(body.content);
    if (content.type === 'reveal') {
      const data = await loadScoring();
      const rows = standings(data, content.scope).slice(0, content.top).map((r) => ({ rank: r.rank, teamNo: r.teamNo, team: r.team, score: r.score }));
      if (!rows.length) throw new HttpError(409, 'There are no scores to reveal yet');
      content = { ...content, rows, shown: 0, title: content.scope === 'overall' ? 'Winners' : `${scopeName(data, content.scope)} winners` };
    }
    state.live = content;
    state.blank = false;
    state.rotate.on = false;
    await save(me, state);
    await log(me, 'screen', `Put "${content.type}" on the big screen`);
    return { state };
  },

  async revealNext(me, body) {
    const state = await loadState();
    if (state.live.type !== 'reveal') throw new HttpError(409, 'Start a winner reveal first');
    const step = body.back === true ? -1 : 1;
    state.live.shown = Math.min(state.live.rows.length, Math.max(0, state.live.shown + step));
    await save(me, state);
    return { state };
  },

  // hold the leaderboard as it is now, whatever judges do next
  async freeze(me, body) {
    const state = await loadState();
    if (body.on === false) state.frozen = null;
    else {
      const scope = body.scope === 'overall' || body.scope == null ? 'overall' : posId(body.scope, 'round');
      state.frozen = { scope, rows: standings(await loadScoring(), scope), at: new Date().toISOString() };
    }
    await save(me, state);
    await log(me, 'screen', state.frozen ? 'Froze the leaderboard' : 'Unfroze the leaderboard');
    return { state };
  },

  async setUrgent(me, body) {
    const state = await loadState();
    state.urgent = text(body.text, 300, { multiline: true });
    await save(me, state);
    if (state.urgent) await log(me, 'screen', `Urgent message: ${state.urgent}`);
    return { state };
  },

  async setTicker(me, body) {
    const state = await loadState();
    state.ticker = text(body.text, 300);
    await save(me, state);
    return { state };
  },

  async setBlank(me, body) {
    const state = await loadState();
    state.blank = body.on === true;
    await save(me, state);
    return { state };
  },

  async setRotate(me, body) {
    const state = await loadState();
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 8).map(cleanContent).filter((c) => c.type !== 'reveal');
    if (body.on === true && items.length < 2) throw new HttpError(400, 'Choose at least two screens to rotate');
    state.rotate = { on: body.on === true, every: Math.min(300, Math.max(5, Number(body.every) || 15)), items };
    state.blank = false;
    await save(me, state);
    return { state };
  },

  async countdown(me, body) {
    const state = await loadState();
    const c = state.countdown;
    const left = () => (c.endsAt ? Math.max(0, c.endsAt - Date.now()) : c.remaining);
    const minutes = Number(body.minutes);
    if ((body.op === 'set' || body.op === 'add') && (!Number.isFinite(minutes) || minutes === 0 || Math.abs(minutes) > 72 * 60)) throw new HttpError(400, 'Enter the minutes');
    if (body.op === 'set') Object.assign(c, { label: text(body.label, 60), remaining: Math.abs(minutes) * 60000, endsAt: null });
    else if (body.op === 'start') { if (!left()) throw new HttpError(409, 'Set the time first'); c.endsAt = Date.now() + left(); }
    else if (body.op === 'pause') { c.remaining = left(); c.endsAt = null; }
    else if (body.op === 'add') { c.remaining = Math.max(0, left() + minutes * 60000); if (c.endsAt) c.endsAt = Date.now() + c.remaining; }
    else if (body.op === 'reset') Object.assign(c, { remaining: 0, endsAt: null });
    else throw new HttpError(400, 'Unknown action');
    await save(me, state);
    return { state };
  },

  async saveInfo(me, body) {
    const info = await loadInfo();
    if (Array.isArray(body.schedule)) info.schedule = body.schedule.slice(0, 40).map((r) => ({ time: text(r.time, 30), title: text(r.title, 90) })).filter((r) => r.title);
    if (body.wifi) info.wifi = { name: text(body.wifi.name, 60), password: text(body.wifi.password, 60) };
    if (body.link !== undefined) info.link = text(body.link, 300);
    await setSetting('screen_info', info, me);
    const state = await loadState();
    await save(me, state);
    return { message: 'Saved' };
  },

  async addSponsor(me, body) {
    const info = await loadInfo();
    const data = String(body.data ?? '');
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) throw new HttpError(400, 'Choose a PNG, JPG or WebP picture');
    if (data.length > 200_000) throw new HttpError(413, 'That logo is too large. Use a picture under 140 KB.');
    if (info.sponsors.length >= 16) throw new HttpError(409, 'Remove a logo first (16 at most)');
    info.sponsors.push({ name: text(body.name, 60), data, hash: sha256(data).slice(0, 10) });
    await setSetting('screen_info', info, me);
    return { message: 'Logo added' };
  },

  async removeSponsor(me, body) {
    const info = await loadInfo();
    info.sponsors.splice(Number(body.index), 1);
    await setSetting('screen_info', info, me);
    return { message: 'Logo removed' };
  },

  async saveMessage(me, body) {
    const info = await loadInfo();
    const content = cleanContent(body.content);
    const name = text(body.name, 40);
    if (!name) throw new HttpError(400, 'Name it');
    info.saved = [...info.saved.filter((s) => s.name !== name), { name, content }].slice(-30);
    await setSetting('screen_info', info, me);
    return { message: 'Saved' };
  },

  async removeMessage(me, body) {
    const info = await loadInfo();
    info.saved = info.saved.filter((s) => s.name !== body.name);
    await setSetting('screen_info', info, me);
    return { message: 'Removed' };
  },
};

export default route('screen', {
  async GET(req, res) {
    const q = new URL(req.url, 'http://localhost').searchParams;
    if (!(await eventReady())) return { now: Date.now(), views: [{ type: 'idle' }], countdown: { remaining: 0 } };
    if (q.has('logo')) {
      const logo = (await loadInfo()).sponsors[Number(q.get('logo'))];
      const match = logo && /^data:(image\/[a-z]+);base64,(.+)$/.exec(logo.data);
      if (!match) throw new HttpError(404, 'No such logo');
      res.statusCode = 200;
      res.setHeader('Content-Type', match[1]);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.end(Buffer.from(match[2], 'base64'));
    }
    const { tag, out } = await currentScreen();
    // nothing changed: just the clock, so the screen stays in step for the countdown
    return q.get('have') === tag ? { now: Date.now(), same: true } : { now: Date.now(), tag, ...out };
  },

  async POST(req) {
    const session = await requireAdmin(req);
    const body = await readJson(req, 256 * 1024);
    if (!Object.hasOwn(actions, body.action)) throw new HttpError(400, 'Unknown action');
    return actions[body.action](session.email, body);
  },
});
