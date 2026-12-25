import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import { db } from './_lib/db.js';
import { EVENT } from './_lib/event.js';
import { HttpError, readJson, route } from './_lib/http.js';
import { requireSession } from './_lib/session.js';
import { eventReady } from './_lib/schema.js';
import { formatDeadline, submissionDeadline, submissionsOpen } from './_lib/settings.js';
import { announced, checkinLink, ensureTeamNumbers, ensureTokens } from './_lib/teams.js';
import { siteUrl } from './_lib/welcome.js';
import { profileOut, submissionOut } from './_lib/shape.js';
import {
  cleanComponents, cleanInviteCode, cleanProfile, cleanSubmission, cleanTeamName, cleanTrack,
} from './_lib/validate.js';

// No 0/O, 1/I/L: the code is read aloud and typed by hand.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newInviteCode = () => Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');

const violated = (error, constraint) =>
  error?.code === '23505' && (error.constraint === constraint || String(error.message).includes(constraint));

// Membership changes first lock the team's row, so two people joining a 4/5 team at the same moment go one after the
// other and the second sees a full team. Other teams are not held up. Returns the rows of the second statement.
async function withTeamLocked(teamId, build) {
  const [, rows] = await db().transaction(
    (sql) => [sql`SELECT id FROM teams WHERE id = ${teamId} FOR UPDATE`, build(sql)],
    { isolationLevel: 'ReadCommitted' }, // so the second statement sees what the previous holder of the lock did
  );
  return rows;
}

async function findParticipant(email) {
  const [p] = await db()`SELECT *, dob::text AS dob_text FROM participants WHERE email = ${email}`;
  return p ?? null;
}

// Everything /register shows for the signed-in person.
async function loadState(email, req) {
  const sql = db();
  const [deadline, several] = await Promise.all([submissionDeadline(), eventReady()]);
  const event = {
    ...EVENT, submissionsOpen: submissionsOpen(deadline), submissionsClose: deadline,
    submissionsMax: several ? EVENT.submissionsMax : 1, // one idea per team until "Run setup" has been pressed
  };
  const base = { event, email, profile: null, team: null };
  const p = await findParticipant(email);
  if (!p) return base;
  base.profile = profileOut(p);

  const [t] = await sql`
    SELECT t.* FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.participant_id = ${p.id}`;
  if (!t) return base;
  const [members, rows] = await Promise.all([
    sql`SELECT p.id, p.full_name, p.email, p.participant_type, p.affiliation, p.org_name, m.joined_at
        FROM team_members m JOIN participants p ON p.id = m.participant_id
        WHERE m.team_id = ${t.id} ORDER BY m.joined_at`,
    sql`SELECT * FROM submissions WHERE team_id = ${t.id} ORDER BY created_at`,
  ]);
  const submissions = rows.map(submissionOut);
  base.team = {
    id: t.id,
    name: t.name,
    inviteCode: t.invite_code,
    leaderId: t.leader_id,
    isLeader: t.leader_id === p.id,
    track: t.track,
    problemStatement: t.problem_statement,
    components: t.components ?? [],
    componentsUpdatedAt: t.components_updated_at,
    createdAt: t.created_at,
    members: members.map((m) => ({
      id: m.id,
      fullName: m.full_name,
      email: m.email,
      participantType: m.participant_type,
      affiliation: m.affiliation,
      orgName: m.org_name,
      isLeader: m.id === t.leader_id,
      joinedAt: m.joined_at,
    })),
    submissions,
    submission: submissions[0] ?? null, // for a page that was opened before teams could send several
  };
  Object.assign(base.team, await outcome(p, t, submissions, members.length, event.submissionsOpen, req));
  return base;
}

async function newTeamNumber(teamId) {
  await ensureTeamNumbers();
  const [team] = await db()`SELECT team_no FROM teams WHERE id = ${teamId}`;
  return team?.team_no ?? null;
}

