// The OC's submissions portal: a queue of anonymous teams, one open at a time. All of a team's ideas are shown together;
// shortlist one of them or none.
import { $, $$, api, busy, denied, esc, failed, signIn, signOut, toast, who } from './common.js';

const view = $('#view');
let data = null;
let open = null;      // the submission being looked at
let beat = 0;

const post = (action, extra) => api('/api/review', { action, ...extra });

async function load() {
  try {
    data = await api('/api/review');
    who(data.me, signOut);
    if (!open) paintQueue();
  } catch (e) {
    if (e.status === 401) return signIn(view, { next: 'review', title: 'Review team', lede: 'Sign in with the account the organisers added to the review team.', done: load });
    if (e.status === 403) return denied(view, e.message);
    if (!data) failed(view, e.message, load);
  }
}

function paintQueue() {
  const row = (code, right, disabled = false, ideas = 1) => `<li><button class="item" type="button" data-open="${code}" ${disabled ? 'disabled' : ''}><span>Submission ${code}${ideas > 1 ? ` <span class="dim">· ${ideas} ideas</span>` : ''}</span>${right}</button></li>`;
  view.innerHTML = `<p class="eyebrow">Submissions portal</p><h1>Review queue</h1>
    <div class="stats">
      <span><b>${data.shortlisted}${data.spots ? ` / ${data.spots}` : ''}</b>shortlisted${data.spots ? ' of places' : ''}</span>
      <span><b>${data.queue.length}</b>waiting</span><span><b>${data.mine.length}</b>decided by you</span>
    </div>
    ${data.spots && data.shortlisted > data.spots ? '<div class="note warn"><span>More teams are shortlisted than there are places.</span></div>' : ''}
    ${data.closedReason ? `<div class="note" style="margin-top:18px"><span>${esc(data.closedReason)}</span></div>` : ''}
    ${data.announced ? '<div class="note ok" style="margin-top:18px"><span>Results have been announced. Only an admin can change decisions now.</span></div>' : ''}
    <h2>To review</h2>
    ${data.queue.length ? `<ul class="list">${data.queue.map((q) => row(q.code, q.busy ? '<span class="pill amber">Someone is reviewing</span>' : '<span class="pill">Open</span>', q.busy, q.ideas)).join('')}</ul>`
      : `<p class="muted">${data.closedReason ? 'Nothing yet.' : 'Nothing is waiting.'}</p>`}
    ${data.mine.length ? `<h2>Your decisions</h2><ul class="list">${data.mine.map((m) => row(m.code, `<span class="pill ${m.status === 'shortlisted' ? 'ok' : 'bad'}">${m.status}</span>`, data.announced)).join('')}</ul>` : ''}`;
  $$('[data-open]', view).forEach((b) => b.addEventListener('click', () => openItem(b.dataset.open)));
}

async function openItem(code) {
  try {
    ({ item: open } = await post('open', { code }));
  } catch (e) {
    toast(e.message, true);
    return load();
  }
  paintItem();
  clearInterval(beat);
  if (open.status === 'pending') {
    beat = setInterval(async () => {
      try { if (!(await post('beat', { code })).held) { toast('You were away too long and lost this one. Open it again.', true); back(); } } catch { /* try again next time */ }
    }, 25000);
  }
  history.pushState({ code }, '');
  scrollTo(0, 0);
}

