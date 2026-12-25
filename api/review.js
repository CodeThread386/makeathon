// The submissions portal. OC members get the queue and one anonymous submission at a time: a random code, the idea,
// the description, the components and a cleaned copy of the document. Nothing that says who wrote it is ever sent to
// them. Admins get the same submissions with the real teams attached, and announce the results.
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

// Gives every submission of a complete team its anonymous code. A team's ideas get separate codes, reviewed separately.
async function ensureReviews() {
  const sql = db();
  for (let round = 0; round < 8; round++) {
    const waiting = await sql`
      SELECT s.id, s.team_id FROM submissions s
      WHERE NOT EXISTS (SELECT 1 FROM reviews r WHERE r.submission_id = s.id)
        AND (SELECT count(*) FROM team_members m WHERE m.team_id = s.team_id) >= ${EVENT.teamMin}
      ORDER BY random()`;
    if (!waiting.length) return;
    const taken = new Set((await sql`SELECT code FROM reviews`).map((r) => r.code));
    for (const { id, team_id: teamId } of waiting) {
      let code;
      do code = LETTERS[randomInt(LETTERS.length)] + String(randomInt(10, taken.size > 1500 ? 1000 : 100)); while (taken.has(code));
      taken.add(code);
      try {
        await sql`INSERT INTO reviews (submission_id, team_id, code) VALUES (${id}, ${teamId}, ${code}) ON CONFLICT (submission_id) DO NOTHING`;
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

// shortlisted and rejected count teams (places are for teams); pending counts submissions still to be read.
async function counts() {
  const [[c], spots] = await Promise.all([
    db()`SELECT (SELECT count(*) FROM team_results WHERE status = 'shortlisted')::int AS shortlisted,
                (SELECT count(*) FROM team_results WHERE status = 'rejected')::int AS rejected,
                (SELECT count(*) FROM reviews r WHERE r.status = 'pending'
                   AND (SELECT count(*) FROM team_members m WHERE m.team_id = r.team_id) >= ${EVENT.teamMin})::int AS pending`,
    getSetting('shortlist_spots', null),
  ]);
  return { ...c, spots };
}

// Exactly what an OC member may see of one submission.
async function anonymousItem(code) {
  const sql = db();
  const [r] = await sql`
    SELECT r.*, t.name, t.invite_code, t.components, s.title, s.abstract, s.document_url
    FROM reviews r JOIN teams t ON t.id = r.team_id JOIN submissions s ON s.id = r.submission_id
    WHERE r.code = ${code}`;
  if (!r) throw new HttpError(404, 'That submission is no longer there');
  const members = await sql`
    SELECT p.full_name, p.email, p.vit_email, p.personal_email, p.phone, p.vit_reg_no
    FROM team_members m JOIN participants p ON p.id = m.participant_id WHERE m.team_id = ${r.team_id}`;
  const scrub = scrubber(r, members);
  const hidden = r.redacted || {};
  // what the admin rewrote replaces the original; everything is scrubbed either way
  const components = Array.isArray(hidden.components)
    ? hidden.components.map((name) => ({ name, qty: null, notes: '' }))
    : (r.components || []).map((c) => ({ name: c.name, qty: c.qty, notes: c.notes || '' }));
  return {
    code: r.code,
    title: scrub(hidden.title ?? r.title),
    abstract: scrub(hidden.abstract ?? r.abstract),
    components: components.map((c) => ({ name: scrub(c.name), qty: c.qty, notes: scrub(c.notes) })),
    document: r.document_url && !r.hide_document ? (downloadUrl(r.document_url) ? 'yes' : 'unsupported') : 'none',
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
      SELECT r.code, (r.lock_by IS NOT NULL AND r.lock_by <> ${me} AND r.lock_at > now() - make_interval(secs => ${LOCK_SECONDS})) AS busy
      FROM reviews r
      WHERE r.status = 'pending' AND r.submission_id IS NOT NULL
        AND (SELECT count(*) FROM team_members m WHERE m.team_id = r.team_id) >= ${EVENT.teamMin}
      ORDER BY r.code`,
    sql`SELECT code, status, decided_at FROM reviews WHERE decided_by = ${me} AND status <> 'pending' ORDER BY decided_at DESC`,
    counts(),
  ]);
  return {
    me, announced: Boolean(state.done), closedReason: state.closedReason,
    queue: waiting.map((w) => ({ code: w.code, busy: w.busy === true })),
    mine: mine.map((m) => ({ code: m.code, status: m.status })),
    ...total,
  };
}

const codeOf = (value) => {
  const code = String(value ?? '').toUpperCase();
  if (!/^[A-Z]\d{2,3}$/.test(code)) throw new HttpError(400, 'Choose a submission');
  return code;
};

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
    // one statement, so two people can never both decide the same submission
    const [done] = await db()`
      UPDATE reviews SET
        status = ${status}, comment = ${comment}, decided_by = ${me}, decided_at = now(),
        original_status = COALESCE(original_status, ${status}), original_by = COALESCE(original_by, ${me}), original_at = COALESCE(original_at, now()),
        lock_by = NULL, lock_at = NULL
      WHERE code = ${code} AND (
        decided_by = ${me}
        OR (status = 'pending' AND (lock_by IS NULL OR lock_by = ${me} OR lock_at <= now() - make_interval(secs => ${LOCK_SECONDS}))))
      RETURNING code`;
    if (!done) throw new HttpError(409, 'Someone else has this one. Go back to the queue.');
    await log(me, 'review', `${status === 'shortlisted' ? 'Shortlisted' : 'Rejected'} submission ${code}`, { code, status });
    return { ok: true };
  },
};

// ----- what only admins can do -----
async function adminList() {
  const sql = db();
  const state = await windowState();
  if (!state.closedReason) await ensureReviews();
  const [rows, staff, total] = await Promise.all([
    sql`SELECT s.id, s.team_id, s.title, s.abstract, s.document_url, s.updated_at, t.name, t.team_no, COALESCE(s.track, t.track) AS track, t.components,
               p.full_name AS leader, p.email AS leader_email,
               (SELECT count(*) FROM team_members m WHERE m.team_id = t.id)::int AS members,
               (SELECT count(*) FROM submissions x WHERE x.team_id = t.id)::int AS ideas,
               r.code, r.status, r.comment, r.decided_by, r.decided_at, r.original_status, r.original_by, r.original_at,
               r.redacted, r.hide_document
        FROM submissions s JOIN teams t ON t.id = s.team_id JOIN participants p ON p.id = t.leader_id
        LEFT JOIN reviews r ON r.submission_id = s.id
        ORDER BY r.code NULLS LAST, t.name`,
    sql`SELECT email, role, name FROM staff ORDER BY role, email`,
    counts(),
  ]);
  return {
    announced: state.done, closedReason: state.closedReason, teamMin: EVENT.teamMin, ...total, staff,
    tracks: EVENT.tracks.map((t) => ({ id: t.id, name: t.name })),
    submissions: rows.map((r) => ({
      id: r.id, ideas: r.ideas, teamId: r.team_id, teamName: r.name, teamNo: r.team_no, track: r.track, leader: r.leader, leaderEmail: r.leader_email,
      members: r.members, code: r.code, status: r.status || 'pending', comment: r.comment, decidedBy: r.decided_by,
      decidedAt: r.decided_at, originalStatus: r.original_status, originalBy: r.original_by, originalAt: r.original_at,
      title: r.title, abstract: r.abstract, documentUrl: r.document_url, components: r.components || [],
      redacted: r.redacted, hideDocument: r.hide_document === true, updatedAt: r.updated_at,
    })),
  };
}

async function needReview(submissionId) {
  const [r] = await db()`
    SELECT r.code, r.status, r.decided_by, r.team_id, t.name FROM reviews r JOIN teams t ON t.id = r.team_id
    WHERE r.submission_id = ${submissionId}`;
  if (!r) throw new HttpError(409, `This submission is not in review yet. Review starts after the submission deadline, for teams of at least ${EVENT.teamMin}.`);
  return r;
}

const admin = {
  adminList: () => adminList(),

  // any time, even after the announcement; the first decision is kept beside the new one
  async adminDecide(me, body) {
    const id = posId(body.submissionId, 'submission');
    const status = body.status;
    if (!['shortlisted', 'rejected', 'pending'].includes(status)) throw new HttpError(400, 'Choose a status');
    const comment = text(body.comment, 1000, { multiline: true }) || null;
    const before = await needReview(id);
    if (status === 'pending') {
      await db()`UPDATE reviews SET status = 'pending', comment = ${comment}, decided_by = NULL, decided_at = NULL, lock_by = NULL WHERE submission_id = ${id}`;
    } else {
      await db()`
        UPDATE reviews SET status = ${status}, comment = ${comment}, decided_by = ${me}, decided_at = now(), lock_by = NULL, lock_at = NULL,
          original_status = COALESCE(original_status, ${status}), original_by = COALESCE(original_by, ${me}), original_at = COALESCE(original_at, now())
        WHERE submission_id = ${id}`;
      if (await announced()) await ensureTeamNumbers();
    }
    await log(me, 'review', `Set "${before.name}" (${before.code}) to ${status === 'pending' ? 'not reviewed' : status}`,
      { teamId: before.team_id, submissionId: id, from: before.status, fromBy: before.decided_by, to: status });
    return { message: 'Saved' };
  },

  // hide a name that slipped into the idea text, the components or the document
  async redact(me, body) {
    const id = posId(body.submissionId, 'submission');
    const r = await needReview(id);
    const hidden = {};
    if (body.title != null) hidden.title = text(body.title, 120);
    if (body.abstract != null) hidden.abstract = text(body.abstract, 3000, { multiline: true });
    if (Array.isArray(body.components)) hidden.components = body.components.map((c) => text(c, 160)).filter(Boolean).slice(0, 40);
    const json = Object.keys(hidden).length ? JSON.stringify(hidden) : null;
    await db()`UPDATE reviews SET redacted = ${json}::jsonb, hide_document = ${body.hideDocument === true} WHERE submission_id = ${id}`;
    await log(me, 'redact', `Changed what the OC sees of "${r.name}" (${r.code})${body.hideDocument ? ', document hidden' : ''}`, { teamId: r.team_id, submissionId: id });
    return { message: 'Saved. The OC now sees this version.' };
  },

  async preview(me, body) {
    const r = await needReview(posId(body.submissionId, 'submission'));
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
    await log(me, 'announce', `Announced the results: ${total.shortlisted} teams shortlisted, ${total.rejected} rejected, ${total.pending} submissions not reviewed`);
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

// GET /api/review?doc=A47 -> the cleaned copy of that submission's document
async function sendDocument(req, res, code) {
  const session = await requireRole(req, 'oc');
  const [r] = await db()`
    SELECT r.status, r.decided_by, r.hide_document, s.document_url
    FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.code = ${code}`;
  if (!r || !r.document_url || r.hide_document) throw new HttpError(404, 'There is no document for this submission');
  if (!session.admin && r.status !== 'pending' && r.decided_by !== session.email) throw new HttpError(403, 'Someone else decided this one');
  const pdf = await anonymousPdf(r.document_url);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Submission-${code}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // written in pieces: a single response body over 4.5 MB is refused by the host
  for (let at = 0; at < pdf.length; at += 256 * 1024) res.write(pdf.subarray(at, at + 256 * 1024));
  res.end();
}

export default route('review', {
  async GET(req, res) {
    const doc = new URL(req.url, 'http://localhost').searchParams.get('doc');
    if (doc !== null) {
      try {
        return await sendDocument(req, res, codeOf(doc));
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
    const body = await readJson(req, 24 * 1024);
    if (Object.hasOwn(admin, body.action)) {
      const session = await requireAdmin(req);
      return admin[body.action](session.email, body);
    }
    const session = await requireRole(req, 'oc');
    if (!Object.hasOwn(oc, body.action)) throw new HttpError(400, 'Unknown action');
    return oc[body.action](session.email, body);
  },
});
