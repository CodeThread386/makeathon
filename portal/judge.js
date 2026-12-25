// Judging on a phone: code → team ID → confirm the name → one category at a time → review → submit.
// Marks are kept on the phone as they are typed, so a weak connection never loses them.
import { $, $$, api, busy, esc, failed, toast, who } from './common.js';

const view = $('#view');
let data = null;      // { judge, phases, mine }
let phase = null;
let team = null;      // { id, no, name }
let marks = {};
let saveTimer = 0;

const post = (action, extra) => api('/api/judge', { action, ...extra });
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ } },
  drop(k) { try { localStorage.removeItem(k); } catch { /* storage off */ } },
};
const key = () => `mk-marks:${data.judge}:${phase.id}:${team.id}`;
const total = () => Math.round(phase.categories.reduce((s, c) => s + (Number(marks[c.id]) || 0), 0) * 100) / 100;
const outOf = () => phase.categories.reduce((s, c) => s + c.max, 0);

async function start() {
  const linked = /^#k=([A-Za-z0-9]{6})$/.exec(location.hash)?.[1];
  if (linked) history.replaceState(null, '', location.pathname);
  try {
    data = linked ? await post('login', { code: linked }) : await api('/api/judge');
    home();
  } catch (e) {
    if (e.status === 401) return login();
    if (e.field === 'code') return login(e.message);
    failed(view, e.message, start);
  }
}

function login(message = '') {
  who('');
  view.innerHTML = `<h1>Judge sign-in</h1><form id="f" class="stack" novalidate>
    <label class="lbl" for="code">Your 6-character judge code</label>
    <input class="in num" id="code" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false">
    <p class="err" role="alert">${esc(message)}</p>
    <button class="btn" type="submit">Start judging</button></form>`;
  $('#f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try { data = await post('login', { code: $('#code').value }); home(); }
      catch (x) { $('.err').textContent = x.message; }
    });
  });
}

async function refresh() {
  try { data = await api('/api/judge'); } catch (e) { if (e.status === 401) return login(e.message); }
  home();
}

function signedInBar() {
  who(data.judge, async () => {
    try { await post('logout'); } catch { /* gone anyway */ }
    login();
  });
}

function home() {
  team = null;
  signedInBar();
  if (!data.phases.length) {
    view.innerHTML = `<h1>Hello, ${esc(data.judge)}</h1><p>Judging is not open right now.</p><p style="margin-top:20px"><button class="btn big" type="button" id="b">Check again</button></p>`;
    $('#b').addEventListener('click', refresh);
    return;
  }
  phase = data.phases.find((p) => p.id === phase?.id) || (data.phases.length === 1 ? data.phases[0] : null);
  if (!phase) {
    view.innerHTML = `<h1>Choose the round</h1><div class="stack">${data.phases.map((p) => `<button class="btn big" type="button" data-p="${p.id}">${esc(p.name)}</button>`).join('')}</div>`;
    $$('[data-p]').forEach((b) => b.addEventListener('click', () => { phase = data.phases.find((p) => p.id === Number(b.dataset.p)); home(); }));
    return;
  }
  const mine = data.mine.filter((m) => m.phaseId === phase.id).sort((a, b) => a.teamNo - b.teamNo);
  view.innerHTML = `<p class="eyebrow">${esc(phase.name)}</p>
    <form id="f" class="stack" novalidate><label class="lbl" for="no">Team ID</label>
      <input class="in num" id="no" inputmode="numeric" pattern="[0-9]*" maxlength="3" autocomplete="off" placeholder="000">
      <p class="err" role="alert"></p><button class="btn" type="submit">Next</button></form>
    ${data.phases.length > 1 ? '<p style="margin-top:14px"><button class="ul" type="button" id="b-round">Change round</button></p>' : ''}
    ${mine.length ? `<h2>Teams you have marked</h2><ul class="list">${mine.map((m) => `<li><button class="item" type="button" data-no="${m.teamNo}"><span>${m.teamNo} · ${esc(m.team)}</span><span class="pill ${m.submitted ? 'ok' : 'amber'}">${m.submitted ? `${m.total} marks` : 'Not submitted'}</span></button></li>`).join('')}</ul>` : ''}`;
  $('#no').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3); $('.err').textContent = ''; });
  $('#f').addEventListener('submit', (e) => { e.preventDefault(); busy($('#f .btn'), () => pick($('#no').value)); });
  $$('[data-no]').forEach((b) => b.addEventListener('click', () => pick(b.dataset.no)));
  $('#b-round')?.addEventListener('click', () => { phase = null; data.phases.length > 1 && chooseRound(); });
}
function chooseRound() {
  view.innerHTML = `<h1>Choose the round</h1><div class="stack">${data.phases.map((p) => `<button class="btn big" type="button" data-p="${p.id}">${esc(p.name)}</button>`).join('')}</div>`;
  $$('[data-p]').forEach((b) => b.addEventListener('click', () => { phase = data.phases.find((p) => p.id === Number(b.dataset.p)); home(); }));
}

