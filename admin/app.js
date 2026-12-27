// The admin console at /melonlusk: sign-in, navigation and every page except the Unstop import.
import {
  $, $$, RES, S, TYPE, act, age, ago, api, busy, closeDialog, computeChecks, confirmDialog, copyText, dialogOpen,
  downloadCsv, esc, ext, fmt, fmtDay, from, ideasOf, index, kv, leaderOf, needsLabels, openDialog, pageHead, plural, problemLabel,
  tag, teamOf, toast, waLink,
} from './core.js';
import { importInProgress, renderImport } from './import.js';
import { renderCheckin } from './checkin.js';
import { renderJudging } from './judging.js';
import { STATUS as MAIL_STATUS, renderMail } from './mail.js';
import { renderReview } from './review.js';
import { renderScreen } from './screen.js';
import { mail, mailReady, showPreview, sendTest } from './welcome.js';

let route = { name: 'overview', id: null, params: {} };
const tstate = {};   // per list: { q, f, sort, limit }

// ======================================================================
// sign in
// ======================================================================

const AUTH_MSG = {
  cancelled: 'Google sign-in was cancelled.',
  failed: 'Google sign-in did not go through. Please try again.',
  busy: 'Too many sign-in attempts. Wait a few minutes and try again.',
  unavailable: 'Sign-in is not available right now. Please try again later.',
};
const authStatus = new URLSearchParams(location.search).get('auth');
if (authStatus) history.replaceState(null, '', location.pathname + location.hash);
let providers = null;
let pendingEmail = '';

function show(which) {
  $('#boot').hidden = which !== 'boot';
  $('#auth').hidden = which !== 'auth';
  $('#app').hidden = which !== 'app';
}
function setErr(form, msg) { $('.ferr', form).textContent = msg || ''; }

function syncLogin() {
  const google = !!providers.enabled, email = !!providers.email, codeStep = !$('#f-code').hidden;
  $('#g-wrap').hidden = !google || codeStep;
  $('#g-or').hidden = !email;
  $('#f-email').hidden = !email || codeStep;
  $('#no-signin').hidden = google || email;
}
async function showLogin() {
  show('auth');
  $('#denied').hidden = true;
  $('#auth-title').textContent = 'Sign in';
  if (!providers) {
    try { providers = await api('/api/google?status=1'); } catch { providers = { enabled: false, email: false }; }
  }
  syncLogin();
  if (authStatus && AUTH_MSG[authStatus]) { $('#auth-note').textContent = AUTH_MSG[authStatus]; $('#auth-note').hidden = false; }
}
function showDenied(email) {
  show('auth');
  $('#auth-title').textContent = 'No admin access';
  ['g-wrap', 'f-email', 'f-code', 'no-signin'].forEach((id) => { $(`#${id}`).hidden = true; });
  $('#auth-lede').hidden = true;
  $('#denied-email').textContent = email;
  $('#denied').hidden = false;
}
$('#g-btn').addEventListener('click', (e) => e.currentTarget.setAttribute('aria-busy', 'true'));
window.addEventListener('pageshow', () => $('#g-btn').removeAttribute('aria-busy'));
$('#f-email').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#in-email').value.trim().toLowerCase();
  setErr(e.currentTarget, '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setErr(e.currentTarget, 'Enter a valid email address'); return; }
  await busy($('button[type=submit]', e.currentTarget), async () => {
    try {
      await api('/api/auth', { action: 'request', email });
      pendingEmail = email;
      $('#code-to').textContent = email;
      $('#f-email').hidden = true; $('#f-code').hidden = false; $('#g-wrap').hidden = true; $('#auth-note').hidden = true;
      $('#in-code').value = ''; $('#in-code').focus();
    } catch (err) { setErr($('#f-email'), err.message); }
  });
});
$('#in-code').addEventListener('input', (e) => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
  if (e.target.value.length === 6) $('#f-code').requestSubmit();
});
$('#f-code').addEventListener('submit', async (e) => {
  e.preventDefault();
  setErr(e.currentTarget, '');
  await busy($('button[type=submit]', e.currentTarget), async () => {
    try { signedIn(await api('/api/auth', { action: 'verify', email: pendingEmail, code: $('#in-code').value })); }
    catch (err) { setErr($('#f-code'), err.message); $('#in-code').select(); }
  });
});
$('#b-change').addEventListener('click', () => { $('#f-code').hidden = true; syncLogin(); $('#in-email').focus(); });

async function signOut() {
  try { await api('/api/auth', { action: 'logout' }); } catch { /* the session may already be gone */ }
  S.D = null; S.I = null;
  closeDialog();
  $('#auth-lede').hidden = false;
  $('#f-code').hidden = true;
  showLogin();
}
$('#signout').addEventListener('click', signOut);
$('#b-denied-out').addEventListener('click', signOut);

async function signedIn(s) {
  S.admin = s.email;
  $('#who').textContent = s.email;
  if (!s.admin) { showDenied(s.email); return; }
  show('boot');
  if (await load()) { show('app'); route = parseHash(); renderView(true); }
}

// ======================================================================
// loading the data
// ======================================================================

let loadedAt = 0;
async function load() {
  try {
    const D = await api('/api/admin');
    S.D = D;
    S.I = index(D);
    S.checks = computeChecks();
    loadedAt = Date.now();
    $('#error').hidden = true;
    return true;
  } catch (err) {
    if (err.status === 401) { showLogin(); return false; }
    if (err.status === 403) { showDenied($('#who').textContent); return false; }
    if (!S.D) { show('app'); }
    const el = $('#error');
    el.hidden = false;
    el.innerHTML = `<b>Could not load the data.</b> ${esc(err.message)} <button class="link" type="button" id="b-retry">Try again</button>`;
    $('#b-retry').addEventListener('click', () => refresh());
    return false;
  }
}

function paintStamp() { $('#stamp').textContent = loadedAt ? `Updated ${ago(new Date(loadedAt).toISOString())}` : ''; }

async function refresh(btn) {
  const run = async () => { if (await load()) { renderNav(); renderView(false); } paintStamp(); };
  return btn ? busy(btn, run) : run();
}
S.hooks.reload = async () => {
  if (await load()) {
    renderNav();
    if (route.name !== 'import') renderView(false);
    paintStamp();
  }
};
$('#b-refresh').addEventListener('click', (e) => refresh(e.currentTarget));

const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
setInterval(async () => {
  paintStamp();
  if (!S.D || document.hidden || Date.now() - loadedAt < 90_000) return;
  const quiet = dialogOpen() || typing() || importInProgress();
  if (await load()) { renderNav(); if (!quiet && route.name !== 'import') renderView(false); paintStamp(); }
}, 30_000);

// ======================================================================
// navigation
// ======================================================================

function renderNav() {
  const { D } = S;
  const bad = S.checks.filter((c) => c.level === 'bad').length, warn = S.checks.filter((c) => c.level === 'warn').length;
  const link = (name, label, href, count, kind = '') => `<a href="${href}"${route.name === name ? ' aria-current="page"' : ''}><span>${esc(label)}</span>${count == null ? '' : `<span class="badge ${kind}">${count}</span>`}</a>`;
  $('#side').innerHTML = `
    ${link('overview', 'Overview', '#/')}
    <h3>People</h3>
    ${link('participants', 'Participants', '#/participants', D.participants.length)}
    ${link('teams', 'Teams', '#/teams', D.teams.length)}
    <h3>Event</h3>
    ${link('review', 'Review and results', '#/review')}
    ${link('checkin', 'Check-in', '#/checkin')}
    ${link('judging', 'Judging', '#/judging')}
    ${link('screen', 'Big screen', '#/screen')}
    <h3>Email</h3>
    ${link('mail', 'Send email', '#/mail')}
    ${link('maillog', 'Email log', '#/maillog')}
    <h3>Unstop</h3>
    ${link('import', 'Import from Unstop', '#/import', D.setupDone ? null : '!', 'bad')}
    <h3>Keep an eye on</h3>
    ${link('attention', 'Needs attention', '#/attention', bad + warn || null, bad ? 'bad' : 'warn')}
    ${link('submissions', 'Submissions', '#/submissions', D.teams.flatMap((t) => t.submissions).length)}
    ${link('components', 'Components', '#/components', componentTotals().length)}
    ${link('notify', 'Notify list', '#/notify', D.subscribers.length)}
    ${link('activity', 'Activity', '#/activity')}`;
}

function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'overview', id: parts[1] ? decodeURIComponent(parts[1]) : null, params: Object.fromEntries(new URLSearchParams(qs || '')) };
}
window.addEventListener('hashchange', () => {
  if (!S.D) return;
  closeGs();
  route = parseHash();
  renderView(true);
});

const menuBtn = $('#menu-btn');
function menu(open) {
  $('#side').classList.toggle('on', open);
  $('#scrim').hidden = !open;
  menuBtn.setAttribute('aria-expanded', String(open));
}
menuBtn.addEventListener('click', () => menu(!$('#side').classList.contains('on')));
$('#scrim').addEventListener('click', () => menu(false));

const PAGES = {
  overview: (v) => pOverview(v), participants: (v) => pParticipants(v), teams: (v) => pTeams(v), import: (v) => renderImport(v),
  review: (v) => renderReview(v), checkin: (v) => renderCheckin(v), judging: (v) => renderJudging(v), screen: (v) => renderScreen(v),
  mail: (v) => renderMail(v), maillog: (v) => pMailLog(v), attention: (v) => pAttention(v), submissions: (v) => pList(v, 'submissions'), components: (v) => pList(v, 'components'),
  notify: (v) => pList(v, 'notify'), activity: (v) => pActivity(v),
};
const TITLES = { overview: 'Overview', participants: 'Participants', teams: 'Teams', import: 'Import from Unstop', mail: 'Send email', maillog: 'Email log', review: 'Review and results', checkin: 'Check-in', judging: 'Judging', screen: 'Big screen', attention: 'Needs attention', submissions: 'Submissions', components: 'Components', notify: 'Notify list', activity: 'Activity' };

