// Venue check-in for volunteers: scan a participant's QR code, or search, then check them in.
import { $, $$, api, busy, denied, esc, failed, signIn, signOut, time, toast, who } from './common.js';

const view = $('#view');
const KEEP = 'mk-checkin-token';
let state = null;
let stream = null;
let query = '';
let typing = 0;   // the search waiting to start
let latest = 0;   // only the newest request may draw the result area

// A QR code opens /checkin#t=…; kept across the trip to Google sign-in.
function takeToken() {
  const m = /^#t=([\w-]{10,64})$/.exec(location.hash);
  if (!m) return;
  try { sessionStorage.setItem(KEEP, m[1]); } catch { /* private mode */ }
  history.replaceState(null, '', location.pathname);
  return m[1];
}
let pending = takeToken() || (() => { try { return sessionStorage.getItem(KEEP); } catch { return null; } })();
const forget = () => { pending = null; try { sessionStorage.removeItem(KEEP); } catch { /* nothing kept */ } };

const post = (action, extra) => api('/api/checkin', { action, ...extra });

async function load() {
  try {
    state = await api('/api/checkin');
    who(state.me, signOut);
    paintHome();
    if (pending) { const token = pending; forget(); find(token); }
  } catch (e) {
    if (e.status === 401) return signIn(view, { next: 'checkin', title: 'Check-in', lede: 'Sign in with the account the organisers added as a volunteer.', done: load });
    if (e.status === 403) return denied(view, e.message);
    failed(view, e.message, load);
  }
}

const totalsHtml = () => `<div class="stats" id="totals"><span><b>${state.totals.arrived} / ${state.totals.expected}</b>external participants arrived</span></div>`;
function setTotals(t) { if (!t) return; state.totals = t; const el = $('#totals'); if (el) el.outerHTML = totalsHtml(); }

function paintHome() {
  view.innerHTML = `${totalsHtml()}
    ${state.announced ? '' : '<div class="note warn" style="margin-top:14px"><span>Results are not announced yet, so nobody can be checked in.</span></div>'}
    <div class="stack" style="margin-top:18px">
      <button class="btn big" type="button" id="b-scan">Scan QR code</button>
      <div id="camera" hidden><video playsinline muted></video><p><button class="btn btn-o btn-sm" type="button" id="b-stop">Stop camera</button></p></div>
      <form id="f-search" role="search"><label class="lbl" for="q">Or search: name, registration number or team ID</label>
        <div class="row"><input class="in grow" id="q" type="search" autocomplete="off" maxlength="60" value="${esc(query)}"><button class="btn btn-o" type="submit">Search</button></div></form>
    </div>
    <div id="result" style="margin-top:20px"></div>`;
  $('#b-scan').addEventListener('click', scan);
  $('#b-stop').addEventListener('click', stop);
  $('#f-search').addEventListener('submit', (e) => { e.preventDefault(); search(); });
  $('#q').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(search, 350); });
}

async function search() {
  clearTimeout(typing);
  query = $('#q').value.trim();
  const out = $('#result');
  const mine = ++latest;
  if (query.length < 2) { out.innerHTML = ''; return; }
  try {
    const { people } = await post('search', { q: query });
    if (mine !== latest) return; // something newer has been asked for
    const pill = { already: '<span class="pill ok">Checked in</span>', ready: '<span class="pill amber">Not here yet</span>', not_shortlisted: '<span class="pill bad">Not shortlisted</span>', internal: '<span class="pill">VIT, no check-in</span>' };
    out.innerHTML = people.length ? `<ul class="list">${people.map((p) => `<li><button class="item" type="button" data-id="${p.id}"><span>${esc(p.name)}<small>${esc([p.teamNo && `Team ${p.teamNo}`, p.teamName, p.regNo].filter(Boolean).join(' · '))}</small></span>${pill[p.result]}</button></li>`).join('')}</ul>`
      : '<p class="muted">Nobody matches that.</p>';
    $$('[data-id]', out).forEach((b) => b.addEventListener('click', () => show('person', { id: Number(b.dataset.id) })));
  } catch (e) { toast(e.message, true); }
}

