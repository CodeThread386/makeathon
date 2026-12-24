// Check-in, live: who has arrived, which teams are complete, payments, and the volunteers.
import { $, $$, api, downloadCsv, esc, fmt, plural, tag } from './core.js';
import { options, panel } from './panel.js';

const filter = { show: '', q: '' };

export const renderCheckin = panel({
  hash: '#/checkin', title: 'Check-in',
  desc: 'External participants only, once, when they first arrive. Updates by itself. Volunteers use <a href="/checkin" target="_blank">/checkin</a> on their phones.',
  every: 5000,
  load: async () => {
    const [o, r] = await Promise.all([api('/api/checkin', { action: 'overview' }), api('/api/review', { action: 'adminList' })]);
    return { ...o, volunteers: r.staff.filter((s) => s.role === 'volunteer') };
  },
  paint,
});

const state = (t) => { const n = t.members.filter((m) => m.at).length; return n === 0 ? 'missing' : n === t.members.length ? 'complete' : 'partly'; };
const LABEL = { complete: ['Complete', 'ok'], partly: ['Partly here', 'warn'], missing: ['Not arrived', 'bad'] };
const PAY = { paid: ['Paid', 'ok'], unpaid: ['Not paid', 'warn'] };

function paint(root, d, ui) {
  const people = d.teams.flatMap((t) => t.members);
  const count = (k) => d.teams.filter((t) => state(t) === k).length;
  root.innerHTML = `
    ${d.announced ? '' : '<div class="alert warn" style="margin-bottom:16px">Results are not announced yet, so nobody can be checked in.</div>'}
    <div class="tiles">
      <div class="tile"><div class="k">External participants arrived</div><div class="v">${people.filter((m) => m.at).length} / ${people.length}</div></div>
      <div class="tile"><div class="k">Teams complete</div><div class="v">${count('complete')}</div></div>
      <div class="tile"><div class="k">Partly here</div><div class="v">${count('partly')}</div></div>
      <div class="tile"><div class="k">Not arrived</div><div class="v">${count('missing')}</div></div>
      <div class="tile"><div class="k">Fees not marked paid</div><div class="v">${people.filter((m) => m.payment === 'unpaid').length}</div></div>
    </div>
    <div class="card"><h2>Shortlisted teams with external members</h2>
      <div class="toolbar"><input class="in q" id="c-q" type="search" placeholder="Team, team ID or person" value="${esc(filter.q)}">
        <select class="in" id="c-show">${options([['', 'All teams'], ['missing', 'Not arrived'], ['partly', 'Partly here'], ['complete', 'Complete'], ['unpaid', 'With unpaid fees']], filter.show)}</select>
        <button class="btn" type="button" id="c-csv">Export CSV</button></div>
      <div id="c-table"></div></div>
    <div class="card"><h2>Volunteers</h2><div class="pad"><form class="row" id="c-add"><input class="in" id="c-email" type="email" placeholder="their Google or email address" style="width:280px" required><button class="btn" type="submit">Add</button></form></div>
      <ul class="list">${d.volunteers.map((s) => `<li><span class="t">${esc(s.email)}</span><button class="btn sm" type="button" data-remove="${esc(s.email)}">Remove</button></li>`).join('') || '<li class="muted">Nobody yet. Admins can check people in too.</li>'}</ul></div>`;

  const table = () => {
    const q = filter.q.toLowerCase();
    const list = d.teams.filter((t) =>
      (!filter.show || (filter.show === 'unpaid' ? t.members.some((m) => m.payment === 'unpaid') : state(t) === filter.show))
      && (!q || [t.teamName, t.teamNo, ...t.members.map((m) => `${m.name} ${m.regNo || ''}`)].join(' ').toLowerCase().includes(q)));
    $('#c-table', root).innerHTML = list.length ? `<div class="table-wrap"><table class="tbl compact"><thead><tr>${['Team', 'Status', 'Member', 'Arrived', 'Fee'].map((h) => `<th class="plain">${h}</th>`).join('')}</tr></thead><tbody>${list.map((t) => t.members.map((m, i) => `<tr>
      ${i ? '' : `<td rowspan="${t.members.length}"><b>${t.teamNo ?? ''}</b> ${esc(t.teamName)}</td><td rowspan="${t.members.length}">${tag(...LABEL[state(t)])}<br><span class="muted">${t.members.filter((x) => x.at).length} of ${t.members.length}</span></td>`}
      <td>${esc(m.name)}</td><td>${m.at ? `${esc(fmt(m.at))}<br><span class="muted">${esc(m.by)}</span> <button class="btn sm" type="button" data-undo="${m.id}">Undo</button>` : `<button class="btn sm" type="button" data-in="${m.id}">Check in</button>`}</td>
      <td>${tag(...PAY[m.payment])} <button class="btn sm" type="button" data-pay="${m.id}" data-paid="${m.payment === 'paid' ? '' : '1'}">${m.payment === 'paid' ? 'Unmark' : 'Mark paid'}</button></td></tr>`).join('')).join('')}</tbody></table></div>`
      : '<div class="empty">No teams to show.</div>';
    $$('[data-in]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/checkin', 'checkin', { id: Number(b.dataset.in) })));
    $$('[data-undo]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/checkin', 'undo', { id: Number(b.dataset.undo) })));
    $$('[data-pay]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/checkin', 'pay', { id: Number(b.dataset.pay), paid: Boolean(b.dataset.paid) })));
  };
  table();
  $('#c-q', root).addEventListener('input', (e) => { filter.q = e.target.value; table(); });
  $('#c-show', root).addEventListener('input', (e) => { filter.show = e.target.value; table(); });
  $('#c-csv', root).addEventListener('click', () => downloadCsv('check-in', [
    ['Team ID', 'Team', 'Team status', 'Name', 'Registration number', 'Checked in at', 'Checked in by', 'Fee'],
    ...d.teams.flatMap((t) => t.members.map((m) => [t.teamNo, t.teamName, LABEL[state(t)][0], m.name, m.regNo, m.at, m.by, PAY[m.payment][0]])),
  ]));
  $('#c-add', root).addEventListener('submit', (e) => { e.preventDefault(); ui.run($('button', e.target), '/api/review', 'staffAdd', { email: $('#c-email', root).value, role: 'volunteer' }); });
  $$('[data-remove]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/review', 'staffRemove', { email: b.dataset.remove, role: 'volunteer' })));
}
