import { randomInt } from 'node:crypto';
import { campaignDetail, mailInfo, mailLog, previewMail, retryCampaign, sendBatch, startCampaign, testMail } from './_lib/bulk.js';
import { db } from './_lib/db.js';
import { EVENT } from './_lib/event.js';
import { HttpError, readJson, route } from './_lib/http.js';
import { mailConfigured, mailFrom } from './_lib/mail.js';
import { bulkReady, eventReady, runSetup, schemaReady, welcomeReady } from './_lib/schema.js';
import { formatDeadline, setSetting } from './_lib/settings.js';
import { requireSession } from './_lib/session.js';
import { profileOut, submissionOut } from './_lib/shape.js';
import { commit, log, preview } from './_lib/unstop.js';
import { cleanProfilePatch, cleanTeamName, cleanTeamPatch } from './_lib/validate.js';
import { BATCH, previewFor, sendTest, sendWelcome, siteUrl } from './_lib/welcome.js';

// Only the addresses in ADMIN_EMAILS (see api/_lib/event.js) get past this.
async function requireAdmin(req) {
  const session = await requireSession(req);
  if (!session.admin) throw new HttpError(403, 'This account does not have admin access');
  return session;
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newInviteCode = () => Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
const violated = (error, constraint) =>
  error?.code === '23505' && (error.constraint === constraint || String(error.message).includes(constraint));

function id(value, what) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Choose a ${what}`);
  return n;
}

async function needSetup() {
  if (!(await schemaReady())) {
    throw new HttpError(409, 'The one-time database setup has not been run yet. Press "Run setup" on the Import page.');
  }
}

// the welcome email needs migration 005 and a mail server
async function needMail() {
  if (!mailConfigured()) {
    throw new HttpError(409, 'Email is not set up on the server yet. Add the SMTP settings (SMTP_HOST, SMTP_USER, SMTP_PASS) in Vercel, then try again.');
  }
  if (!(await welcomeReady())) {
    throw new HttpError(409, 'One more setup step is needed for emails. Press "Run setup" on the Import page.');
  }
}

// GET /api/admin -> everything the dashboard shows
async function everything(session) {
  const sql = db();
  const ready = await schemaReady();
  const welcomeSetup = ready && (await welcomeReady());
  const eventSetup = ready && (await eventReady());
  const [participants, teams, submissions, subscribers, unstop, activity] = await Promise.all([
    sql`SELECT p.*, p.dob::text AS dob_text, m.team_id
        FROM participants p LEFT JOIN team_members m ON m.participant_id = p.id
        ORDER BY p.created_at DESC`,
    sql`SELECT t.*, (SELECT count(*) FROM team_members m WHERE m.team_id = t.id)::int AS member_count
        FROM teams t ORDER BY t.created_at DESC`,
    sql`SELECT * FROM submissions ORDER BY created_at`,
    sql`SELECT email, created_at FROM subscribers ORDER BY created_at DESC`,
    ready ? sql`SELECT * FROM unstop_registrations ORDER BY last_imported_at DESC` : [],
    ready ? sql`SELECT id, at, admin_email, action, summary, CASE WHEN action = 'import' THEN detail END AS detail
                FROM admin_log ORDER BY at DESC LIMIT 2000` : [],
  ]);
  return {
    event: EVENT,
    admin: session.email,
    generatedAt: new Date().toISOString(),
    setupDone: ready,
    eventSetupDone: eventSetup, // review, check-in and judging need migrations 007 to 009
    // the welcome email: is a mail server set up, and has migration 005 been applied
    mail: { configured: mailConfigured(), from: mailFrom(), setupDone: welcomeSetup },
    participants: participants.map((p) => ({ ...profileOut(p), teamId: p.team_id, welcomeEmailedAt: p.welcome_emailed_at ?? null, welcomeError: p.welcome_error ?? null })),
    teams: teams.map((t) => ({
      id: t.id,
      name: t.name,
      inviteCode: t.invite_code,
      leaderId: t.leader_id,
      memberCount: t.member_count,
      track: t.track,
      problemStatement: t.problem_statement,
      components: t.components ?? [],
      componentsUpdatedAt: t.components_updated_at,
      source: t.source ?? 'website',
      unstopTeamId: t.unstop_team_id ?? null,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      submissions: submissions.filter((s) => s.team_id === t.id).map(submissionOut),
    })),
    subscribers: subscribers.map((s) => ({ email: s.email, createdAt: s.created_at })),
    unstop: unstop.map((u) => ({
      email: u.email,
      participantId: u.participant_id,
      unstopTeamId: u.unstop_team_id,
      teamName: u.team_name,
      role: u.role,
      fullName: u.full_name,
      phone: u.phone,
      gender: u.gender,
      location: u.location,
      userType: u.user_type,
      course: u.course,
      specialization: u.specialization,
      graduationYear: u.graduation_year,
      organisation: u.organisation,
      refCode: u.ref_code,
      regStatus: u.reg_status,
      registeredAt: u.registered_at,
      firstImportedAt: u.first_imported_at,
      lastImportedAt: u.last_imported_at,
    })),
    activity: activity.map((a) => ({ id: a.id, at: a.at, admin: a.admin_email, action: a.action, summary: a.summary, detail: a.detail ?? null })),
  };
}

async function needBulk() {
  if (!(await schemaReady()) || !(await bulkReady())) throw new HttpError(409, 'Press "Run setup" first; it adds the tables this page needs.');
}

const importOptions = (body) => ({ skipIncomplete: body.skipIncomplete === true });

const actions = {
  // ----- the Unstop import -----
  async setup(admin) {
    const ok = await runSetup();
    if (!ok) throw new HttpError(500, 'The setup ran but the tables are still not complete. Run db/migrations/004_unstop_import.sql in the Neon SQL editor.');
    await log(admin, 'setup', 'Ran the database setup');
    return { message: 'Setup finished' };
  },

  async importPreview(admin, body) {
    await needSetup();
    return { preview: await preview(body.rows, importOptions(body)) };
  },

  async importCommit(admin, body) {
    await needSetup();
    const result = await commit(body.rows, importOptions(body), admin, typeof body.filename === 'string' ? body.filename : '');
    return { result, message: `Imported ${result.summary.new} new participant${result.summary.new === 1 ? '' : 's'}` };
  },

  // ----- the welcome email -----
  // What the email looks like (for one person, or a made-up one). Nothing is sent.
  async welcomePreview(admin, body, req) {
    const mail = await previewFor(body.id == null ? null : id(body.id, 'participant'), req);
    if (!mail) throw new HttpError(404, 'That participant no longer exists');
    return { mail: { subject: mail.subject, html: mail.html, text: mail.text, to: mail.to, sample: mail.sample } };
  },

  // A copy to the admin's own inbox, to see it in a real mail app.
  async welcomeTest(admin, body, req) {
    await needMail();
    let mail;
    try {
      mail = await sendTest(admin, body.id == null ? null : id(body.id, 'participant'), req);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, `The mail server refused it: ${String(error?.response || error?.message || 'unknown error').slice(0, 160)}`);
    }
    if (!mail) throw new HttpError(404, 'That participant no longer exists');
    await log(admin, 'welcome-test', `Sent themselves a test of the welcome email`);
    return { message: `Test email sent to ${admin}. Check the inbox (and spam).` };
  },

  // The next few people. The console calls this repeatedly, so a long list never runs into a time limit.
  async sendWelcome(admin, body, req) {
    await needMail();
    if (!Array.isArray(body.ids) || !body.ids.length) throw new HttpError(400, 'Choose who to email');
    if (body.ids.length > BATCH) throw new HttpError(400, `Send to at most ${BATCH} people at a time`);
    const ids = body.ids.map((n) => id(n, 'participant'));
    const result = await sendWelcome(ids, { force: body.force === true, req });
    if (result.sent.length || result.failed.length) {
      await log(admin, 'welcome-email',
        `Welcome email: ${result.sent.length} sent${result.failed.length ? `, ${result.failed.length} failed` : ''}`,
        { sent: result.sent.map((p) => p.name), failed: result.failed.map((p) => ({ name: p.name, error: p.error })) });
    }
    return { result };
  },

  // ----- bulk email -----
  async mailInfo() {
    if (!(await schemaReady()) || !(await bulkReady())) return { ready: false };
    return { ready: true, ...(await mailInfo()) };
  },

  async mailLog() {
    if (!(await schemaReady()) || !(await bulkReady())) return { log: [] };
    return { log: await mailLog() };
  },

  async mailPreview(admin, body, req) {
    await needBulk();
    return { mail: await previewMail(body, siteUrl(req)) };
  },

  async mailTest(admin, body, req) {
    await needBulk();
    await testMail(body, admin, siteUrl(req));
    return { message: `Test email sent to ${admin}. Check the inbox (and spam).` };
  },

  async mailStart(admin, body) {
    await needBulk();
    const c = await startCampaign(body, admin);
    await log(admin, 'bulk-email', `Started the email "${c.subject}" to ${c.category} (${c.total} people)`, { campaignId: c.campaignId });
    return { campaignId: c.campaignId, total: c.total };
  },

  async mailBatch(admin, body, req) {
    await needBulk();
    const campaignId = id(body.campaignId, 'send');
    const result = await sendBatch(campaignId, siteUrl(req));
    if (result.claimed && (result.stopped || !result.remaining)) {
      await log(admin, 'bulk-email', `${result.stopped ? 'Paused' : 'Finished'} the email "${result.subject}"`, { campaignId });
    }
    return { result };
  },

  async mailRetry(admin, body) {
    await needBulk();
    const campaignId = id(body.campaignId, 'send');
    const count = await retryCampaign(campaignId);
    if (count) await log(admin, 'bulk-email', `Retrying ${count} failed email${count === 1 ? '' : 's'}`, { campaignId });
    return { count };
  },

  async mailCampaign(admin, body) {
    await needBulk();
    return { campaign: await campaignDetail(id(body.campaignId, 'send')) };
  },

  // The date {deadline} shows, and after which teams can no longer submit.
  async setDeadline(admin, body) {
    await needBulk();
    const at = new Date(String(body.deadline ?? ''));
    if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 2026 || at.getUTCFullYear() > 2028) throw new HttpError(400, 'Enter a valid date and time');
    await setSetting('submission_deadline', at.toISOString(), admin);
    await log(admin, 'deadline', `Set the submission deadline to ${formatDeadline(at.toISOString())}`);
    return { message: `Submissions now close on ${formatDeadline(at.toISOString())}` };
  },

  // ----- people -----
  async updateParticipant(admin, body) {
    const pid = id(body.id, 'participant');
    const patch = cleanProfilePatch(body.patch);
    const columns = Object.keys(patch); // only names from the validator's fixed list
    const [before] = await db()`SELECT full_name FROM participants WHERE id = ${pid}`;
    if (!before) throw new HttpError(404, 'That participant no longer exists');
    try {
      const sets = columns.map((c, i) => `${c} = $${i + 1}`).join(', ');
      await db().query(`UPDATE participants SET ${sets}, updated_at = now() WHERE id = $${columns.length + 1}`, [...columns.map((c) => patch[c]), pid]);
    } catch (error) {
      if (error?.code === '23505') throw new HttpError(409, 'Another participant already uses that email', { field: 'email' });
      throw error;
    }
    await log(admin, 'edit-participant', `Edited ${before.full_name}: ${columns.join(', ')}`, { id: pid, fields: columns });
    return { message: 'Saved' };
  },

  async deleteParticipant(admin, body) {
    const pid = id(body.id, 'participant');
    const sql = db();
    const [p] = await sql`SELECT full_name, email FROM participants WHERE id = ${pid}`;
    if (!p) throw new HttpError(404, 'That participant no longer exists');
    const [t] = await sql`
      SELECT t.id, t.name, (SELECT count(*) FROM team_members m WHERE m.team_id = t.id)::int AS n
      FROM teams t WHERE t.leader_id = ${pid}`;
    if (t && t.n > 1) {
      throw new HttpError(409, `${p.full_name} leads "${t.name}", which has ${t.n - 1} other member${t.n === 2 ? '' : 's'}. Make someone else the leader first, or delete the team.`);
    }
    // a one-person team goes with its leader
    await sql`
      WITH gone AS (DELETE FROM teams WHERE leader_id = ${pid} RETURNING id)
      DELETE FROM participants WHERE id = ${pid}`;
    await log(admin, 'delete-participant', `Deleted ${p.full_name} (${p.email})${t ? ` and their team "${t.name}"` : ''}`, { id: pid, email: p.email });
    return { message: `${p.full_name} deleted` };
  },

  // teamId null takes the person out of their team
  async moveParticipant(admin, body) {
    const pid = id(body.participantId, 'participant');
    const target = body.teamId == null || body.teamId === '' ? null : id(body.teamId, 'team');
    const sql = db();
    const [p] = await sql`SELECT full_name FROM participants WHERE id = ${pid}`;
    if (!p) throw new HttpError(404, 'That participant no longer exists');
    const [cur] = await sql`
      SELECT m.team_id, t.name, t.leader_id, (SELECT count(*) FROM team_members x WHERE x.team_id = t.id)::int AS n
      FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.participant_id = ${pid}`;
    if (cur && cur.team_id === target) return { message: 'Already in that team' };
    if (cur && cur.leader_id === pid && cur.n > 1) {
      throw new HttpError(409, `${p.full_name} leads "${cur.name}". Make someone else the leader first.`);
    }
    let dest = null;
    if (target) {
      [dest] = await sql`SELECT t.id, t.name, (SELECT count(*) FROM team_members x WHERE x.team_id = t.id)::int AS n FROM teams t WHERE t.id = ${target}`;
      if (!dest) throw new HttpError(404, 'That team no longer exists');
      if (dest.n >= EVENT.teamMax) throw new HttpError(409, `"${dest.name}" is full (${EVENT.teamMax} of ${EVENT.teamMax}). Remove someone first.`);
    }
    if (!cur && !dest) return { message: 'They have no team already' };
    await db().transaction((q) => [
      // the leader of a one-person team goes with the team; anyone else just leaves it
      ...(!cur ? [] : cur.leader_id === pid ? [q`DELETE FROM teams WHERE id = ${cur.team_id}`] : [q`DELETE FROM team_members WHERE participant_id = ${pid}`]),
      ...(dest ? [q`INSERT INTO team_members (team_id, participant_id) VALUES (${dest.id}, ${pid})`] : []),
    ]);
    await log(admin, 'move-participant', dest ? `Put ${p.full_name} in "${dest.name}"` : `Took ${p.full_name} out of "${cur?.name}"`, { participantId: pid, teamId: target });
    return { message: dest ? `${p.full_name} is now in ${dest.name}` : `${p.full_name} has no team now` };
  },

  // ----- teams -----
  async createTeam(admin, body) {
    const leaderId = id(body.leaderId, 'leader');
    const name = cleanTeamName(body);
    const sql = db();
    const [p] = await sql`
      SELECT p.full_name, EXISTS (SELECT 1 FROM team_members m WHERE m.participant_id = p.id) AS in_team
      FROM participants p WHERE p.id = ${leaderId}`;
    if (!p) throw new HttpError(404, 'That participant no longer exists');
    if (p.in_team) throw new HttpError(409, `${p.full_name} is already in a team`);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await sql`
          WITH t AS (INSERT INTO teams (name, invite_code, leader_id) VALUES (${name}, ${newInviteCode()}, ${leaderId}) RETURNING id)
          INSERT INTO team_members (team_id, participant_id) SELECT id, ${leaderId} FROM t`;
        await log(admin, 'create-team', `Created team "${name}" led by ${p.full_name}`, { leaderId });
        return { message: `Team "${name}" created` };
      } catch (error) {
        if (violated(error, 'teams_invite_code_key')) continue;
        if (violated(error, 'teams_name_lower_key')) throw new HttpError(409, 'That team name is taken. Try another.', { field: 'name' });
        throw error;
      }
    }
    throw new HttpError(503, 'Could not create the team. Please try again.');
  },

  async updateTeam(admin, body) {
    const tid = id(body.id, 'team');
    const patch = cleanTeamPatch(body);
    const columns = Object.keys(patch); // name, track, problem_statement only
    const [before] = await db()`SELECT name FROM teams WHERE id = ${tid}`;
    if (!before) throw new HttpError(404, 'That team no longer exists');
    try {
      const sets = columns.map((c, i) => `${c} = $${i + 1}`).join(', ');
      await db().query(`UPDATE teams SET ${sets}, updated_at = now() WHERE id = $${columns.length + 1}`, [...columns.map((c) => patch[c]), tid]);
    } catch (error) {
      if (violated(error, 'teams_name_lower_key')) throw new HttpError(409, 'That team name is taken. Try another.', { field: 'name' });
      throw error;
    }
    await log(admin, 'edit-team', `Edited team "${before.name}": ${columns.join(', ')}`, { id: tid, fields: columns });
    return { message: 'Saved' };
  },

  async makeLeader(admin, body) {
    const tid = id(body.teamId, 'team');
    const pid = id(body.participantId, 'participant');
    const [moved] = await db()`
      UPDATE teams SET leader_id = ${pid}, updated_at = now()
      WHERE id = ${tid} AND EXISTS (SELECT 1 FROM team_members WHERE team_id = ${tid} AND participant_id = ${pid})
      RETURNING name, (SELECT full_name FROM participants WHERE id = ${pid}) AS leader`;
    if (!moved) throw new HttpError(404, 'That person is not in this team');
    await log(admin, 'make-leader', `${moved.leader} is now the leader of "${moved.name}"`, { teamId: tid, participantId: pid });
    return { message: `${moved.leader} is now the team leader` };
  },

  async deleteTeam(admin, body) {
    const tid = id(body.id, 'team');
    const [t] = await db()`DELETE FROM teams WHERE id = ${tid} RETURNING name`;
    if (!t) throw new HttpError(404, 'That team no longer exists');
    await log(admin, 'delete-team', `Deleted team "${t.name}" (its members stay registered)`, { id: tid });
    return { message: `Team "${t.name}" deleted` };
  },
};

// GET  /api/admin                  -> everything the dashboard shows
// POST /api/admin { action, ... }  -> one change (see `actions`), then the dashboard reloads
export default route('admin', {
  async GET(req) {
    return everything(await requireAdmin(req));
  },

  async POST(req) {
    const session = await requireAdmin(req);
    // a sheet of a few hundred people is a few hundred kilobytes; only admins get this far
    const body = await readJson(req, 3.5 * 1024 * 1024);
    const action = Object.hasOwn(actions, body.action) ? actions[body.action] : null;
    if (!action) throw new HttpError(400, 'Unknown action');
    return action(session.email, body, req);
  },
});
