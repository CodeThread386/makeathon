// The "Send email" page: pick who, write the message, preview, test, send, and see what went to whom.
// The server sends a few people per request; this module asks for the next few until none are waiting.
import { $, $$, S, act, api, busy, closeDialog, confirmDialog, downloadCsv, esc, fmt, kv, openDialog, pageHead, plural, tag, toast } from './core.js';

let info = null;                 // what the server told us last
let loadError = '';
const draft = { category: 'no_team', audience: 'all', subject: '', body: '' };
const job = { id: null, total: 0, sent: 0, failed: 0, skipped: 0, stopped: '' };   // the send running in this tab
let root = null;

export const mailBusy = () => job.id !== null && !job.stopped && !job.done;
const post = (action, extra) => api('/api/admin', { action, ...extra });
export const STATUS = { queued: ['Waiting', 'info'], sending: ['Sending', 'info'], sent: ['Sent', 'ok'], failed: ['Failed', 'bad'], skipped: ['Skipped', 'warn'] };
const category = (id) => info.categories.find((c) => c.id === id);

async function reload() {
  try { info = await post('mailInfo'); loadError = ''; } catch (e) { loadError = e.message; }
  paint();
}

export function renderMail(view) {
  root = view;
  paint();
  reload();
}

// the deadline in India time, in the form <input type="datetime-local"> wants
const localValue = (iso) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 16);
const recipientCount = () => { const c = category(draft.category); return c && c.counts ? c.counts[c.team ? draft.audience : 'all'] : 0; };

function progressHtml() {
  if (job.id === null) return '';
  const done = job.sent + job.failed + job.skipped;
  const summary = `${job.sent} sent${job.failed ? `, ${job.failed} failed` : ''}${job.skipped ? `, ${job.skipped} skipped because they no longer match` : ''}`;
  if (mailBusy()) {
    return `<div class="alert info" style="margin-bottom:16px" role="status"><b><span class="spin"></span> Sending: ${done} of ${job.total}</b>
      <div class="sendbar" aria-hidden="true"><i style="width:${job.total ? Math.round((done / job.total) * 100) : 0}%"></i></div>
      <p class="muted" style="margin-top:6px">${esc(summary)}. Keep this tab open. If you close it, sending pauses and you can resume it from the history.</p></div>`;
  }
  return `<div class="alert ${job.failed || job.stopped ? 'bad' : 'ok'}" style="margin-bottom:16px" role="status"><b>${job.stopped ? 'Sending paused.' : 'Finished.'}</b> ${esc(summary)}.
    ${job.stopped ? `<p style="margin-top:6px">${esc(job.stopped)}</p>` : ''}</div>`;
}