// SVG, not PNG: 0.4 ms of work instead of 15, which counts when everyone opens their result at the same moment.
const qrImage = async (link) => `data:image/svg+xml;base64,${Buffer.from(await QRCode.toString(link, { type: 'svg', margin: 2 })).toString('base64')}`;

// What the team is told about its ideas. "Under review" until the admin announces; then each idea carries its own result
// and one shortlisted idea is enough for the team. A shortlisted member also gets the team ID, and an external one their
// own check-in QR code (VIT students do not check in).
async function outcome(p, t, submissions, size, open, req) {
  if (!(await eventReady())) return {};
  const [results, reviews] = await Promise.all([announced(), db()`
    SELECT r.submission_id, r.status, x.status AS team_status
    FROM reviews r JOIN team_results x ON x.team_id = r.team_id WHERE r.team_id = ${t.id}`]);
  if (results) for (const s of submissions) s.result = reviews.find((r) => r.submission_id === s.id)?.status ?? 'pending';
  const status = results ? reviews[0]?.team_status : null;
  if (status === 'shortlisted') {
    // the number and the token are made once; after that they are already in the rows read above
    const teamNo = t.team_no ?? (await newTeamNumber(t.id));
    if (p.affiliation !== 'external') return { result: 'shortlisted', teamNo, payment: 'free' };
    const [token, [arrived]] = await Promise.all([
      p.checkin_token ?? ensureTokens([p.id]).then((tokens) => tokens.get(p.id)),
      db()`SELECT at FROM checkins WHERE participant_id = ${p.id}`,
    ]);
    return {
      result: 'shortlisted', teamNo, qr: await qrImage(checkinLink(siteUrl(req), token)),
      checkedInAt: arrived?.at ?? null, payment: p.paid_at ? 'paid' : 'unpaid',
    };
  }
  if (status === 'rejected') return { result: 'rejected' };
  if (!submissions.length) return {};
  return { result: !open && size < EVENT.teamMin ? 'incomplete' : 'review' };
}

// Once results are out, a shortlisted team stays as it was reviewed. An admin can still change it from the console.
async function needUnlocked(teamId) {
  if (!teamId || !(await eventReady()) || !(await announced())) return;
  const [r] = await db()`SELECT 1 AS x FROM team_results WHERE team_id = ${teamId} AND status = 'shortlisted'`;
  if (r) throw new HttpError(409, 'Your team has been shortlisted, so its members can no longer change. Ask the organisers if you need to.');
}

// The signed-in participant and their team, for the actions below.
async function context(email) {
  const p = await findParticipant(email);
  if (!p) throw new HttpError(409, 'Save your profile first');
  const [m] = await db()`
    SELECT t.id, t.leader_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.participant_id = ${p.id}`;
  return { p, teamId: m?.id ?? null, isLeader: Boolean(m) && m.leader_id === p.id };
}

function needTeam(ctx) {
  if (!ctx.teamId) throw new HttpError(409, 'Create or join a team first');
}

function needLeader(ctx) {
  needTeam(ctx);
  if (!ctx.isLeader) throw new HttpError(403, 'Only your team leader can change this');
}

function needOpen(flag, what) {
  if (!EVENT[flag]) throw new HttpError(403, EVENT.registrationClosed ? `${what} closed on ${EVENT.registrationCloses}` : `${what} is closed`);
}

const memberId = (body) => {
  const id = Number(body.participantId);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Choose a team member');
  return id;
};

async function needSubmissionsOpen() {
  const deadline = await submissionDeadline(); // an admin can move it from the console
  if (!submissionsOpen(deadline)) throw new HttpError(403, `Submissions closed on ${formatDeadline(deadline)}`);
}

const ideaId = (value) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Choose an idea');
  return id;
};

