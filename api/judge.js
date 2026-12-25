// Judging. A judge signs in with a short code (or their personal link), picks a team by its 3-digit ID and gives marks
// category by category. Admins manage judges, phases and categories here and see the scores as they come in.
import { randomInt } from 'node:crypto';
import { db, rateLimit } from './_lib/db.js';
import { HttpError, clientAddress, readJson, route } from './_lib/http.js';
import { needEvent, posId, requireAdmin, text } from './_lib/roles.js';
import { cardTotal, loadScoring, standings } from './_lib/scores.js';
import { JUDGE_PREFIX, endSession, getSession, startSession } from './_lib/session.js';
import { log } from './_lib/unstop.js';

// No 0/O, 1/I/L: the code is read off a slip of paper and typed on a phone.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');

async function requireJudge(req) {
  const session = await getSession(req, { judge: true });
  await needEvent();
  const id = session && Number(session.email.slice(JUDGE_PREFIX.length));
  const [judge] = id ? await db()`SELECT id, name, active FROM judges WHERE id = ${id}` : [];
  if (!judge || !judge.active) throw new HttpError(401, 'Enter your judge code to continue');
  return judge;
}

async function phaseOf(id) {
  const [phase] = await db()`SELECT * FROM phases WHERE id = ${posId(id, 'phase')}`;
  if (!phase) throw new HttpError(404, 'That round no longer exists');
  const categories = await db()`SELECT id, name, max_marks FROM categories WHERE phase_id = ${phase.id} ORDER BY position, id`;
  return { id: phase.id, name: phase.name, status: phase.status, onlyTeams: phase.only_teams, categories: categories.map((c) => ({ id: c.id, name: c.name, max: c.max_marks })) };
}

async function openPhase(id) {
  const phase = await phaseOf(id);
  if (phase.status !== 'open') throw new HttpError(409, `Judging for ${phase.name} is closed`);
  return phase;
}

async function teamInPhase(phase, where) {
  const [team] = where.teamNo
    ? await db()`SELECT t.id, t.name, t.team_no FROM teams t JOIN team_results r ON r.team_id = t.id AND r.status = 'shortlisted' WHERE t.team_no = ${where.teamNo}`
    : await db()`SELECT t.id, t.name, t.team_no FROM teams t JOIN team_results r ON r.team_id = t.id AND r.status = 'shortlisted' WHERE t.id = ${where.teamId}`;
  if (!team) throw new HttpError(404, 'No team has that ID. Check the number with the team.', { field: 'teamNo' });
  if (Array.isArray(phase.onlyTeams) && !phase.onlyTeams.includes(team.id)) {
    throw new HttpError(409, `${team.name} is not in ${phase.name}`, { field: 'teamNo' });
  }
  return team;
}

// Marks checked against the round's categories. `complete` insists on every category.
function cleanMarks(phase, input, complete) {
  const marks = {};
  for (const c of phase.categories) {
    const v = input?.[c.id];
    if (v === '' || v === null || v === undefined) {
      if (complete) throw new HttpError(400, `Give a mark for ${c.name}`, { field: String(c.id) });
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > c.max || Math.round(n * 2) !== n * 2) {
      throw new HttpError(400, `${c.name} takes a mark from 0 to ${c.max} (halves are fine)`, { field: String(c.id) });
    }
    marks[c.id] = n;
  }
  return marks;
}

async function home(judge) {
  const data = await loadScoring();
  const open = data.phases.filter((p) => p.status === 'open');
  return {
    judge: judge.name,
    phases: open.map((p) => ({ id: p.id, name: p.name, categories: p.categories })),
    mine: data.cards
      .filter((c) => c.judgeId === judge.id && open.some((p) => p.id === c.phaseId))
      .map((c) => ({ phaseId: c.phaseId, teamId: c.teamId, teamNo: c.teamNo, team: c.team, submitted: c.submitted, total: cardTotal(open.find((p) => p.id === c.phaseId), c.marks) })),
  };
}

