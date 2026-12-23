// Adds the people in an Unstop registrations sheet to the site.
//
//   buildPlan(records, state, options)  pure: decides, row by row, what an import would do (no database)
//   preview(rows, options)              reads the database, returns the plan (writes nothing)
//   commit(rows, options, admin)        reads the database, then writes the plan
//
// The sheet is matched to the site by email, so importing the same sheet (or a newer one) twice never
// adds anyone twice. Nobody who already registered has their details changed: the import only adds.
import { randomInt } from 'node:crypto';
import { db } from './db.js';
import { EVENT } from './event.js';
import { HttpError } from './http.js';
import { FIELD_LABELS, missingProfileFields } from './validate.js';

export const MAX_ROWS = 3000;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const clean = (value, max = 300) => String(value ?? '').replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, max);
const headerKey = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const last10 = (phone) => String(phone ?? '').replace(/\D/g, '').slice(-10);

// ---------- reading the sheet ----------

// Unstop's column names (after lower-casing and dropping punctuation) and a few likely variants.
const COLUMNS = {
  teamId: ['teamid'],
  teamName: ['teamname'],
  role: ['candidaterole', 'role', 'teamrole'],
  name: ['candidatesname', 'candidatename', 'name', 'fullname', 'participantname'],
  email: ['candidatesemail', 'candidateemail', 'email', 'emailid', 'emailaddress', 'participantemail'],
  phone: ['candidatesmobile', 'candidatemobile', 'mobile', 'mobilenumber', 'phone', 'phonenumber', 'contactnumber'],
  gender: ['candidatesgender', 'candidategender', 'gender'],
  location: ['candidateslocation', 'candidatelocation', 'location', 'city'],
  userType: ['usertype', 'candidatetype'],
  course: ['course', 'degree', 'program', 'programme'],
  specialization: ['specialization', 'specialisation', 'branch', 'stream'],
  gradYear: ['yearofgraduation', 'graduationyear', 'passoutyear'],
  organisation: ['candidatesorganisation', 'candidatesorganization', 'candidateorganisation', 'organisation', 'organization', 'college', 'institute', 'institution'],
  regTime: ['registrationtime', 'registeredon', 'registrationdate', 'registeredat'],
  regStatus: ['regstatus', 'registrationstatus', 'status'],
  refCode: ['refcode', 'referralcode', 'referral'],
};
const REQUIRED_COLUMNS = { email: 'Candidate\'s Email', name: 'Candidate\'s Name' };

function mapColumns(rows) {
  const headers = new Set();
  for (const row of rows.slice(0, 5)) for (const key of Object.keys(row)) headers.add(key);
  const byKey = new Map([...headers].map((h) => [headerKey(h), h]));
  const found = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    const hit = names.find((n) => byKey.has(n));
    if (hit) found[field] = byKey.get(hit);
  }
  const missing = Object.entries(REQUIRED_COLUMNS).filter(([field]) => !found[field]).map(([, label]) => label);
  return { found, missing, headers: [...headers] };
}

// Raw sheet rows (objects keyed by the header text) -> clean records, one per row, in file order.
export function readRecords(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'The file has no rows to import');
  if (rows.length > MAX_ROWS) throw new HttpError(400, `The file has ${rows.length} rows; import at most ${MAX_ROWS} at a time`);
  const objects = rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  const { found, missing, headers } = mapColumns(objects);
  if (missing.length) {
    throw new HttpError(400, `This does not look like an Unstop registrations sheet: no "${missing.join('" or "')}" column. ` +
      `The columns found were: ${headers.slice(0, 12).join(', ') || 'none'}.`);
  }
  const get = (row, field) => (found[field] ? clean(row[found[field]]) : '');
  return objects.map((row, i) => {
    const regTime = get(row, 'regTime');
    const when = regTime ? new Date(regTime) : null;
    return {
      n: i + 2, // the row number in the spreadsheet (row 1 is the header)
      teamId: get(row, 'teamId').slice(0, 40),
      teamName: get(row, 'teamName').slice(0, 120),
      role: get(row, 'role').slice(0, 40),
      name: get(row, 'name').slice(0, 80),
      email: get(row, 'email').toLowerCase().slice(0, 254),
      phone: get(row, 'phone').slice(0, 20),
      gender: get(row, 'gender').slice(0, 30),
      location: get(row, 'location').slice(0, 120),
      userType: get(row, 'userType').slice(0, 60),
      course: get(row, 'course').slice(0, 120),
      specialization: get(row, 'specialization').slice(0, 100),
      gradYear: get(row, 'gradYear').slice(0, 10),
      organisation: get(row, 'organisation').slice(0, 120),
      refCode: get(row, 'refCode').slice(0, 60),
      regStatus: get(row, 'regStatus').slice(0, 40),
      registeredAt: when && !Number.isNaN(when.getTime()) ? when.toISOString() : null,
    };
  });
}