async function pick(no) {
  if (!/^\d{3}$/.test(no)) { $('.err').textContent = 'The team ID is 3 digits'; return; }
  let r;
  try { r = await post('team', { phaseId: phase.id, teamNo: no }); }
  catch (e) {
    if (e.status === 401) return login(e.message);
    const err = $('.err'); if (err) err.textContent = e.message;
    return toast(e.message, true);
  }
  team = r.team;
  const local = store.get(key()); // typed on this phone but never sent
  marks = local || r.marks || {};
  view.innerHTML = `<p class="eyebrow">Team ${team.no}</p><div class="title">${esc(team.name)}</div>
    <p style="margin:18px 0">${r.submitted ? 'You have already marked this team. You can change your marks.' : 'Is this the team in front of you?'}</p>
    <div class="stack"><button class="btn" type="button" id="yes">${r.submitted ? 'Change marks' : 'Yes, mark them'}</button><button class="btn btn-o" type="button" id="no">No, go back</button></div>`;
  $('#yes').addEventListener('click', () => (r.submitted && !local ? review() : category(0)));
  $('#no').addEventListener('click', home);
  scrollTo(0, 0);
}

// kept on the phone at once, sent to the server a moment later
function keep() {
  store.set(key(), marks);
  clearTimeout(saveTimer);
  const body = { phaseId: phase.id, teamId: team.id, marks: { ...marks } };
  saveTimer = setTimeout(() => post('save', body).catch(() => {}), 700);
}

const valid = (v, max) => v !== '' && /^\d+(\.5|\.0)?$/.test(v) && Number(v) <= max;

function category(i) {
  const c = phase.categories[i];
  const last = i === phase.categories.length - 1;
  view.innerHTML = `<p class="eyebrow">${team.no} · ${esc(team.name)} · ${i + 1} of ${phase.categories.length}</p>
    <form id="f" class="stack" novalidate><label class="title" for="mark">${esc(c.name)}</label>
      <p>Out of <b>${c.max}</b></p>
      <input class="in num" id="mark" inputmode="decimal" autocomplete="off" maxlength="6" value="${esc(marks[c.id] ?? '')}">
      <p class="err" role="alert"></p>
      <div class="two"><button class="btn btn-o" type="button" id="back">Back</button><button class="btn" type="submit">${last ? 'Review' : 'Next'}</button></div></form>`;
  const input = $('#mark'), err = $('.err');
  input.focus();
  input.addEventListener('input', () => {
    input.value = input.value.replace(',', '.').replace(/[^\d.]/g, '');
    const v = input.value;
    err.textContent = v !== '' && Number(v) > c.max ? `The most here is ${c.max}` : '';
    if (valid(v, c.max)) marks[c.id] = Number(v); else delete marks[c.id];
    keep();
  });
  $('#f').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!valid(input.value, c.max)) { err.textContent = Number(input.value) > c.max ? `The most here is ${c.max}` : `Enter a mark from 0 to ${c.max}`; return input.focus(); }
    if (last) review(); else category(i + 1);
  });
  $('#back').addEventListener('click', () => (i ? category(i - 1) : home()));
}

function review() {
  const missing = phase.categories.findIndex((c) => marks[c.id] === undefined);
  if (missing >= 0) return category(missing);
  view.innerHTML = `<p class="eyebrow">Check before you submit</p><div class="title">${team.no} · ${esc(team.name)}</div>
    <div style="margin:14px 0">${phase.categories.map((c, i) => `<button class="item sum" type="button" data-i="${i}"><span>${esc(c.name)}</span><b>${esc(marks[c.id])} / ${c.max}</b></button>`).join('')}
      <div class="sum"><span><b>Total</b></span><b>${total()} / ${outOf()}</b></div></div>
    <p class="muted" style="margin-bottom:12px">Tap a line to change it.</p>
    <p class="err" role="alert"></p>
    <div class="stack"><button class="btn" type="button" id="send">Submit marks</button>
      <button class="btn btn-o" type="button" id="about">Read more about this project</button></div>
    <div id="more"></div>`;
  $$('[data-i]').forEach((b) => b.addEventListener('click', () => category(Number(b.dataset.i))));
  $('#send').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    clearTimeout(saveTimer);
    try {
      await post('submit', { phaseId: phase.id, teamId: team.id, marks });
    } catch (x) {
      if (x.status === 401) return login(`${x.message}. Your marks are kept on this phone.`);
      $('.err').textContent = x.status === 0 ? 'No connection. Your marks are kept on this phone. Press Submit again in a moment.' : x.message;
      return;
    }
    store.drop(key());
    submitted();
  }));
  $('#about').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const a = await post('about', { teamId: team.id });
      $('#more').innerHTML = `${a.ideas.map((i) => `<h2>${esc(i.title)}</h2><p class="doc-text">${esc(i.abstract)}</p>`).join('')}
        ${a.components.length ? `<h2>Components</h2><ul class="parts">${a.components.map((c) => `<li>${esc(c.name)} × ${c.qty}</li>`).join('')}</ul>` : ''}`;
    } catch (x) { toast(x.message, true); }
  }));
  scrollTo(0, 0);
}

function submitted() {
  view.innerHTML = `<div class="done-mark">✓</div><h1 style="text-align:center">Marks submitted</h1>
    <p style="text-align:center;margin-bottom:22px">${team.no} · ${esc(team.name)}: <b>${total()} / ${outOf()}</b></p>
    <button class="btn big" type="button" id="next">Judge next team</button>`;
  $('#next').addEventListener('click', refresh);
}

start();