function paint() {
  if (!root || !root.isConnected || (location.hash.split('?')[0] !== '#/mail')) return;
  const head = pageHead({ crumbs: [['Send email']], title: 'Send email', desc: 'Email one group of people. The list is worked out again at the moment you send, so nobody gets a reminder that no longer applies.' });
  if (!info) {
    root.innerHTML = head + (loadError ? `<div class="alert bad">${esc(loadError)} <button class="link" type="button" id="m-again">Try again</button></div>` : '<div class="muted"><span class="spin"></span> Loading…</div>');
    $('#m-again', root)?.addEventListener('click', reload);
    return;
  }
  if (!info.ready) {
    root.innerHTML = head + `<div class="alert warn"><b>One setup step first.</b> It adds the tables that remember what was sent. Safe to repeat.
      <div class="row"><button class="btn primary" type="button" id="m-setup">Run setup</button></div></div>`;
    $('#m-setup', root).addEventListener('click', (e) => busy(e.currentTarget, async () => {
      try { await act('setup'); await reload(); } catch (err) { toast(err.message, true); }
    }));
    return;
  }
  // keep the cursor where it was when the page redraws itself
  const focused = document.activeElement, keep = focused && root.contains(focused) && focused.id ? { id: focused.id, at: focused.selectionStart } : null;
  const c = category(draft.category);
  const sending = mailBusy();
  root.innerHTML = `${head}
  ${info.configured ? '' : '<div class="alert warn" style="margin-bottom:16px"><b>Email is not set up on the server</b>, so nothing can be sent. You can still write and preview.</div>'}
  ${progressHtml()}
  <div class="card"><h2>New email</h2><div class="pad">
    <div class="row" style="margin-bottom:12px"><span class="muted">Start from a ready-made one:</span>${info.templates.map((t) => `<button class="btn sm" type="button" data-template="${t.id}">${esc(t.label)}</button>`).join('')}</div>
    <label class="lbl" for="m-category">Send to</label>
    <select class="in" id="m-category">${info.categories.map((x) => `<option value="${x.id}" ${x.id === draft.category ? 'selected' : ''} ${x.unavailable ? 'disabled' : ''}>${esc(x.label)}${x.unavailable ? ` (${esc(x.unavailable.toLowerCase())})` : ` (${x.counts.all})`}</option>`).join('')}</select>
    ${c && c.team ? `<div class="row" style="margin-top:8px">
      <label class="checkline"><input type="radio" name="m-aud" value="all" ${draft.audience === 'all' ? 'checked' : ''}> All members (${c.counts.all})</label>
      <label class="checkline"><input type="radio" name="m-aud" value="leader" ${draft.audience === 'leader' ? 'checked' : ''}> Team leaders only (${c.counts.leader})</label></div>` : ''}
    <label class="lbl" for="m-subject" style="margin-top:12px">Subject</label>
    <input class="in" id="m-subject" maxlength="150" value="${esc(draft.subject)}">
    <label class="lbl" for="m-body" style="margin-top:12px">Message</label>
    <textarea class="in" id="m-body" rows="11" maxlength="5000">${esc(draft.body)}</textarea>
    <p class="muted" style="margin-top:6px">Your text goes inside the Makeathon email design, with the subject as its heading. Leave a blank line between paragraphs, start a line with "- " for a list, and put <span class="mono">{link}</span> on its own line for a button. Press Preview to see it.</p>
    <p class="muted" style="margin-top:6px">Filled in for each person: <span class="mono">{name}</span> <span class="mono">{deadline}</span> <span class="mono">{link}</span>${c && c.inTeams ? ' <span class="mono">{team_name}</span> <span class="mono">{invite_code}</span> <span class="mono">{team_no}</span>' : ''}</p>
    ${c && c.qr ? '<p class="muted">Each external participant\'s own check-in QR code is added under the message. VIT students get no code.</p>' : ''}
    <div class="row" style="margin-top:14px">
      <button class="btn" type="button" id="m-preview">Preview</button>
      <button class="btn" type="button" id="m-test" ${info.configured ? '' : 'disabled'}>Send test to me</button>
      <button class="btn primary" type="button" id="m-send" ${info.configured && !sending && recipientCount() ? '' : 'disabled'}>Send to ${plural(recipientCount(), 'person', 'people')}…</button>
    </div>
  </div></div>

  <div class="card"><h2>Submission deadline</h2><div class="pad">
    <p class="muted" style="margin-bottom:8px">This is what <span class="mono">{deadline}</span> says, and after it teams can no longer submit. India time. Registration closes on its own date and is not changed here.</p>
    <div class="row"><input class="in" type="datetime-local" id="m-deadline" value="${localValue(info.deadline)}" aria-label="Submission deadline" style="flex:0 1 260px"><button class="btn" type="button" id="m-deadline-save">Save deadline</button></div>
  </div></div>

  <div class="card"><h2>Sent and waiting <span class="sub-h"><a href="#/maillog">Open the email log</a></span></h2>
    ${info.campaigns.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th class="plain">When</th><th class="plain">Subject</th><th class="plain">To</th><th class="plain">Result</th><th class="plain">By</th><th class="plain"></th></tr></thead><tbody>
      ${info.campaigns.map((x) => `<tr><td>${esc(fmt(x.createdAt))}</td><td class="wrap">${esc(x.subject)}</td>
        <td>${esc(category(x.category)?.label || x.category)}${category(x.category)?.team && x.audience === 'leader' ? ' (leaders)' : ''}</td>
        <td>${x.sent} of ${x.total} sent ${x.failed ? tag(`${x.failed} failed`, 'bad') : ''} ${x.skipped ? tag(`${x.skipped} skipped`, 'warn') : ''} ${x.waiting ? tag(`${x.waiting} waiting`, 'info') : ''}</td>
        <td>${esc(x.createdBy)}</td>
        <td><div class="row" style="flex-wrap:nowrap"><button class="btn sm" type="button" data-open="${x.id}">Details</button>
          ${x.waiting && !sending ? `<button class="btn sm primary" type="button" data-resume="${x.id}">Resume</button>` : ''}
          ${x.failed && !sending ? `<button class="btn sm" type="button" data-retry="${x.id}">Retry ${x.failed} failed</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div>` : '<div class="pad muted">Nothing has been sent from here yet.</div>'}
  </div>`;
  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) { el.focus({ preventScroll: true }); if (keep.at != null && el.setSelectionRange && el.type !== 'datetime-local') el.setSelectionRange(keep.at, keep.at); }
  }
  wire();
}

function wire() {
  $$('[data-template]', root).forEach((b) => b.addEventListener('click', () => {
    const t = info.templates.find((x) => x.id === b.dataset.template);
    Object.assign(draft, { category: t.category, audience: t.audience, subject: t.subject, body: t.body });
    paint();
  }));
  $('#m-category', root).addEventListener('change', (e) => { draft.category = e.target.value; paint(); });
  $$('[name="m-aud"]', root).forEach((r) => r.addEventListener('change', () => { draft.audience = r.value; paint(); }));
  $('#m-subject', root).addEventListener('input', (e) => { draft.subject = e.target.value; });
  $('#m-body', root).addEventListener('input', (e) => { draft.body = e.target.value; });
  $('#m-preview', root).addEventListener('click', (e) => busy(e.currentTarget, preview));
  $('#m-test', root).addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { toast((await post('mailTest', draft)).message); } catch (err) { toast(err.message, true); }
  }));
  $('#m-send', root).addEventListener('click', (e) => busy(e.currentTarget, confirmSend));
  $('#m-deadline-save', root).addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const value = $('#m-deadline', root).value;
    if (!value) { toast('Choose a date and time', true); return; }
    try { toast((await post('setDeadline', { deadline: `${value}:00+05:30` })).message); await reload(); } catch (err) { toast(err.message, true); }
  }));
  $$('[data-open]', root).forEach((b) => b.addEventListener('click', () => busy(b, () => details(Number(b.dataset.open)))));
  $$('[data-resume]', root).forEach((b) => b.addEventListener('click', () => {
    const c = info.campaigns.find((x) => x.id === Number(b.dataset.resume));
    run(c.id, c.waiting);
  }));
  $$('[data-retry]', root).forEach((b) => b.addEventListener('click', () => busy(b, async () => {
    try {
      const { count } = await post('mailRetry', { campaignId: Number(b.dataset.retry) });
      const c = info.campaigns.find((x) => x.id === Number(b.dataset.retry));
      await run(c.id, count + c.waiting);
    } catch (err) { toast(err.message, true); }
  })));
}

const frame = (mail) => `${kv([['Subject', mail.subject]])}<div class="mailwrap" style="margin-top:10px;background:#E9EDEA"><iframe class="mailframe" style="height:min(52vh,560px);background:#E9EDEA" sandbox="allow-same-origin" title="Email preview" srcdoc="${esc(mail.html)}"></iframe></div>`;

async function preview() {
  let mail;
  try { mail = (await post('mailPreview', draft)).mail; } catch (e) { toast(e.message, true); return; }
  const body = openDialog('Preview', `<p class="muted" style="margin-bottom:10px">${mail.to ? `As <b>${esc(mail.to)}</b> would get it. ${plural(mail.count, 'person', 'people')} would receive it now.` : 'Nobody is in this category right now, so a made-up person is shown.'}</p>
    ${frame(mail)}<div class="dlg-foot"><button class="btn" type="button" data-close>Close</button></div>`, { wide: true });
  $('[data-close]', body).addEventListener('click', closeDialog);
}

async function confirmSend() {
  let mail;
  try { mail = (await post('mailPreview', draft)).mail; } catch (e) { toast(e.message, true); return; }
  if (!mail.count) { toast('Nobody is in that category right now', true); await reload(); return; }
  const ok = await confirmDialog({
    title: `Send to ${plural(mail.count, 'person', 'people')}?`, confirm: `Send ${plural(mail.count, 'email')}`,
    message: `<p style="margin-bottom:10px;white-space:normal">To <b>${esc(category(draft.category).label)}</b>${category(draft.category).team ? (draft.audience === 'leader' ? ', team leaders only' : ', all members') : ''}. Sent emails cannot be taken back.</p>${frame(mail)}`,
  });
  if (!ok) return;
  try {
    const { campaignId, total } = await post('mailStart', draft);
    await run(campaignId, total);
  } catch (e) { toast(e.message, true); await reload(); }
}

async function run(campaignId, total) {
  if (mailBusy()) return;
  Object.assign(job, { id: campaignId, total, sent: 0, failed: 0, skipped: 0, stopped: '', done: false });
  paint();
  let bad = 0;
  for (;;) {
    let r;
    try { r = (await post('mailBatch', { campaignId })).result; } catch (e) { job.stopped = e.message; break; }
    job.sent += r.sent; job.failed += r.failed; job.skipped += r.skipped;
    if (r.stopped) { job.stopped = `${r.stopped}. The rest are still waiting: press Resume later.`; break; }
    bad = r.failed && !r.sent ? bad + 1 : 0;
    if (bad >= 2 && r.remaining) { job.stopped = 'Two batches in a row failed completely, so something is probably wrong. Open Details to see why.'; break; }
    paint();
    if (!r.remaining) break;
    if (!r.claimed) { job.stopped = 'Someone else is sending this one right now.'; break; }
  }
  job.done = true;
  await reload();
}

async function details(campaignId) {
  let c;
  try { c = (await post('mailCampaign', { campaignId })).campaign; } catch (e) { toast(e.message, true); return; }
  const body = openDialog(c.subject, `<div class="table-wrap" style="max-height:55vh"><table class="tbl compact"><thead><tr><th class="plain">Name</th><th class="plain">Email</th><th class="plain">Status</th><th class="plain">When or why</th></tr></thead><tbody>
    ${c.recipients.map((r) => `<tr><td>${esc(r.name)}</td><td class="mono">${esc(r.email)}</td><td>${tag(STATUS[r.status][0], STATUS[r.status][1])}</td><td class="wrap">${esc(r.sentAt ? fmt(r.sentAt) : r.error || '')}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="dlg-foot"><button class="btn" type="button" data-csv>Download CSV</button><button class="btn primary" type="button" data-close>Close</button></div>`, { wide: true });
  $('[data-close]', body).addEventListener('click', closeDialog);
  $('[data-csv]', body).addEventListener('click', () => downloadCsv(`email-${campaignId}`, [['Name', 'Email', 'Status', 'Sent at', 'Reason'],
    ...c.recipients.map((r) => [r.name, r.email, STATUS[r.status][0], r.sentAt ? fmt(r.sentAt) : '', r.error || ''])]));
}
