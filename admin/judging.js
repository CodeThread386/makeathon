// Judging: rounds and their categories, judges and their codes, and the scores as they arrive.
import { $, $$, api, closeDialog, confirmDialog, copyText, downloadCsv, esc, openDialog, plural, tag, toast } from './core.js';
import { options, panel } from './panel.js';

let scope = 'overall';

export const renderJudging = panel({
  hash: '#/judging', title: 'Judging',
  desc: 'Judges use <a href="/judge" target="_blank">/judge</a> on their phones. A team\'s score in a round is the average of its judges; overall adds the rounds up.',
  every: 8000,
  load: () => api('/api/judge', { action: 'adminState' }),
  paint,
});

const link = (code) => `${location.origin}/judge#k=${code}`;
const STATUS = { draft: ['Not open', 'info'], open: ['Open', 'ok'], closed: ['Closed', 'bad'] };

function paint(root, d, ui) {
  if (scope !== 'overall' && !d.phases.some((p) => p.id === Number(scope))) scope = 'overall';
  const phase = d.phases.find((p) => p.id === Number(scope));
  root.innerHTML = `
    <div class="card"><h2>Rounds <button class="btn sm primary" type="button" id="j-new">Add a round</button></h2>
      <ul class="list">${d.phases.map((p) => `<li><span class="t"><b>${esc(p.name)}</b> ${tag(...STATUS[p.status])}<small>${p.categories.map((c) => `${esc(c.name)} (${c.max})`).join(', ')}${p.onlyTeams ? ` · only ${plural(p.onlyTeams.length, 'chosen team')}` : ''}</small></span>
        <span class="row">${p.status === 'open' ? `<button class="btn sm" type="button" data-status="closed" data-id="${p.id}">Close</button>` : `<button class="btn sm primary" type="button" data-status="open" data-id="${p.id}">${p.status === 'closed' ? 'Reopen' : 'Open'}</button>`}
        <button class="btn sm" type="button" data-edit="${p.id}">Edit</button><button class="btn sm danger" type="button" data-del="${p.id}">Delete</button></span></li>`).join('') || '<li class="muted">No rounds yet.</li>'}</ul></div>
    <div class="card"><h2>Judges</h2><div class="pad"><form class="row" id="j-add"><input class="in" id="j-name" placeholder="Judge's name" maxlength="60" style="width:260px" required><button class="btn" type="submit">Add judge</button></form>
      <p class="muted" style="margin-top:8px">Give each judge their code, or send them their personal link. No password.</p></div>
      <ul class="list">${d.judges.map((j) => `<li><span class="t"><b>${esc(j.name)}</b> ${j.active ? '' : tag('Disabled', 'bad')}<small class="mono">${esc(j.code)}</small></span>
        <span class="row"><button class="btn sm" type="button" data-link="${esc(j.code)}">Copy link</button><button class="btn sm" type="button" data-newcode="${j.id}">New code</button>
        <button class="btn sm" type="button" data-active="${j.id}" data-on="${j.active ? '' : '1'}">${j.active ? 'Disable' : 'Enable'}</button></span></li>`).join('') || '<li class="muted">No judges yet.</li>'}</ul></div>
    <div class="card"><h2>Scores</h2>
      <div class="toolbar"><select class="in" id="j-scope">${options([['overall', 'Overall'], ...d.phases.map((p) => [p.id, p.name])], scope)}</select>
        <button class="btn" type="button" id="j-csv">Export CSV</button></div>
      <div id="j-table"></div></div>`;

  const table = () => {
    const standings = scope === 'overall' ? d.overall : d.byPhase[scope] || [];
    const chosen = phase?.onlyTeams;
    const unjudged = d.teams.filter((t) => (!chosen || chosen.includes(t.id)) && !standings.some((r) => r.teamId === t.id));
    // in one round, every judge's card can be seen and corrected
    const cards = (teamId) => d.cards.filter((c) => c.teamId === teamId && c.phaseId === phase?.id);
    const cardRow = (c) => `<button class="btn sm" type="button" data-card="${c.judgeId}:${c.teamId}">${esc(c.judge)}: ${c.submitted ? c.total : 'marking…'}${phase ? ` <span class="muted">(${phase.categories.map((k) => c.marks[k.id] ?? '–').join(' / ')})</span>` : ''}</button>`;
    $('#j-table', root).innerHTML = `<div class="table-wrap"><table class="tbl compact"><thead><tr><th class="plain">Rank</th><th class="plain">Team</th><th class="plain">Score</th>${phase ? `<th class="plain">Judges (${phase.categories.map((c) => esc(c.name)).join(' / ')})</th>` : ''}</tr></thead><tbody>
      ${standings.map((r) => `<tr><td>${r.rank}</td><td><b>${r.teamNo ?? ''}</b> ${esc(r.team)}</td><td><b>${r.score}</b></td>${phase ? `<td class="wrap">${cards(r.teamId).map(cardRow).join(' ')}</td>` : ''}</tr>`).join('')}
      ${unjudged.map((t) => `<tr><td>—</td><td><b>${t.teamNo ?? ''}</b> ${esc(t.name)}</td><td>${tag('Not judged', 'warn')}</td>${phase ? `<td class="wrap">${cards(t.id).map(cardRow).join(' ')}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>${standings.length || unjudged.length ? '' : '<div class="empty">No shortlisted teams yet.</div>'}`;
    $$('[data-card]', root).forEach((b) => b.addEventListener('click', () => {
      const [judgeId, teamId] = b.dataset.card.split(':').map(Number);
      editCard(phase, d.cards.find((c) => c.judgeId === judgeId && c.teamId === teamId && c.phaseId === phase.id), ui);
    }));
  };
  table();

  $('#j-scope', root).addEventListener('input', (e) => { scope = e.target.value; ui.redraw(); });
  $('#j-new', root).addEventListener('click', () => editPhase(d, null, ui));
  $$('[data-edit]', root).forEach((b) => b.addEventListener('click', () => editPhase(d, d.phases.find((p) => p.id === Number(b.dataset.edit)), ui)));
  $$('[data-status]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/judge', 'phaseStatus', { id: Number(b.dataset.id), status: b.dataset.status })));
  $$('[data-del]', root).forEach((b) => b.addEventListener('click', async () => {
    if (await confirmDialog({ title: 'Delete this round?', danger: true, confirm: 'Delete', message: '<p>Only a round with no marks can be deleted.</p>' })) ui.run(b, '/api/judge', 'deletePhase', { id: Number(b.dataset.del) });
  }));
  $('#j-add', root).addEventListener('submit', (e) => { e.preventDefault(); ui.run($('button', e.target), '/api/judge', 'addJudge', { name: $('#j-name', root).value }); });
  $$('[data-link]', root).forEach((b) => b.addEventListener('click', () => copyText(link(b.dataset.link), 'Judge link copied')));
  $$('[data-newcode]', root).forEach((b) => b.addEventListener('click', async () => {
    if (await confirmDialog({ title: 'Make a new code?', confirm: 'New code', message: '<p>The old code and link stop working, and they are signed out.</p>' })) ui.run(b, '/api/judge', 'newJudgeCode', { id: Number(b.dataset.newcode) });
  }));
  $$('[data-active]', root).forEach((b) => b.addEventListener('click', () => ui.run(b, '/api/judge', 'judgeActive', { id: Number(b.dataset.active), active: Boolean(b.dataset.on) })));
  $('#j-csv', root).addEventListener('click', () => {
    const rows = [['Round', 'Team ID', 'Team', 'Judge', 'Category', 'Mark', 'Out of', 'Submitted']];
    for (const c of d.cards) {
      const p = d.phases.find((x) => x.id === c.phaseId);
      if (scope !== 'overall' && c.phaseId !== Number(scope)) continue;
      for (const k of p.categories) rows.push([p.name, c.teamNo, c.team, c.judge, k.name, c.marks[k.id], k.max, c.submitted ? 'yes' : 'no']);
    }
    downloadCsv('scores', rows);
  });
}