function renderView(fresh) {
  menu(false);
  renderNav();
  const view = $('#view');
  const page = PAGES[route.name];
  if (!page) {
    view.innerHTML = pageHead({ title: 'Page not found', desc: 'That page does not exist.', actions: '<a class="btn primary" href="#/">Go to the overview</a>' });
    document.title = 'Not found · Makeathon Admin';
    return;
  }
  const keep = fresh ? 0 : window.scrollY;
  page(view);
  document.title = `${TITLES[route.name] || 'Admin'} · Makeathon Admin`;
  if (fresh) { window.scrollTo(0, 0); $('#content').focus({ preventScroll: true }); } else window.scrollTo(0, keep);
}

// ======================================================================
// search across everything
// ======================================================================

const gs = $('#gs'), gsBox = $('#gs-results');
let gsAt = -1;
function closeGs() { gsBox.hidden = true; gs.setAttribute('aria-expanded', 'false'); gsAt = -1; }
function searchAll(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (h) => words.every((w) => h.includes(w));
  const people = S.D.participants.filter((p) => match(S.I.pHay.get(p.id))).slice(0, 7);
  const teams = S.D.teams.filter((t) => match(S.I.tHay.get(t.id))).slice(0, 5);
  return { people, teams };
}
gs.addEventListener('input', () => {
  const q = gs.value.trim();
  if (q.length < 2 || !S.D) { closeGs(); return; }
  const { people, teams } = searchAll(q);
  const lower = q.toLowerCase();
  // someone typing a team name or code wants the team first, not its members
  const teamFirst = teams.some((t) => t.name.toLowerCase().startsWith(lower) || t.inviteCode.toLowerCase() === lower);
  const groups = [
    ['Participants', people.map((p) => [`#/participants/${p.id}`, esc(p.fullName), `${esc(p.email)} · ${esc(p.phone)} · ${esc(teamOf(p)?.name || 'no team')}`])],
    ['Teams', teams.map((t) => [`#/teams/${t.id}`, esc(t.name), `Code ${esc(t.inviteCode)} · ${plural(t.memberCount, 'member')}${leaderOf(t) ? ` · led by ${esc(leaderOf(t).fullName)}` : ''}`])],
  ];
  if (teamFirst) groups.reverse();
  let i = 0;
  gsBox.innerHTML = !people.length && !teams.length ? `<div class="gs-none">Nothing matches "${esc(q)}"</div>`
    : groups.filter(([, items]) => items.length).map(([label, items]) => `<div class="gs-group">${label}</div>${items.map(([href, title, sub]) => `<a class="gs-item" role="option" data-i="${i++}" href="${href}">${title}<small>${sub}</small></a>`).join('')}`).join('');
  gsBox.hidden = false; gs.setAttribute('aria-expanded', 'true'); gsAt = -1;
});
gs.addEventListener('keydown', (e) => {
  const rows = $$('.gs-item', gsBox);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!rows.length) return;
    e.preventDefault();
    gsAt = (gsAt + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    rows.forEach((r, i) => r.classList.toggle('on', i === gsAt));
    rows[gsAt].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    const target = rows[gsAt >= 0 ? gsAt : 0];
    if (target) { e.preventDefault(); location.hash = target.getAttribute('href'); gs.value = ''; gs.blur(); }
  } else if (e.key === 'Escape') { gs.value = ''; closeGs(); gs.blur(); }
});
gsBox.addEventListener('click', () => { gs.value = ''; closeGs(); });
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) closeGs(); });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !typing() && !dialogOpen() && !e.ctrlKey && !e.metaKey) { e.preventDefault(); gs.focus(); gs.select(); }
});
$('#dlg-x').addEventListener('click', closeDialog);

// ======================================================================
// lists
// ======================================================================

const asDate = (v) => fmt(v);

function componentTotals() {
  const map = new Map();
  S.D.teams.forEach((t) => (t.components || []).forEach((c) => {
    const key = c.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!map.has(key)) map.set(key, { name: c.name.trim(), qty: 0, teams: [] });
    const row = map.get(key);
    row.qty += Number(c.qty) || 0;
    row.teams.push({ team: t, qty: c.qty, notes: c.notes });
  }));
  return [...map.values()];
}

const teamLink = (t) => (t ? `<a href="#/teams/${t.id}">${esc(t.name)}</a>` : '');
const personLink = (p) => (p ? `<a href="#/participants/${p.id}">${esc(p.fullName)}</a>` : '');
const sourceTag = (s) => (s === 'unstop' ? tag('Unstop', 'info') : tag('Website'));

