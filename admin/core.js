// Shared pieces of the admin console: helpers, the loaded data and what is derived from it,
// the API, dialogs, toasts and CSV export.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const TYPE = { student: 'Student', researcher: 'Researcher', professional: 'Professional' };
export const RES = { hosteler: 'Hosteler', day_scholar: 'Day scholar' };
export const FIELD = {
  fullName: 'Full name', phone: 'Phone number', gender: 'Gender', dob: 'Date of birth', vitCampus: 'VIT campus',
  vitEmail: 'College email', vitRegNo: 'Registration number', residence: 'Hosteler or day scholar',
  hostelBlock: 'Hostel block', hostelRoom: 'Room number', orgName: 'College name', orgAddress: 'College address',
  personalEmail: 'Personal email', degree: 'Degree', branch: 'Branch', educationLevel: 'Education level',
  yearOfStudy: 'Year of study', graduationYear: 'Graduation year', cgpa: 'CGPA',
};

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const digits = (s) => String(s ?? '').replace(/\D/g, '');
export const fmt = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
export const fmtDay = (iso) => {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return plural(Math.floor(s / 3600), 'hour') + ' ago';
  return plural(Math.floor(s / 86400), 'day') + ' ago';
};
export const age = (dob) => (dob ? Math.floor((Date.now() - new Date(`${dob}T00:00:00`)) / 31557600000) : '');
export const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
export const ext = (u, label) => {
  const s = safeUrl(u);
  return s ? `<a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(label || s)}</a>` : '';
};
export const tag = (text, kind = '') => `<span class="tag ${kind}">${esc(text)}</span>`;
export const waLink = (phone) => {
  let d = digits(phone);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? `https://wa.me/${d}` : null;
};

// ---------- the loaded data ----------

export const S = {
  D: null,          // what /api/admin returned
  I: null,          // lookups built from it
  admin: '',
  hooks: { reload: async () => {}, render: () => {} },
};

const hay = (...parts) => parts.filter(Boolean).join(' ').toLowerCase();

export function index(D) {
  const I = {};
  I.p = new Map(D.participants.map((p) => [p.id, p]));
  I.t = new Map(D.teams.map((t) => [t.id, t]));
  I.track = new Map(D.event.tracks.map((t) => [t.id, t.name]));
  I.uByPid = new Map();
  D.unstop.forEach((u) => { if (u.participantId) I.uByPid.set(u.participantId, u); });
  I.members = new Map();
  D.participants.forEach((p) => {
    if (!p.teamId) return;
    if (!I.members.has(p.teamId)) I.members.set(p.teamId, []);
    I.members.get(p.teamId).push(p);
  });
  for (const [tid, list] of I.members) {
    const lead = I.t.get(tid)?.leaderId;
    list.sort((a, b) => (b.id === lead) - (a.id === lead) || a.fullName.localeCompare(b.fullName));
  }
  I.emails = new Set();
  D.participants.forEach((p) => [p.email, p.vitEmail, p.personalEmail].forEach((e) => { if (e) I.emails.add(e.toLowerCase()); }));
  I.pHay = new Map(D.participants.map((p) => [p.id, hay(p.fullName, p.email, p.phone, p.orgName, p.vitRegNo, p.vitEmail, p.personalEmail, p.vitCampus, I.t.get(p.teamId)?.name)]));
  I.tHay = new Map(D.teams.map((t) => [t.id, hay(t.name, t.inviteCode, t.unstopTeamId, I.p.get(t.leaderId)?.fullName, I.track.get(t.track), ...(I.members.get(t.id) || []).map((m) => `${m.fullName} ${m.email}`))]));
  return I;
}

export const teamOf = (p) => (p.teamId ? S.I.t.get(p.teamId) : null);
export const from = (p) => (p.affiliation === 'internal' ? `VIT ${p.vitCampus || ''}`.trim() : 'External');
export const leaderOf = (t) => S.I.p.get(t.leaderId);
// Every idea with its team, and the track and problem it answers (the team's own unless the idea names another).
export const ideasOf = (t) => t.submissions.map((s) => ({ ...s, team: t, track: s.track || t.track, problemStatement: s.track ? s.problemStatement : t.problemStatement }));
// for a team or an idea
export function problemLabel(t) {
  if (!t.problemStatement) return '';
  const track = S.D.event.tracks.find((x) => x.id === t.track);
  const s = track && track.statements.find((x) => x.id === t.problemStatement);
  return s ? `${s.id} · ${s.title}` : t.problemStatement;
}
export const needsLabels = (p) => (p.needsDetails || []).map((k) => FIELD[k] || k);