function paintItem() {
  const it = open, several = it.ideas.length > 1;
  const documentOf = (s) => (s.document === 'yes' ? `<p style="margin-top:18px"><a class="btn btn-o" href="/api/review?doc=${esc(it.code)}&idea=${s.id}" target="_blank" rel="noopener">Open the document (PDF)</a></p>`
    : s.document === 'unsupported' ? '<div class="note" style="margin-top:18px"><span>This team linked a document that cannot be shown anonymously. Ask an admin about it.</span></div>' : '');
  const pickedNo = it.ideas.findIndex((s) => s.id === it.picked) + 1;
  view.innerHTML = `<p><button class="ul" type="button" id="b-back">← Back to the queue</button></p>
    <p class="eyebrow">Submission ${esc(it.code)}</p><h1>${several ? `${it.ideas.length} ideas from one team` : esc(it.ideas[0].title)}</h1>
    ${several ? '<p class="lede">Read them all, then shortlist one, or reject them all.</p>' : ''}
    ${it.decidedByMe ? `<div class="note ok" style="margin-top:14px"><span>You ${it.status} ${several && pickedNo ? `idea ${pickedNo} of ` : ''}this one. You can change it until results are announced.</span></div>` : ''}
    ${several ? it.ideas.map((s, i) => `<section class="idea"><p class="eyebrow">Idea ${i + 1} of ${it.ideas.length}</p><h2>${esc(s.title)}</h2><p class="doc-text">${esc(s.abstract)}</p>${documentOf(s)}
        <label class="pick"><input type="radio" name="idea" value="${s.id}" data-no="${i + 1}" ${s.id === it.picked ? 'checked' : ''}> Pick idea ${i + 1}</label></section>`).join('')
      : `<h2>Description</h2><p class="doc-text">${esc(it.ideas[0].abstract)}</p>`}
    <h2>Hardware and components${several ? ' <span class="dim">(for all the ideas)</span>' : ''}</h2>
    ${it.components.length ? `<ul class="parts">${it.components.map((c) => `<li>${esc(c.name)}${c.qty ? ` × ${c.qty}` : ''}${c.notes ? ` <span class="dim">(${esc(c.notes)})</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted">None listed.</p>'}
    ${several ? '' : documentOf(it.ideas[0])}
    <h2>Comment <span class="dim">(optional)</span></h2>
    <textarea class="in" id="comment" maxlength="1000" aria-label="Comment">${esc(it.comment)}</textarea>
    <div class="decide"><button class="btn no" type="button" data-decide="rejected">${several ? 'Reject all' : 'Reject'}</button><button class="btn yes" type="button" data-decide="shortlisted">Shortlist</button></div>`;
  const chosen = () => $('[name=idea]:checked', view);
  const label = () => { const c = chosen(); if (several) $('.btn.yes', view).textContent = c ? `Shortlist idea ${c.dataset.no}` : 'Pick an idea'; };
  label();
  $$('[name=idea]', view).forEach((r) => r.addEventListener('change', label));
  $('#b-back').addEventListener('click', () => history.back());
  $$('[data-decide]', view).forEach((b) => b.addEventListener('click', () => {
    const status = b.dataset.decide, idea = several ? chosen() : null;
    if (several && status === 'shortlisted' && !idea) {
      toast('Pick the idea you want to shortlist first', true);
      return $('[name=idea]', view).focus();
    }
    return busy(b, async () => {
      try {
        await post('decide', { code: it.code, status, ideaId: idea ? Number(idea.value) : it.ideas[0].id, comment: $('#comment').value });
        // show the queue as it now stands, without waiting to fetch it again
        data.queue = data.queue.filter((q) => q.code !== it.code);
        data.mine = [{ code: it.code, status }, ...data.mine.filter((m) => m.code !== it.code)];
        if (it.status !== status) data.shortlisted += status === 'shortlisted' ? 1 : it.status === 'shortlisted' ? -1 : 0;
        open.status = status;
        toast(`Submission ${it.code} ${status}`);
        history.back();
      } catch (e) { toast(e.message, true); }
    });
  }));
}

// leaving a submission gives it back to the others
function back() {
  if (!open) return;
  const wasPending = open.status === 'pending';
  open = null;
  clearInterval(beat);
  paintQueue();
  (wasPending ? post('release').catch(() => {}) : Promise.resolve()).then(load);
}
window.addEventListener('popstate', back);
window.addEventListener('pagehide', () => {
  if (open) navigator.sendBeacon('/api/review', new Blob([JSON.stringify({ action: 'release' })], { type: 'application/json' }));
});
setInterval(() => { if (data && !open && !document.hidden && view.querySelector('.stats')) load(); }, 15000);
load();
