// The "Import from Unstop" page: choose a sheet, see exactly what would happen, then confirm.
import {
  $, $$, S, act, api, busy, downloadCsv, esc, fmt, pageHead, plural, tag, toast,
} from './core.js';
import { readSheet } from './sheet.js';
import { jobBusy, jobHtml, mail, mailReady, runJob, showPreview, welcomeCard, wireJob, wireWelcomeCard } from './welcome.js';

const imp = {
  stage: 'choose', // choose -> preview -> done
  filename: '', rows: null, skipIncomplete: false, sendEmails: true,
  preview: null, result: null, filter: 'all', error: '', loading: false,
};

const STATUS = {
  new: ['New', 'ok'],
  existing: ['Already registered', 'info'],
  duplicate: ['Repeated row', 'warn'],
  skipped: ['Skipped', 'warn'],
  invalid: ['Problem', 'bad'],
};

export function resetImport() {
  Object.assign(imp, { stage: 'choose', filename: '', rows: null, preview: null, result: null, filter: 'all', error: '', loading: false });
}
// (also while welcome emails are going out, so a background refresh never redraws the page over the progress bar)
export const importInProgress = () => imp.stage !== 'choose' || imp.loading || jobBusy();

export function renderImport(view) {
  view.innerHTML = pageHead({
    crumbs: [['Import from Unstop']],
    title: 'Import from Unstop',
    desc: 'Add everyone from your Unstop registrations sheet to the website in one go. Nobody is ever added twice, and you see exactly what will happen before anything changes.',
  }) + `<div id="imp-body"></div>`;
  paint();
}

function steps() {
  const at = { choose: 1, preview: 2, done: 3 }[imp.stage];
  const li = (n, label) => `<li class="${n === at ? 'on' : n < at ? 'done' : ''}"><b>${n < at ? '✓' : n}</b>${label}</li>`;
  return `<ol class="steps">${li(1, 'Choose the file')}${li(2, 'Check what will happen')}${li(3, 'Done')}</ol>`;
}

function setupCard() {
  if (S.D.setupDone) return '';
  return `<div class="alert bad" style="margin-bottom:16px"><b>One-time setup needed before the first import.</b>
    <p style="margin-top:4px">The import keeps a record of what Unstop said about each person, so the database needs a few new tables. This takes a second and is safe to repeat. It does not change any existing registration.</p>
    <div class="row"><button class="btn primary" type="button" id="b-setup">Run setup</button><span class="muted">If it fails, run <span class="mono">db/migrations/004_unstop_import.sql</span> in the Neon SQL editor instead.</span></div></div>`;
}

function paint() {
  const el = $('#imp-body');
  if (!el) return;
  el.innerHTML = setupCard() + steps() + (imp.error ? `<div class="alert bad" role="alert" style="margin-bottom:16px">${esc(imp.error)}</div>` : '') +
    (imp.loading ? `<div class="card"><div class="pad"><span class="spin"></span> Reading the file and checking it against the website…</div></div>` : imp.stage === 'choose' ? chooseHtml() : reviewHtml());
  wire();
}