function editCard(phase, card, ui) {
  const body = openDialog(`${card.judge} → ${card.teamNo} ${card.team}`, `<form id="f-card">${phase.categories.map((c) => `
    <label class="lbl" for="m-${c.id}" style="margin-top:8px">${esc(c.name)} (out of ${c.max})</label><input class="in" id="m-${c.id}" type="number" min="0" max="${c.max}" step="0.5" value="${card.marks[c.id] ?? ''}">`).join('')}
    <p class="muted" style="margin-top:8px">The change is written in the activity log.</p>
    <div class="dlg-foot"><button class="btn danger" type="button" id="card-del">Remove this score</button><button class="btn primary" type="submit">Save marks</button></div></form>`);
  const send = async (button, payload) => { if (await ui.run(button, '/api/judge', 'editScore', { phaseId: phase.id, judgeId: card.judgeId, teamId: card.teamId, ...payload })) closeDialog(); };
  $('#f-card', body).addEventListener('submit', (e) => { e.preventDefault(); send($('[type=submit]', body), { marks: Object.fromEntries(phase.categories.map((c) => [c.id, $(`#m-${c.id}`, body).value])) }); });
  $('#card-del', body).addEventListener('click', (e) => send(e.currentTarget, { remove: true }));
}

function editPhase(d, phase, ui) {
  const row = (c = {}) => `<div class="row cat" data-id="${c.id || ''}" style="margin-top:6px"><input class="in c-name" placeholder="Category, e.g. Innovation" maxlength="60" value="${esc(c.name || '')}" style="flex:1 1 200px;width:auto"><input class="in c-max" type="number" min="1" max="1000" placeholder="Max" value="${c.max || ''}" style="width:90px"><button class="btn sm" type="button" data-x aria-label="Remove category">×</button></div>`;
  const only = new Set(phase?.onlyTeams || []);
  const body = openDialog(phase ? `Edit ${phase.name}` : 'New round', `<form id="f-phase">
    <label class="lbl" for="p-name">Name of the round</label><input class="in" id="p-name" maxlength="60" value="${esc(phase?.name || '')}" placeholder="Round 1" required>
    <label class="lbl" style="margin-top:12px">Categories and maximum marks</label><div id="cats">${(phase?.categories.length ? phase.categories : [{}]).map(row).join('')}</div>
    <button class="btn sm" type="button" id="p-cat" style="margin-top:8px">Add a category</button>
    <details style="margin-top:14px" ${only.size ? 'open' : ''}><summary>Only some teams (finalists)</summary><p class="muted">Tick none to judge every shortlisted team.</p>
      <div style="max-height:220px;overflow:auto">${d.teams.map((t) => `<label class="checkline" style="display:flex"><input type="checkbox" value="${t.id}" ${only.has(t.id) ? 'checked' : ''}> ${t.teamNo ?? ''} ${esc(t.name)}</label>`).join('')}</div></details>
    <div class="dlg-foot"><button class="btn primary" type="submit">Save round</button></div></form>`);
  const wire = () => $$('[data-x]', body).forEach((b) => { b.onclick = () => b.closest('.cat').remove(); });
  wire();
  $('#p-cat', body).addEventListener('click', () => { $('#cats', body).insertAdjacentHTML('beforeend', row()); wire(); });
  $('#f-phase', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    const categories = $$('.cat', body).map((r) => ({ id: r.dataset.id || null, name: $('.c-name', r).value.trim(), max: $('.c-max', r).value })).filter((c) => c.name || c.max);
    if (categories.some((c) => !c.name || !c.max)) return toast('Give every category a name and maximum marks', true);
    const ok = await ui.run($('[type=submit]', body), '/api/judge', 'savePhase', { id: phase?.id, name: $('#p-name', body).value, categories, onlyTeams: $$('input[type=checkbox]:checked', body).map((c) => Number(c.value)) });
    if (ok) closeDialog();
  });
}
