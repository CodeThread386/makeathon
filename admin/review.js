// Review and results: every team that submitted, with all its ideas and its real name, the OC's decisions, the announcement and the OC list.
import { $, $$, api, confirmDialog, closeDialog, downloadCsv, esc, ext, fmt, openDialog, plural, tag, toast } from './core.js';
import { options, panel } from './panel.js';

const filter = { status: '', by: '', track: '', q: '' };
const STATUS = { shortlisted: ['Shortlisted', 'ok'], rejected: ['Rejected', 'bad'], pending: ['Not reviewed', 'warn'] };
const post = (action, extra) => api('/api/review', { action, ...extra });

export const renderReview = panel({
  hash: '#/review', title: 'Review and results',
  desc: 'Who the OC shortlisted, with the real team names that they never see. They read all the ideas of a team together and shortlist one or none. Teams see "Under review" until you announce.',
  every: 20000,
  load: () => post('adminList'),
  paint,
});

const plainStatus = (s, idea) => (s.status === 'shortlisted' && s.picked && idea.id !== s.picked ? 'Not chosen' : STATUS[s.status][0]);
const trackName = (d, id) => d.tracks.find((t) => t.id === id)?.name || '';

function rows(d) {
  const q = filter.q.toLowerCase();
  return d.submissions.filter((s) =>
    (!filter.status || s.status === filter.status) && (!filter.by || s.decidedBy === filter.by) && (!filter.track || s.ideas.some((i) => i.track === filter.track))
    && (!q || [s.teamName, s.code, s.leader, s.teamNo, ...s.ideas.map((i) => i.title)].join(' ').toLowerCase().includes(q)));
}