const LISTS = {
  participants: {
    title: 'Participants',
    desc: 'Everyone who has registered, on the website or through Unstop. Click a row to see everything about them.',
    rows: () => S.D.participants,
    href: (p) => `#/participants/${p.id}`,
    cols: () => [
      { k: 'name', l: 'Name', v: (p) => p.fullName, h: (p) => `<a class="name" href="#/participants/${p.id}">${esc(p.fullName)}</a>` },
      { k: 'email', l: 'Email', v: (p) => p.email, c: 'mono' },
      { k: 'phone', l: 'Phone', v: (p) => p.phone },
      { k: 'type', l: 'Type', v: (p) => TYPE[p.participantType] },
      { k: 'from', l: 'From', v: from },
      { k: 'org', l: 'College', v: (p) => p.orgName },
      { k: 'team', l: 'Team', v: (p) => teamOf(p)?.name || '', h: (p) => (teamOf(p) ? teamLink(teamOf(p)) : tag('No team', 'warn')) },
      { k: 'source', l: 'Source', v: (p) => p.source, h: (p) => sourceTag(p.source) },
      { k: 'profile', l: 'Profile', v: (p) => p.needsDetails.length, h: (p) => (p.needsDetails.length ? tag(`Needs ${p.needsDetails.length} detail${p.needsDetails.length === 1 ? '' : 's'}`, 'warn') : tag('Complete', 'ok')) },
      { k: 'created', l: 'Added', v: (p) => p.createdAt, f: asDate },
    ],
    filters: () => [
      { k: 'aff', opts: [['', 'VIT and external'], ['internal', 'VIT only'], ['external', 'External only']], test: (p, v) => p.affiliation === v },
      { k: 'campus', opts: [['', 'Any campus'], ...S.D.event.campuses.map((c) => [c, c])], test: (p, v) => p.vitCampus === v },
      { k: 'type', opts: [['', 'Students and researchers'], ['student', 'Students'], ['researcher', 'Researchers'], ['professional', 'Professionals']], test: (p, v) => p.participantType === v },
      { k: 'team', opts: [['', 'Any team status'], ['in', 'In a team'], ['none', 'No team']], test: (p, v) => (v === 'in' ? !!p.teamId : !p.teamId) },
      { k: 'src', opts: [['', 'Website and Unstop'], ['website', 'Website only'], ['unstop', 'Unstop only']], test: (p, v) => p.source === v },
      { k: 'profile', opts: [['', 'Any profile'], ['complete', 'Complete'], ['incomplete', 'Needs details']], test: (p, v) => (v === 'incomplete') === p.needsDetails.length > 0 },
    ],
    text: (p) => S.I.pHay.get(p.id),
    sort: { k: 'created', d: -1 },
    csv: (rows) => [
      ['ID', 'Name', 'Email', 'Phone', 'Gender', 'Date of birth', 'Type', 'VIT or external', 'College', 'College address', 'VIT campus', 'Registration no', 'College email', 'Personal email', 'Residence', 'Hostel block', 'Room', 'Education level', 'Degree', 'Branch', 'Year of study', 'Graduation year', 'CGPA', 'Special requirements', 'City (Unstop)', 'Team', 'Team code', 'Team leader', 'Source', 'Still needs', 'Unstop team id', 'Unstop status', 'Added', 'Updated'],
      ...rows.map((p) => { const t = teamOf(p), u = S.I.uByPid.get(p.id); return [p.id, p.fullName, p.email, p.phone, p.gender, p.dob, TYPE[p.participantType], p.affiliation, p.orgName, p.orgAddress, p.vitCampus, p.vitRegNo, p.vitEmail, p.personalEmail, RES[p.residence] || '', p.hostelBlock, p.hostelRoom, p.educationLevel, p.degree, p.branch, p.yearOfStudy, p.graduationYear, p.cgpa, p.specialRequirements, p.location, t ? t.name : '', t ? t.inviteCode : '', t ? (t.leaderId === p.id ? 'yes' : 'no') : '', p.source, needsLabels(p).join('; '), u?.unstopTeamId, u?.regStatus, p.createdAt, p.updatedAt]; }),
    ],
    actions: () => '<a class="btn" href="#/import">Import from Unstop</a>',
  },
  teams: {
    title: 'Teams',
    desc: 'Every team, with its members, track and what it has submitted. Click a row to open it.',
    rows: () => S.D.teams,
    href: (t) => `#/teams/${t.id}`,
    cols: () => [
      { k: 'name', l: 'Team', v: (t) => t.name, h: (t) => `<a class="name" href="#/teams/${t.id}">${esc(t.name)}</a>` },
      { k: 'code', l: 'Code', v: (t) => t.inviteCode, c: 'mono' },
      { k: 'leader', l: 'Leader', v: (t) => leaderOf(t)?.fullName || '', h: (t) => personLink(leaderOf(t)) },
      { k: 'size', l: 'Members', v: (t) => t.memberCount, h: (t) => tag(`${t.memberCount} / ${S.D.event.teamMax}`, t.memberCount >= S.D.event.teamMin ? 'ok' : 'warn') },
      { k: 'track', l: 'Track', v: (t) => S.I.track.get(t.track) || '', h: (t) => (t.track ? esc(S.I.track.get(t.track) || t.track) : '<span class="faint">Not chosen</span>') },
      { k: 'ps', l: 'Problem statement', v: problemLabel },
      { k: 'parts', l: 'Parts', v: (t) => (t.components || []).length },
      { k: 'sub', l: 'Submissions', v: (t) => t.submissions.length, h: (t) => (t.submissions.length ? tag(plural(t.submissions.length, 'idea'), 'ok') : '<span class="faint">—</span>') },
      { k: 'source', l: 'Source', v: (t) => t.source, h: (t) => sourceTag(t.source) },
      { k: 'created', l: 'Created', v: (t) => t.createdAt, f: asDate },
    ],
    filters: () => [
      { k: 'track', opts: [['', 'All tracks'], ...S.D.event.tracks.map((t) => [t.id, t.name]), ['__none', 'No track yet']], test: (t, v) => (v === '__none' ? !t.track : t.track === v) },
      { k: 'size', opts: [['', 'Any size'], ['ok', `Ready (${S.D.event.teamMin}+)`], ['short', 'Need members']], test: (t, v) => (v === 'ok') === (t.memberCount >= S.D.event.teamMin) },
      { k: 'sub', opts: [['', 'Any submission'], ['yes', 'Submitted'], ['no', 'Not submitted']], test: (t, v) => (v === 'yes') === t.submissions.length > 0 },
      { k: 'src', opts: [['', 'Website and Unstop'], ['website', 'Website only'], ['unstop', 'Unstop only']], test: (t, v) => t.source === v },
    ],
    text: (t) => S.I.tHay.get(t.id),
    sort: { k: 'created', d: -1 },
    csv: (rows) => [
      ['ID', 'Team', 'Code', 'Members', 'Leader', 'Leader email', 'Member names', 'Member emails', 'Track', 'Problem statement', 'Components', 'Ideas', 'Submission titles', 'Summaries', 'Documents', 'Source', 'Unstop team id', 'Created'],
      ...rows.map((t) => { const ms = S.I.members.get(t.id) || [], l = leaderOf(t) || {}; return [t.id, t.name, t.inviteCode, t.memberCount, l.fullName, l.email, ms.map((m) => m.fullName).join('; '), ms.map((m) => m.email).join('; '), S.I.track.get(t.track) || '', problemLabel(t), (t.components || []).map((c) => `${c.name} x${c.qty}${c.notes ? ` (${c.notes})` : ''}`).join('; '), t.submissions.length, t.submissions.map((s) => s.title).join('; '), t.submissions.map((s) => s.abstract).join('\n\n'), t.submissions.map((s) => s.documentUrl).filter(Boolean).join('; '), t.source, t.unstopTeamId, t.createdAt]; }),
    ],
    actions: () => '<button class="btn primary" type="button" data-act="create-team">Create a team</button>',
  },
  submissions: {
    title: 'Submissions',
    desc: 'Every idea teams have handed in, one row each. A team can send more than one, and can update them until submissions close.',
    rows: () => S.D.teams.flatMap(ideasOf),
    href: (s) => `#/teams/${s.team.id}`,
    cols: () => [
      { k: 'team', l: 'Team', v: (s) => s.team.name, h: (s) => `<a class="name" href="#/teams/${s.team.id}">${esc(s.team.name)}</a>` },
      { k: 'title', l: 'Title', v: (s) => s.title },
      { k: 'track', l: 'Track', v: (s) => S.I.track.get(s.track) || '' },
      { k: 'ps', l: 'Problem statement', v: problemLabel },
      { k: 'doc', l: 'Document', v: (s) => s.documentUrl || '', h: (s) => ext(s.documentUrl, 'Open') || '<span class="faint">—</span>' },
      { k: 'old', l: 'Other links', v: (s) => [s.repoUrl, s.demoUrl].filter(Boolean).length, h: (s) => [ext(s.repoUrl, 'Repository'), ext(s.demoUrl, 'Demo')].filter(Boolean).join(' · ') || '<span class="faint">—</span>' },
      { k: 'updated', l: 'Updated', v: (s) => s.updatedAt, f: asDate },
    ],
    filters: () => [{ k: 'track', opts: [['', 'All tracks'], ...S.D.event.tracks.map((t) => [t.id, t.name])], test: (s, v) => s.track === v }],
    text: (s) => `${s.team.name} ${s.title} ${s.abstract} ${S.I.track.get(s.track) || ''}`.toLowerCase(),
    sort: { k: 'updated', d: -1 },
    csv: (rows) => [['Team', 'Title', 'Track', 'Problem statement', 'Summary', 'Document', 'Repository', 'Demo', 'Updated'], ...rows.map((s) => [s.team.name, s.title, S.I.track.get(s.track) || '', problemLabel(s), s.abstract, s.documentUrl, s.repoUrl, s.demoUrl, s.updatedAt])],
  },
  components: {
    title: 'Components',
    desc: 'What the teams have asked for, added up across teams, so the lab knows what to stock. Click a part to see who wants it.',
    rows: componentTotals,
    href: null,
    cols: () => [
      { k: 'name', l: 'Component', v: (r) => r.name, h: (r) => `<b>${esc(r.name)}</b>` },
      { k: 'qty', l: 'Total quantity', v: (r) => r.qty, c: 'num' },
      { k: 'teams', l: 'Teams', v: (r) => r.teams.length, c: 'num' },
      { k: 'by', l: 'Requested by', v: (r) => r.teams.map((x) => `${x.team.name} ×${x.qty}`).join(', '), h: (r) => r.teams.map((x) => `<a href="#/teams/${x.team.id}">${esc(x.team.name)}</a> ×${esc(x.qty)}${x.notes ? ` <span class="faint">(${esc(x.notes)})</span>` : ''}`).join(', '), c: 'wrap' },
    ],
    filters: () => [],
    text: (r) => `${r.name} ${r.teams.map((x) => `${x.team.name} ${x.notes || ''}`).join(' ')}`.toLowerCase(),
    sort: { k: 'qty', d: -1 },
    csv: (rows) => [['Component', 'Total quantity', 'Teams', 'Breakdown'], ...rows.map((r) => [r.name, r.qty, r.teams.length, r.teams.map((x) => `${x.team.name} x${x.qty}${x.notes ? ` (${x.notes})` : ''}`).join('; ')])],
  },
  notify: {
    title: 'Notify list',
    desc: 'People who left their email on the website to hear when registration opens.',
    rows: () => S.D.subscribers,
    href: null,
    cols: () => [
      { k: 'email', l: 'Email', v: (s) => s.email, c: 'mono' },
      { k: 'reg', l: 'Registered?', v: (s) => (S.I.emails.has(s.email.toLowerCase()) ? 'yes' : ''), h: (s) => (S.I.emails.has(s.email.toLowerCase()) ? tag('Registered', 'ok') : tag('Not yet', 'warn')) },
      { k: 'created', l: 'Signed up', v: (s) => s.createdAt, f: asDate },
    ],
    filters: () => [{ k: 'reg', opts: [['', 'Everyone'], ['no', 'Not registered yet'], ['yes', 'Registered']], test: (s, v) => (v === 'yes') === S.I.emails.has(s.email.toLowerCase()) }],
    text: (s) => s.email,
    sort: { k: 'created', d: -1 },
    csv: (rows) => [['Email', 'Registered', 'Signed up'], ...rows.map((s) => [s.email, S.I.emails.has(s.email.toLowerCase()) ? 'yes' : 'no', s.createdAt])],
  },
};

// ----- the email log -----
// The server gives one row per person for everything sent from "Send email". Welcome emails are remembered on the person.
let mailRows = null;
function mailLogRows() {
  const welcome = S.D.participants.filter((p) => p.welcomeEmailedAt || p.welcomeError).map((p) => ({
    send: 'welcome', participantId: p.id, email: p.email, name: p.fullName, at: p.welcomeEmailedAt, subject: 'Welcome email', group: 'Imported from Unstop',
    status: p.welcomeEmailedAt ? 'sent' : 'failed', error: p.welcomeEmailedAt ? '' : p.welcomeError, by: '',
  }));
  return [...(mailRows || []), ...welcome];
}
// a subject is stored as it was typed; {team_name} is shown as the person's team today
const mailSubject = (r) => r.subject.replace(/\{team_name\}/g, () => { const p = S.I.p.get(r.participantId); return (p && teamOf(p)?.name) || 'their team'; });
const mailStatus = (r) => MAIL_STATUS[r.status] || [r.status, ''];
LISTS.maillog = {
  title: 'Email log',
  desc: 'Every email sent to participants from this console: who it went to, when, and whether the mail server accepted it. Sign-in codes and test emails are not listed.',
  rows: mailLogRows,
  href: null,
  cols: () => [
    { k: 'at', l: 'When', v: (r) => r.at, f: asDate },
    { k: 'name', l: 'Name', v: (r) => r.name, h: (r) => (S.I.p.has(r.participantId) ? `<a href="#/participants/${r.participantId}">${esc(r.name)}</a>` : esc(r.name)) },
    { k: 'email', l: 'Email', v: (r) => r.email, c: 'mono' },
    { k: 'status', l: 'Status', v: (r) => mailStatus(r)[0], h: (r) => `${tag(...mailStatus(r))}${r.error ? ` <span class="faint">${esc(r.error)}</span>` : ''}`, c: 'wrap' },
    { k: 'subject', l: 'Subject', v: mailSubject, c: 'wrap' },
    { k: 'group', l: 'Sent to', v: (r) => r.group },
    { k: 'by', l: 'Sent by', v: (r) => r.by },
  ],
  filters: () => [
    { k: 'send', opts: [['', 'Every email'], ...[...new Map(mailLogRows().map((r) => [String(r.send), r.send === 'welcome' ? r.subject : `${r.subject} · ${fmt(r.started)}`]))]], test: (r, v) => String(r.send) === v },
    { k: 'status', opts: [['', 'Any status'], ...Object.entries(MAIL_STATUS).map(([k, [l]]) => [k, l])], test: (r, v) => r.status === v },
  ],
  text: (r) => `${r.name} ${r.email} ${mailSubject(r)} ${r.group}`.toLowerCase(),
  sort: { k: 'at', d: -1 },
  csv: (rows) => [['When', 'Name', 'Email', 'Status', 'Reason', 'Subject', 'Sent to', 'Sent by'], ...rows.map((r) => [fmt(r.at), r.name, r.email, mailStatus(r)[0], r.error || '', mailSubject(r), r.group, r.by])],
};

