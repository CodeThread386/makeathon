// The submissions portal. OC members get the queue and one anonymous team at a time: a random code, all of the team's
// ideas, the components and a cleaned copy of each document. They shortlist one of the ideas or none. Nothing that says
// who wrote them is ever sent to them. Admins get the same with the real teams attached, and announce the results.
import { randomInt } from 'node:crypto';
import { scrubber } from './_lib/anonymise.js';
import { db } from './_lib/db.js';
import { anonymousPdf, downloadUrl } from './_lib/document.js';
import { EVENT } from './_lib/event.js';
import { HttpError, readJson, route } from './_lib/http.js';
import { posId, requireAdmin, requireRole, text } from './_lib/roles.js';
import { getSetting, setSetting, submissionDeadline, submissionsOpen, formatDeadline } from './_lib/settings.js';
import { announced, ensureTeamNumbers } from './_lib/teams.js';
import { log } from './_lib/unstop.js';

const LOCK_SECONDS = 90; // the page renews its lock every 25 seconds
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

// Gives every complete team with a submission its anonymous code. All its ideas are reviewed under that one code.
async function ensureReviews() {
  const sql = db();
  for (let round = 0; round < 8; round++) {
    const waiting = await sql`
      SELECT t.id AS team_id FROM teams t
      WHERE EXISTS (SELECT 1 FROM submissions s WHERE s.team_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.team_id = t.id)
        AND (SELECT count(*) FROM team_members m WHERE m.team_id = t.id) >= ${EVENT.teamMin}
      ORDER BY random()`;
    if (!waiting.length) return;
    const taken = new Set((await sql`SELECT code FROM reviews`).map((r) => r.code));
    for (const { team_id: teamId } of waiting) {
      let code;
      do code = LETTERS[randomInt(LETTERS.length)] + String(randomInt(10, taken.size > 1500 ? 1000 : 100)); while (taken.has(code));
      taken.add(code);
      try {
        await sql`INSERT INTO reviews (team_id, code) VALUES (${teamId}, ${code}) ON CONFLICT (team_id) DO NOTHING`;
      } catch (error) {
        if (error?.code !== '23505') throw error;
      }
    }
  }
}

async function windowState() {
  const [deadline, done] = await Promise.all([submissionDeadline(), announced()]);
  if (submissionsOpen(deadline)) return { done, closedReason: `Review starts when submissions close, on ${formatDeadline(deadline)}.` };
  return { done, closedReason: '' };
}

async function counts() {
  const [[c], spots] = await Promise.all([
    db()`SELECT count(*) FILTER (WHERE status = 'shortlisted')::int AS shortlisted,
                count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
                count(*) FILTER (WHERE status = 'pending')::int AS pending
         FROM reviews r WHERE r.status <> 'pending'
            OR (SELECT count(*) FROM team_members m WHERE m.team_id = r.team_id) >= ${EVENT.teamMin}`,
    getSetting('shortlist_spots', null),
  ]);
  return { ...c, spots };
}

// Exactly what an OC member may see of one team.
async function anonymousItem(code) {
  const sql = db();
  const [r] = await sql`
    SELECT r.*, t.name, t.invite_code, t.components FROM reviews r JOIN teams t ON t.id = r.team_id WHERE r.code = ${code}`;
  const [ideas, members] = r ? await Promise.all([
    sql`SELECT id, title, abstract, document_url, redacted, hide_document FROM submissions WHERE team_id = ${r.team_id} ORDER BY id`,
    sql`SELECT p.full_name, p.email, p.vit_email, p.personal_email, p.phone, p.vit_reg_no
        FROM team_members m JOIN participants p ON p.id = m.participant_id WHERE m.team_id = ${r.team_id}`,
  ]) : [[], []];
  if (!ideas.length) throw new HttpError(404, 'That submission is no longer there');
  const scrub = scrubber(r, members);
  const hidden = r.redacted || {};
  // what the admin rewrote replaces the original; everything is scrubbed either way
  const components = Array.isArray(hidden.components)
    ? hidden.components.map((name) => ({ name, qty: null, notes: '' }))
    : (r.components || []).map((c) => ({ name: c.name, qty: c.qty, notes: c.notes || '' }));
  return {
    code: r.code,
    ideas: ideas.map((s) => ({
      id: s.id,
      title: scrub(s.redacted?.title ?? s.title),
      abstract: scrub(s.redacted?.abstract ?? s.abstract),
      document: s.document_url && !s.hide_document ? (downloadUrl(s.document_url) ? 'yes' : 'unsupported') : 'none',
    })),
    picked: r.submission_id, // the idea that was shortlisted, if one was
    components: components.map((c) => ({ name: scrub(c.name), qty: c.qty, notes: scrub(c.notes) })),
    status: r.status,
    comment: r.comment || '',
    decidedByMe: false,
  };
}