const judging = {
  async team(judge, body) {
    const phase = await openPhase(body.phaseId);
    const teamNo = Number(body.teamNo);
    if (!/^\d{3}$/.test(String(body.teamNo)) || !teamNo) throw new HttpError(400, 'The team ID is 3 digits', { field: 'teamNo' });
    const team = await teamInPhase(phase, { teamNo });
    const [card] = await db()`SELECT marks, submitted FROM scorecards WHERE judge_id = ${judge.id} AND phase_id = ${phase.id} AND team_id = ${team.id}`;
    return { team: { id: team.id, no: team.team_no, name: team.name }, marks: card?.marks || {}, submitted: card?.submitted === true };
  },

  // the optional "Read more about this project"
  async about(judge, body) {
    const teamId = posId(body.teamId, 'team');
    const [[team], ideas] = await Promise.all([
      db()`SELECT t.components FROM teams t JOIN team_results r ON r.team_id = t.id AND r.status = 'shortlisted' WHERE t.id = ${teamId}`,
      db()`SELECT s.title, s.abstract FROM submissions s JOIN reviews x ON x.submission_id = s.id AND x.status = 'shortlisted'
           WHERE s.team_id = ${teamId} ORDER BY s.id`, // a team can have more than one shortlisted idea
    ]);
    if (!team) throw new HttpError(404, 'That team is not there');
    return { ideas, components: (team.components || []).map((c) => ({ name: c.name, qty: c.qty })) };
  },

  // autosave while marking; a card that was already submitted only changes when it is submitted again
  async save(judge, body) {
    const phase = await openPhase(body.phaseId);
    const team = await teamInPhase(phase, { teamId: posId(body.teamId, 'team') });
    const marks = JSON.stringify(cleanMarks(phase, body.marks, false));
    await db()`
      INSERT INTO scorecards (judge_id, phase_id, team_id, marks) VALUES (${judge.id}, ${phase.id}, ${team.id}, ${marks}::jsonb)
      ON CONFLICT (judge_id, phase_id, team_id) DO UPDATE SET marks = EXCLUDED.marks, updated_at = now() WHERE NOT scorecards.submitted`;
    return { saved: true };
  },

  async submit(judge, body) {
    const phase = await openPhase(body.phaseId);
    const team = await teamInPhase(phase, { teamId: posId(body.teamId, 'team') });
    const marks = cleanMarks(phase, body.marks, true);
    const [before] = await db()`SELECT marks, submitted FROM scorecards WHERE judge_id = ${judge.id} AND phase_id = ${phase.id} AND team_id = ${team.id}`;
    await db()`
      INSERT INTO scorecards (judge_id, phase_id, team_id, marks, submitted, submitted_at)
      VALUES (${judge.id}, ${phase.id}, ${team.id}, ${JSON.stringify(marks)}::jsonb, true, now())
      ON CONFLICT (judge_id, phase_id, team_id) DO UPDATE SET marks = EXCLUDED.marks, submitted = true, submitted_at = now(), updated_at = now()`;
    const changed = !before?.submitted || phase.categories.some((c) => Number(before.marks?.[c.id]) !== marks[c.id]);
    if (changed) {
      await log(`judge: ${judge.name}`, 'score',
        `${before?.submitted ? 'Changed' : 'Gave'} marks for team ${team.team_no} in ${phase.name}: ${cardTotal(phase, marks)}`,
        { judgeId: judge.id, phaseId: phase.id, teamId: team.id, before: before?.submitted ? before.marks : null, after: marks });
    }
    return { total: cardTotal(phase, marks) };
  },
};

// ----- admin -----
async function adminState() {
  const sql = db();
  const [data, judges, teams] = await Promise.all([
    loadScoring(),
    sql`SELECT id, name, code, active FROM judges ORDER BY name, id`,
    sql`SELECT t.id, t.name, t.team_no FROM teams t JOIN team_results r ON r.team_id = t.id AND r.status = 'shortlisted' ORDER BY t.team_no NULLS LAST, t.name`,
  ]);
  return {
    judges, ...data,
    cards: data.cards.map((c) => ({ ...c, total: cardTotal(data.phases.find((p) => p.id === c.phaseId), c.marks) })),
    teams: teams.map((t) => ({ id: t.id, name: t.name, teamNo: t.team_no })),
    overall: standings(data, 'overall'),
    byPhase: Object.fromEntries(data.phases.map((p) => [p.id, standings(data, p.id)])),
  };
}