async function show(action, extra) {
  clearTimeout(typing);
  const mine = ++latest;
  try {
    const r = await post(action, extra);
    setTotals(r.totals);
    if (mine === latest) paintPerson(r.person, r.fresh);
  } catch (e) {
    if (e.status === 401) return load();
    toast(e.message, true);
    const out = $('#result');
    if (out) out.innerHTML = `<div class="verdict no"><div class="state">${esc(e.message)}</div></div>`;
  }
}
const find = (token) => show('find', { token });

function paintPerson(p, fresh) {
  const arrived = p.team.filter((m) => m.checkedIn).length;
  const kind = fresh ? 'done' : p.result === 'already' ? 'already' : p.result === 'ready' ? 'ready' : p.result === 'internal' ? '' : 'no';
  const headline = fresh ? '✓ Checked in' : p.result === 'already' ? `Already checked in at ${time(p.at)}` : p.result === 'ready' ? 'Ready to check in' : p.result === 'internal' ? 'VIT student: no check-in needed' : p.announced ? 'Not shortlisted' : 'Results not announced';
  $('#result').innerHTML = `<div class="verdict ${kind}" role="status">
      <div class="state">${esc(headline)}</div>
      <div class="name">${esc(p.name)}</div>
      <div>${p.teamName ? `${p.teamNo ? `Team <b>${p.teamNo}</b> · ` : ''}${esc(p.teamName)}` : 'Not in a team'}</div>
      ${p.payment === 'unpaid' && p.result !== 'not_shortlisted' && p.result !== 'internal' ? '<div class="note warn"><span><b>Fee not marked as paid.</b> Send them to the payment desk.</span></div>' : ''}
      ${p.result === 'ready' ? '<button class="btn big yes" type="button" id="b-in">Check in</button>' : ''}
      ${p.result === 'already' ? '<button class="btn btn-o btn-sm" type="button" id="b-undo">Undo check-in</button>' : ''}
    </div>
    ${p.team.length > 1 ? `<h2>${arrived} of ${p.team.length} external members arrived</h2><ul class="list">${p.team.map((m) => `<li><button class="item" type="button" data-id="${m.id}"><span>${esc(m.name)}</span><span class="pill ${m.checkedIn ? 'ok' : ''}">${m.checkedIn ? 'Arrived' : 'Not yet'}</span></button></li>`).join('')}</ul>` : ''}`;
  $('#b-in')?.addEventListener('click', (e) => busy(e.currentTarget, () => show('checkin', { id: p.id })));
  $('#b-undo')?.addEventListener('click', (e) => busy(e.currentTarget, () => show('undo', { id: p.id })));
  $$('#result [data-id]').forEach((b) => b.addEventListener('click', () => show('person', { id: Number(b.dataset.id) })));
  $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function stop() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  const box = $('#camera');
  if (box) box.hidden = true;
}

// Reads the QR code from the camera. A phone's own camera app works too: the code is a link to this page.
async function scan() {
  if (stream) return;
  if (!window.jsQR || !navigator.mediaDevices?.getUserMedia) return toast('This browser cannot scan here. Use the phone camera app on the QR code, or search.', true);
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    return toast('The camera could not be opened. Allow camera access, or use the phone camera app.', true);
  }
  const box = $('#camera'), video = $('video', box), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  box.hidden = false;
  $('#result').innerHTML = '';
  video.srcObject = stream;
  await video.play().catch(() => {});
  const look = () => {
    if (!stream) return;
    if (video.videoWidth) {
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = video.videoWidth * scale; canvas.height = video.videoHeight * scale;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = window.jsQR(img.data, img.width, img.height);
      const token = code && /[#]t=([\w-]{10,64})$/.exec(code.data)?.[1];
      if (token) { stop(); navigator.vibrate?.(80); find(token); return; }
    }
    setTimeout(look, 150);
  };
  look();
}

window.addEventListener('hashchange', () => { const t = takeToken(); if (t && state) { forget(); find(t); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
load();