// Everything that deserves an admin's attention, worst first. Each item links to the thing to fix.
export function computeChecks() {
  const { D, I } = S;
  const min = D.event.teamMin, max = D.event.teamMax;
  const pItem = (p, sub) => ({ href: `#/participants/${p.id}`, title: p.fullName, sub: sub ?? p.email });
  const tItem = (t, sub) => ({ href: `#/teams/${t.id}`, title: t.name, sub });
  const emailsOf = (list) => list.map((p) => p.email);
  const checks = [];
  const add = (c) => { if (c.items.length || c.always) checks.push(c); };

  if (!D.setupDone) {
    add({ id: 'setup', level: 'bad', title: 'One-time database setup is pending', help: 'The Unstop import needs a few new database tables. Press "Run setup" on the Import page; it takes a second and is safe to repeat.', items: [{ href: '#/import', title: 'Open the Import page', sub: '' }] });
  }
  const pros = D.participants.filter((p) => p.participantType === 'professional');
  add({ id: 'professionals', level: 'bad', title: 'Working professionals registered (not eligible)', help: 'Only students and research scholars can take part. These people registered before that rule.', items: pros.map((p) => pItem(p, p.orgName)), list: '#/participants?type=professional' });
  const over = D.teams.filter((t) => t.memberCount > max);
  add({ id: 'overfull', level: 'bad', title: `Teams with more than ${max} members`, help: 'The limit is enforced when people join, so this should not happen. Move someone out.', items: over.map((t) => tItem(t, `${t.memberCount} members`)) });
  const byPhone = new Map();
  D.participants.forEach((p) => { const k = digits(p.phone).slice(-10); if (k.length === 10) { if (!byPhone.has(k)) byPhone.set(k, []); byPhone.get(k).push(p); } });
  const phoneDup = [...byPhone.values()].filter((g) => g.length > 1);
  add({ id: 'dup-phone', level: 'bad', title: 'The same phone number on more than one person', help: 'Often one person who registered twice with two emails. Check each pair and delete the extra record.', items: phoneDup.flat().map((p) => pItem(p, `${p.phone} · ${p.email}`)) });

  const short = D.teams.filter((t) => t.memberCount < min);
  add({ id: 'teams-short', level: 'warn', title: `Teams with fewer than ${min} members`, help: `A team needs at least ${min} people. Ask the team to add members, or move people who have no team into them.`, items: short.map((t) => tItem(t, `${t.memberCount} of ${min} · code ${t.inviteCode}`)), list: '#/teams?size=short' });
  const loose = D.participants.filter((p) => !p.teamId);
  add({ id: 'no-team', level: 'warn', title: 'Participants who are not in a team', help: 'They registered but have no team. Remind them to create or join one, or put them in a team here.', items: loose.map((p) => pItem(p)), list: '#/participants?team=none', emails: emailsOf(loose) });
  const gaps = D.participants.filter((p) => p.needsDetails.length);
  add({ id: 'needs-details', level: 'warn', title: 'Profiles that still need details', help: 'People added from Unstop have no date of birth, CGPA and a few other fields until they sign in and finish their profile.', items: gaps.map((p) => pItem(p, needsLabels(p).join(', '))), list: '#/participants?profile=incomplete', emails: emailsOf(gaps) });

  const mailUp = D.mail && D.mail.configured && D.mail.setupDone;
  const failedMail = D.participants.filter((p) => p.welcomeError && !p.welcomeEmailedAt);
  add({ id: 'welcome-failed', level: 'bad', title: 'Welcome email could not be delivered', help: 'The mail server refused these addresses (often a typo in the email on Unstop). Open the person to see why, fix the address, and send it again.', items: failedMail.map((p) => pItem(p, p.welcomeError)) });
  const unsent = D.participants.filter((p) => p.source === 'unstop' && !p.welcomeEmailedAt && !p.welcomeError && p.needsDetails.length);
  add({ id: 'welcome-unsent', level: mailUp ? 'warn' : 'info', title: 'People from Unstop who have not had the welcome email', help: mailUp ? 'Open the Import page and press "Send it to these" in the Welcome email box, or send it from a person\'s page.' : 'Email is not set up on the server yet. Once it is (see the Welcome email box on the Import page) you can send these in one click.', items: unsent.map((p) => pItem(p)), list: '#/participants?src=unstop' });
  const noTrack = D.teams.filter((t) => !t.track);
  add({ id: 'no-track', level: 'info', title: 'Teams that have not chosen a track', help: 'The team leader picks a track and problem statement on the registration page.', items: noTrack.map((t) => tItem(t, `${t.memberCount} members`)), list: '#/teams?track=__none' });
  const noParts = D.teams.filter((t) => !(t.components || []).length);
  add({ id: 'no-parts', level: 'info', title: 'Teams without a components list', help: 'Needed so the lab knows what to stock for each team.', items: noParts.map((t) => tItem(t)) });
  const noSub = D.teams.filter((t) => !t.submissions.length);
  add({ id: 'no-submission', level: 'info', title: 'Teams that have not submitted a solution', help: '', items: noSub.map((t) => tItem(t)), list: '#/teams?sub=no' });
  const incomplete = D.participants.filter((p) => /incomplete/i.test(I.uByPid.get(p.id)?.regStatus || ''));
  add({ id: 'unstop-incomplete', level: 'info', title: 'Unstop marks their registration Incomplete', help: 'From the last sheet you imported. Import a newer sheet to refresh this.', items: incomplete.map((p) => pItem(p, I.uByPid.get(p.id)?.teamName || '')) });
  const byName = new Map();
  D.participants.forEach((p) => { const k = p.fullName.toLowerCase().replace(/\s+/g, ' ').trim(); if (k.includes(' ')) { if (!byName.has(k)) byName.set(k, []); byName.get(k).push(p); } });
  const nameDup = [...byName.values()].filter((g) => g.length > 1);
  add({ id: 'dup-name', level: 'info', title: 'The same name on more than one person', help: 'Usually two different people, sometimes one person with two emails.', items: nameDup.flat().map((p) => pItem(p, `${p.email} · ${p.orgName || ''}`)) });
  const waiting = D.subscribers.filter((s) => !I.emails.has(s.email.toLowerCase()));
  add({ id: 'notify-unregistered', level: 'info', title: 'On the notify list but not registered', help: 'They asked to be told when registration opened. A reminder may bring them in.', items: waiting.map((s) => ({ href: '#/notify', title: s.email, sub: fmt(s.createdAt) })), list: '#/notify', emails: waiting.map((s) => s.email) });
  const rank = { bad: 0, warn: 1, info: 2 };
  return checks.sort((a, b) => rank[a.level] - rank[b.level]);
}