const admin = {
  adminState: () => adminState(),

  async addJudge(me, body) {
    const name = text(body.name, 60);
    if (name.length < 2) throw new HttpError(400, "Enter the judge's name");
    for (let attempt = 0; ; attempt++) {
      try {
        await db()`INSERT INTO judges (name, code) VALUES (${name}, ${newCode()})`;
        break;
      } catch (error) {
        if (error?.code !== '23505' || attempt > 4) throw error;
      }
    }
    await log(me, 'judges', `Added the judge ${name}`);
    return { message: `${name} added` };
  },

  async judgeActive(me, body) {
    const id = posId(body.id, 'judge');
    const [j] = await db()`UPDATE judges SET active = ${body.active === true} WHERE id = ${id} RETURNING name`;
    if (!j) throw new HttpError(404, 'That judge no longer exists');
    if (body.active !== true) await db()`DELETE FROM sessions WHERE email = ${JUDGE_PREFIX + id}`;
    await log(me, 'judges', `${body.active === true ? 'Re-enabled' : 'Disabled'} the judge ${j.name}`);
    return { message: 'Saved' };
  },

  // a lost or shared code: the old one and anyone signed in with it stop working
  async newJudgeCode(me, body) {
    const id = posId(body.id, 'judge');
    const [j] = await db()`UPDATE judges SET code = ${newCode()} WHERE id = ${id} RETURNING name`;
    if (!j) throw new HttpError(404, 'That judge no longer exists');
    await db()`DELETE FROM sessions WHERE email = ${JUDGE_PREFIX + id}`;
    await log(me, 'judges', `Gave the judge ${j.name} a new code`);
    return { message: 'New code made' };
  },

  async savePhase(me, body) {
    const name = text(body.name, 60);
    if (!name) throw new HttpError(400, 'Name the round');
    const cats = (Array.isArray(body.categories) ? body.categories : []).map((c) => ({
      id: c.id ? posId(c.id, 'category') : null, name: text(c.name, 60), max: Number(c.max),
    })).filter((c) => c.name);
    if (!cats.length) throw new HttpError(400, 'Add at least one category');
    if (cats.length > 20 || cats.some((c) => !Number.isInteger(c.max) || c.max < 1 || c.max > 1000)) throw new HttpError(400, 'Each category needs maximum marks from 1 to 1000');
    const only = Array.isArray(body.onlyTeams) && body.onlyTeams.length ? JSON.stringify(body.onlyTeams.map((n) => posId(n, 'team'))) : null;

    let id = body.id ? posId(body.id, 'phase') : null;
    if (id) {
      // nobody's existing mark may end up above the new maximum
      for (const c of cats.filter((x) => x.id)) {
        const [over] = await db()`SELECT 1 AS x FROM scorecards WHERE phase_id = ${id} AND (marks ->> ${String(c.id)})::numeric > ${c.max} LIMIT 1`;
        if (over) throw new HttpError(409, `Some judge already gave more than ${c.max} in ${c.name}`);
      }
      const [p] = await db()`UPDATE phases SET name = ${name}, only_teams = ${only}::jsonb WHERE id = ${id} RETURNING id`;
      if (!p) throw new HttpError(404, 'That round no longer exists');
    } else {
      [{ id }] = await db()`INSERT INTO phases (name, only_teams, position) VALUES (${name}, ${only}::jsonb, (SELECT COALESCE(max(position), 0) + 1 FROM phases)) RETURNING id`;
    }
    const keep = JSON.stringify(cats.filter((c) => c.id).map((c) => c.id));
    await db()`DELETE FROM categories WHERE phase_id = ${id} AND id NOT IN (SELECT (value)::int FROM jsonb_array_elements_text(${keep}::jsonb))`;
    for (const [i, c] of cats.entries()) {
      if (c.id) await db()`UPDATE categories SET name = ${c.name}, max_marks = ${c.max}, position = ${i} WHERE id = ${c.id} AND phase_id = ${id}`;
      else await db()`INSERT INTO categories (phase_id, name, max_marks, position) VALUES (${id}, ${c.name}, ${c.max}, ${i})`;
    }
    await log(me, 'judging', `Saved the round "${name}" (${cats.length} categories)`, { phaseId: id });
    return { message: 'Round saved' };
  },

  async phaseStatus(me, body) {
    const id = posId(body.id, 'phase');
    if (!['draft', 'open', 'closed'].includes(body.status)) throw new HttpError(400, 'Choose a status');
    const [p] = await db()`UPDATE phases SET status = ${body.status} WHERE id = ${id} RETURNING name`;
    if (!p) throw new HttpError(404, 'That round no longer exists');
    await log(me, 'judging', `${body.status === 'open' ? 'Opened' : body.status === 'closed' ? 'Closed' : 'Set to draft'} "${p.name}"`, { phaseId: id });
    return { message: 'Saved' };
  },

  async deletePhase(me, body) {
    const id = posId(body.id, 'phase');
    const [used] = await db()`SELECT 1 AS x FROM scorecards WHERE phase_id = ${id} LIMIT 1`;
    if (used) throw new HttpError(409, 'Judges have already given marks in this round, so it cannot be deleted. Close it instead.');
    const [p] = await db()`DELETE FROM phases WHERE id = ${id} RETURNING name`;
    if (p) await log(me, 'judging', `Deleted the round "${p.name}"`);
    return { message: 'Deleted' };
  },

  // correct or remove one judge's card for one team
  async editScore(me, body) {
    const phase = await phaseOf(body.phaseId);
    const judgeId = posId(body.judgeId, 'judge');
    const teamId = posId(body.teamId, 'team');
    const [before] = await db()`SELECT marks FROM scorecards WHERE judge_id = ${judgeId} AND phase_id = ${phase.id} AND team_id = ${teamId}`;
    if (!before) throw new HttpError(404, 'There is no score to change');
    const marks = body.remove === true ? null : cleanMarks(phase, body.marks, true);
    if (marks) await db()`UPDATE scorecards SET marks = ${JSON.stringify(marks)}::jsonb, submitted = true, submitted_at = COALESCE(submitted_at, now()), updated_at = now() WHERE judge_id = ${judgeId} AND phase_id = ${phase.id} AND team_id = ${teamId}`;
    else await db()`DELETE FROM scorecards WHERE judge_id = ${judgeId} AND phase_id = ${phase.id} AND team_id = ${teamId}`;
    const [[t], [j]] = await Promise.all([db()`SELECT name FROM teams WHERE id = ${teamId}`, db()`SELECT name FROM judges WHERE id = ${judgeId}`]);
    await log(me, 'score', `${marks ? 'Changed' : 'Removed'} ${j?.name}'s marks for "${t?.name}" in ${phase.name}`, { judgeId, phaseId: phase.id, teamId, before: before.marks, after: marks });
    return { message: marks ? 'Marks changed' : 'Score removed' };
  },
};

export default route('judge', {
  async GET(req) {
    return home(await requireJudge(req));
  },

  async POST(req, res) {
    const body = await readJson(req, 16 * 1024);
    if (body.action === 'login') {
      await needEvent();
      // generous, because every judge at the venue shares one internet address
      await rateLimit('judge-ip', clientAddress(req), 150, 600);
      const code = String(body.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const [j] = code.length === 6 ? await db()`SELECT id, name, active FROM judges WHERE code = ${code}` : [];
      if (!j || !j.active) throw new HttpError(400, 'That code is not right. Ask the organisers for yours.', { field: 'code' });
      await startSession(res, JUDGE_PREFIX + j.id);
      return home(j);
    }
    if (body.action === 'logout') {
      await endSession(req, res, { judge: true });
      return { ok: true };
    }
    if (Object.hasOwn(admin, body.action)) return admin[body.action]((await requireAdmin(req)).email, body);
    const judge = await requireJudge(req);
    if (!Object.hasOwn(judging, body.action)) throw new HttpError(400, 'Unknown action');
    return judging[body.action](judge, body);
  },
});