function paint(root, d, ui) {
  const deciders = [...new Set(d.submissions.map((s) => s.decidedBy).filter(Boolean))];
  const oc = d.staff.filter((s) => s.role === 'oc');
  root.innerHTML = `
    ${d.closedReason ? `<div class="alert warn" style="margin-bottom:16px">${esc(d.closedReason)} You can already add the OC members.</div>` : ''}
    <div class="tiles">
      <div class="tile"><div class="k">Shortlisted</div><div class="v">${d.shortlisted}${d.spots ? ` / ${d.spots}` : ''}</div><div class="s">${d.spots ? 'places' : 'no limit set'}</div></div>
      <div class="tile"><div class="k">Rejected</div><div class="v">${d.rejected}</div></div>
      <div class="tile"><div class="k">Not reviewed</div><div class="v">${d.pending}</div></div>
      <div class="tile"><div class="k">Teams that submitted</div><div class="v">${d.submissions.length}</div><div class="s">${plural(d.submissions.reduce((n, s) => n + s.ideas.length, 0), 'idea')}</div></div>
    </div>
    <div class="card"><h2>Results</h2><div class="pad">
      ${d.announced ? `<p>${tag('Announced', 'ok')} ${esc(fmt(d.announced.at))} by ${esc(d.announced.by)}. Teams can see their result. Now send the emails from <a href="#/mail">Send email</a>.</p>`
        : '<div class="row"><button class="btn primary" type="button" id="r-announce">Announce results</button><span class="muted">Shows every decision to the teams at once, and gives shortlisted teams their 3-digit ID and QR codes.</span></div>'}
      <div class="row" style="margin-top:12px"><label for="r-spots">Places available</label><input class="in" id="r-spots" type="number" min="1" style="flex:none;width:110px" value="${d.spots ?? ''}" placeholder="no limit"><button class="btn" type="button" id="r-spots-save">Save</button></div>
    </div></div>
    <div class="card"><h2>Submissions <span class="sub-h" id="r-count"></span></h2>
      <div class="toolbar">
        <input class="in q" id="r-q" type="search" placeholder="Team, code, leader or title" value="${esc(filter.q)}">
        <select class="in" id="r-status">${options([['', 'Any status'], ...Object.entries(STATUS).map(([k, v]) => [k, v[0]])], filter.status)}</select>
        <select class="in" id="r-by">${options([['', 'Any OC member'], ...deciders.map((e) => [e, e])], filter.by)}</select>
        <select class="in" id="r-track">${options([['', 'Any track'], ...d.tracks.map((t) => [t.id, t.name])], filter.track)}</select>
        <button class="btn" type="button" id="r-csv">Export CSV</button>
      </div>
      <div id="r-table"></div></div>
    <div class="card"><h2>OC members <span class="sub-h">they see only <a href="/review" target="_blank">/review</a></span></h2><div class="pad">
      <form class="row" id="r-add"><input class="in" id="r-email" type="email" placeholder="their Google or email address" style="width:280px" required><button class="btn" type="submit">Add</button></form>
    </div><ul class="list">${oc.map((s) => `<li><span class="t">${esc(s.email)}</span><button class="btn sm" type="button" data-remove="${esc(s.email)}">Remove</button></li>`).join('') || '<li class="muted">Nobody yet. Admins can review too.</li>'}</ul></div>`;

  const table = () => {
    const list = rows(d);
    $('#r-count', root).textContent = plural(list.length, 'team');
    $('#r-table', root).innerHTML = list.length ? `<div class="table-wrap"><table class="tbl compact"><thead><tr>${['Code', 'Team', 'Ideas', 'Status', 'Decided by', 'Comment'].map((h) => `<th class="plain">${h}</th>`).join('')}</tr></thead><tbody>${list.map((s) => `
      <tr class="go" data-team="${s.teamId}" tabindex="0"><td class="mono">${esc(s.code || '—')}</td>
      <td>${esc(s.teamName)}${s.teamNo ? ` <span class="muted">#${s.teamNo}</span>` : ''}${s.members < d.teamMin ? ` ${tag(`${s.members} members`, 'warn')}` : ''}</td>
      <td>${s.ideas.map((i) => (i.id === s.picked ? `<b>✓ ${esc(i.title)}</b>` : esc(i.title))).join('<br>')}</td><td>${tag(...STATUS[s.status])}${s.originalStatus && s.originalStatus !== s.status ? ' <span class="muted">changed</span>' : ''}</td>
      <td>${s.decidedBy ? `${esc(s.decidedBy)}<br><span class="muted">${esc(fmt(s.decidedAt))}</span>` : ''}</td><td>${esc(s.comment || '')}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Nothing matches.</div>';
    $$('[data-team]', root).forEach((tr) => {
      const go = () => detail(d, d.submissions.find((s) => s.teamId === Number(tr.dataset.team)), ui);
      tr.addEventListener('click', go);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });
  };
  table();

  for (const [id, key] of [['#r-q', 'q'], ['#r-status', 'status'], ['#r-by', 'by'], ['#r-track', 'track']]) {
    $(id, root).addEventListener('input', (e) => { filter[key] = e.target.value; table(); });
  }
  $('#r-csv', root).addEventListener('click', () => downloadCsv('submissions', [
    ['Code', 'Team', 'Team ID', 'Leader', 'Leader email', 'Members', 'Track', 'Idea', 'Result', 'Decided by', 'Decided at', 'Comment', 'First decision', 'First decided by', 'Document'],
    ...rows(d).flatMap((s) => s.ideas.map((i) => [s.code, s.teamName, s.teamNo, s.leader, s.leaderEmail, s.members, trackName(d, i.track), i.title, plainStatus(s, i), s.decidedBy, s.decidedAt, s.comment, s.originalStatus, s.originalBy, i.documentUrl])),
  ]));
  $('#r-announce', root)?.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    const ok = await confirmDialog({ title: 'Announce the results?', confirm: 'Announce now',
      message: `<p><b>${d.shortlisted}</b> shortlisted and <b>${d.rejected}</b> rejected teams will see their result straight away. <b>This cannot be undone.</b></p>${d.pending ? `<p style="margin-top:8px"><b>${plural(d.pending, 'team is', 'teams are')} not reviewed yet</b> and will keep showing "Under review".</p>` : ''}${d.spots && d.shortlisted > d.spots ? `<p style="margin-top:8px">That is more than the ${d.spots} places.</p>` : ''}` });
    if (ok) ui.run(button, '/api/review', 'announce');
  });
  $('#r-spots-save', root).addEventListener('click', (e) => ui.run(e.currentTarget, '/api/review', 'setSpots', { spots: $('#r-spots', root).value }));
  $('#r-add', root).addEventListener('submit', (e) => { e.preventDefault(); ui.run($('button', e.target), '/api/review', 'staffAdd', { email: $('#r-email', root).value, role: 'oc' }); });
  $$('[data-remove]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/review', 'staffRemove', { email: b.dataset.remove, role: 'oc' })));
}