async function pMailLog(view) {
  if (mailRows) pList(view, 'maillog');
  else view.innerHTML = pageHead({ crumbs: [['Email log']], title: 'Email log' }) + '<div class="muted"><span class="spin"></span> Loading…</div>';
  const first = !mailRows;
  try { mailRows = (await api('/api/admin', { action: 'mailLog' })).log; } catch (err) {
    if (route.name !== 'maillog') return;
    if (first) {
      view.innerHTML = pageHead({ crumbs: [['Email log']], title: 'Email log' }) + `<div class="alert bad">${esc(err.message)} <button class="link" type="button" id="ml-again">Try again</button></div>`;
      $('#ml-again').addEventListener('click', () => pMailLog(view));
    } else toast(err.message, true);
    return;
  }
  if (route.name !== 'maillog') return;
  if (first) pList(view, 'maillog'); else listTable('maillog');   // already on screen: only the rows change
}

function listRows(key) {
  const T = LISTS[key], st = tstate[key], cols = T.cols();
  let rows = T.rows().filter((r) => T.filters().every((f) => { const v = st.f[f.k]; return !v || f.test(r, v); }));
  if (st.q) { const words = st.q.toLowerCase().split(/\s+/).filter(Boolean); rows = rows.filter((r) => { const h = T.text(r); return words.every((w) => h.includes(w)); }); }
  const col = cols.find((c) => c.k === st.sort.k);
  if (col) {
    rows = rows.slice().sort((a, b) => {
      const x = col.v(a), y = col.v(b);
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'en', { numeric: true, sensitivity: 'base' })) * st.sort.d;
    });
  }
  return rows;
}

function listTable(key) {
  const T = LISTS[key], st = tstate[key], cols = T.cols();
  const all = T.rows(), rows = listRows(key), shown = rows.slice(0, st.limit);
  $('#list-count').textContent = rows.length === all.length ? plural(rows.length, 'row') : `${rows.length} of ${all.length}`;
  $('#b-export').textContent = `Download ${rows.length} as CSV`;
  const head = `<thead><tr>${cols.map((c) => `<th scope="col"${c.k === st.sort.k ? ` aria-sort="${st.sort.d > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${c.k}">${esc(c.l)}${c.k === st.sort.k ? (st.sort.d > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead>`;
  const body = shown.length
    ? `<tbody>${shown.map((r, i) => `<tr${T.href ? ` class="go" data-href="${esc(T.href(r))}"` : ''}>${cols.map((c) => {
        const text = c.f ? c.f(c.v(r)) : c.v(r);
        return `<td class="${c.c || ''}"${c.h ? '' : ` title="${esc(text)}"`}>${c.h ? c.h(r) : esc(text)}</td>`;
      }).join('')}</tr>`).join('')}</tbody>`
    : `<tbody><tr><td colspan="${cols.length}" class="empty">${all.length ? 'Nothing matches these filters.' : 'Nothing here yet.'}</td></tr></tbody>`;
  $('#list-table').innerHTML = `<table class="tbl">${head}${body}</table>${rows.length > shown.length ? `<div class="more"><button class="btn sm" type="button" data-act="more">Show ${Math.min(200, rows.length - shown.length)} more</button> <span class="muted">${shown.length} of ${rows.length} shown</span></div>` : ''}`;
}

function pList(view, key) {
  const T = LISTS[key];
  const prev = tstate[key];
  const f = {};
  T.filters().forEach((flt) => { if (route.params[flt.k]) f[flt.k] = route.params[flt.k]; });
  tstate[key] = { q: route.params.q || '', f, sort: prev ? prev.sort : { ...T.sort }, limit: 100 };
  const st = tstate[key];
  view.innerHTML = pageHead({ crumbs: [[T.title]], title: T.title, desc: T.desc, actions: T.actions ? T.actions() : '' }) +
    `<div class="card"><div class="toolbar">
      <input class="in q" id="list-q" type="search" placeholder="Search ${esc(T.title.toLowerCase())}" value="${esc(st.q)}" aria-label="Search ${esc(T.title)}" spellcheck="false">
      ${T.filters().map((flt) => `<select class="in" data-filter="${flt.k}" aria-label="Filter">${flt.opts.map((o) => `<option value="${esc(o[0])}"${o[0] === (st.f[flt.k] || '') ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`).join('')}
      <span class="count" id="list-count"></span><button class="btn sm" type="button" id="b-export">Download CSV</button></div>
      <div class="table-wrap" id="list-table"></div></div>`;
  listTable(key);
  $('#b-export').addEventListener('click', () => downloadCsv(key, T.csv(listRows(key))));
  let timer = 0;
  $('#list-q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value.trim(); st.limit = 100; listTable(key); }, 120); });
  $$('[data-filter]', view).forEach((sel) => sel.addEventListener('change', () => {
    st.f[sel.dataset.filter] = sel.value; st.limit = 100; listTable(key);
    const qs = new URLSearchParams(Object.entries(st.f).filter(([, v]) => v)).toString();
    history.replaceState(null, '', `#/${key}${qs ? `?${qs}` : ''}`);
    route = parseHash();
  }));
}

const pParticipants = (view) => (route.id ? pParticipant(view, Number(route.id)) : pList(view, 'participants'));
const pTeams = (view) => (route.id ? pTeam(view, Number(route.id)) : pList(view, 'teams'));

// click handlers shared by every page
$('#view').addEventListener('click', (e) => {
  const th = e.target.closest('[data-sort]');
  if (th && tstate[route.name]) {
    const st = tstate[route.name];
    st.sort = { k: th.dataset.sort, d: st.sort.k === th.dataset.sort ? -st.sort.d : 1 };
    listTable(route.name);
    return;
  }
  const act = e.target.closest('[data-act]');
  if (act) { ACT[act.dataset.act]?.(act, e); return; }
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a,button')) location.hash = row.dataset.href;
});

// ======================================================================
// overview
// ======================================================================

function siteEvents() {
  const { D } = S;
  const ev = [];
  D.participants.filter((p) => p.source !== 'unstop').forEach((p) => ev.push({ at: p.createdAt, text: `${p.fullName} registered`, href: `#/participants/${p.id}`, kind: 'person' }));
  D.teams.filter((t) => t.source !== 'unstop').forEach((t) => ev.push({ at: t.createdAt, text: `Team "${t.name}" was created`, href: `#/teams/${t.id}`, kind: 'team' }));
  D.teams.forEach((t) => {
    t.submissions.forEach((s) => ev.push({ at: s.updatedAt, text: `${t.name} submitted "${s.title}"`, href: `#/teams/${t.id}`, kind: 'submit' }));
    if (t.componentsUpdatedAt) ev.push({ at: t.componentsUpdatedAt, text: `${t.name} saved a list of ${plural((t.components || []).length, 'part')}`, href: `#/teams/${t.id}`, kind: 'parts' });
  });
  D.subscribers.forEach((s) => ev.push({ at: s.createdAt, text: `${s.email} joined the notify list`, href: '#/notify', kind: 'notify' }));
  D.activity.forEach((a) => ev.push({ at: a.at, text: a.summary, by: a.admin, href: a.action === 'import' ? '#/import' : '', kind: 'admin' }));
  return ev.filter((e) => e.at).sort((a, b) => new Date(b.at) - new Date(a.at));
}

function dayBars() {
  const days = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push({ d, web: 0, imp: 0 }); }
  S.D.participants.forEach((p) => {
    const c = new Date(p.createdAt); c.setHours(0, 0, 0, 0);
    const day = days.find((x) => x.d.getTime() === c.getTime());
    if (day) day[p.source === 'unstop' ? 'imp' : 'web']++;
  });
  const max = Math.max(1, ...days.map((x) => x.web + x.imp));
  return `<div class="days" role="img" aria-label="People added in the last 14 days">${days.map((x) => `<div class="d" title="${esc(x.d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }))}: ${x.web} registered on the website, ${x.imp} imported"><b>${x.web + x.imp || ''}</b>${x.imp ? `<i class="imp" style="height:${(x.imp / max) * 80}px;background:#ff9900"></i>` : ''}<i style="height:${(x.web / max) * 80}px"></i>${x.d.getDate()}</div>`).join('')}</div>
    <p class="muted" style="margin-top:8px"><span style="color:var(--accent)">■</span> registered on the website &nbsp; <span style="color:#ff9900">■</span> added by an Unstop import</p>`;
}

