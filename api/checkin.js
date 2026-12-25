// Check-in at the venue, for external participants only, once, when they first arrive. Volunteers find a person by their QR code or by searching, and check them in one at a time.
// The primary key on checkins means several volunteers can work at once without anyone being counted twice.
import { db } from './_lib/db.js';
import { HttpError, readJson, route } from './_lib/http.js';
import { posId, requireAdmin, requireRole, text } from './_lib/roles.js';
import { announced } from './_lib/teams.js';
import { log } from './_lib/unstop.js';

const PERSON = `
  SELECT p.id, p.full_name, p.affiliation, p.vit_reg_no, p.paid_at, t.id AS team_id, t.name AS team_name, t.team_no,
         r.status, c.at AS in_at, c.by AS in_by
  FROM participants p
  LEFT JOIN team_members m ON m.participant_id = p.id
  LEFT JOIN teams t ON t.id = m.team_id
  LEFT JOIN team_results r ON r.team_id = t.id
  LEFT JOIN checkins c ON c.participant_id = p.id`;

// VIT students take part free; external participants pay after being shortlisted, and an admin marks it
const payment = (row) => (row.affiliation === 'internal' ? 'free' : row.paid_at ? 'paid' : 'unpaid');

function card(row, results) {
  const shortlisted = Boolean(results) && row.status === 'shortlisted';
  return {
    id: row.id, name: row.full_name, regNo: row.vit_reg_no, teamName: row.team_name, teamNo: row.team_no,
    result: row.affiliation === 'internal' ? 'internal' : row.in_at ? 'already' : shortlisted ? 'ready' : 'not_shortlisted',
    at: row.in_at, by: row.in_by, payment: payment(row),
  };
}

async function person(id) {
  const [rows, results] = await Promise.all([db().query(`${PERSON} WHERE p.id = $1`, [id]), announced()]);
  if (!rows.length) throw new HttpError(404, 'That person is not registered');
  const out = card(rows[0], results);
  out.announced = Boolean(results);
  if (rows[0].team_id) {
    const members = await db().query(`${PERSON} WHERE t.id = $1 AND p.affiliation = 'external' ORDER BY p.full_name`, [rows[0].team_id]);
    out.team = members.map((m) => ({ id: m.id, name: m.full_name, checkedIn: Boolean(m.in_at) }));
  } else out.team = [];
  return out;
}

async function totals() {
  const [t] = await db()`
    SELECT count(*)::int AS expected, count(c.participant_id)::int AS arrived
    FROM team_members m JOIN team_results r ON r.team_id = m.team_id AND r.status = 'shortlisted'
    JOIN participants p ON p.id = m.participant_id AND p.affiliation = 'external'
    LEFT JOIN checkins c ON c.participant_id = m.participant_id`;
  return t;
}

