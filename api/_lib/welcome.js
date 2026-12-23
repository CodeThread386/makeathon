// Sending the welcome email (api/_lib/welcome-email.js) to people brought in from the Unstop sheet, and remembering
// who has had it. The admin console calls these a few people at a time, so a request stays well inside a serverless
// function's time limit however big the sheet was.
import { db } from './db.js';
import { EVENT } from './event.js';
import { isProduction } from './http.js';
import { sendMessage } from './mail.js';
import { missingProfileFields } from './validate.js';
import { tidyName, welcomeEmail } from './welcome-email.js';

export const BATCH = 8; // people per request
// replies go to a monitored inbox, whichever address the mail is sent from
const replyTo = () => process.env.MAIL_REPLY_TO || EVENT.contactEmail;

// Where the links and pictures in a real email point: always the public site, never whatever host the admin used.
export function siteUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (isProduction()) return 'https://www.makeathon.in';
  return originOf(req);
}
// The host the admin is on right now: the preview uses it so its picture and fonts always load.
export function originOf(req) {
  const proto = isProduction() || req?.headers?.['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${proto}://${req?.headers?.host || 'localhost:8000'}`;
}

const json = (value) => JSON.stringify(value);
const idList = (ids) => json(ids);

// what the email needs to know about one participant row (with the team columns from loadPeople)
function personOf(row) {
  return {
    name: row.full_name,
    email: row.email,
    team: row.team_id
      ? { name: row.team_name, role: row.leader_id === row.id ? 'leader' : 'member', size: row.team_size, leaderName: row.leader_name }
      : null,
    missing: missingProfileFields(row),
  };
}

async function loadPeople(ids) {
  return db()`
    SELECT p.*, p.dob::text AS dob_text, t.id AS team_id, t.name AS team_name, t.leader_id,
           (SELECT count(*) FROM team_members x WHERE x.team_id = t.id)::int AS team_size,
           (SELECT l.full_name FROM participants l WHERE l.id = t.leader_id) AS leader_name
    FROM participants p
    LEFT JOIN team_members m ON m.participant_id = p.id
    LEFT JOIN teams t ON t.id = m.team_id
    WHERE p.id IN (SELECT jsonb_array_elements_text(${idList(ids)}::jsonb)::int)`;
}

// A made-up person, for the preview and the test email.
export const SAMPLE = {
  name: 'Aarav Sharma',
  email: 'aarav.sharma@example.com',
  team: { name: 'Team Sparkforge', role: 'leader', size: 3, leaderName: 'Aarav Sharma' },
  missing: ['dob', 'yearOfStudy', 'cgpa', 'residence', 'hostelBlock'],
};

// The email as one participant (or the sample) would get it. Nothing is sent.
export async function previewFor(id, req) {
  let person = SAMPLE;
  if (id) {
    const [row] = await loadPeople([id]);
    if (!row) return null;
    person = personOf(row);
  }
  const mail = welcomeEmail(person, { siteUrl: originOf(req) });
  return { ...mail, to: person.email, sample: !id };
}

// Send the admin themselves a copy (the sample, or a real participant's) with "[Test]" in the subject.
export async function sendTest(adminEmail, id, req) {
  let person = SAMPLE;
  if (id) {
    const [row] = await loadPeople([id]);
    if (!row) return null;
    person = personOf(row);
  }
  const mail = welcomeEmail({ ...person, email: adminEmail }, { siteUrl: siteUrl(req), test: true });
  await sendMessage({ to: adminEmail, replyTo: replyTo(), subject: mail.subject, text: mail.text, html: mail.html });
  return mail;
}

const failure = (error) => String(error?.response || error?.message || error?.code || 'The email could not be sent').replace(/\s+/g, ' ').slice(0, 160);

// Emails up to BATCH people. Safe to call twice for the same person: a person who has had the email is skipped
// (unless `force`), and a person another request is sending to right now is skipped too (the claim).
// Returns { sent, failed, skipped }, each a list of { id, name, ... }.
export async function sendWelcome(ids, { force = false, req } = {}) {
  const sql = db();
  const out = { sent: [], failed: [], skipped: [] };
  const wanted = [...new Set(ids)];
  const rows = wanted.length ? await loadPeople(wanted) : [];
  const byId = new Map(rows.map((r) => [r.id, r]));

  const todo = [];
  for (const id of wanted) {
    const row = byId.get(id);
    const skip = (reason) => out.skipped.push({ id, name: row?.full_name ?? '', reason });
    if (!row) skip('No longer on the website');
    else if (row.source !== 'unstop') skip('Not imported from Unstop, so the message would not fit');
    else if (row.welcome_emailed_at && !force) skip('Already emailed');
    else if (!force && missingProfileFields(row).length === 0) skip('Has already finished their profile');
    else todo.push(row);
  }
  if (!todo.length) return out;

  // claim them, so a second admin (or a double click) cannot send the same people the same email
  const claimed = await sql`
    UPDATE participants SET welcome_claimed_at = now()
    WHERE id IN (SELECT jsonb_array_elements_text(${idList(todo.map((r) => r.id))}::jsonb)::int)
      AND (welcome_claimed_at IS NULL OR welcome_claimed_at < now() - interval '3 minutes')
    RETURNING id`;
  const mine = new Set(claimed.map((r) => r.id));
  for (const row of todo) if (!mine.has(row.id)) out.skipped.push({ id: row.id, name: row.full_name, reason: 'Another send is in progress for them' });

  const site = siteUrl(req);
  const sending = todo.filter((r) => mine.has(r.id));
  const results = await Promise.allSettled(sending.map(async (row) => {
    const mail = welcomeEmail(personOf(row), { siteUrl: site });
    await sendMessage({
      to: { name: tidyName(row.full_name).replace(/["<>\r\n]/g, ''), address: row.email },
      replyTo: replyTo(), subject: mail.subject, text: mail.text, html: mail.html,
    });
  }));

  const okIds = [], failedRows = [];
  results.forEach((r, i) => {
    const row = sending[i];
    if (r.status === 'fulfilled') { okIds.push(row.id); out.sent.push({ id: row.id, name: row.full_name }); }
    else {
      const error = failure(r.reason);
      failedRows.push({ id: row.id, error });
      out.failed.push({ id: row.id, name: row.full_name, error });
    }
  });
  if (okIds.length) {
    await sql`
      UPDATE participants SET welcome_emailed_at = now(), welcome_claimed_at = NULL, welcome_error = NULL
      WHERE id IN (SELECT jsonb_array_elements_text(${idList(okIds)}::jsonb)::int)`;
  }
  if (failedRows.length) {
    await sql`
      UPDATE participants SET welcome_claimed_at = NULL, welcome_error = r.error
      FROM jsonb_to_recordset(${json(failedRows)}::jsonb) AS r(id int, error text)
      WHERE participants.id = r.id`;
  }
  return out;
}