function pOverview(view) {
  const { D, I } = S;
  const P = D.participants, T = D.teams, E = D.event;
  const unstop = P.filter((p) => p.source === 'unstop').length;
  const ready = T.filter((t) => t.memberCount >= E.teamMin).length;
  const loose = P.filter((p) => !p.teamId).length;
  const gaps = P.filter((p) => p.needsDetails.length).length;
  const subs = T.filter((t) => t.submissions.length).length;
  const ideas = T.flatMap((t) => t.submissions).length;
  const waiting = D.subscribers.filter((s) => !I.emails.has(s.email.toLowerCase())).length;
  const tile = (k, v, s, href) => `<a class="tile" href="${href}"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></a>`;
  const open = (b) => (b ? tag('Open', 'ok') : tag('Closed', 'bad'));
  const counts = E.tracks.map((tr) => [tr.name, T.filter((t) => t.track === tr.id).length, false]);
  counts.push(['No track yet', T.filter((t) => !t.track).length, true]);
  const max = Math.max(1, ...counts.map((c) => c[1]));
  const attn = S.checks.filter((c) => c.level !== 'info' || c.items.length);
  const events = siteEvents().slice(0, 9);
  view.innerHTML = pageHead({
    title: 'Overview',
    desc: `Makeathon 2027 at a glance. Everything on this page is a link: click a number to see the people or teams behind it.`,
    actions: '<a class="btn primary" href="#/import">Import from Unstop</a><button class="btn" type="button" data-act="export-participants">Download participants</button><button class="btn" type="button" data-act="export-teams">Download teams</button>',
  }) + (D.setupDone ? '' : `<div class="alert bad" style="margin-bottom:16px"><b>One-time database setup is pending.</b> You need it before importing from Unstop. <a href="#/import">Open the Import page</a> and press "Run setup".</div>`) +
  (D.setupDone && !D.eventSetupDone ? '<div class="alert warn" style="margin-bottom:16px"><b>One setup step is pending.</b> Review, check-in and judging need it. It takes a second and is safe to repeat.<div class="row"><button class="btn primary" type="button" data-act="setup">Run setup</button></div></div>' : '') +
  `<div class="tiles">
    ${tile('Participants', P.length, `${P.length - unstop} on the website · ${unstop} from Unstop`, '#/participants')}
    ${tile('Teams', T.length, `${ready} ready · ${T.length - ready} need members`, '#/teams')}
    ${tile('Not in a team', loose, 'registered but alone', '#/participants?team=none')}
    ${tile('Profiles to finish', gaps, 'imported, details missing', '#/participants?profile=incomplete')}
    ${tile('Submissions', ideas, `from ${subs} of ${T.length} teams`, '#/submissions')}
    ${tile('Notify list', D.subscribers.length, `${waiting} not registered yet`, '#/notify')}
  </div>
  <div class="grid g2">
    <div>
      <div class="card"><h2>Needs attention <a href="#/attention" class="sub-h">See all</a></h2>
        ${attn.length ? attn.slice(0, 7).map((c) => `<a class="attn" href="#/attention?open=${c.id}"><span>${tag(c.level === 'bad' ? 'Fix' : c.level === 'warn' ? 'Check' : 'Info', c.level)} ${esc(c.title)}</span><span class="badge ${c.level === 'info' ? '' : c.level}">${c.items.length}</span></a>`).join('') : '<div class="pad muted">Nothing needs attention right now.</div>'}</div>
      <div class="card"><h2>People added, last 14 days</h2><div class="pad">${dayBars()}</div></div>
    </div>
    <div>
      <div class="card"><h2>Recent activity <a href="#/activity" class="sub-h">See all</a></h2>
        ${events.length ? `<ul class="list">${events.map((e) => `<li><span class="t">${e.href ? `<a href="${esc(e.href)}">${esc(e.text)}</a>` : esc(e.text)}${e.by ? `<small>by ${esc(e.by)}</small>` : ''}</span><span class="muted" title="${esc(fmt(e.at))}">${esc(ago(e.at))}</span></li>`).join('')}</ul>` : '<div class="pad muted">Nothing has happened yet.</div>'}</div>
      <div class="card"><h2>Teams by track</h2><div class="pad bars">${counts.map((c) => `<div class="bar${c[2] ? ' none' : ''}"><span>${esc(c[0])}</span><span class="t"><i style="width:${(c[1] / max) * 100}%"></i></span><b class="num">${c[1]}</b></div>`).join('')}</div></div>
      <div class="card"><h2>Event settings</h2><div class="pad">${kv([
        ['Registration', open(E.registrationOpen), '', true], ['Components form', open(E.componentsOpen), '', true], ['Submissions', open(E.submissionsOpen), '', true],
        ['Team size', `${E.teamMin} to ${E.teamMax} people`],
      ])}<p class="muted" style="margin-top:8px">These are set in <span class="mono">api/_lib/event.js</span> and take effect when the site is deployed.</p></div></div>
    </div>
  </div>`;
}

// ======================================================================
// needs attention
// ======================================================================

function pAttention(view) {
  const open = route.params.open;
  const todo = S.checks.filter((c) => c.items.length);
  const clear = [
    ['teams-short', 'Every team has enough members'], ['no-team', 'Everyone is in a team'], ['needs-details', 'Every profile is complete'],
    ['dup-phone', 'No repeated phone numbers'], ['professionals', 'No ineligible registrations'],
  ].filter(([id]) => !todo.some((c) => c.id === id));
  view.innerHTML = pageHead({
    crumbs: [['Needs attention']], title: 'Needs attention',
    desc: 'Things the website has noticed that you may want to act on, worst first. Open one to see who or what it is, and click through to fix it.',
  }) + (todo.length ? todo.map((c) => `<details class="card" id="chk-${c.id}"${open === c.id || todo.length === 1 ? ' open' : ''}>
      <summary style="cursor:pointer;list-style:none;padding:12px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px">
        <span>${tag(c.level === 'bad' ? 'Fix' : c.level === 'warn' ? 'Check' : 'Info', c.level)} <b>${esc(c.title)}</b></span><span class="badge ${c.level === 'info' ? '' : c.level}">${c.items.length}</span></summary>
      <div class="pad" style="border-top:1px solid var(--line)">${c.help ? `<p class="muted" style="margin-bottom:10px">${esc(c.help)}</p>` : ''}
        <div class="row" style="margin-bottom:6px">${c.list ? `<a class="btn sm" href="${esc(c.list)}">Open as a table</a>` : ''}${c.emails && c.emails.length ? `<button class="btn sm" type="button" data-act="copy-emails" data-check="${c.id}">Copy ${plural(c.emails.length, 'email')}</button>` : ''}</div></div>
      <ul class="list" style="border-top:1px solid var(--line)">${c.items.slice(0, 40).map((i) => `<li><span class="t"><a href="${esc(i.href)}">${esc(i.title)}</a>${i.sub ? `<small>${esc(i.sub)}</small>` : ''}</span></li>`).join('')}${c.items.length > 40 ? `<li><span class="muted">and ${c.items.length - 40} more: ${c.list ? 'open it as a table to see them all' : 'see the lists'}.</span></li>` : ''}</ul></details>`).join('')
    : '<div class="alert ok"><b>All clear.</b> Nothing needs your attention right now.</div>') +
  (clear.length && todo.length ? `<div class="card"><h2>Looking good</h2><ul class="list">${clear.map(([, t]) => `<li><span class="t">✓ ${esc(t)}</span></li>`).join('')}</ul></div>` : '');
  if (open) $(`#chk-${open}`)?.scrollIntoView({ block: 'start' });
}

// ======================================================================
// activity
// ======================================================================

function pActivity(view) {
  const mode = route.params.show === 'admin' ? 'admin' : 'site';
  const ev = siteEvents().filter((e) => (mode === 'admin' ? e.kind === 'admin' : e.kind !== 'admin')).slice(0, 2000);
  view.innerHTML = pageHead({
    crumbs: [['Activity']], title: 'Activity',
    desc: 'What has been happening: people registering, teams forming, work handed in, and what the admins have changed.',
    actions: `<a class="btn ${mode === 'site' ? 'primary' : ''}" href="#/activity">On the website</a><a class="btn ${mode === 'admin' ? 'primary' : ''}" href="#/activity?show=admin">Staff actions</a>`,
  }) + `<div class="card">${ev.length ? `<ul class="list">${ev.map((e) => `<li><span class="t">${e.href ? `<a href="${esc(e.href)}">${esc(e.text)}</a>` : esc(e.text)}${e.by ? `<small>by ${esc(e.by)}</small>` : ''}</span><span class="muted" title="${esc(fmt(e.at))}">${esc(fmt(e.at))} · ${esc(ago(e.at))}</span></li>`).join('')}</ul>` : `<div class="empty">${mode === 'admin' ? (S.D.setupDone ? 'Nothing yet.' : 'Actions are recorded once the one-time setup has been run.') : 'Nothing yet.'}</div>`}</div>`;
}

// ======================================================================
// one participant
// ======================================================================

function reminder(p) {
  const t = teamOf(p);
  const gaps = needsLabels(p);
  const subject = 'Finish your Makeathon 2027 registration';
  const body = `Hi ${p.fullName.split(' ')[0]},\n\nThank you for registering for Makeathon 2027 on Unstop. We have added you to our registration portal${t ? ` and your team "${t.name}" is already set up` : ''}.\n\nPlease sign in with this email address (${p.email}) at ${location.origin}/register and finish your profile${gaps.length ? `. We still need: ${gaps.join(', ')}` : ''}.\n\nSee you at Makeathon!\nTeam Makeathon`;
  return { subject, body, href: `mailto:${encodeURIComponent(p.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` };
}

// The welcome email, for a person who came in from Unstop: whether it went, and buttons to see it, test it or send it.
function welcomeBox(p) {
  const ready = mailReady(), m = mail();
  const state = p.welcomeEmailedAt ? `<p>${tag('Sent', 'ok')} <span class="muted">${esc(fmt(p.welcomeEmailedAt))}</span></p>`
    : p.welcomeError ? `<p>${tag('Not delivered', 'bad')} <span class="muted">${esc(p.welcomeError)}</span></p>`
      : '<p>' + tag('Not sent yet', 'warn') + '</p>';
  const note = !m.configured ? '<p class="muted" style="margin-top:6px">Email is not set up on the server yet.</p>'
    : !m.setupDone ? '<p class="muted" style="margin-top:6px">One more setup step is needed: press Run setup on the Import page.</p>' : '';
  return `<div class="card"><h2>Welcome email</h2><div class="pad">${state}${note}
    <div class="row" style="margin-top:10px"><button class="btn sm" type="button" data-act="welcome-preview" data-id="${p.id}">See it</button>
      <button class="btn sm" type="button" data-act="welcome-test" data-id="${p.id}" ${ready ? '' : 'disabled'}>Email me a test</button>
      <button class="btn sm primary" type="button" data-act="welcome-send" data-id="${p.id}" ${ready ? '' : 'disabled'}>${p.welcomeEmailedAt ? 'Send again' : 'Send now'}</button></div></div></div>`;
}