async function queue(me) {
  const state = await windowState();
  if (!state.closedReason) await ensureReviews();
  const sql = db();
  const [waiting, mine, total] = await Promise.all([
    state.closedReason ? [] : sql`
      SELECT r.code, (SELECT count(*) FROM submissions s WHERE s.team_id = r.team_id)::int AS ideas,
             (r.lock_by IS NOT NULL AND r.lock_by <> ${me} AND r.lock_at > now() - make_interval(secs => ${LOCK_SECONDS})) AS busy
      FROM reviews r
      WHERE r.status = 'pending' AND EXISTS (SELECT 1 FROM submissions s WHERE s.team_id = r.team_id)
        AND (SELECT count(*) FROM team_members m WHERE m.team_id = r.team_id) >= ${EVENT.teamMin}
      ORDER BY r.code`,
    sql`SELECT code, status, decided_at FROM reviews WHERE decided_by = ${me} AND status <> 'pending' ORDER BY decided_at DESC`,
    counts(),
  ]);
  return {
    me, announced: Boolean(state.done), closedReason: state.closedReason,
    queue: waiting.map((w) => ({ code: w.code, ideas: w.ideas, busy: w.busy === true })),
    mine: mine.map((m) => ({ code: m.code, status: m.status })),
    ...total,
  };
}

const codeOf = (value) => {
  const code = String(value ?? '').toUpperCase();
  if (!/^[A-Z]\d{2,3}$/.test(code)) throw new HttpError(400, 'Choose a submission');
  return code;
};

// The idea a decision is about: one of that team's own when shortlisting, none otherwise.
async function pickedIdea(teamId, status, value) {
  if (status !== 'shortlisted') return null;
  const ideas = await db()`SELECT id, title FROM submissions WHERE team_id = ${teamId}`;
  const idea = value == null && ideas.length === 1 ? ideas[0] : ideas.find((s) => s.id === Number(value));
  if (!idea) throw new HttpError(400, 'Choose which idea to shortlist');
  return idea;
}

const release = (me, except = '') => db()`UPDATE reviews SET lock_by = NULL, lock_at = NULL WHERE lock_by = ${me} AND code <> ${except}`;