const actions = {
  async profile(email, body) {
    // After the deadline nobody new can register, but people already in (an Unstop import, say) may finish their profile.
    if (!EVENT.registrationOpen && !(EVENT.registrationClosed && (await findParticipant(email)))) needOpen('registrationOpen', 'Registration');
    const r = cleanProfile(body.profile);
    await db()`
      INSERT INTO participants (
        email, full_name, phone, gender, dob, participant_type, affiliation, org_name, org_address,
        education_level, degree, branch, year_of_study, graduation_year, cgpa,
        vit_campus, vit_reg_no, vit_email, personal_email, residence, hostel_block, hostel_room, special_requirements)
      VALUES (
        ${email}, ${r.full_name}, ${r.phone}, ${r.gender}, ${r.dob}, ${r.participant_type}, ${r.affiliation},
        ${r.org_name}, ${r.org_address}, ${r.education_level}, ${r.degree}, ${r.branch}, ${r.year_of_study},
        ${r.graduation_year}, ${r.cgpa}, ${r.vit_campus}, ${r.vit_reg_no}, ${r.vit_email}, ${r.personal_email}, ${r.residence},
        ${r.hostel_block}, ${r.hostel_room}, ${r.special_requirements})
      ON CONFLICT (email) DO UPDATE SET
        full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, gender = EXCLUDED.gender, dob = EXCLUDED.dob,
        participant_type = EXCLUDED.participant_type, affiliation = EXCLUDED.affiliation,
        org_name = EXCLUDED.org_name, org_address = EXCLUDED.org_address,
        education_level = EXCLUDED.education_level, degree = EXCLUDED.degree, branch = EXCLUDED.branch,
        year_of_study = EXCLUDED.year_of_study, graduation_year = EXCLUDED.graduation_year, cgpa = EXCLUDED.cgpa,
        vit_campus = EXCLUDED.vit_campus, vit_reg_no = EXCLUDED.vit_reg_no, vit_email = EXCLUDED.vit_email,
        personal_email = EXCLUDED.personal_email,
        residence = EXCLUDED.residence, hostel_block = EXCLUDED.hostel_block, hostel_room = EXCLUDED.hostel_room,
        special_requirements = EXCLUDED.special_requirements, updated_at = now()`;
  },

  async createTeam(email, body) {
    needOpen('registrationOpen', 'Registration');
    const ctx = await context(email);
    if (ctx.teamId) throw new HttpError(409, 'You are already in a team. Leave it first to start another.');
    const name = cleanTeamName(body);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await db()`
          WITH t AS (
            INSERT INTO teams (name, invite_code, leader_id) VALUES (${name}, ${newInviteCode()}, ${ctx.p.id})
            RETURNING id)
          INSERT INTO team_members (team_id, participant_id) SELECT id, ${ctx.p.id} FROM t`;
        return;
      } catch (error) {
        if (violated(error, 'teams_invite_code_key')) continue;
        if (violated(error, 'teams_name_lower_key')) {
          throw new HttpError(409, 'That team name is taken. Try another.', { field: 'name' });
        }
        if (error?.code === '23505') throw new HttpError(409, 'You are already in a team');
        throw error;
      }
    }
    throw new HttpError(503, 'Could not create the team. Please try again.');
  },

  async joinTeam(email, body) {
    needOpen('registrationOpen', 'Registration');
    const ctx = await context(email);
    if (ctx.teamId) throw new HttpError(409, 'You are already in a team. Leave it first to join another.');
    const code = cleanInviteCode(body);
    const noSuchTeam = () => new HttpError(404, 'No team has that code. Check it with your team leader.', { field: 'code' });
    const [wanted] = await db()`SELECT id FROM teams WHERE invite_code = ${code}`;
    if (!wanted) throw noSuchTeam();
    await needUnlocked(wanted.id);
    let joined;
    try {
      joined = await withTeamLocked(wanted.id, (sql) => sql`
        INSERT INTO team_members (team_id, participant_id)
        SELECT t.id, ${ctx.p.id} FROM teams t
        WHERE t.id = ${wanted.id}
          AND (SELECT count(*) FROM team_members m WHERE m.team_id = t.id) < ${EVENT.teamMax}
        RETURNING team_id`);
    } catch (error) {
      if (error?.code === '23505') throw new HttpError(409, 'You are already in a team');
      throw error;
    }
    if (joined.length) return;
    const [team] = await db()`SELECT id FROM teams WHERE id = ${wanted.id}`; // it may have been deleted meanwhile
    if (!team) throw noSuchTeam();
    throw new HttpError(409, `That team is full (${EVENT.teamMax} of ${EVENT.teamMax})`, { field: 'code' });
  },

  async leaveTeam(email) {
    const ctx = await context(email);
    needTeam(ctx);
    await needUnlocked(ctx.teamId);
    const left = await withTeamLocked(ctx.teamId, (sql) => ctx.isLeader
      // a leader can leave only as the last member, which deletes the team
      ? sql`DELETE FROM teams WHERE id = ${ctx.teamId} AND leader_id = ${ctx.p.id}
              AND (SELECT count(*) FROM team_members WHERE team_id = ${ctx.teamId}) = 1
            RETURNING id`
      : sql`DELETE FROM team_members m WHERE m.team_id = ${ctx.teamId} AND m.participant_id = ${ctx.p.id}
              AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = m.team_id AND t.leader_id = ${ctx.p.id})
            RETURNING team_id`);
    if (!left.length) throw new HttpError(409, 'Make another member the leader before you leave');
  },

  async removeMember(email, body) {
    const ctx = await context(email);
    needLeader(ctx);
    const target = memberId(body);
    if (target === ctx.p.id) throw new HttpError(400, 'Use “Leave team” to leave');
    await needUnlocked(ctx.teamId);
    const removed = await withTeamLocked(ctx.teamId, (sql) => sql`
      DELETE FROM team_members m USING teams t
      WHERE m.team_id = t.id AND t.id = ${ctx.teamId} AND t.leader_id = ${ctx.p.id}
        AND m.participant_id = ${target} AND m.participant_id <> t.leader_id
      RETURNING m.participant_id`);
    if (!removed.length) throw new HttpError(404, 'That person is not in your team');
  },

  async makeLeader(email, body) {
    const ctx = await context(email);
    needLeader(ctx);
    const target = memberId(body);
    const moved = await withTeamLocked(ctx.teamId, (sql) => sql`
      UPDATE teams SET leader_id = ${target}, updated_at = now()
      WHERE id = ${ctx.teamId} AND leader_id = ${ctx.p.id}
        AND EXISTS (SELECT 1 FROM team_members WHERE team_id = ${ctx.teamId} AND participant_id = ${target})
      RETURNING id`);
    if (!moved.length) throw new HttpError(404, 'That person is not in your team');
  },

  async track(email, body) {
    needOpen('registrationOpen', 'Track selection');
    const ctx = await context(email);
    needLeader(ctx);
    const { track, problem_statement } = cleanTrack(body);
    await db()`
      UPDATE teams SET track = ${track}, problem_statement = ${problem_statement}, updated_at = now()
      WHERE id = ${ctx.teamId} AND leader_id = ${ctx.p.id}`;
  },

  async components(email, body) {
    needOpen('componentsOpen', 'The components form');
    const ctx = await context(email);
    needLeader(ctx);
    const items = cleanComponents(body);
    await db()`
      UPDATE teams SET components = ${JSON.stringify(items)}::jsonb, components_updated_at = now(), updated_at = now()
      WHERE id = ${ctx.teamId} AND leader_id = ${ctx.p.id}`;
  },

  // submissionId null adds an idea; a number changes that one.
  async submission(email, body) {
    await needSubmissionsOpen();
    const ctx = await context(email);
    needLeader(ctx);
    const s = cleanSubmission(body);
    if (!(await eventReady())) { // before migration 008 the table holds one idea per team
      await db()`
        INSERT INTO submissions (team_id, title, abstract, document_url, submitted_by)
        VALUES (${ctx.teamId}, ${s.title}, ${s.abstract}, ${s.document_url}, ${ctx.p.id})
        ON CONFLICT (team_id) DO UPDATE SET
          title = EXCLUDED.title, abstract = EXCLUDED.abstract, document_url = EXCLUDED.document_url,
          submitted_by = EXCLUDED.submitted_by, updated_at = now()`;
      return;
    }
    let id = null;
    if (body.submissionId) id = ideaId(body.submissionId);
    else if (body.submissionId !== null) { // a page opened before teams could send several gives no id: it means the first idea
      const [first] = await db()`SELECT id FROM submissions WHERE team_id = ${ctx.teamId} ORDER BY created_at LIMIT 1`;
      id = first?.id ?? null;
    }
    if (id) {
      const saved = await db()`
        UPDATE submissions SET title = ${s.title}, abstract = ${s.abstract}, document_url = ${s.document_url},
          track = ${s.track}, problem_statement = ${s.problem_statement}, submitted_by = ${ctx.p.id}, updated_at = now()
        WHERE id = ${id} AND team_id = ${ctx.teamId} RETURNING id`;
      if (!saved.length) throw new HttpError(404, 'That idea is no longer there. Reload the page.');
      return;
    }
    // under the team's lock, so pressing Submit in two tabs cannot go past the limit or save the same idea twice
    const added = await withTeamLocked(ctx.teamId, (sql) => sql`
      INSERT INTO submissions (team_id, title, abstract, document_url, track, problem_statement, submitted_by)
      SELECT t.id, ${s.title}, ${s.abstract}, ${s.document_url}, ${s.track}, ${s.problem_statement}, ${ctx.p.id} FROM teams t
      WHERE t.id = ${ctx.teamId}
        AND (SELECT count(*) FROM submissions x WHERE x.team_id = t.id) < ${EVENT.submissionsMax}
        AND NOT EXISTS (SELECT 1 FROM submissions x WHERE x.team_id = t.id AND lower(x.title) = lower(${s.title}))
      RETURNING id`);
    if (added.length) return;
    const [same] = await db()`SELECT 1 AS x FROM submissions WHERE team_id = ${ctx.teamId} AND lower(title) = lower(${s.title})`;
    if (same) throw new HttpError(409, 'Your team has already submitted an idea with this title', { field: 'title' });
    throw new HttpError(409, `A team can submit up to ${EVENT.submissionsMax} ideas. Edit or withdraw one first.`);
  },

  async withdrawSubmission(email, body) {
    await needSubmissionsOpen();
    const ctx = await context(email);
    needLeader(ctx);
    if (!(await eventReady())) throw new HttpError(409, 'Ideas cannot be withdrawn yet. Edit it instead.');
    const id = ideaId(body.submissionId);
    // submissions can be reopened after review began: a decision the OC has made is not thrown away
    const gone = await db()`
      DELETE FROM submissions s WHERE s.id = ${id} AND s.team_id = ${ctx.teamId}
        AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.submission_id = s.id AND r.status <> 'pending')
      RETURNING id`;
    if (gone.length) return;
    const [there] = await db()`SELECT 1 AS x FROM submissions WHERE id = ${id} AND team_id = ${ctx.teamId}`;
    if (!there) throw new HttpError(404, 'That idea is no longer there. Reload the page.');
    throw new HttpError(409, 'This idea has already been reviewed, so it cannot be withdrawn');
  },
};

// GET  /api/register                  -> the signed-in person's registration
// POST /api/register { action, ... }  -> runs one action, then returns the updated registration
export default route('register', {
  async GET(req) {
    const { email } = await requireSession(req);
    return loadState(email, req);
  },

  async POST(req) {
    const { email } = await requireSession(req);
    const body = await readJson(req, 24 * 1024);
    const action = Object.hasOwn(actions, body.action) ? actions[body.action] : null;
    if (!action) throw new HttpError(400, 'Unknown action');
    await action(email, body);
    return loadState(email, req);
  },
});