// ---------- turning a sheet row into a participant ----------

const VIT_MAIL = /@(vitapstudent|vitstudent|vitbhopal|vitap|vit)\.ac\.in$/i;
const VIT_NAME = /vellore institute of technology|\bvit[\s-]*(ap|bhopal|chennai|vellore|amaravati)\b/i;

function campusOf(org, mail) {
  if (/\bvit[\s-]*ap\b|andhra|amaravati/i.test(org) || /@vitap(student)?\.ac\.in$/i.test(mail)) return 'AP (Amaravati)';
  if (/bhopal/i.test(org) || /@vitbhopal\.ac\.in$/i.test(mail)) return 'Bhopal';
  if (/chennai/i.test(org)) return 'Chennai';
  if (/vellore/i.test(org)) return 'Vellore';
  return null;
}

function levelOf(course) {
  const c = course.toLowerCase();
  if (/ph\.?\s?d|doctor/.test(c)) return 'PhD';
  if (/diploma/.test(c)) return 'Diploma';
  if (/\b(m\.?\s?tech|m\.?\s?sc|mba|mca|m\.?\s?com|m\.?\s?arch|m\.?\s?phil|master|post\s?graduate|pg)\b/.test(c)) return 'Postgraduate';
  if (/\b(b\.?\s?tech|b\.?\s?e|b\.?\s?sc|b\.?\s?a|b\.?\s?com|bca|bba|b\.?\s?arch|bachelor|under\s?graduate|ug)\b/.test(c)) return 'Undergraduate';
  return null;
}

function genderOf(value) {
  const g = value.trim().toLowerCase();
  if (/^f/.test(g)) return 'Female';
  if (/^m/.test(g)) return 'Male';
  if (/^(o|non|trans)/.test(g)) return 'Non-binary';
  return 'Prefer not to say';
}

// Who can take part: students and research scholars. Working professionals cannot (see api/_lib/validate.js).
function eligibility(record) {
  const type = record.userType.toLowerCase();
  if (/professional|working|employee|company|corporate/.test(type)) return { ok: false, reason: 'Working professionals cannot take part' };
  return { ok: true };
}