function chooseHtml() {
  return `${jobHtml()}<div class="card"><h2>1. Choose the Unstop file</h2><div class="pad">
      <label class="drop" id="drop"><input type="file" id="file" accept=".csv,.tsv,.txt,.xlsx" hidden>
        <b>Drop the file here, or click to choose it</b>
        <span class="muted">The registrations export from Unstop. Excel (.xlsx) and CSV both work.</span></label>
      <div class="checkline" style="margin-top:14px"><input type="checkbox" id="skip-inc" ${imp.skipIncomplete ? 'checked' : ''}>
        <label for="skip-inc">Leave out people whose Unstop status is <b>Incomplete</b> <span class="muted">(leave this unticked to bring everyone in)</span></label></div>
    </div></div>
    ${welcomeCard()}
    <div class="card"><h2>How the import works</h2><div class="pad"><ul class="help">
      <li><b>People are matched by email.</b> Anyone already on the website is skipped, so importing the same sheet again, or a newer one, never creates a second copy. Their details are never overwritten.</li>
      <li><b>Teams come across too.</b> Each Unstop team becomes a team on the website, led by the person Unstop marks as Team Leader. If someone from that team already has a team here, the others join it. A team holds at most ${S.D.event.teamMax} people.</li>
      <li><b>Unstop does not send everything.</b> Date of birth, CGPA, year of study and hostel details are missing. People sign in with the same email, see what we already know, and fill in the rest. Until then they show as <i>Needs details</i>.</li>
      <li>Working professionals are skipped, because only students and research scholars can take part.</li>
      <li>Keep the downloaded sheet outside the project folder and delete it when you are done: it holds everyone's phone number and email.</li>
    </ul></div></div>
    ${historyHtml()}`;
}

function historyHtml() {
  const runs = S.D.activity.filter((a) => a.action === 'import');
  if (!runs.length) return '';
  return `<div class="card"><h2>Previous imports</h2><div class="table-wrap" style="max-height:none"><table class="tbl compact">
    <thead><tr><th class="plain">When</th><th class="plain">By</th><th class="plain">File</th><th class="plain">New people</th><th class="plain">Already there</th><th class="plain">Teams made</th><th class="plain">Left out</th></tr></thead><tbody>
    ${runs.map((a) => { const s = (a.detail && a.detail.summary) || {}; return `<tr><td>${esc(fmt(a.at))}</td><td>${esc(a.admin)}</td><td>${esc((a.detail && a.detail.file) || '')}</td><td class="num">${esc(s.new ?? '')}</td><td class="num">${esc((s.existing ?? 0) + (s.duplicate ?? 0))}</td><td class="num">${esc(s.newTeams ?? '')}</td><td class="num">${esc((s.skipped ?? 0) + (s.invalid ?? 0))}</td></tr>`; }).join('')}
    </tbody></table></div></div>`;
}

function filterRows(rows) {
  switch (imp.filter) {
    case 'all': return rows;
    case 'warn': return rows.filter((r) => r.warnings.length);
    default: return rows.filter((r) => r.status === imp.filter);
  }
}