// ---------- the API ----------

export async function api(path, body) {
  const init = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' }
    : { credentials: 'same-origin' };
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw Object.assign(new Error('No connection. Check your internet and try again.'), { status: 0 });
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error((data && data.error) || `Request failed (${res.status})`), { status: res.status, field: data && data.field });
  return data;
}

// Runs one admin action, shows the outcome, and reloads the data.
export async function act(action, payload = {}, { quiet = false, to = '' } = {}) {
  const data = await api('/api/admin', { action, ...payload });
  if (!quiet && data && data.message) toast(data.message);
  if (to) location.hash = to; // leave a page whose subject was just deleted before it redraws
  await S.hooks.reload();
  return data;
}

// ---------- toast, dialog, busy buttons ----------

let toastTimer = 0;
export function toast(message, bad = false) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.toggle('bad', bad);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), bad ? 6000 : 3200);
}

export async function busy(btn, fn) {
  if (!btn || btn.getAttribute('aria-busy') === 'true') return undefined;
  const html = btn.innerHTML;
  btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = '<span class="spin"></span> Working…';
  try { return await fn(); } finally { btn.removeAttribute('aria-busy'); btn.innerHTML = html; }
}

export function openDialog(title, bodyHtml, { wide = false } = {}) {
  const dlg = $('#dlg');
  $('#dlg-title').textContent = title;
  $('#dlg-body').innerHTML = bodyHtml;
  dlg.classList.toggle('wide', wide);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  return $('#dlg-body');
}
export const closeDialog = () => { const dlg = $('#dlg'); if (dlg.open) dlg.close(); };
export const dialogOpen = () => $('#dlg').open;

// "Are you sure?": resolves true only when the confirm button is pressed.
export function confirmDialog({ title, message, confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const body = openDialog(title, `<div class="prose">${message}</div><div class="dlg-foot"><button class="btn" type="button" data-no>Cancel</button><button class="btn ${danger ? 'danger fill' : 'primary'}" type="button" data-yes>${esc(confirm)}</button></div>`);
    let done = false;
    const finish = (v) => { if (done) return; done = true; $('#dlg').removeEventListener('close', onClose); closeDialog(); resolve(v); };
    const onClose = () => finish(false);
    $('#dlg').addEventListener('close', onClose);
    $('[data-yes]', body).addEventListener('click', () => finish(true));
    $('[data-no]', body).addEventListener('click', () => finish(false));
    $('[data-no]', body).focus();
  });
}

// ---------- CSV ----------

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheets from running cell text as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function downloadCsv(name, table) {
  const text = `\uFEFF${table.map((r) => r.map(csvCell).join(',')).join('\r\n')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = `makeathon-${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast(`Downloaded ${plural(Math.max(0, table.length - 1), 'row')}`);
}

export async function copyText(text, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(what); } catch { toast('Could not copy. Select the text and copy it by hand.', true); }
    ta.remove();
  }
}

// ---------- small page pieces ----------

export function pageHead({ crumbs = [], title, desc = '', tags = '', actions = '' }) {
  const trail = [['Home', '#/'], ...crumbs].map(([label, href]) => (href ? `<a href="${esc(href)}">${esc(label)}</a>` : `<b>${esc(label)}</b>`)).join('<span>›</span>');
  return `<div class="crumbs">${trail}</div>
    <div class="page-head"><div><h1>${esc(title)}</h1>${desc ? `<p class="desc">${desc}</p>` : ''}${tags ? `<div class="tags">${tags}</div>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
}
export const kv = (pairs) => `<dl class="kv">${pairs
  .filter((p) => p[1] !== null && p[1] !== undefined && p[1] !== '')
  .map((p) => `<dt>${esc(p[0])}</dt><dd${p[2] ? ` class="${esc(p[2])}"` : ''}>${p[3] ? p[1] : esc(p[1])}</dd>`).join('')}</dl>`;