export function deriveParticipant(r) {
  const warnings = [];
  const level = levelOf(r.course);
  const researcher = level === 'PhD' || /research|scholar|phd/i.test(r.userType);
  const type = researcher ? 'researcher' : 'student';
  const internal = VIT_NAME.test(r.organisation) || VIT_MAIL.test(r.email);
  const campus = internal ? campusOf(r.organisation, r.email) : null;
  const vitMail = VIT_MAIL.test(r.email);
  const reg = r.email.match(/(\d{2}[a-z]{3}\d{4,5})/i);
  const year = /^\d{4}$/.test(r.gradYear) && Number(r.gradYear) >= 1960 && Number(r.gradYear) <= 2035 ? Number(r.gradYear) : null;

  let educationLevel = level;
  if (type === 'student' && level && !EVENT.studentLevels.includes(level)) {
    warnings.push(`${level} students are not eligible (undergraduate or postgraduate only)`);
    educationLevel = null;
  }
  if (/school/i.test(r.userType)) warnings.push('Listed as a school student on Unstop');

  const participant = {
    email: r.email,
    full_name: r.name,
    phone: r.phone.replace(/[^\d+]/g, ''),
    gender: genderOf(r.gender),
    participant_type: type,
    affiliation: internal ? 'internal' : 'external',
    org_name: internal && campus ? `VIT ${campus}` : r.organisation,
    education_level: educationLevel,
    degree: r.course.replace(/\s*\(.*$/, '').slice(0, 80) || null,
    branch: r.specialization || null,
    graduation_year: year,
    vit_campus: campus,
    vit_reg_no: internal && reg ? reg[1].toUpperCase() : null,
    vit_email: internal && vitMail ? r.email : null,
    personal_email: internal && vitMail ? null : r.email,
    location: r.location || null,
    // not on the sheet: the person adds these when they sign in and finish their profile
    dob: null, org_address: null, year_of_study: null, cgpa: null, residence: null, hostel_block: null, hostel_room: null,
  };
  const needs = missingProfileFields(participant);
  return { participant, needs, warnings };
}

// ---------- deciding what an import would do ----------

function teamNameFor(record, taken) {
  let name = record.teamName.replace(/[^\p{L}\p{N} .&'_-]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+/u, '');
  const fallback = `Team ${record.teamId}`;
  if (name.length < 3) name = fallback;
  name = name.slice(0, 40).trim();
  if (taken.has(name.toLowerCase())) name = `${name.slice(0, 40 - record.teamId.length - 1)} ${record.teamId}`.trim();
  if (taken.has(name.toLowerCase())) name = `${fallback} ${randomInt(100, 999)}`;
  taken.add(name.toLowerCase());
  return name;
}

const isLeader = (row) => /leader|captain/i.test(row.record.role);

/**
 * @param records  readRecords() output
 * @param state    { people, phones, unstop, teams } as loaded by loadState()
 * @param options  { skipIncomplete }
 */
export function buildPlan(records, state, options = {}) {
  const teamMax = EVENT.teamMax;
  const alias = new Map(); // any email a person is known by -> that person
  for (const p of state.people) {
    for (const e of [p.personal_email, p.vit_email, p.email]) if (e) alias.set(String(e).toLowerCase(), p);
  }
  const phones = new Map();
  for (const p of state.phones) {
    const key = last10(p.d);
    if (key.length === 10) phones.set(key, p);
  }
  const unstopByEmail = new Map(state.unstop.map((u) => [u.email, u]));
  const teamById = new Map(state.teams.map((t) => [t.id, { ...t }]));
  const teamByUnstopId = new Map([...teamById.values()].filter((t) => t.unstop_team_id).map((t) => [t.unstop_team_id, t]));
  const takenNames = new Set(state.teams.map((t) => t.name.toLowerCase()));

  const seenEmail = new Map();
  const seenPhone = new Map();
  const rows = [];
  for (const record of records) {
    const row = {
      record, n: record.n, name: record.name, email: record.email, phone: record.phone, org: record.organisation,
      unstopTeamId: record.teamId, teamName: record.teamName, role: record.role, regStatus: record.regStatus,
      status: 'new', reason: '', warnings: [], team: '', needs: [], person: null, derived: null,
    };
    rows.push(row);

    if (!record.email || !EMAIL.test(record.email)) { Object.assign(row, { status: 'invalid', reason: 'The email is missing or not valid' }); continue; }
    if (record.name.length < 2) { Object.assign(row, { status: 'invalid', reason: 'The name is missing' }); continue; }
    if (seenEmail.has(record.email)) {
      Object.assign(row, { status: 'duplicate', reason: `Same email as row ${seenEmail.get(record.email)} in this file` });
      continue;
    }
    seenEmail.set(record.email, record.n);
    const eligible = eligibility(record);
    if (!eligible.ok) { Object.assign(row, { status: 'skipped', reason: eligible.reason }); continue; }
    if (options.skipIncomplete && /incomplete/i.test(record.regStatus)) {
      Object.assign(row, { status: 'skipped', reason: 'Marked Incomplete on Unstop' });
      continue;
    }

    const person = alias.get(record.email) ?? null;
    row.person = person;
    if (person) {
      row.status = 'existing';
      row.reason = person.source === 'unstop' ? 'Already imported earlier' : 'Already registered on the website';
      if (String(person.email).toLowerCase() !== record.email) row.reason += ` (as ${person.email})`;
      const before = unstopByEmail.get(record.email);
      if (before && (before.reg_status ?? '') !== record.regStatus) {
        row.warnings.push(`Unstop status changed: ${before.reg_status || 'none'} → ${record.regStatus || 'none'}`);
      }
    } else {
      const { participant, needs, warnings } = deriveParticipant(record);
      row.derived = participant;
      row.needs = needs;
      row.warnings.push(...warnings);
      row.reason = 'Will be added';
    }

    const key = last10(record.phone);
    if (key.length === 10) {
      const other = phones.get(key);
      if (other && other.id !== person?.id) row.warnings.push(`Same phone number as ${other.full_name} (already registered)`);
      const earlier = seenPhone.get(key);
      if (earlier) row.warnings.push(`Same phone number as row ${earlier} in this file`);
      else seenPhone.set(key, record.n);
    }
  }

  // ----- teams -----
  const groups = new Map();
  for (const row of rows) {
    if ((row.status !== 'new' && row.status !== 'existing') || !row.unstopTeamId) continue;
    if (!groups.has(row.unstopTeamId)) groups.set(row.unstopTeamId, []);
    groups.get(row.unstopTeamId).push(row);
  }
  const teams = [];
  for (const [unstopTeamId, members] of groups) {
    members.sort((a, b) => Number(isLeader(b)) - Number(isLeader(a)) || a.n - b.n);
    const inATeam = (row) => row.status === 'existing' && row.person.team_id != null;
    const nameOf = (id) => teamById.get(id)?.name ?? 'another team';
    let team = teamByUnstopId.get(unstopTeamId) ?? null;
    let link = false;
    if (!team) {
      // someone in this Unstop team is already in a team on the website: add the rest to it
      const candidates = members.filter(inATeam).map((m) => teamById.get(m.person.team_id)).filter((t) => t && !t.unstop_team_id);
      team = candidates[0] ?? null;
      link = Boolean(team);
      if (team) team.unstop_team_id = unstopTeamId; // a second Unstop team cannot claim the same site team
    }
    const queue = members.filter((m) => !inATeam(m));

    for (const m of members) {
      if (inATeam(m) && (!team || m.person.team_id !== team.id)) m.team = `Already in team "${nameOf(m.person.team_id)}"`;
      if (inATeam(m) && team && m.person.team_id === team.id) m.team = `Already in "${team.name}"`;
    }
    if (!queue.length) continue; // everyone is already in a team: nothing to add

    const entry = { unstopTeamId, action: team ? 'join' : 'create', link, add: [], notAdded: [], leaderEmail: null, name: null, teamId: null };
    if (team) {
      entry.teamId = team.id;
      entry.name = team.name;
      const room = Math.max(0, teamMax - team.n);
      entry.add = queue.slice(0, room);
      entry.notAdded = queue.slice(room);
      team.n += entry.add.length;
    } else {
      const leader = queue.find(isLeader) ?? queue[0];
      const ordered = [leader, ...queue.filter((m) => m !== leader)];
      entry.name = teamNameFor(members[0].record, takenNames);
      entry.add = ordered.slice(0, teamMax);
      entry.notAdded = ordered.slice(teamMax);
      entry.leaderEmail = leader.email;
    }
    for (const m of entry.add) m.team = entry.action === 'create' ? `New team "${entry.name}"${m.email === entry.leaderEmail ? ' (leader)' : ''}` : `Joins "${entry.name}"`;
    for (const m of entry.notAdded) m.team = `"${entry.name}" is full: not added to a team`;
    teams.push({ ...entry, add: entry.add.map((m) => m.email), notAdded: entry.notAdded.map((m) => m.email) });
  }

  const count = (status) => rows.filter((r) => r.status === status).length;
  const summary = {
    rows: rows.length,
    new: count('new'),
    existing: count('existing'),
    duplicate: count('duplicate'),
    skipped: count('skipped'),
    invalid: count('invalid'),
    newTeams: teams.filter((t) => t.action === 'create').length,
    joinedTeams: teams.filter((t) => t.action === 'join').length,
    added: teams.reduce((n, t) => n + t.add.length, 0),
    notAdded: teams.reduce((n, t) => n + t.notAdded.length, 0),
    needDetails: rows.filter((r) => r.status === 'new' && r.needs.length).length,
    warned: rows.filter((r) => r.warnings.length).length,
  };
  return { rows, teams, summary };
}

// What the browser shows for each row.
export function rowsOut(plan) {
  return plan.rows.map((r) => ({
    n: r.n, name: r.name, email: r.email, phone: r.phone, org: r.org, unstopTeamId: r.unstopTeamId, teamName: r.teamName,
    role: r.role, regStatus: r.regStatus, status: r.status, reason: r.reason, warnings: r.warnings, team: r.team,
    needs: r.needs.map((k) => FIELD_LABELS[k] ?? k),
  }));
}

// ---------- reading what the site already has ----------

async function loadState(records) {
  const sql = db();
  const emails = JSON.stringify([...new Set(records.map((r) => r.email).filter((e) => EMAIL.test(e)))]);
  const [people, phones, unstop, teams] = await Promise.all([
    sql`SELECT p.id, p.email, p.vit_email, p.personal_email, p.full_name, p.source, m.team_id
        FROM participants p LEFT JOIN team_members m ON m.participant_id = p.id
        WHERE lower(p.email) IN (SELECT jsonb_array_elements_text(${emails}::jsonb))
           OR lower(p.vit_email) IN (SELECT jsonb_array_elements_text(${emails}::jsonb))
           OR lower(p.personal_email) IN (SELECT jsonb_array_elements_text(${emails}::jsonb))`,
    sql`SELECT id, full_name, regexp_replace(phone, '\\D', '', 'g') AS d FROM participants`,
    sql`SELECT email, reg_status FROM unstop_registrations WHERE email IN (SELECT jsonb_array_elements_text(${emails}::jsonb))`,
    sql`SELECT t.id, t.name, t.invite_code, t.unstop_team_id, t.leader_id,
               (SELECT count(*) FROM team_members m WHERE m.team_id = t.id)::int AS n FROM teams t`,
  ]);
  return { people, phones, unstop, teams };
}

export async function preview(rows, options) {
  const records = readRecords(rows);
  const plan = buildPlan(records, await loadState(records), options);
  return { summary: plan.summary, rows: rowsOut(plan), teams: plan.teams };
}

// ---------- writing ----------

const json = (value) => JSON.stringify(value);

function newCode(taken) {
  for (;;) {
    const code = Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    if (!taken.has(code)) { taken.add(code); return code; }
  }
}

export async function commit(rows, options, admin, filename = '') {
  const records = readRecords(rows);
  const state = await loadState(records);
  const plan = buildPlan(records, state, options);
  const sql = db();
  const byEmail = new Map(plan.rows.map((r) => [r.email, r]));

  // 1. people who are new to the site
  const fresh = plan.rows.filter((r) => r.status === 'new').map((r) => r.derived);
  if (fresh.length) {
    await sql`
      INSERT INTO participants (email, full_name, phone, gender, participant_type, affiliation, org_name, education_level,
                                degree, branch, graduation_year, vit_campus, vit_reg_no, vit_email, personal_email, location, source)
      SELECT r.email, r.full_name, r.phone, r.gender, r.participant_type, r.affiliation, r.org_name, r.education_level,
             r.degree, r.branch, r.graduation_year, r.vit_campus, r.vit_reg_no, r.vit_email, r.personal_email, r.location, 'unstop'
      FROM jsonb_to_recordset(${json(fresh)}::jsonb) AS r(
        email text, full_name text, phone text, gender text, participant_type text, affiliation text, org_name text,
        education_level text, degree text, branch text, graduation_year int, vit_campus text, vit_reg_no text,
        vit_email text, personal_email text, location text)
      ON CONFLICT (email) DO NOTHING`;
  }

  // 2. every person's id, whether new or already there
  const wanted = plan.rows.filter((r) => r.status === 'new' || r.status === 'existing')
    .map((r) => (r.person ? String(r.person.email).toLowerCase() : r.email));
  const idRows = wanted.length
    ? await sql`SELECT id, lower(email) AS email FROM participants WHERE lower(email) IN (SELECT jsonb_array_elements_text(${json([...new Set(wanted)])}::jsonb))`
    : [];
  const idOf = new Map(idRows.map((p) => [p.email, p.id]));
  const personEmail = (row) => (row.person ? String(row.person.email).toLowerCase() : row.email);
  const idFor = (row) => idOf.get(personEmail(row));

  // 3. the teams
  const codes = new Set(state.teams.map((t) => t.invite_code));
  const createdTeams = new Map(); // unstop team id -> team id
  const toCreate = plan.teams.filter((t) => t.action === 'create')
    .map((t) => ({ name: t.name, code: newCode(codes), leader_id: idOf.get(personEmail(byEmail.get(t.leaderEmail))), unstop_team_id: t.unstopTeamId }))
    .filter((t) => t.leader_id);
  if (toCreate.length) {
    const made = await sql`
      INSERT INTO teams (name, invite_code, leader_id, unstop_team_id, source)
      SELECT t.name, t.code, t.leader_id, t.unstop_team_id, 'unstop'
      FROM jsonb_to_recordset(${json(toCreate)}::jsonb) AS t(name text, code text, leader_id int, unstop_team_id text)
      ON CONFLICT DO NOTHING
      RETURNING id, unstop_team_id`;
    for (const t of made) createdTeams.set(t.unstop_team_id, t.id);
  }
  const links = plan.teams.filter((t) => t.action === 'join' && t.link).map((t) => ({ team_id: t.teamId, uid: t.unstopTeamId }));
  if (links.length) {
    await sql`
      UPDATE teams SET unstop_team_id = x.uid
      FROM jsonb_to_recordset(${json(links)}::jsonb) AS x(team_id int, uid text)
      WHERE teams.id = x.team_id AND teams.unstop_team_id IS NULL`;
  }

  // 4. who goes in which team (a full team stops taking people, whatever the sheet says)
  const members = [];
  for (const t of plan.teams) {
    const teamId = t.action === 'create' ? createdTeams.get(t.unstopTeamId) : t.teamId;
    if (!teamId) continue;
    t.add.forEach((email, i) => {
      const participantId = idFor(byEmail.get(email));
      if (participantId) members.push({ team_id: teamId, participant_id: participantId, ord: i + 1, email, unstop_team_id: t.unstopTeamId });
    });
  }
  const placed = new Set();
  if (members.length) {
    const done = await sql`
      INSERT INTO team_members (team_id, participant_id)
      SELECT x.team_id, x.participant_id
      FROM jsonb_to_recordset(${json(members)}::jsonb) AS x(team_id int, participant_id int, ord int)
      WHERE (SELECT count(*) FROM team_members m WHERE m.team_id = x.team_id) + x.ord <= ${EVENT.teamMax}
      ON CONFLICT DO NOTHING
      RETURNING team_id, participant_id`;
    for (const d of done) placed.add(`${d.team_id}:${d.participant_id}`);
  }
  // a team made by this import that ended up empty (someone joined another team meanwhile) is not kept
  const emptied = [...createdTeams.values()];
  if (emptied.length) {
    await sql`
      DELETE FROM teams WHERE id IN (SELECT jsonb_array_elements_text(${json(emptied)}::jsonb)::int)
        AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = teams.id)`;
  }

  // 5. what Unstop said about each person (kept, and refreshed on every later import)
  const kept = plan.rows.filter((r) => r.status === 'new' || r.status === 'existing').map((r) => ({
    email: r.email, person_email: personEmail(r), unstop_team_id: r.unstopTeamId || null, team_name: r.teamName || null,
    role: r.role || null, full_name: r.name, phone: r.phone || null, gender: r.record.gender || null, location: r.record.location || null,
    user_type: r.record.userType || null, course: r.record.course || null, specialization: r.record.specialization || null,
    graduation_year: r.record.gradYear || null, organisation: r.org || null, ref_code: r.record.refCode || null,
    reg_status: r.regStatus || null, registered_at: r.record.registeredAt,
  }));
  if (kept.length) {
    await sql`
      INSERT INTO unstop_registrations (email, participant_id, unstop_team_id, team_name, role, full_name, phone, gender, location,
                                        user_type, course, specialization, graduation_year, organisation, ref_code, reg_status, registered_at)
      SELECT r.email, p.id, r.unstop_team_id, r.team_name, r.role, r.full_name, r.phone, r.gender, r.location,
             r.user_type, r.course, r.specialization, r.graduation_year, r.organisation, r.ref_code, r.reg_status, r.registered_at
      FROM jsonb_to_recordset(${json(kept)}::jsonb) AS r(
        email text, person_email text, unstop_team_id text, team_name text, role text, full_name text, phone text, gender text,
        location text, user_type text, course text, specialization text, graduation_year text, organisation text, ref_code text,
        reg_status text, registered_at timestamptz)
      LEFT JOIN participants p ON lower(p.email) = r.person_email
      ON CONFLICT (email) DO UPDATE SET
        participant_id = COALESCE(EXCLUDED.participant_id, unstop_registrations.participant_id),
        unstop_team_id = EXCLUDED.unstop_team_id, team_name = EXCLUDED.team_name, role = EXCLUDED.role,
        full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, gender = EXCLUDED.gender, location = EXCLUDED.location,
        user_type = EXCLUDED.user_type, course = EXCLUDED.course, specialization = EXCLUDED.specialization,
        graduation_year = EXCLUDED.graduation_year, organisation = EXCLUDED.organisation, ref_code = EXCLUDED.ref_code,
        reg_status = EXCLUDED.reg_status, registered_at = EXCLUDED.registered_at, last_imported_at = now()`;
  }

  // what really happened, for the report
  for (const t of plan.teams) {
    const teamId = t.action === 'create' ? createdTeams.get(t.unstopTeamId) : t.teamId;
    for (const email of t.add) {
      const row = byEmail.get(email);
      if (!teamId || !placed.has(`${teamId}:${idFor(row)}`)) {
        row.team = `Could not be added to "${t.name}" (the team filled up or they joined another team)`;
        t.notAdded.push(email);
      }
    }
    t.add = t.add.filter((email) => teamId && placed.has(`${teamId}:${idFor(byEmail.get(email))}`));
  }
  const summary = {
    ...plan.summary,
    newTeams: plan.teams.filter((t) => t.action === 'create' && t.add.length).length,
    joinedTeams: plan.teams.filter((t) => t.action === 'join' && t.add.length).length,
    added: plan.teams.reduce((n, t) => n + t.add.length, 0),
    notAdded: plan.teams.reduce((n, t) => n + t.notAdded.length, 0),
  };
  const out = rowsOut(plan);
  await log(admin, 'import',
    `Imported ${summary.new} new participant${summary.new === 1 ? '' : 's'}${filename ? ` from ${clean(filename, 80)}` : ''}`,
    {
      file: clean(filename, 120),
      summary,
      problems: out.filter((r) => r.status !== 'new' && r.status !== 'existing').slice(0, 100)
        .map((r) => ({ row: r.n, name: r.name, email: r.email, status: r.status, reason: r.reason })),
    });
  // who was newly added, so the console can offer them the welcome email
  const newIds = plan.rows.filter((r) => r.status === 'new').map((r) => idFor(r)).filter(Boolean);
  return { summary, rows: out, teams: plan.teams, newIds };
}

// ---------- the admin activity log ----------

// Never lets a logging problem undo or hide the change that was just made.
export async function log(admin, action, summary, detail = null) {
  try {
    await db()`INSERT INTO admin_log (admin_email, action, summary, detail) VALUES (${admin}, ${action}, ${summary}, ${detail ? json(detail) : null}::jsonb)`;
  } catch (error) {
    console.error('admin log failed:', error?.code || error?.name || 'unknown error');
  }
}