// ----- what OC members can do -----
const oc = {
  // Takes the lock, so nobody else reviews the same one meanwhile.
  async open(me, body) {
    const code = codeOf(body.code);
    const state = await windowState();
    await release(me, code);
    const [r] = await db()`SELECT status, decided_by FROM reviews WHERE code = ${code}`;
    if (!r) throw new HttpError(404, 'That submission is no longer there');
    if (r.status === 'pending') {
      if (state.closedReason) throw new HttpError(409, state.closedReason);
      const got = await db()`
        UPDATE reviews SET lock_by = ${me}, lock_at = now()
        WHERE code = ${code} AND status = 'pending'
          AND (lock_by IS NULL OR lock_by = ${me} OR lock_at <= now() - make_interval(secs => ${LOCK_SECONDS}))
        RETURNING code`;
      if (!got.length) throw new HttpError(409, 'Someone else is reviewing that one right now');
    } else if (r.decided_by !== me) {
      throw new HttpError(409, 'Someone else has already decided that one');
    }
    return { item: { ...(await anonymousItem(code)), decidedByMe: r.decided_by === me } };
  },

  async beat(me, body) {
    const got = await db()`UPDATE reviews SET lock_at = now() WHERE code = ${codeOf(body.code)} AND lock_by = ${me} RETURNING code`;
    return { held: got.length > 0 };
  },

  async release(me) {
    await release(me);
    return { ok: true };
  },

  async decide(me, body) {
    const code = codeOf(body.code);
    const status = body.status;
    if (status !== 'shortlisted' && status !== 'rejected') throw new HttpError(400, 'Choose Shortlist or Reject');
    const comment = text(body.comment, 1000, { multiline: true }) || null;
    const state = await windowState();
    if (state.done) throw new HttpError(409, 'Results have been announced, so decisions can only be changed by an admin now');
    if (state.closedReason) throw new HttpError(409, state.closedReason);
    const [team] = await db()`SELECT team_id FROM reviews WHERE code = ${code}`;
    if (!team) throw new HttpError(404, 'That submission is no longer there');
    const idea = await pickedIdea(team.team_id, status, body.ideaId);
    // one statement, so two people can never both decide the same submission
    const [done] = await db()`
      UPDATE reviews SET
        status = ${status}, submission_id = ${idea?.id ?? null}, comment = ${comment}, decided_by = ${me}, decided_at = now(),
        original_status = COALESCE(original_status, ${status}), original_by = COALESCE(original_by, ${me}), original_at = COALESCE(original_at, now()),
        lock_by = NULL, lock_at = NULL
      WHERE code = ${code} AND (
        decided_by = ${me}
        OR (status = 'pending' AND (lock_by IS NULL OR lock_by = ${me} OR lock_at <= now() - make_interval(secs => ${LOCK_SECONDS}))))
      RETURNING code`;
    if (!done) throw new HttpError(409, 'Someone else has this one. Go back to the queue.');
    await log(me, 'review', `${status === 'shortlisted' ? 'Shortlisted' : 'Rejected'} submission ${code}`, { code, status, submissionId: idea?.id ?? null });
    return { ok: true };
  },
};

// ----- what only admins can do -----
async function adminList() {
  const sql = db();
  const state = await windowState();
  if (!state.closedReason) await ensureReviews();
  const [rows, ideas, staff, total] = await Promise.all([
    sql`SELECT t.id AS team_id, t.name, t.team_no, t.track, t.components, p.full_name AS leader, p.email AS leader_email,
               (SELECT count(*) FROM team_members m WHERE m.team_id = t.id)::int AS members,
               r.code, r.status, r.submission_id, r.comment, r.decided_by, r.decided_at, r.original_status, r.original_by, r.original_at, r.redacted
        FROM teams t JOIN participants p ON p.id = t.leader_id LEFT JOIN reviews r ON r.team_id = t.id
        WHERE EXISTS (SELECT 1 FROM submissions s WHERE s.team_id = t.id)
        ORDER BY r.code NULLS LAST, t.name`,
    sql`SELECT id, team_id, title, abstract, document_url, track, redacted, hide_document FROM submissions ORDER BY id`,
    sql`SELECT email, role, name FROM staff ORDER BY role, email`,
    counts(),
  ]);
  return {
    announced: state.done, closedReason: state.closedReason, teamMin: EVENT.teamMin, ...total, staff,
    tracks: EVENT.tracks.map((t) => ({ id: t.id, name: t.name })),
    submissions: rows.map((r) => ({
      teamId: r.team_id, teamName: r.name, teamNo: r.team_no, leader: r.leader, leaderEmail: r.leader_email,
      members: r.members, code: r.code, status: r.status || 'pending', picked: r.submission_id, comment: r.comment, decidedBy: r.decided_by,
      decidedAt: r.decided_at, originalStatus: r.original_status, originalBy: r.original_by, originalAt: r.original_at,
      components: r.components || [], hiddenComponents: r.redacted?.components ?? null,
      ideas: ideas.filter((s) => s.team_id === r.team_id).map((s) => ({
        id: s.id, title: s.title, abstract: s.abstract, documentUrl: s.document_url, track: s.track || r.track,
        redacted: s.redacted, hideDocument: s.hide_document,
      })),
    })),
  };
}