function reviewHtml() {
  const out = imp.stage === 'done' ? imp.result : imp.preview;
  const s = out.summary;
  const done = imp.stage === 'done';
  const tile = (k, v, sub) => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}</div>`;
  const tiles = `<div class="tiles">
    ${tile(done ? 'People added' : 'New people', s.new, done ? 'now on the website' : 'will be added')}
    ${tile('Already registered', s.existing, 'left as they are')}
    ${tile('Repeated rows', s.duplicate, 'same email twice in the file')}
    ${tile('Left out', s.skipped + s.invalid, `${s.skipped} skipped · ${s.invalid} with a problem`)}
    ${tile(done ? 'Teams made' : 'Teams to make', s.newTeams, s.joinedTeams ? `+ ${plural(s.joinedTeams, 'existing team')} get members` : '')}
    ${tile('Need to finish profile', s.needDetails, 'sign in to add the rest')}
  </div>`;
  const counts = { all: out.rows.length, new: s.new, existing: s.existing, duplicate: s.duplicate, skipped: s.skipped, invalid: s.invalid, warn: out.rows.filter((r) => r.warnings.length).length };
  const chip = (key, label) => (counts[key] || key === 'all' ? `<button type="button" class="chip" data-filter="${key}" aria-pressed="${imp.filter === key}">${esc(label)} (${counts[key]})</button>` : '');
  const rows = filterRows(out.rows);
  const banner = done
    ? `<div class="alert ok" style="margin-bottom:16px"><b>Done.</b> ${plural(s.new, 'new person', 'new people')} added to the website${s.newTeams ? `, in ${plural(s.newTeams, 'new team')}` : ''}. ${s.notAdded ? `${plural(s.notAdded, 'person', 'people')} could not be put in a team (it was full). ` : ''}Nothing that was already there was changed.
        <div class="row"><a class="btn primary" href="#/participants?src=unstop">See the imported people</a><a class="btn" href="#/teams?src=unstop">See the teams</a><button class="btn" type="button" id="b-report">Download the report</button><button class="btn" type="button" id="b-again">Import another file</button></div></div>`
    : `<div class="alert info" style="margin-bottom:16px"><b>${esc(imp.filename)}</b>: ${plural(out.rows.length, 'row')} read. Nothing has been changed yet. Look through the list below, then press Import.</div>`;
  const table = rows.length
    ? `<div class="table-wrap" style="max-height:none"><table class="tbl compact"><thead><tr><th class="plain">Row</th><th class="plain">Name</th><th class="plain">Email</th><th class="plain">Unstop team</th><th class="plain">What happens</th><th class="plain">Team</th><th class="plain">Notes</th></tr></thead><tbody>
      ${rows.slice(0, 500).map((r) => {
        const [label, kind] = STATUS[r.status] || [r.status, ''];
        const notes = [...r.warnings, ...(r.needs.length && r.status === 'new' ? [`Will need: ${r.needs.join(', ')}`] : [])];
        return `<tr><td class="num">${r.n}</td><td><b>${esc(r.name)}</b></td><td class="mono">${esc(r.email)}</td><td>${esc(r.teamName || '')}${r.unstopTeamId ? ` <span class="faint mono">${esc(r.unstopTeamId)}</span>` : ''}${r.role ? `<br><span class="faint">${esc(r.role)}</span>` : ''}</td>
          <td class="wrap">${tag(label, kind)} <span class="muted">${esc(r.reason)}</span></td><td class="wrap">${esc(r.team)}</td><td class="wrap muted">${notes.map(esc).join('<br>')}</td></tr>`;
      }).join('')}</tbody></table></div>${rows.length > 500 ? `<div class="more muted">Showing the first 500 of ${rows.length} rows. The report download has all of them.</div>` : ''}`
    : `<div class="empty">No rows in this view</div>`;
  const can = s.new + s.existing > 0;
  const bar = done ? '' : `<div class="sticky-bar"><span>${s.new ? `Ready to add <b>${plural(s.new, 'new person', 'new people')}</b>${s.newTeams ? ` and <b>${plural(s.newTeams, 'team')}</b>` : ''}.` : (can ? 'Nobody new in this file. Importing will only refresh the Unstop status of people already registered.' : 'There is nothing to import from this file.')}</span>
      <span class="row"><button class="btn" type="button" id="b-cancel">Choose another file</button><button class="btn primary" type="button" id="b-go" ${can ? '' : 'disabled'}>${s.new ? `Import ${plural(s.new, 'person', 'people')}` : 'Update records'}</button></span></div>`;
  return `${banner}${done ? jobHtml() : emailOption(s)}${tiles}
    <div class="card"><div class="toolbar"><div class="chips">${chip('all', 'All')}${chip('new', 'New')}${chip('existing', 'Already registered')}${chip('duplicate', 'Repeated')}${chip('skipped', 'Skipped')}${chip('invalid', 'Problems')}${chip('warn', 'With warnings')}</div>
      ${done ? '' : `<span class="count"><label class="checkline"><input type="checkbox" id="skip-inc" ${imp.skipIncomplete ? 'checked' : ''}> Leave out Unstop "Incomplete"</label></span>`}</div>${table}${bar}</div>`;
}

// preview stage: whether the new people get the welcome email right after the import
function emailOption(s) {
  if (!s.new) return '';
  const ready = mailReady();
  const why = !mail().configured
    ? 'Email is not set up on the server yet, so nobody will be emailed. Import now, and send it from this page once email is set up.'
    : 'One more setup step is needed for emails: see the Welcome email box on the first screen.';
  return `<div class="card" style="margin-bottom:16px"><div class="pad">
    <label class="checkline"><input type="checkbox" id="send-welcome" ${ready && imp.sendEmails ? 'checked' : ''} ${ready ? '' : 'disabled'}>
      <span><b>Email the ${plural(s.new, 'new person', 'new people')} a welcome message</b> right after the import. <span class="muted">Thank you for registering, plus a button to finish the rest on the website.</span> <button class="link" type="button" id="see-mail">See the email</button></span></label>
    ${ready ? '' : `<p class="muted" style="margin-top:6px">${why}</p>`}</div></div>`;
}

function report(out) {
  return [['Row', 'Name', 'Email', 'Phone', 'Unstop team id', 'Unstop team', 'Role', 'Unstop status', 'Result', 'Why', 'Team', 'Warnings', 'Still needs'],
    ...out.rows.map((r) => [r.n, r.name, r.email, r.phone, r.unstopTeamId, r.teamName, r.role, r.regStatus, (STATUS[r.status] || [r.status])[0], r.reason, r.team, r.warnings.join('; '), r.needs.join('; ')])];
}

async function runPreview() {
  imp.loading = true; imp.error = ''; paint();
  try {
    const r = await api('/api/admin', { action: 'importPreview', rows: imp.rows, skipIncomplete: imp.skipIncomplete });
    imp.preview = r.preview; imp.stage = 'preview'; imp.filter = 'all';
  } catch (e) {
    imp.error = e.message; imp.stage = 'choose'; imp.rows = null;
  }
  imp.loading = false; paint();
}

async function chooseFile(file) {
  if (!file) return;
  imp.error = ''; imp.loading = true; paint();
  try {
    const rows = await readSheet(file);
    if (rows.length > 3000) throw new Error(`This file has ${rows.length} people. Import at most 3000 at a time.`);
    imp.rows = rows; imp.filename = file.name;
  } catch (e) {
    imp.error = e.message || 'That file could not be read.'; imp.loading = false; paint(); return;
  }
  await runPreview();
}

function wire() {
  const el = $('#imp-body');
  wireJob(el, paint);
  wireWelcomeCard(el, paint);
  $('#send-welcome', el)?.addEventListener('change', (e) => { imp.sendEmails = e.target.checked; });
  $('#see-mail', el)?.addEventListener('click', () => showPreview());
  $('#b-setup', el)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { await act('setup'); paint(); } catch (err) { imp.error = err.message; paint(); }
  }));
  const file = $('#file', el);
  if (file) file.addEventListener('change', () => chooseFile(file.files[0]));
  const drop = $('#drop', el);
  if (drop) {
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => chooseFile(e.dataTransfer.files[0]));
  }
  const skip = $('#skip-inc', el);
  if (skip) skip.addEventListener('change', () => { imp.skipIncomplete = skip.checked; if (imp.rows && imp.stage === 'preview') runPreview(); });
  $$('[data-filter]', el).forEach((b) => b.addEventListener('click', () => { imp.filter = b.dataset.filter; paint(); }));
  $('#b-cancel', el)?.addEventListener('click', () => { resetImport(); paint(); });
  $('#b-again', el)?.addEventListener('click', () => { resetImport(); paint(); window.scrollTo(0, 0); });
  $('#b-report', el)?.addEventListener('click', () => downloadCsv('unstop-import-report', report(imp.result)));
  $('#b-go', el)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const r = await act('importCommit', { rows: imp.rows, skipIncomplete: imp.skipIncomplete, filename: imp.filename }, { quiet: true });
      imp.result = r.result; imp.stage = 'done'; imp.filter = 'all';
      toast(r.message);
      paint();
      // the welcome email goes to the people who were just added (and only them)
      const added = r.result.newIds || [];
      if (imp.sendEmails && mailReady() && added.length) runJob(added, { repaint: paint });
      window.scrollTo(0, 0);
    } catch (err) { imp.error = err.message; paint(); }
  }));
}