const volunteer = {
  async find(me, body) {
    const token = String(body.token ?? '');
    if (!/^[\w-]{10,64}$/.test(token)) throw new HttpError(400, 'That is not a Makeathon check-in code');
    const [p] = await db()`SELECT id FROM participants WHERE checkin_token = ${token}`;
    if (!p) throw new HttpError(404, 'That code does not belong to anyone registered');
    return { person: await person(p.id), totals: await totals() };
  },

  async person(me, body) {
    return { person: await person(posId(body.id, 'person')), totals: await totals() };
  },

  // by name, registration number, team ID or team name
  async search(me, body) {
    const q = text(body.q, 60);
    if (q.length < 2) return { people: [] };
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const teamNo = /^\d{3}$/.test(q) ? Number(q) : null;
    const [rows, results] = await Promise.all([
      db().query(
        `${PERSON} WHERE p.full_name ILIKE $1 OR p.vit_reg_no ILIKE $1 OR t.name ILIKE $1 OR t.team_no = $2
         ORDER BY (t.team_no = $2) DESC NULLS LAST, (r.status = 'shortlisted') DESC NULLS LAST, p.full_name LIMIT 30`,
        [like, teamNo]),
      announced(),
    ]);
    return { people: rows.map((r) => card(r, results)) };
  },

  async checkin(me, body) {
    const id = posId(body.id, 'person');
    const results = await announced();
    if (!results) throw new HttpError(409, 'Results have not been announced yet');
    // only external members of shortlisted teams, and only once
    const added = await db()`
      INSERT INTO checkins (participant_id, by)
      SELECT m.participant_id, ${me} FROM team_members m JOIN team_results r ON r.team_id = m.team_id
      JOIN participants p ON p.id = m.participant_id AND p.affiliation = 'external'
      WHERE m.participant_id = ${id} AND r.status = 'shortlisted'
      ON CONFLICT (participant_id) DO NOTHING
      RETURNING participant_id`;
    const out = await person(id);
    if (out.result === 'internal') throw new HttpError(409, `${out.name} is a VIT student: check-in is for external participants only`);
    if (!added.length && out.result !== 'already') throw new HttpError(409, `${out.name} is not in a shortlisted team`);
    if (added.length) await log(me, 'check-in', `Checked in ${out.name}${out.teamNo ? ` (team ${out.teamNo})` : ''}`, { participantId: id });
    return { person: out, fresh: added.length > 0, totals: await totals() };
  },

  async undo(me, body) {
    const id = posId(body.id, 'person');
    const gone = await db()`DELETE FROM checkins WHERE participant_id = ${id} RETURNING participant_id`;
    const out = await person(id);
    if (gone.length) await log(me, 'check-in', `Undid the check-in of ${out.name}${out.teamNo ? ` (team ${out.teamNo})` : ''}`, { participantId: id });
    return { person: out, totals: await totals() };
  },
};

const admin = {
  // every shortlisted team's external members: who has arrived and who has paid
  async overview() {
    const rows = await db().query(`${PERSON} WHERE r.status = 'shortlisted' AND p.affiliation = 'external' ORDER BY t.team_no NULLS LAST, t.name, p.full_name`);
    const teams = new Map();
    for (const r of rows) {
      if (!teams.has(r.team_id)) teams.set(r.team_id, { teamId: r.team_id, teamNo: r.team_no, teamName: r.team_name, members: [] });
      teams.get(r.team_id).members.push({ id: r.id, name: r.full_name, regNo: r.vit_reg_no, at: r.in_at, by: r.in_by, payment: payment(r), paidAt: r.paid_at });
    }
    return { announced: Boolean(await announced()), teams: [...teams.values()] };
  },

  async pay(me, body) {
    const id = posId(body.id, 'person');
    const paid = body.paid === true;
    const [p] = await db()`
      UPDATE participants SET paid_at = CASE WHEN ${paid} THEN COALESCE(paid_at, now()) END, paid_by = CASE WHEN ${paid} THEN ${me} END
      WHERE id = ${id} RETURNING full_name`;
    if (!p) throw new HttpError(404, 'That person is not registered');
    await log(me, 'payment', `Marked ${p.full_name} as ${paid ? 'paid' : 'not paid'}`, { participantId: id });
    return { message: `${p.full_name}: ${paid ? 'payment marked' : 'marked as not paid'}` };
  },
};

export default route('checkin', {
  async GET(req) {
    const session = await requireRole(req, 'volunteer');
    return { me: session.email, admin: session.admin, announced: Boolean(await announced()), totals: await totals() };
  },

  async POST(req) {
    const body = await readJson(req, 4 * 1024);
    if (Object.hasOwn(admin, body.action)) return admin[body.action]((await requireAdmin(req)).email, body);
    const session = await requireRole(req, 'volunteer');
    if (!Object.hasOwn(volunteer, body.action)) throw new HttpError(400, 'Unknown action');
    return volunteer[body.action](session.email, body);
  },
});