function detail(d, s, ui) {
  const several = s.ideas.length > 1;
  const parts = (s.components || []).map((c) => `${c.name} × ${c.qty}${c.notes ? ` (${c.notes})` : ''}`);
  const shownParts = (s.hiddenComponents ?? parts).join('\n');
  const hiding = s.hiddenComponents || s.ideas.some((i) => i.redacted || i.hideDocument);
  const body = openDialog(`${s.teamName}${s.code ? ` · ${s.code}` : ''}`, `
    <p class="muted">${esc(s.leader)} (${esc(s.leaderEmail)}), ${plural(s.members, 'member')} · <a href="#/teams/${s.teamId}" data-close-dlg>open the team</a></p>
    ${s.ideas.map((i, n) => `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">
      <h3>${several ? `${n + 1}. ` : ''}${esc(i.title)} ${i.id === s.picked ? tag('Shortlisted', 'ok') : ''}</h3>
      ${i.track ? `<p class="muted">${esc(trackName(d, i.track))}</p>` : ''}<p class="prose">${esc(i.abstract)}</p>
      ${i.documentUrl ? `<p style="margin-top:8px">${ext(i.documentUrl, 'Team\'s document link')}${s.code ? ` · <a href="/api/review?doc=${esc(s.code)}&idea=${i.id}" target="_blank">what the OC gets</a>` : ''}</p>` : ''}
      ${s.code && several ? `<div class="row" style="margin-top:8px"><button class="btn sm" type="button" data-set="shortlisted" data-idea="${i.id}">Shortlist this idea</button></div>` : ''}</div>`).join('')}
    ${parts.length ? `<p class="muted" style="margin-top:12px">Components: ${esc(parts.join(', '))}</p>` : ''}
    ${s.originalStatus ? `<p class="muted" style="margin-top:8px">First decision: ${esc(STATUS[s.originalStatus][0])} by ${esc(s.originalBy)} on ${esc(fmt(s.originalAt))}</p>` : ''}
    ${!s.code ? `<div class="alert warn" style="margin-top:12px">Not in review yet: that starts after the submission deadline, for teams of at least ${d.teamMin}.</div>` : `
      <label class="lbl" for="d-comment" style="margin-top:14px">Comment</label><textarea class="in" id="d-comment" rows="2" maxlength="1000">${esc(s.comment || '')}</textarea>
      <div class="row" style="margin-top:8px">
        ${several ? '' : `<button class="btn primary" type="button" data-set="shortlisted" data-idea="${s.ideas[0].id}">Shortlist</button>`}<button class="btn danger" type="button" data-set="rejected">${several ? 'Reject all' : 'Reject'}</button>
        <button class="btn" type="button" data-set="pending">Back to not reviewed</button></div>
      <details style="margin-top:16px" ${hiding ? 'open' : ''}><summary>Hide a name the team left in</summary>
        <p class="muted" style="margin:8px 0">This changes only what the OC sees. The team's own text is untouched. Team and member names, emails and numbers are already masked automatically.</p>
        ${s.ideas.map((i, n) => { const no = several ? ` ${n + 1}` : ''; return `<div data-hide="${i.id}" style="margin-bottom:14px">
          <label class="lbl" for="d-title-${i.id}">Title${no} for the OC</label><input class="in" id="d-title-${i.id}" data-k="title" maxlength="120" value="${esc(i.redacted?.title ?? i.title)}">
          <label class="lbl" for="d-abstract-${i.id}" style="margin-top:8px">Description${no} for the OC</label><textarea class="in" id="d-abstract-${i.id}" data-k="abstract" rows="5" maxlength="3000">${esc(i.redacted?.abstract ?? i.abstract)}</textarea>
          <label class="checkline" style="margin-top:8px"><input type="checkbox" data-k="hide" ${i.hideDocument ? 'checked' : ''}> Do not show the document${no}</label></div>`; }).join('')}
        <label class="lbl" for="d-parts" style="margin-top:8px">Components, one per line</label><textarea class="in" id="d-parts" rows="3">${esc(shownParts)}</textarea>
        <div class="row" style="margin-top:8px"><button class="btn" type="button" id="d-redact">Save what the OC sees</button><button class="btn" type="button" id="d-preview">Check what they see</button><button class="btn" type="button" id="d-clear">Undo hiding</button></div>
        <div id="d-shown"></div></details>`}`);
  $('[data-close-dlg]', body)?.addEventListener('click', closeDialog);
  const send = async (button, action, payload) => { if (await ui.run(button, '/api/review', action, { teamId: s.teamId, ...payload })) closeDialog(); };
  $$('[data-set]', body).forEach((b) => b.addEventListener('click', () => send(b, 'adminDecide', { status: b.dataset.set, ideaId: Number(b.dataset.idea) || null, comment: $('#d-comment', body).value })));
  $('#d-redact', body)?.addEventListener('click', (e) => {
    const typed = $('#d-parts', body).value;
    send(e.currentTarget, 'redact', {
      ideas: $$('[data-hide]', body).map((box) => ({ id: Number(box.dataset.hide), title: $('[data-k=title]', box).value, abstract: $('[data-k=abstract]', box).value, hideDocument: $('[data-k=hide]', box).checked })),
      ...(s.hiddenComponents || typed !== shownParts ? { components: typed.split('\n') } : {}), // left alone, the OC keeps the real list with quantities
    });
  });
  $('#d-clear', body)?.addEventListener('click', (e) => send(e.currentTarget, 'redact', { ideas: s.ideas.map((i) => ({ id: i.id, hideDocument: false })) }));
  $('#d-preview', body)?.addEventListener('click', async () => {
    try {
      const { item } = await post('preview', { teamId: s.teamId });
      $('#d-shown', body).innerHTML = `<div class="alert info" style="margin-top:10px"><b>Saved version the OC sees</b>${item.ideas.map((i) => `<p style="margin-top:8px"><b>${esc(i.title)}</b></p><p class="prose">${esc(i.abstract)}</p><p>Document: ${i.document === 'yes' ? 'shown' : 'not shown'}</p>`).join('')}<p style="margin-top:8px">${esc(item.components.map((c) => c.name).join(', '))}</p></div>`;
    } catch (e) { toast(e.message, true); }
  });
}