function pParticipant(view, id) {
  const p = S.I.p.get(id);
  if (!p) {
    view.innerHTML = pageHead({ crumbs: [['Participants', '#/participants']], title: 'Participant not found', desc: 'They may have been deleted.', actions: '<a class="btn primary" href="#/participants">Back to participants</a>' });
    return;
  }
  const t = teamOf(p), u = S.I.uByPid.get(p.id), internal = p.affiliation === 'internal';
  const wa = waLink(p.phone);
  const gaps = needsLabels(p);
  const rem = reminder(p);
  const tags = [tag(TYPE[p.participantType] || p.participantType), tag(from(p)), sourceTag(p.source),
    t ? (t.leaderId === p.id ? tag('Team leader', 'ok') : '') : tag('No team', 'warn'),
    gaps.length ? tag(`Needs ${gaps.length} detail${gaps.length === 1 ? '' : 's'}`, 'warn') : tag('Profile complete', 'ok')].join('');
  const gap = (label, value, cls = '') => [label, value || (gaps.includes(label) ? 'Missing' : ''), value ? cls : 'gap'];
  view.innerHTML = pageHead({
    crumbs: [['Participants', '#/participants'], [p.fullName]], title: p.fullName, tags,
    actions: `<button class="btn primary" type="button" data-act="edit-participant" data-id="${p.id}">Edit</button><button class="btn" type="button" data-act="move-participant" data-id="${p.id}">${t ? 'Change team' : 'Put in a team'}</button><button class="btn danger" type="button" data-act="delete-participant" data-id="${p.id}">Delete</button>`,
  }) + (gaps.length ? `<div class="alert warn" style="margin-bottom:16px"><b>Still needed from them:</b> ${esc(gaps.join(', '))}. They add these when they sign in at <span class="mono">/register</span> with <b>${esc(p.email)}</b>.
      <div class="row"><a class="btn sm" href="${rem.href}">Email a reminder</a><button class="btn sm" type="button" data-act="copy-reminder" data-id="${p.id}">Copy the message</button>${wa ? `<a class="btn sm" href="${esc(wa)}?text=${encodeURIComponent(rem.body)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ''}</div></div>` : '') +
  `<div class="grid g2"><div>
    <div class="card"><h2>Contact</h2><div class="pad">${kv([
      ['Email', `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>`, '', true],
      ['Phone', `<a href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}">${esc(p.phone)}</a>${wa ? ` · <a href="${esc(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ''}`, '', true],
      p.location ? ['City (from Unstop)', p.location] : null,
    ].filter(Boolean))}</div></div>
    <div class="card"><h2>About them</h2><div class="pad">${kv([
      ['Gender', p.gender], gap('Date of birth', p.dob ? `${fmtDay(p.dob)} · ${age(p.dob)} years` : ''),
      ['Type', TYPE[p.participantType]], ['From', from(p)],
    ])}</div></div>
    <div class="card"><h2>${internal ? 'VIT' : 'College'}</h2><div class="pad">${kv(internal
      ? [['Campus', p.vitCampus], ['College email', p.vitEmail, 'mono'], ['Registration number', p.vitRegNo, 'mono'], ['Personal email', p.personalEmail, 'mono'], ['Residence', RES[p.residence] || (gaps.includes('Hosteler or day scholar') ? 'Missing' : ''), RES[p.residence] ? '' : 'gap'], ['Hostel', p.residence === 'hosteler' ? `Block ${p.hostelBlock} · Room ${p.hostelRoom}` : '']]
      : [['College', p.orgName], gap('College address', p.orgAddress), ['Personal email', p.personalEmail, 'mono']])}</div></div>
    <div class="card"><h2>Education</h2><div class="pad">${kv([
      ['Level', p.educationLevel], ['Degree', p.degree], [p.participantType === 'researcher' ? 'Research area' : 'Branch', p.branch],
      p.participantType === 'student' ? gap('Year of study', p.yearOfStudy) : null,
      ['Graduation year', p.graduationYear],
      p.participantType === 'student' ? gap('CGPA', p.cgpa == null ? '' : Number(p.cgpa).toFixed(2), 'mono') : null,
    ].filter(Boolean))}</div></div>
    ${p.specialRequirements ? `<div class="card"><h2>Special requirements</h2><div class="pad prose">${esc(p.specialRequirements)}</div></div>` : ''}
  </div><div>
    <div class="card"><h2>Team</h2><div class="pad">${t
      ? `<p><a class="name" href="#/teams/${t.id}"><b>${esc(t.name)}</b></a> ${t.leaderId === p.id ? tag('Leader', 'ok') : ''}</p><p class="muted">Code ${esc(t.inviteCode)} · ${plural(t.memberCount, 'member')}${t.track ? ` · ${esc(S.I.track.get(t.track) || t.track)}` : ''}</p>
         <ul class="list" style="margin:8px -18px 0">${(S.I.members.get(t.id) || []).map((m) => `<li><span class="t">${m.id === p.id ? `<b>${esc(m.fullName)}</b>` : `<a href="#/participants/${m.id}">${esc(m.fullName)}</a>`}${t.leaderId === m.id ? ' ' + tag('Leader') : ''}<small>${esc(m.email)}</small></span></li>`).join('')}</ul>`
      : '<p class="muted">Not in a team yet.</p>'}</div></div>
    ${p.source === 'unstop' ? welcomeBox(p) : ''}
    ${u ? `<div class="card"><h2>From Unstop</h2><div class="pad">${kv([
      ['Unstop team', `${u.teamName || '(no name)'} ${u.unstopTeamId ? `· ${u.unstopTeamId}` : ''}`], ['Role', u.role], ['Status on Unstop', u.regStatus], ['Registered on Unstop', fmt(u.registeredAt)],
      ['College on Unstop', u.organisation], ['Course', [u.course, u.specialization].filter(Boolean).join(' · ')], ['Graduation (Unstop)', u.graduationYear], ['Referral', u.refCode], ['Last imported', fmt(u.lastImportedAt)],
    ])}</div></div>` : ''}
    <div class="card"><h2>Record</h2><div class="pad">${kv([['ID', p.id], ['Added', fmt(p.createdAt)], ['Last changed', fmt(p.updatedAt)], ['Came from', p.source === 'unstop' ? 'Unstop import' : 'The website']])}</div></div>
  </div></div>`;
}

// ======================================================================
// one team
// ======================================================================

function pTeam(view, id) {
  const t = S.I.t.get(id);
  if (!t) {
    view.innerHTML = pageHead({ crumbs: [['Teams', '#/teams']], title: 'Team not found', desc: 'It may have been deleted.', actions: '<a class="btn primary" href="#/teams">Back to teams</a>' });
    return;
  }
  const { D, I } = S;
  const ms = I.members.get(t.id) || [];
  const comps = (t.components || []).length
    ? `<div class="table-wrap" style="max-height:none"><table class="tbl compact"><thead><tr><th class="plain">Part</th><th class="plain">Qty</th><th class="plain">Notes</th></tr></thead><tbody>${t.components.map((c) => `<tr><td class="wrap">${esc(c.name)}</td><td class="num">${esc(c.qty)}</td><td class="wrap muted">${esc(c.notes || '')}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="pad muted">No components listed yet.</div>';
  view.innerHTML = pageHead({
    crumbs: [['Teams', '#/teams'], [t.name]], title: t.name,
    tags: [tag(`Code ${t.inviteCode}`), tag(`${t.memberCount} / ${D.event.teamMax} members`, t.memberCount >= D.event.teamMin ? 'ok' : 'warn'), sourceTag(t.source), t.submissions.length ? tag(plural(t.submissions.length, 'idea'), 'ok') : '', t.track ? tag(I.track.get(t.track) || t.track, 'info') : tag('No track yet', 'warn')].join(''),
    actions: `<button class="btn primary" type="button" data-act="edit-team" data-id="${t.id}">Edit team</button><button class="btn" type="button" data-act="add-member" data-id="${t.id}">Add a member</button><button class="btn danger" type="button" data-act="delete-team" data-id="${t.id}">Delete team</button>`,
  }) + (t.memberCount < D.event.teamMin ? `<div class="alert warn" style="margin-bottom:16px">This team has ${plural(t.memberCount, 'member')}; it needs at least ${D.event.teamMin}. Use <b>Add a member</b> to put someone without a team in it.</div>` : '') +
  `<div class="card"><h2>Members <span class="sub-h"><button class="link" type="button" data-act="copy-team-emails" data-id="${t.id}">Copy all emails</button></span></h2>
    <div class="table-wrap" style="max-height:none"><table class="tbl compact"><thead><tr><th class="plain">Name</th><th class="plain">Email</th><th class="plain">Phone</th><th class="plain">From</th><th class="plain">Profile</th><th class="plain"></th></tr></thead><tbody>
    ${ms.map((m) => `<tr><td><a class="name" href="#/participants/${m.id}">${esc(m.fullName)}</a> ${t.leaderId === m.id ? tag('Leader', 'ok') : ''}</td><td class="mono">${esc(m.email)}</td><td>${esc(m.phone)}</td><td>${esc(from(m))}</td><td>${m.needsDetails.length ? tag('Needs details', 'warn') : tag('Complete', 'ok')}</td>
      <td style="text-align:right;white-space:nowrap">${t.leaderId === m.id ? '' : `<button class="btn sm" type="button" data-act="make-leader" data-team="${t.id}" data-id="${m.id}">Make leader</button> <button class="btn sm danger" type="button" data-act="remove-member" data-id="${m.id}">Remove</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No members.</td></tr>'}
    </tbody></table></div></div>
  <div class="grid g2"><div>
    <div class="card"><h2>Track and problem</h2><div class="pad">${kv([['Track', I.track.get(t.track) || 'Not chosen yet'], ['Problem statement', problemLabel(t) || (t.track ? '' : 'Not chosen yet')]])}</div></div>
    <div class="card"><h2>Components${t.componentsUpdatedAt ? ` <span class="sub-h">saved ${esc(ago(t.componentsUpdatedAt))}</span>` : ''}</h2>${comps}</div>
  </div><div>
    ${ideasOf(t).map((s, i, all) => `<div class="card"><h2>Submission${all.length > 1 ? ` ${i + 1} of ${all.length}` : ''}</h2><div class="pad">${kv([['Title', s.title], ['Track', I.track.get(s.track) || 'Not chosen yet'], ['Problem statement', problemLabel(s)], ['Document', ext(s.documentUrl), '', true], ['Repository', ext(s.repoUrl), '', true], ['Demo', ext(s.demoUrl), '', true], ['Updated', fmt(s.updatedAt)]])}<p class="prose" style="margin-top:12px">${esc(s.abstract)}</p></div></div>`).join('') || '<div class="card"><h2>Submission</h2><div class="pad"><p class="muted">Nothing submitted yet.</p></div></div>'}
    <div class="card"><h2>Record</h2><div class="pad">${kv([['ID', t.id], ['Created', fmt(t.createdAt)], ['Last changed', fmt(t.updatedAt)], ['Came from', t.source === 'unstop' ? 'Unstop import' : 'The website'], ['Unstop team id', t.unstopTeamId, 'mono']])}</div></div>
  </div></div>`;
}

// ======================================================================
// actions (buttons with data-act)
// ======================================================================

const formError = (form, err) => {
  $$('.ferr', form).forEach((e) => { e.textContent = ''; });
  $$('[aria-invalid]', form).forEach((e) => e.removeAttribute('aria-invalid'));
  const slot = err.field && $(`[data-f="${err.field}"]`, form);
  if (slot) { $('.ferr', slot).textContent = err.message; $('.in', slot)?.setAttribute('aria-invalid', 'true'); $('.in', slot)?.focus(); }
  else $('.form-msg', form).textContent = err.message;
};

// shows a form's error box only when it has text
const watchMsg = (form) => {
  const msg = $('.form-msg', form);
  new MutationObserver(() => { msg.hidden = !msg.textContent; }).observe(msg, { childList: true, characterData: true, subtree: true });
};

const field = (k, label, input, hint) => `<div class="field" data-f="${k}"><label class="lbl" for="e-${k}">${esc(label)}${hint ? ` <small>${esc(hint)}</small>` : ''}</label>${input}<div class="ferr"></div></div>`;
const sel = (k, opts, cur, blank = '') => `<select class="in" id="e-${k}" name="${k}">${blank !== null ? `<option value="">${esc(blank)}</option>` : ''}${opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(cur ?? '') === String(v) ? ' selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
const inp = (k, cur, type = 'text', extra = '') => `<input class="in" id="e-${k}" name="${k}" type="${type}" value="${esc(cur ?? '')}" ${extra}>`;

function editParticipant(p) {
  const E = S.D.event;
  const g = (k, label, input, wide, hint) => (wide ? field(k, label, input, hint).replace('class="field"', 'class="field wide"') : field(k, label, input, hint));
  const body = openDialog(`Edit ${p.fullName}`, `<form id="f-edit" novalidate><div class="form-grid">
    <h3>Contact</h3>
    ${g('fullName', 'Full name', inp('fullName', p.fullName, 'text', 'maxlength="80"'))}
    ${g('email', 'Sign-in email', inp('email', p.email, 'email'), false, 'they sign in with this')}
    ${g('phone', 'Phone number', inp('phone', p.phone, 'tel'))}
    ${g('gender', 'Gender', sel('gender', E.genders, p.gender, null))}
    ${g('dob', 'Date of birth', inp('dob', p.dob, 'date'))}
    <h3>Who they are</h3>
    ${g('participantType', 'Type', sel('participantType', [['student', 'Student'], ['researcher', 'Researcher'], ['professional', 'Professional (not eligible)']], p.participantType, null))}
    ${g('affiliation', 'From', sel('affiliation', [['internal', 'VIT (internal)'], ['external', 'External']], p.affiliation, null))}
    <h3>VIT details</h3>
    ${g('vitCampus', 'Campus', sel('vitCampus', E.campuses, p.vitCampus, 'Not set'))}
    ${g('vitRegNo', 'Registration number', inp('vitRegNo', p.vitRegNo, 'text', 'placeholder="22BEC1234"'))}
    ${g('vitEmail', 'College email', inp('vitEmail', p.vitEmail, 'email'))}
    ${g('residence', 'Hosteler or day scholar', sel('residence', [['hosteler', 'Hosteler'], ['day_scholar', 'Day scholar']], p.residence, 'Not set'))}
    ${g('hostelBlock', 'Hostel block', inp('hostelBlock', p.hostelBlock))}
    ${g('hostelRoom', 'Room number', inp('hostelRoom', p.hostelRoom))}
    <h3>College (for external participants)</h3>
    ${g('orgName', 'College or institution', inp('orgName', p.orgName), true)}
    ${g('orgAddress', 'College address', `<textarea class="in" id="e-orgAddress" name="orgAddress" rows="2">${esc(p.orgAddress || '')}</textarea>`, true)}
    ${g('personalEmail', 'Personal email', inp('personalEmail', p.personalEmail, 'email'))}
    <h3>Education</h3>
    ${g('educationLevel', 'Level', sel('educationLevel', E.educationLevels, p.educationLevel, 'Not set'))}
    ${g('degree', 'Degree', inp('degree', p.degree))}
    ${g('branch', 'Branch or research area', inp('branch', p.branch))}
    ${g('yearOfStudy', 'Year of study', inp('yearOfStudy', p.yearOfStudy, 'number', 'min="1" max="6"'))}
    ${g('graduationYear', 'Graduation year', inp('graduationYear', p.graduationYear, 'number', 'min="1960" max="2040"'))}
    ${g('cgpa', 'CGPA', inp('cgpa', p.cgpa, 'number', 'min="0" max="10" step="0.01"'))}
    <h3>Notes</h3>
    ${g('specialRequirements', 'Special requirements', `<textarea class="in" id="e-specialRequirements" name="specialRequirements" rows="2">${esc(p.specialRequirements || '')}</textarea>`, true)}
  </div><div class="alert bad form-msg" role="alert" style="margin-top:12px" hidden></div>
  <div class="dlg-foot"><button class="btn" type="button" data-cancel>Cancel</button><button class="btn primary" type="submit">Save changes</button></div></form>`, { wide: true });
  const form = $('#f-edit', body);
  watchMsg(form);
  $('[data-cancel]', form).addEventListener('click', closeDialog);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const patch = {};
    $$('[name]', form).forEach((el) => {
      const before = p[el.name] == null ? '' : String(p[el.name]);
      if (el.value.trim() !== before.trim()) patch[el.name] = el.value.trim();
    });
    if (!Object.keys(patch).length) { closeDialog(); toast('Nothing was changed'); return; }
    await busy($('[type=submit]', form), async () => {
      try { await act('updateParticipant', { id: p.id, patch }); closeDialog(); } catch (err) { formError(form, err); }
    });
  });
}

function moveParticipant(p) {
  const teams = S.D.teams.filter((t) => t.id !== p.teamId).sort((a, b) => a.name.localeCompare(b.name));
  const cur = teamOf(p);
  const body = openDialog(cur ? `Change team for ${p.fullName}` : `Put ${p.fullName} in a team`, `<form id="f-move" novalidate>
    ${cur ? `<p class="muted" style="margin-bottom:12px">Now in <b>${esc(cur.name)}</b>.</p>` : ''}
    ${field('teamId', 'Team', `<select class="in" id="e-teamId" name="teamId"><option value="">Choose a team…</option>${cur ? '<option value="none">— No team (take them out of their team) —</option>' : ''}${teams.map((t) => `<option value="${t.id}"${t.memberCount >= S.D.event.teamMax ? ' disabled' : ''}>${esc(t.name)} (${t.memberCount}/${S.D.event.teamMax}${t.memberCount >= S.D.event.teamMax ? ', full' : ''})</option>`).join('')}</select>`)}
    <div class="alert bad form-msg" role="alert" style="margin-top:12px" hidden></div>
    <div class="dlg-foot"><button class="btn" type="button" data-cancel>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`);
  const form = $('#f-move', body);
  watchMsg(form);
  $('[data-cancel]', form).addEventListener('click', closeDialog);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('#e-teamId', form).value;
    if (!v) { formError(form, { field: 'teamId', message: 'Choose a team' }); return; }
    await busy($('[type=submit]', form), async () => {
      try { await act('moveParticipant', { participantId: p.id, teamId: v === 'none' ? null : Number(v) }); closeDialog(); } catch (err) { formError(form, err); }
    });
  });
}

function editTeam(t) {
  const E = S.D.event;
  const body = openDialog(`Edit ${t.name}`, `<form id="f-team" novalidate>
    ${field('name', 'Team name', inp('name', t.name, 'text', 'maxlength="40"'))}
    <div style="margin-top:12px">${field('track', 'Track', sel('track', E.tracks.map((x) => [x.id, x.name]), t.track, 'No track'))}</div>
    <div style="margin-top:12px" id="ps-slot"></div>
    <div class="alert bad form-msg" role="alert" style="margin-top:12px" hidden></div>
    <div class="dlg-foot"><button class="btn" type="button" data-cancel>Cancel</button><button class="btn primary" type="submit">Save changes</button></div></form>`);
  const form = $('#f-team', body);
  watchMsg(form);
  const slot = $('#ps-slot', form);
  const paintPs = () => {
    const track = E.tracks.find((x) => x.id === $('#e-track', form).value);
    if (!track) { slot.innerHTML = ''; return; }
    const cur = track.id === t.track ? t.problemStatement : '';
    slot.innerHTML = track.ownProblem
      ? field('problemStatement', 'Their own problem statement', `<textarea class="in" id="e-problemStatement" name="problemStatement" rows="3" maxlength="300">${esc(cur || '')}</textarea>`)
      : field('problemStatement', 'Problem statement', sel('problemStatement', track.statements.map((s) => [s.id, `${s.id} · ${s.title}`]), cur, 'Choose one…'));
  };
  paintPs();
  $('#e-track', form).addEventListener('change', paintPs);
  $('[data-cancel]', form).addEventListener('click', closeDialog);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = { id: t.id };
    const name = $('#e-name', form).value.trim();
    if (name !== t.name) payload.name = name;
    const track = $('#e-track', form).value;
    const ps = $('#e-problemStatement', form)?.value.trim() ?? '';
    if (track !== (t.track || '') || ps !== (t.problemStatement || '')) { payload.track = track; payload.problemStatement = ps; }
    if (Object.keys(payload).length === 1) { closeDialog(); toast('Nothing was changed'); return; }
    await busy($('[type=submit]', form), async () => {
      try { await act('updateTeam', payload); closeDialog(); } catch (err) { formError(form, err); }
    });
  });
}

function addMember(t) {
  const free = S.D.participants.filter((p) => !p.teamId).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const body = openDialog(`Add a member to ${t.name}`, `<p class="muted" style="margin-bottom:10px">${t.memberCount >= S.D.event.teamMax ? `<b>${esc(t.name)} is full.</b> Remove someone first.` : `Only people who are not in a team are listed (${free.length}).`}</p>
    <input class="in" id="am-q" type="search" placeholder="Search by name, email or phone" aria-label="Search" spellcheck="false">
    <ul class="list" id="am-list" style="margin:10px -18px 0;max-height:50vh;overflow:auto"></ul>`);
  const paint = () => {
    const words = $('#am-q', body).value.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = free.filter((p) => words.every((w) => S.I.pHay.get(p.id).includes(w))).slice(0, 40);
    $('#am-list', body).innerHTML = rows.length
      ? rows.map((p) => `<li><span class="t">${esc(p.fullName)}<small>${esc(p.email)} · ${esc(p.phone)} · ${esc(from(p))}</small></span><button class="btn sm primary" type="button" data-add="${p.id}" ${t.memberCount >= S.D.event.teamMax ? 'disabled' : ''}>Add</button></li>`).join('')
      : '<li><span class="muted">Nobody matches.</span></li>';
  };
  paint();
  $('#am-q', body).addEventListener('input', paint);
  $('#am-q', body).focus();
  $('#am-list', body).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    await busy(b, async () => {
      try { await act('moveParticipant', { participantId: Number(b.dataset.add), teamId: t.id }); closeDialog(); } catch (err) { toast(err.message, true); }
    });
  });
}

function createTeam() {
  const free = S.D.participants.filter((p) => !p.teamId).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const body = openDialog('Create a team', `<form id="f-create" novalidate>
    <p class="muted" style="margin-bottom:12px">Make a team around someone who has registered but has no team. Others can be added afterwards.</p>
    ${field('name', 'Team name', inp('name', '', 'text', 'maxlength="40"'))}
    <div style="margin-top:12px">${field('leaderId', 'Team leader', `<select class="in" id="e-leaderId" name="leaderId"><option value="">Choose a person…</option>${free.map((p) => `<option value="${p.id}">${esc(p.fullName)} · ${esc(p.email)}</option>`).join('')}</select>`, `${free.length} without a team`)}</div>
    <div class="alert bad form-msg" role="alert" style="margin-top:12px" hidden></div>
    <div class="dlg-foot"><button class="btn" type="button" data-cancel>Cancel</button><button class="btn primary" type="submit">Create team</button></div></form>`);
  const form = $('#f-create', body);
  watchMsg(form);
  $('[data-cancel]', form).addEventListener('click', closeDialog);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!$('#e-leaderId', form).value) { formError(form, { field: 'leaderId', message: 'Choose who leads the team' }); return; }
    await busy($('[type=submit]', form), async () => {
      try { await act('createTeam', { name: $('#e-name', form).value.trim(), leaderId: Number($('#e-leaderId', form).value) }); closeDialog(); } catch (err) { formError(form, err); }
    });
  });
}

const ACT = {
  'edit-participant': (b) => editParticipant(S.I.p.get(Number(b.dataset.id))),
  'move-participant': (b) => moveParticipant(S.I.p.get(Number(b.dataset.id))),
  async 'delete-participant'(b) {
    const p = S.I.p.get(Number(b.dataset.id)), t = teamOf(p);
    const ok = await confirmDialog({
      title: `Delete ${p.fullName}?`, danger: true, confirm: 'Delete participant',
      message: `<p>This removes <b>${esc(p.fullName)}</b> (${esc(p.email)}) from the website${t ? ` and from the team <b>${esc(t.name)}</b>` : ''}. It cannot be undone.</p>${p.source === 'unstop' ? '<p style="margin-top:8px">If they are still in the Unstop sheet, importing it again will add them back.</p>' : ''}${t && t.leaderId === p.id && t.memberCount === 1 ? '<p style="margin-top:8px">They are the only member, so their team is deleted too.</p>' : ''}`,
    });
    if (!ok) return;
    try { await act('deleteParticipant', { id: p.id }, { to: '#/participants' }); } catch (err) { toast(err.message, true); }
  },
  'edit-team': (b) => editTeam(S.I.t.get(Number(b.dataset.id))),
  'add-member': (b) => addMember(S.I.t.get(Number(b.dataset.id))),
  'create-team': () => createTeam(),
  setup: (b) => busy(b, async () => { try { await act('setup'); } catch (err) { toast(err.message, true); } }),
  async 'delete-team'(b) {
    const t = S.I.t.get(Number(b.dataset.id));
    const ok = await confirmDialog({ title: `Delete ${t.name}?`, danger: true, confirm: 'Delete team', message: `<p>This deletes the team <b>${esc(t.name)}</b>${t.submissions.length ? `, its ${plural(t.submissions.length, 'idea')}` : ''} and its parts list. Its ${plural(t.memberCount, 'member')} stay registered, with no team. It cannot be undone.</p>` });
    if (!ok) return;
    try { await act('deleteTeam', { id: t.id }, { to: '#/teams' }); } catch (err) { toast(err.message, true); }
  },
  async 'make-leader'(b) {
    try { await act('makeLeader', { teamId: Number(b.dataset.team), participantId: Number(b.dataset.id) }); } catch (err) { toast(err.message, true); }
  },
  async 'remove-member'(b) {
    const p = S.I.p.get(Number(b.dataset.id)), t = teamOf(p);
    const ok = await confirmDialog({ title: `Remove ${p.fullName}?`, confirm: 'Remove from team', message: `<p><b>${esc(p.fullName)}</b> stays registered but will no longer be in <b>${esc(t.name)}</b>.</p>` });
    if (!ok) return;
    try { await act('moveParticipant', { participantId: p.id, teamId: null }); } catch (err) { toast(err.message, true); }
  },
  'copy-emails'(b) { const c = S.checks.find((x) => x.id === b.dataset.check); if (c) copyText(c.emails.join(', '), `Copied ${plural(c.emails.length, 'email')}`); },
  'copy-team-emails'(b) { const ms = S.I.members.get(Number(b.dataset.id)) || []; copyText(ms.map((m) => m.email).join(', '), `Copied ${plural(ms.length, 'email')}`); },
  'welcome-preview': (b) => showPreview(Number(b.dataset.id)),
  'welcome-test': (b) => busy(b, () => sendTest(Number(b.dataset.id))),
  async 'welcome-send'(b) {
    const p = S.I.p.get(Number(b.dataset.id));
    if (p.welcomeEmailedAt) {
      const ok = await confirmDialog({ title: 'Send it again?', confirm: 'Send again',
        message: `<p><b>${esc(p.fullName)}</b> already got the welcome email on ${esc(fmt(p.welcomeEmailedAt))}. Send it a second time?</p>` });
      if (!ok) return;
    }
    await busy(b, async () => {
      try {
        const { result } = await api('/api/admin', { action: 'sendWelcome', ids: [p.id], force: true });
        if (result.sent.length) toast(`Welcome email sent to ${p.email}`);
        else if (result.failed.length) toast(`Not delivered: ${result.failed[0].error}`, true);
        else toast(result.skipped[0]?.reason || 'Nothing was sent', true);
        await S.hooks.reload();
      } catch (err) { toast(err.message, true); }
    });
  },
  'copy-reminder'(b) { copyText(reminder(S.I.p.get(Number(b.dataset.id))).body, 'Message copied'); },
  'export-participants': () => downloadCsv('participants', LISTS.participants.csv(S.D.participants)),
  'export-teams': () => downloadCsv('teams', LISTS.teams.csv(S.D.teams)),
  more() { const st = tstate[route.name]; st.limit += 200; listTable(route.name); },
};

// ======================================================================
// start
// ======================================================================

(async () => {
  try {
    signedIn(await api('/api/auth'));
  } catch (e) {
    if (e.status === 401) { showLogin(); return; }
    show('app');
    const el = $('#error');
    el.hidden = false;
    el.innerHTML = `<b>Could not reach the server.</b> ${esc(e.message)}`;
  }
})();
