// The big screen's control panel: choose what to show, look at it first, then put it live.
import { $, $$, api, esc, toast } from './core.js';
import { options, panel } from './panel.js';
import { paint as paintScreen, clockText } from '../portal/screen-view.js';

const post = (action, extra) => api('/api/screen', { action, ...extra });
const NAMES = { idle: 'Idle logo', message: 'Announcement', phases: 'Current and next phase', countdown: 'Countdown', schedule: 'Event schedule', leaderboard: 'Leaderboard', reveal: 'Winner reveal', teams: 'Shortlisted / finalists', tracks: 'Tracks', call: 'Team call', stats: 'Live stats', info: 'Wi-Fi, QR, sponsors, break' };
const draft = { type: 'message', title: '', text: '', teamNo: '', place: '', which: 'shortlisted', scope: 'overall', top: 10, hidden: false, kind: 'wifi' };
let shown = null;     // the last preview
let ticking = 0;

if (!document.querySelector('link[href="/css/screen.css"]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/css/screen.css">');

export const renderScreen = panel({
  hash: '#/screen', title: 'Big screen',
  desc: 'Open <a href="/screen" target="_blank">/screen</a> on the projector and press "Go full screen". Changes reach it in about a second.',
  load: () => post('state'),
  paint,
});

const describe = (c) => `${NAMES[c.type] || c.type}${c.title ? `: ${c.title}` : c.type === 'call' ? `: ${c.teamNo} → ${c.place}` : c.type === 'info' ? `: ${c.kind}` : ''}`;
const field = (id, label, value, attrs = '') => `<label class="lbl" for="${id}" style="margin-top:8px">${label}</label><input class="in" id="${id}" value="${esc(value)}" ${attrs}>`;

function fields(d) {
  const scopes = options([['overall', 'Overall'], ...d.phases.map((p) => [p.id, p.name])], draft.scope);
  const title = field('s-title', 'Heading', draft.title, 'maxlength="90"');
  const text = `<label class="lbl" for="s-text" style="margin-top:8px">Text</label><textarea class="in" id="s-text" rows="3" maxlength="600">${esc(draft.text)}</textarea>`;
  if (draft.type === 'message') return title + text;
  if (draft.type === 'call') return field('s-teamNo', 'Team ID (or name)', draft.teamNo, 'maxlength="60"') + field('s-place', 'Report to', draft.place, 'maxlength="90" placeholder="the help desk"');
  if (draft.type === 'teams') return `<label class="lbl" for="s-which" style="margin-top:8px">Which list</label><select class="in" id="s-which">${options([['shortlisted', 'Shortlisted teams'], ['finalists', 'Finalists (teams picked for the latest limited round)']], draft.which)}</select>`;
  if (draft.type === 'leaderboard') return `<label class="lbl" for="s-scope" style="margin-top:8px">Scores</label><select class="in" id="s-scope">${scopes}</select>${field('s-top', 'How many teams', draft.top, 'type="number" min="1" max="50"')}<label class="checkline" style="margin-top:8px"><input type="checkbox" id="s-hidden" ${draft.hidden ? 'checked' : ''}> Hide the scores (suspense)</label>`;
  if (draft.type === 'reveal') return `<label class="lbl" for="s-scope" style="margin-top:8px">Scores</label><select class="in" id="s-scope">${scopes}</select>${field('s-top', 'How many winners', draft.top, 'type="number" min="1" max="10"')}<p class="muted">The preview shows the whole list. Live, it starts hidden and you reveal one place at a time.</p>`;
  if (draft.type === 'info') return `<label class="lbl" for="s-kind" style="margin-top:8px">What</label><select class="in" id="s-kind">${options([['wifi', 'Wi-Fi details'], ['qr', 'QR code'], ['sponsors', 'Sponsor logos'], ['break', 'Meal or break notice']], draft.kind)}</select>${title}${draft.kind === 'break' || draft.kind === 'qr' ? text : ''}`;
  return '';
}

function content() {
  const c = { ...draft };
  if (c.type === 'reveal') c.top = Math.min(10, Number(c.top) || 3);
  return c;
}

function paint(root, d, ui) {
  const s = d.state, info = d.info;
  const running = Boolean(s.countdown.endsAt);
  const send = (button, action, payload) => ui.run(button, '/api/screen', action, payload);
  root.innerHTML = `
    <div class="grid g2">
      <div>
        <div class="card"><h2>Show something</h2><div class="pad">
          <label class="lbl" for="s-type">Screen</label><select class="in" id="s-type">${options(Object.entries(NAMES), draft.type)}</select>
          <div id="s-fields">${fields(d)}</div>
          <div class="row" style="margin-top:12px"><button class="btn" type="button" id="s-preview">Preview</button><button class="btn primary" type="button" id="s-live">Put live</button></div>
          <div class="row" style="margin-top:8px"><input class="in" id="s-savename" placeholder="Name it to reuse with one click" maxlength="40" style="flex:1;width:auto"><button class="btn" type="button" id="s-save">Save</button></div>
        </div>
        <ul class="list">${info.saved.map((m, i) => `<li><span class="t"><b>${esc(m.name)}</b><small>${esc(describe(m.content))}</small></span><span class="row"><button class="btn sm primary" type="button" data-show="${i}">Show</button><button class="btn sm" type="button" data-load="${i}">Edit</button><button class="btn sm" type="button" data-drop="${i}">×</button></span></li>`).join('')}</ul></div>
        <div class="card"><h2>Right now</h2><div class="pad">
          <p>Live: <b>${s.rotate.on ? `rotating ${s.rotate.items.length} screens` : esc(describe(s.live))}</b>${s.blank ? ' (blanked)' : ''}</p>
          <div class="row" style="margin-top:8px">
            <button class="btn" type="button" id="s-blank">${s.blank ? 'Unblank' : 'Blank the screen'}</button>
            <button class="btn" type="button" id="s-idle">Idle logo</button>
            ${s.live.type === 'reveal' ? `<button class="btn primary" type="button" id="s-next" ${s.live.shown >= s.live.rows.length ? 'disabled' : ''}>Reveal next (${s.live.shown} of ${s.live.rows.length})</button><button class="btn" type="button" id="s-back">Hide last</button>` : ''}
          </div>
          <div class="row" style="margin-top:8px"><button class="btn" type="button" id="s-freeze">${s.frozen ? 'Unfreeze leaderboard' : 'Freeze leaderboard'}</button><span class="muted">${s.frozen ? 'Standings are held as they were.' : 'Holds the standings of the scores chosen under Leaderboard.'}</span></div>
          <label class="lbl" for="s-urgent" style="margin-top:14px">Urgent message (covers everything)</label>
          <div class="row"><input class="in" id="s-urgent" maxlength="300" value="${esc(s.urgent)}" style="flex:1;width:auto"><button class="btn danger" type="button" id="s-urgent-on">Show</button><button class="btn" type="button" id="s-urgent-off">Clear</button></div>
          <label class="lbl" for="s-ticker" style="margin-top:10px">Ticker along the bottom</label>
          <div class="row"><input class="in" id="s-ticker" maxlength="300" value="${esc(s.ticker)}" style="flex:1;width:auto"><button class="btn" type="button" id="s-ticker-on">Set</button><button class="btn" type="button" id="s-ticker-off">Clear</button></div>
        </div></div>
      </div>
      <div>
        <div class="card"><h2>Preview <span class="sub-h">not on the screen until you press "Put live"</span></h2><div class="pad"><div class="stagebox" id="s-stage" style="width:100%;aspect-ratio:16/9"></div></div></div>
        <div class="card"><h2>Countdown <span class="sub-h mono" id="s-clock"></span></h2><div class="pad">
          <div class="row"><input class="in" id="s-label" placeholder="Label, e.g. Submit your project" maxlength="60" value="${esc(s.countdown.label)}" style="flex:1;width:auto"><input class="in" id="s-min" type="number" min="1" placeholder="min" style="width:90px"><button class="btn" type="button" data-cd="set">Set</button></div>
          <div class="row" style="margin-top:8px"><button class="btn primary" type="button" data-cd="${running ? 'pause' : 'start'}">${running ? 'Pause' : 'Start'}</button><button class="btn" type="button" data-cd="add" data-min="1">+1 min</button><button class="btn" type="button" data-cd="add" data-min="5">+5 min</button><button class="btn" type="button" data-cd="reset">Reset</button><button class="btn" type="button" id="s-cd-show">Show it</button></div>
        </div></div>
        <div class="card"><h2>Auto-rotate</h2><div class="pad">
          <p class="muted">Cycles through saved screens.${info.saved.length < 2 ? ' Save at least two first.' : ''}</p>
          ${info.saved.map((m, i) => `<label class="checkline" style="display:flex"><input type="checkbox" data-rot="${i}" ${s.rotate.items.some((x) => JSON.stringify(x) === JSON.stringify(m.content)) ? 'checked' : ''}> ${esc(m.name)}</label>`).join('')}
          <div class="row" style="margin-top:8px"><label for="s-every">Seconds each</label><input class="in" id="s-every" type="number" min="5" max="300" value="${s.rotate.every}" style="width:90px"><button class="btn primary" type="button" id="s-rot-on">Start</button><button class="btn" type="button" id="s-rot-off" ${s.rotate.on ? '' : 'disabled'}>Stop</button></div>
        </div></div>
        <div class="card"><h2>Schedule, Wi-Fi, link and sponsors</h2><div class="pad">
          <label class="lbl" for="s-sched">Schedule, one line each: time | what</label><textarea class="in" id="s-sched" rows="6" placeholder="9:00 AM | Check-in">${esc(info.schedule.map((r) => `${r.time} | ${r.title}`).join('\n'))}</textarea>
          ${field('s-wifi', 'Wi-Fi network', info.wifi.name)}${field('s-pass', 'Wi-Fi password', info.wifi.password)}${field('s-link', 'Link for the QR code', info.link, 'placeholder="https://"')}
          <div class="row" style="margin-top:8px"><button class="btn" type="button" id="s-info">Save details</button></div>
          <label class="lbl" for="s-logo" style="margin-top:12px">Add a sponsor logo (PNG, JPG or WebP, under 140 KB)</label><input type="file" id="s-logo" accept="image/png,image/jpeg,image/webp">
          <div class="row" style="margin-top:8px">${info.sponsors.map((l, i) => `<span style="text-align:center"><img src="${esc(l.src)}" alt="${esc(l.name)}" style="height:44px;max-width:120px;background:#fff;border:1px solid #ccc"><br><button class="btn sm" type="button" data-logo="${i}">Remove</button></span>`).join('')}</div>
        </div></div>
      </div>
    </div>`;

  const stage = $('#s-stage', root);
  const redrawStage = () => { if (shown) paintScreen(stage, shown.screen, Date.now() + shown.offset); else paintScreen(stage, { views: [{ type: 'idle' }] }, Date.now()); };
  redrawStage();
  clearInterval(ticking);
  ticking = setInterval(() => {
    if (!stage.isConnected) return clearInterval(ticking);
    redrawStage();
    const c = s.countdown;
    $('#s-clock', root).textContent = clockText(c.endsAt ? c.endsAt - Date.now() : c.remaining);
  }, 500);

  const preview = async (what) => {
    try { const { screen } = await post('preview', { content: what }); shown = { screen, offset: screen.now - Date.now() }; redrawStage(); }
    catch (e) { toast(e.message, true); }
  };
  const read = () => {
    for (const el of $$('#s-fields [id^="s-"]', root)) draft[el.id.slice(2)] = el.type === 'checkbox' ? el.checked : el.value;
  };
  $('#s-type', root).addEventListener('change', (e) => { read(); draft.type = e.target.value; draft.title = ''; draft.text = ''; if (draft.type === 'reveal') draft.top = 3; if (draft.type === 'leaderboard') draft.top = 10; ui.redraw(); });
  $('#s-fields', root).addEventListener('input', read);
  $('#s-fields', root).addEventListener('change', (e) => { read(); if (e.target.id === 's-kind') ui.redraw(); });
  $('#s-preview', root).addEventListener('click', () => { read(); preview(content()); });
  $('#s-live', root).addEventListener('click', (e) => { read(); shown = null; send(e.currentTarget, 'setLive', { content: content() }).then(() => preview(content())); });
  $('#s-save', root).addEventListener('click', (e) => { read(); send(e.currentTarget, 'saveMessage', { name: $('#s-savename', root).value, content: content() }); });
  $$('[data-show]', root).forEach((b) => b.addEventListener('click', () => { const c = info.saved[b.dataset.show].content; send(b, 'setLive', { content: c }).then(() => preview(c)); }));
  $$('[data-load]', root).forEach((b) => b.addEventListener('click', () => { const c = info.saved[b.dataset.load].content; Object.assign(draft, c); ui.redraw(); preview(c); }));
  $$('[data-drop]', root).forEach((b) => b.addEventListener('click', () => send(b, 'removeMessage', { name: info.saved[b.dataset.drop].name })));
  $('#s-blank', root).addEventListener('click', (e) => send(e.currentTarget, 'setBlank', { on: !s.blank }));
  $('#s-idle', root).addEventListener('click', (e) => send(e.currentTarget, 'setLive', { content: { type: 'idle' } }));
  $('#s-next', root)?.addEventListener('click', (e) => send(e.currentTarget, 'revealNext', {}));
  $('#s-back', root)?.addEventListener('click', (e) => send(e.currentTarget, 'revealNext', { back: true }));
  $('#s-freeze', root).addEventListener('click', (e) => { read(); send(e.currentTarget, 'freeze', { on: !s.frozen, scope: draft.scope }); });
  $('#s-urgent-on', root).addEventListener('click', (e) => send(e.currentTarget, 'setUrgent', { text: $('#s-urgent', root).value }));
  $('#s-urgent-off', root).addEventListener('click', (e) => send(e.currentTarget, 'setUrgent', { text: '' }));
  $('#s-ticker-on', root).addEventListener('click', (e) => send(e.currentTarget, 'setTicker', { text: $('#s-ticker', root).value }));
  $('#s-ticker-off', root).addEventListener('click', (e) => send(e.currentTarget, 'setTicker', { text: '' }));
  $$('[data-cd]', root).forEach((b) => b.addEventListener('click', () => send(b, 'countdown', { op: b.dataset.cd, minutes: b.dataset.min || $('#s-min', root).value, label: $('#s-label', root).value })));
  $('#s-cd-show', root).addEventListener('click', (e) => send(e.currentTarget, 'setLive', { content: { type: 'countdown' } }).then(() => preview({ type: 'countdown' })));
  $('#s-rot-on', root).addEventListener('click', (e) => send(e.currentTarget, 'setRotate', { on: true, every: $('#s-every', root).value, items: $$('[data-rot]:checked', root).map((c) => info.saved[c.dataset.rot].content) }));
  $('#s-rot-off', root).addEventListener('click', (e) => send(e.currentTarget, 'setRotate', { on: false, items: s.rotate.items }));
  $('#s-info', root).addEventListener('click', (e) => send(e.currentTarget, 'saveInfo', {
    schedule: $('#s-sched', root).value.split('\n').map((l) => { const [time, ...rest] = l.split('|'); return rest.length ? { time: time.trim(), title: rest.join('|').trim() } : { time: '', title: time.trim() }; }),
    wifi: { name: $('#s-wifi', root).value, password: $('#s-pass', root).value }, link: $('#s-link', root).value,
  }));
  $('#s-logo', root).addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 140 * 1024) return toast('That logo is too large. Use a picture under 140 KB.', true);
    const reader = new FileReader();
    reader.onload = () => send(null, 'addSponsor', { data: reader.result, name: file.name.replace(/\.\w+$/, '') });
    reader.readAsDataURL(file);
  });
  $$('[data-logo]', root).forEach((b) => b.addEventListener('click', () => send(b, 'removeSponsor', { index: Number(b.dataset.logo) })));
}
