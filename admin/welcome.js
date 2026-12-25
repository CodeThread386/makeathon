// The welcome email in the console: see it, send yourself a test, and send it to people brought in from Unstop.
// The server emails a few people per request (so no request runs long); this module loops over the whole list,
// shows progress, and keeps the outcome on screen until you dismiss it.
import { $, $$, S, act, api, busy, closeDialog, esc, kv, openDialog, plural, toast } from './core.js';

const BATCH = 8; // the server's limit per request

export const mail = () => S.D.mail || { configured: false, from: '', setupDone: false };
export const mailReady = () => mail().configured && mail().setupDone;

// People from Unstop who have not had the email and still have profile work to do
// (the server skips anyone who has already finished their profile, so this matches what would really be sent).
export const pending = () => S.D.participants.filter((p) => p.source === 'unstop' && !p.welcomeEmailedAt && p.needsDetails.length);

// ---------- the job: sending to a list, with progress ----------

export const job = { state: 'idle', total: 0, done: 0, sent: 0, failed: [], skipped: [], stopped: '', ids: [] };
const resetJob = () => Object.assign(job, { state: 'idle', total: 0, done: 0, sent: 0, failed: [], skipped: [], stopped: '', ids: [] });
export const jobBusy = () => job.state === 'sending';

export async function runJob(ids, { force = false, repaint = () => {} } = {}) {
  if (job.state === 'sending' || !ids.length) return;
  resetJob();
  Object.assign(job, { state: 'sending', total: ids.length, ids: [...ids] });
  repaint();
  let failedInARow = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    let r;
    try {
      r = (await api('/api/admin', { action: 'sendWelcome', ids: ids.slice(i, i + BATCH), force })).result;
    } catch (e) {
      job.stopped = e.message;
      break;
    }
    job.sent += r.sent.length;
    job.failed.push(...r.failed);
    job.skipped.push(...r.skipped);
    job.done = Math.min(i + BATCH, ids.length);
    const tried = r.sent.length + r.failed.length;
    failedInARow = tried && !r.sent.length ? failedInARow + 1 : 0;
    repaint();
    if (failedInARow >= 2) {
      job.stopped = `Stopped after two batches in a row failed, so the mail server is probably refusing everything. ${r.failed[0] ? `It said: ${r.failed[0].error}` : ''}`;
      break;
    }
  }
  job.state = 'done';
  try { await S.hooks.reload(); } catch { /* the outcome is still shown */ }
  repaint();
}

export function dismissJob() { if (job.state === 'done') resetJob(); }

export function jobHtml() {
  if (job.state === 'idle') return '';
  if (job.state === 'sending') {
    const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
    return `<div class="alert info" style="margin-bottom:16px" role="status"><b><span class="spin"></span> Sending welcome emails: ${job.done} of ${job.total}</b>
      <div class="sendbar" aria-hidden="true"><i style="width:${pct}%"></i></div>
      <p class="muted" style="margin-top:6px">Keep this page open until it finishes. Nobody is emailed twice, even if you stop and start again.</p></div>`;
  }
  const bad = job.failed.length || job.stopped;
  const notTried = job.stopped ? Math.max(0, job.total - job.done) : 0;
  return `<div class="alert ${bad ? 'bad' : 'ok'}" style="margin-bottom:16px" role="status">
    <b>${job.sent ? `Welcome email sent to ${plural(job.sent, 'person', 'people')}.` : 'No welcome emails were sent.'}</b>
    ${job.skipped.length ? ` ${plural(job.skipped.length, 'person was', 'people were')} skipped (already emailed, or they have finished their profile).` : ''}
    ${job.stopped ? `<p style="margin-top:6px">${esc(job.stopped)}${notTried ? ` ${plural(notTried, 'person')} not tried.` : ''}</p>` : ''}
    ${job.failed.length ? `<p style="margin-top:6px"><b>${plural(job.failed.length, 'email')} could not be delivered:</b></p>
      <ul class="help" style="margin-top:4px">${job.failed.slice(0, 20).map((f) => `<li><a href="#/participants/${f.id}">${esc(f.name)}</a>: <span class="muted">${esc(f.error)}</span></li>`).join('')}${job.failed.length > 20 ? `<li>…and ${job.failed.length - 20} more</li>` : ''}</ul>` : ''}
    <div class="row">${bad ? '<button class="btn sm primary" type="button" data-job="retry">Try again</button>' : ''}<button class="btn sm" type="button" data-job="dismiss">Dismiss</button></div></div>`;
}

export function wireJob(root, repaint) {
  $$('[data-job]', root).forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.job === 'dismiss') { dismissJob(); repaint(); return; }
    // retry: everyone from this run who is still not emailed (failures and anyone not tried)
    const todo = pending().map((p) => p.id).filter((id) => job.ids.includes(id));
    dismissJob();
    runJob(todo, { repaint });
  }));
}

// ---------- preview and test ----------