async function needReview(teamId) {
  const [r] = await db()`SELECT r.code, t.name FROM reviews r JOIN teams t ON t.id = r.team_id WHERE r.team_id = ${teamId}`;
  if (!r) throw new HttpError(409, `This team is not in review yet. Review starts after the submission deadline, for teams of at least ${EVENT.teamMin}.`);
  return r;
}

const admin = {
  adminList: () => adminList(),

  // any time, even after the announcement; the first decision is kept beside the new one
  async adminDecide(me, body) {
    const teamId = posId(body.teamId, 'team');
    const status = body.status;
    if (!['shortlisted', 'rejected', 'pending'].includes(status)) throw new HttpError(400, 'Choose a status');
    const comment = text(body.comment, 1000, { multiline: true }) || null;
    const r = await needReview(teamId);
    const [before] = await db()`SELECT status, decided_by, submission_id FROM reviews WHERE team_id = ${teamId}`;
    const idea = await pickedIdea(teamId, status, body.ideaId);
    if (status === 'pending') {
      await db()`UPDATE reviews SET status = 'pending', submission_id = NULL, comment = ${comment}, decided_by = NULL, decided_at = NULL, lock_by = NULL WHERE team_id = ${teamId}`;
    } else {
      await db()`
        UPDATE reviews SET status = ${status}, submission_id = ${idea?.id ?? null}, comment = ${comment}, decided_by = ${me}, decided_at = now(), lock_by = NULL, lock_at = NULL,
          original_status = COALESCE(original_status, ${status}), original_by = COALESCE(original_by, ${me}), original_at = COALESCE(original_at, now())
        WHERE team_id = ${teamId}`;
      if (await announced()) await ensureTeamNumbers();
    }
    await log(me, 'review', `Set "${r.name}" (${r.code}) to ${status === 'pending' ? 'not reviewed' : status}${idea ? `: "${idea.title}"` : ''}`,
      { teamId, from: before.status, fromBy: before.decided_by, fromIdea: before.submission_id, to: status, idea: idea?.id ?? null });
    return { message: 'Saved' };
  },

  // hide a name that slipped into an idea, the components or a document: { teamId, ideas: [{ id, title, abstract, hideDocument }], components }
  async redact(me, body) {
    const teamId = posId(body.teamId, 'team');
    const r = await needReview(teamId);
    const mine = new Map((await db()`SELECT id, title, abstract FROM submissions WHERE team_id = ${teamId}`).map((s) => [s.id, s]));
    let documents = 0;
    for (const input of Array.isArray(body.ideas) ? body.ideas : []) {
      const idea = mine.get(Number(input?.id));
      if (!idea) throw new HttpError(404, 'That idea is no longer there. Reload the page.');
      // only what differs from the team's own text is kept
      const hidden = {};
      const title = text(input.title, 120), abstract = text(input.abstract, 3000, { multiline: true });
      if (input.title != null && title !== idea.title) hidden.title = title;
      if (input.abstract != null && abstract !== idea.abstract) hidden.abstract = abstract;
      const json = Object.keys(hidden).length ? JSON.stringify(hidden) : null;
      if (input.hideDocument === true) documents++;
      await db()`UPDATE submissions SET redacted = ${json}::jsonb, hide_document = ${input.hideDocument === true} WHERE id = ${idea.id}`;
    }
    const parts = Array.isArray(body.components) ? { components: body.components.map((c) => text(c, 160)).filter(Boolean).slice(0, 40) } : null;
    await db()`UPDATE reviews SET redacted = ${parts && JSON.stringify(parts)}::jsonb WHERE team_id = ${teamId}`;
    await log(me, 'redact', `Changed what the OC sees of "${r.name}" (${r.code})${documents ? `, ${documents} document${documents === 1 ? '' : 's'} hidden` : ''}`, { teamId });
    return { message: 'Saved. The OC now sees this version.' };
  },

  async preview(me, body) {
    const r = await needReview(posId(body.teamId, 'team'));
    return { item: await anonymousItem(r.code) };
  },

  async announce(me) {
    const state = await windowState();
    if (state.closedReason) throw new HttpError(409, 'Submissions are still open, so results cannot be announced yet');
    if (state.done) throw new HttpError(409, 'The results are already announced');
    const total = await counts();
    if (!total.shortlisted) throw new HttpError(409, 'No team is shortlisted yet');
    await setSetting('results_announced', { at: new Date().toISOString(), by: me }, me);
    await ensureTeamNumbers();
    await log(me, 'announce', `Announced the results: ${total.shortlisted} shortlisted, ${total.rejected} rejected, ${total.pending} not reviewed`);
    return { message: 'Results announced. Teams can see them now.' };
  },

  async setSpots(me, body) {
    const n = body.spots === '' || body.spots == null ? null : posId(body.spots, 'number of spots');
    await setSetting('shortlist_spots', n, me);
    await log(me, 'review', n ? `Set the number of places to ${n}` : 'Removed the limit on places');
    return { message: 'Saved' };
  },

  async staffAdd(me, body) {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid email address');
    if (body.role !== 'oc' && body.role !== 'volunteer') throw new HttpError(400, 'Choose a role');
    await db()`INSERT INTO staff (email, role, name, added_by) VALUES (${email}, ${body.role}, ${text(body.name, 80) || null}, ${me})
               ON CONFLICT (email, role) DO UPDATE SET name = EXCLUDED.name`;
    await log(me, 'staff', `Gave ${email} the ${body.role === 'oc' ? 'review' : 'check-in'} role`);
    return { message: `${email} added` };
  },

  async staffRemove(me, body) {
    const email = String(body.email ?? '').toLowerCase();
    await db()`DELETE FROM staff WHERE email = ${email} AND role = ${String(body.role)}`;
    if (body.role === 'oc') await release(email);
    await log(me, 'staff', `Removed the ${body.role === 'oc' ? 'review' : 'check-in'} role from ${email}`);
    return { message: `${email} removed` };
  },
};

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// GET /api/review?doc=A47&idea=12 -> the cleaned copy of that idea's document
async function sendDocument(req, res, code, ideaId) {
  const session = await requireRole(req, 'oc');
  const [r] = await db()`
    SELECT r.status, r.decided_by, s.hide_document, s.document_url
    FROM reviews r JOIN submissions s ON s.team_id = r.team_id WHERE r.code = ${code} AND s.id = ${ideaId}`;
  if (!r || !r.document_url || r.hide_document) throw new HttpError(404, 'There is no document for this submission');
  if (!session.admin && r.status !== 'pending' && r.decided_by !== session.email) throw new HttpError(403, 'Someone else decided this one');
  const pdf = await anonymousPdf(r.document_url);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Submission-${code}-${ideaId}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // written in pieces: a single response body over 4.5 MB is refused by the host
  for (let at = 0; at < pdf.length; at += 256 * 1024) res.write(pdf.subarray(at, at + 256 * 1024));
  res.end();
}

export default route('review', {
  async GET(req, res) {
    const q = new URL(req.url, 'http://localhost').searchParams;
    const doc = q.get('doc');
    if (doc !== null) {
      try {
        return await sendDocument(req, res, codeOf(doc), posId(q.get('idea'), 'document'));
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        // this opens in its own tab, so explain in words rather than JSON
        res.statusCode = error.status;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Document</title><p style="font:18px/1.5 sans-serif;max-width:36em;margin:40px auto;padding:0 20px">${escapeHtml(error.message)}</p>`);
      }
    }
    const session = await requireRole(req, 'oc');
    return { ...(await queue(session.email)), admin: session.admin };
  },

  async POST(req) {
    const body = await readJson(req, 64 * 1024); // hiding names sends the text of every idea
    if (Object.hasOwn(admin, body.action)) {
      const session = await requireAdmin(req);
      return admin[body.action](session.email, body);
    }
    const session = await requireRole(req, 'oc');
    if (!Object.hasOwn(oc, body.action)) throw new HttpError(400, 'Unknown action');
    return oc[body.action](session.email, body);
  },
});