export async function showPreview(id) {
  let m;
  try { m = (await api('/api/admin', { action: 'welcomePreview', ...(id ? { id } : {}) })).mail; } catch (e) { toast(e.message, true); return; }
  const ready = mailReady();
  const body = openDialog('The welcome email', `
    <p class="muted" style="margin-bottom:10px">${m.sample ? 'A made-up person, so you can see how it looks.' : 'Exactly as this person gets it.'}</p>
    ${kv([['To', m.to, 'mono'], ['Subject', m.subject]])}
    <div class="row" style="margin:10px 0"><span class="muted">View as</span>
      <button class="btn sm" type="button" data-w="100%" aria-pressed="true">Computer</button><button class="btn sm" type="button" data-w="390px" aria-pressed="false">Phone</button></div>
    <div class="mailwrap"><iframe class="mailframe" sandbox="allow-same-origin" title="Welcome email preview" srcdoc="${esc(m.html)}"></iframe></div>
    <div class="row" style="margin-top:14px;justify-content:flex-end">
      <button class="btn primary" type="button" id="mail-test" ${ready ? '' : 'disabled'} ${ready ? '' : 'title="Email is not set up yet"'}>Email me this as a test</button>
      <button class="btn" type="button" id="mail-close">Close</button></div>`, { wide: true });
  const frame = $('.mailframe', body);
  $$('[data-w]', body).forEach((b) => b.addEventListener('click', () => {
    frame.style.maxWidth = b.dataset.w;
    $$('[data-w]', body).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  $('#mail-close', body).addEventListener('click', closeDialog);
  $('#mail-test', body).addEventListener('click', (e) => busy(e.currentTarget, () => sendTest(id)));
}

export async function sendTest(id) {
  try {
    const r = await api('/api/admin', { action: 'welcomeTest', ...(id ? { id } : {}) });
    toast(r.message);
    await S.hooks.reload();
  } catch (e) { toast(e.message, true); }
}

// ---------- the card on the Import page ----------

export function welcomeCard() {
  const m = mail(), todo = pending();
  let status;
  if (!m.configured) {
    status = `<div class="alert warn"><b>Email is not set up on the server yet</b>, so welcome emails cannot go out. The import still works; the people just are not emailed.
      <p class="muted" style="margin-top:4px">To switch it on, add <span class="mono">SMTP_HOST</span>, <span class="mono">SMTP_PORT</span>, <span class="mono">SMTP_USER</span>, <span class="mono">SMTP_PASS</span> and <span class="mono">MAIL_FROM</span> as environment variables in Vercel and redeploy (the README, "Email codes", has an example for Gmail). Then come back here.</p></div>`;
  } else if (!m.setupDone) {
    status = `<div class="alert warn"><b>One more setup step for emails.</b> It adds three small columns that remember who has been emailed. Safe to repeat.
      <div class="row"><button class="btn primary" type="button" id="b-setup-mail">Run setup</button></div></div>`;
  } else {
    status = `<div class="alert ok"><b>Ready.</b> Emails go out from <b>${esc(m.from || 'the SMTP account')}</b>. Replies go to the enquiry inbox.</div>`;
  }
  const backlog = !mailReady() ? '' : todo.length
    ? `<div class="alert info" style="margin-top:12px"><b>${plural(todo.length, 'person', 'people')}</b> brought in from Unstop ${todo.length === 1 ? 'has' : 'have'} not had it yet.
        <div class="row"><button class="btn primary sm" type="button" id="b-send-pending">Send it to ${todo.length === 1 ? 'them' : `these ${todo.length}`}</button><a class="btn sm" href="#/participants?src=unstop">See who</a></div></div>`
    : `<p class="muted" style="margin-top:12px">Everyone brought in from Unstop who still has details to add has had the email.</p>`;
  return `<div class="card"><h2>Welcome email</h2><div class="pad">
    <p class="muted" style="margin-bottom:12px">Each person brought in from Unstop gets one email: thank you for registering, a button to finish the rest on the website, the address to sign in with, their team, and what is left to do. It goes out right after an import (you can untick that before importing), and never twice to the same person.</p>
    ${status}
    <div class="row" style="margin-top:12px"><button class="btn" type="button" id="b-see-mail">See the email</button><button class="btn" type="button" id="b-test-mail" ${mailReady() ? '' : 'disabled'}>Email me a test</button></div>
    ${backlog}
  </div></div>`;
}

export function wireWelcomeCard(root, repaint) {
  $('#b-see-mail', root)?.addEventListener('click', () => showPreview());
  $('#b-test-mail', root)?.addEventListener('click', (e) => busy(e.currentTarget, () => sendTest()));
  $('#b-setup-mail', root)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { await act('setup'); repaint(); } catch (err) { toast(err.message, true); }
  }));
  $('#b-send-pending', root)?.addEventListener('click', () => runJob(pending().map((p) => p.id), { repaint }));
}
