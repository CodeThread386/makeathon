// Bulk email from the admin console. A "campaign" is one message to one category. Its recipient list is built when the
// admin presses Send, and each person is checked against the category again just before their copy goes, so someone who
// has since joined a team or submitted is not sent a wrong reminder. The console asks for one small batch at a time, so
// no request runs long; who got it and who did not is kept in mail_recipients.
import { db } from './db.js';
import { EVENT } from './event.js';
import { HttpError } from './http.js';
import { mailConfigured, mailFrom, sendMessage } from './mail.js';
import { formatDeadline, submissionDeadline } from './settings.js';
import { tidyName } from './welcome-email.js';

export const BATCH = 10;
// emails started per second. Amazon SES allows 14 a second in production and 1 a second in the sandbox.
const rate = () => Math.max(0.2, Number(process.env.MAIL_RATE) || 5);
const replyTo = () => process.env.MAIL_REPLY_TO || EVENT.contactEmail;

const short = (r) => r.teamId !== null && r.teamSize < EVENT.teamMin;
// team: the category is about teams, so it can go to the leader only or to all members.
// pick: who is in it. `later` marks categories whose data arrives with a later part of the system.
export const CATEGORIES = [
  { id: 'everyone', label: 'Everyone registered', team: false, pick: () => true },
  { id: 'no_team', label: 'People not in a team', team: false, pick: (r) => r.teamId === null },
  { id: 'no_submission', label: 'Teams that have not submitted an idea', team: true, pick: (r) => r.teamId !== null && !r.submitted },
  { id: 'incomplete', label: `Incomplete teams (fewer than ${EVENT.teamMin} members)`, team: true, pick: short },
  { id: 'submitted', label: 'Teams that have submitted', team: true, pick: (r) => r.teamId !== null && r.submitted },
  { id: 'shortlisted', label: 'Shortlisted teams', team: true, later: 'Available once results are announced' },
  { id: 'rejected', label: 'Rejected teams', team: true, later: 'Available once results are announced' },
  { id: 'checked_in', label: 'Checked in at the venue', team: false, later: 'Available once check-in is set up' },
  { id: 'not_checked_in', label: 'Not checked in yet', team: false, later: 'Available once check-in is set up' },
];

export const TEMPLATES = [
  {
    id: 'no_team', label: 'You are not in a team yet', category: 'no_team', audience: 'all',
    subject: 'You are not in a team yet',
    body: `Hi {name},\n\nYou have registered for Makeathon 2027 but you are not in a team yet. Teams need ${EVENT.teamMin} to ${EVENT.teamMax} members to take part.\n\nSign in and create a team, or join one with its team code:\n{link}\n\nThe deadline is {deadline}.\n\nMakeathon 2027 team`,
  },
  {
    id: 'no_submission', label: 'Your team has not submitted an idea yet', category: 'no_submission', audience: 'all',
    subject: '{team_name}: your idea is not submitted yet',
    body: `Hi {name},\n\nYour team {team_name} has not submitted an idea for Makeathon 2027 yet. Teams without a submission cannot be shortlisted.\n\nYour team leader can submit it here:\n{link}\n\nThe deadline is {deadline}.\n\nMakeathon 2027 team`,
  },
];

const PLACEHOLDERS = { name: false, team_name: true, invite_code: true, deadline: false, link: false }; // true = needs a team

async function loadRows() {
  const rows = await db()`
    SELECT p.id, p.email, p.full_name, t.id AS team_id, t.name AS team_name, t.invite_code, t.leader_id,
           (SELECT count(*) FROM team_members x WHERE x.team_id = t.id)::int AS team_size,
           EXISTS (SELECT 1 FROM submissions s WHERE s.team_id = t.id) AS submitted
    FROM participants p
    LEFT JOIN team_members m ON m.participant_id = p.id
    LEFT JOIN teams t ON t.id = m.team_id
    ORDER BY p.id`;
  return rows.map((r) => ({
    id: r.id, email: r.email, name: r.full_name, teamId: r.team_id ?? null, teamName: r.team_name, inviteCode: r.invite_code,
    isLeader: r.team_id !== null && r.leader_id === r.id, teamSize: r.team_size, submitted: r.submitted === true,
  }));
}

const pickFrom = (rows, category, audience) =>
  rows.filter((r) => category.pick(r) && (!category.team || audience === 'all' || r.isLeader));

function categoryOf(id) {
  const c = CATEGORIES.find((x) => x.id === id);
  if (!c) throw new HttpError(400, 'Choose who to email', { field: 'category' });
  if (c.later) throw new HttpError(409, c.later, { field: 'category' });
  return c;
}

// The admin's message, checked. Throws on a placeholder that would reach people as "{something}".
function draft(input) {
  const category = categoryOf(input?.category);
  const audience = category.team && input.audience === 'leader' ? 'leader' : 'all';
  const subject = String(input.subject ?? '').replace(/\s+/g, ' ').trim();
  const body = String(input.body ?? '').replace(/\r\n?/g, '\n').trim();
  if (subject.length < 3 || subject.length > 150) throw new HttpError(400, 'Write a subject of 3 to 150 characters', { field: 'subject' });
  if (body.length < 10 || body.length > 5000) throw new HttpError(400, 'Write a message of 10 to 5000 characters', { field: 'body' });
  for (const [whole, key] of `${subject}\n${body}`.matchAll(/\{([^{}\n]{0,30})\}/g)) {
    if (!Object.hasOwn(PLACEHOLDERS, key)) throw new HttpError(400, `${whole} is not a placeholder. Use ${Object.keys(PLACEHOLDERS).map((k) => `{${k}}`).join(', ')}.`, { field: 'body' });
    if (PLACEHOLDERS[key] && !category.team && category.id !== 'checked_in' && category.id !== 'not_checked_in') {
      throw new HttpError(400, `${whole} only works for team categories: some of these people have no team.`, { field: 'body' });
    }
  }
  return { category, audience, subject, body };
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ESC[c]);
const linkify = (html) => html.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#F2B84B">${u}</a>`);

export function render({ subject, body }, person, { deadline, site }) {
  const values = {
    name: tidyName(person.name) || 'there', team_name: person.teamName ?? '', invite_code: person.inviteCode ?? '',
    deadline: formatDeadline(deadline), link: `${site}/register`,
  };
  const fill = (text) => text.replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(values, key) ? values[key] : whole));
  const text = fill(body);
  const paragraphs = text.split(/\n{2,}/).map((p) => `<p style="font-size:15px;line-height:1.6;margin:0 0 14px">${linkify(esc(p)).replace(/\n/g, '<br>')}</p>`).join('');
  return {
    subject: fill(subject).replace(/[\r\n]+/g, ' '),
    text,
    html: `<div style="background:#0E1713;padding:20px 12px"><div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:28px;background:#17261F;color:#EDF1EF">
<div style="font-size:13px;letter-spacing:3px;color:#F2B84B;margin-bottom:20px">MAKEATHON 2027</div>
${paragraphs}</div></div>`,
  };
}

const SAMPLE = { name: 'Aarav Sharma', teamName: 'Team Sparkforge', inviteCode: 'K7QW9P' };

export async function mailInfo() {
  const [rows, deadline] = await Promise.all([loadRows(), submissionDeadline()]);
  const campaigns = await db()`
    SELECT c.id, c.created_at, c.created_by, c.category, c.audience, c.subject,
           count(r.participant_id)::int AS total,
           count(*) FILTER (WHERE r.status = 'sent')::int AS sent,
           count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
           count(*) FILTER (WHERE r.status = 'skipped')::int AS skipped,
           count(*) FILTER (WHERE r.status IN ('queued', 'sending'))::int AS waiting
    FROM mail_campaigns c LEFT JOIN mail_recipients r ON r.campaign_id = c.id
    GROUP BY c.id ORDER BY c.id DESC LIMIT 50`;
  return {
    configured: mailConfigured(), from: mailFrom(), deadline,
    templates: TEMPLATES,
    categories: CATEGORIES.map((c) => ({
      id: c.id, label: c.label, team: c.team, unavailable: c.later ?? null,
      counts: c.later ? null : { all: pickFrom(rows, c, 'all').length, leader: pickFrom(rows, c, 'leader').length },
    })),
    campaigns: campaigns.map((c) => ({
      id: c.id, createdAt: c.created_at, createdBy: c.created_by, category: c.category, audience: c.audience, subject: c.subject,
      total: c.total, sent: c.sent, failed: c.failed, skipped: c.skipped, waiting: c.waiting,
    })),
  };
}

export async function previewMail(input, site) {
  const d = draft(input);
  const [rows, deadline] = await Promise.all([loadRows(), submissionDeadline()]);
  const people = pickFrom(rows, d.category, d.audience);
  const person = people[0] ?? SAMPLE;
  return { ...render(d, person, { deadline, site }), count: people.length, to: people[0]?.email ?? null };
}

export async function testMail(input, adminEmail, site) {
  if (!mailConfigured()) throw new HttpError(409, 'Email is not set up on the server (SMTP_HOST is missing)');
  const mail = await previewMail(input, site);
  try {
    await sendMessage({ to: adminEmail, replyTo: replyTo(), subject: `[Test] ${mail.subject}`, text: mail.text, html: mail.html });
  } catch (error) {
    throw new HttpError(502, `The mail server refused it: ${reason(error)}`);
  }
}

export async function startCampaign(input, adminEmail) {
  if (!mailConfigured()) throw new HttpError(409, 'Email is not set up on the server (SMTP_HOST is missing)');
  const d = draft(input);
  const people = pickFrom(await loadRows(), d.category, d.audience);
  if (!people.length) throw new HttpError(409, 'Nobody is in that category right now, so there is nothing to send');
  const [same] = await db()`
    SELECT id FROM mail_campaigns WHERE category = ${d.category.id} AND audience = ${d.audience}
      AND subject = ${d.subject} AND body = ${d.body} AND created_at > now() - interval '2 minutes'`;
  if (same) throw new HttpError(409, 'This exact email was started a moment ago. Look at the history below.');
  const list = JSON.stringify(people.map((p) => ({ participant_id: p.id, email: p.email, full_name: p.name })));
  const [row] = await db()`
    WITH c AS (
      INSERT INTO mail_campaigns (created_by, category, audience, subject, body)
      VALUES (${adminEmail}, ${d.category.id}, ${d.audience}, ${d.subject}, ${d.body}) RETURNING id),
    r AS (
      INSERT INTO mail_recipients (campaign_id, participant_id, email, full_name)
      SELECT c.id, x.participant_id, x.email, x.full_name
      FROM c, jsonb_to_recordset(${list}::jsonb) AS x(participant_id int, email text, full_name text) RETURNING 1)
    SELECT c.id, (SELECT count(*) FROM r)::int AS total FROM c`;
  return { campaignId: row.id, total: row.total, category: d.category.label, subject: d.subject };
}

const reason = (error) => String(error?.response || error?.message || error?.code || 'The email could not be sent').replace(/\s+/g, ' ').slice(0, 160);
// Failures that are about us or the server, not about this address: sending stops and the person stays in the queue.
// A 4xx reply is SMTP for "try later" (Amazon SES answers 454 when the rate or daily quota is used up).
const temporary = (error) => (error?.responseCode >= 400 && error.responseCode < 500) || ['EAUTH', 'ECONNECTION', 'EDNS'].includes(error?.code);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function sendBatch(campaignId, site) {
  if (!mailConfigured()) throw new HttpError(409, 'Email is not set up on the server (SMTP_HOST is missing)');
  const sql = db();
  const [campaign] = await sql`SELECT * FROM mail_campaigns WHERE id = ${campaignId}`;
  if (!campaign) throw new HttpError(404, 'That send no longer exists');
  const category = categoryOf(campaign.category);

  // a request that died mid-send may or may not have delivered: never resend those without being asked
  await sql`
    UPDATE mail_recipients SET status = 'failed', claimed_at = NULL, error = 'Sending was interrupted, so it may already have arrived'
    WHERE campaign_id = ${campaignId} AND status = 'sending' AND claimed_at < now() - interval '3 minutes'`;
  // MATERIALIZED: without it Postgres may run the LIMITed pick again per row and claim more than a batch
  const claimed = await sql`
    WITH pick AS MATERIALIZED (
      SELECT participant_id FROM mail_recipients WHERE campaign_id = ${campaignId} AND status = 'queued'
      ORDER BY participant_id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
    UPDATE mail_recipients m SET status = 'sending', claimed_at = now() FROM pick
    WHERE m.campaign_id = ${campaignId} AND m.participant_id = pick.participant_id
    RETURNING m.participant_id`;

  const out = { sent: 0, failed: 0, skipped: 0, requeued: 0, stopped: '' };
  if (claimed.length) {
    const [rows, deadline] = await Promise.all([loadRows(), submissionDeadline()]);
    const eligible = new Map(pickFrom(rows, category, campaign.audience).map((r) => [r.id, r]));
    const results = await Promise.all(claimed.map(async ({ participant_id: id }, i) => {
      const person = eligible.get(id);
      if (!person) return { id, status: 'skipped', error: 'No longer in this category' };
      await pause((i * 1000) / rate());
      const mail = render(campaign, person, { deadline, site });
      try {
        await sendMessage({ to: { name: tidyName(person.name).replace(/["<>\r\n]/g, ''), address: person.email }, replyTo: replyTo(), subject: mail.subject, text: mail.text, html: mail.html });
        return { id, status: 'sent', email: person.email };
      } catch (error) {
        return { id, status: temporary(error) ? 'queued' : 'failed', email: person.email, error: reason(error) };
      }
    }));
    for (const r of results) out[r.status === 'queued' ? 'requeued' : r.status] += 1;
    const held = results.find((r) => r.status === 'queued');
    if (held) out.stopped = `The mail server asked us to stop for now: ${held.error}`;
    await sql`
      UPDATE mail_recipients m SET status = x.status, error = x.error, claimed_at = NULL,
             email = COALESCE(x.email, m.email), sent_at = CASE WHEN x.status = 'sent' THEN now() END
      FROM jsonb_to_recordset(${JSON.stringify(results)}::jsonb) AS x(id int, status text, error text, email text)
      WHERE m.campaign_id = ${campaignId} AND m.participant_id = x.id`;
  }
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM mail_recipients WHERE campaign_id = ${campaignId} AND status = 'queued'`;
  return { ...out, claimed: claimed.length, remaining: n, subject: campaign.subject };
}

// Failures only: sent and skipped people are never touched.
export async function retryCampaign(campaignId) {
  const rows = await db()`
    UPDATE mail_recipients SET status = 'queued', error = NULL WHERE campaign_id = ${campaignId} AND status = 'failed' RETURNING participant_id`;
  return rows.length;
}

export async function campaignDetail(campaignId) {
  const [campaign] = await db()`SELECT * FROM mail_campaigns WHERE id = ${campaignId}`;
  if (!campaign) throw new HttpError(404, 'That send no longer exists');
  const recipients = await db()`
    SELECT participant_id, email, full_name, status, error, sent_at FROM mail_recipients WHERE campaign_id = ${campaignId}
    ORDER BY CASE status WHEN 'failed' THEN 0 WHEN 'queued' THEN 1 WHEN 'sending' THEN 2 WHEN 'skipped' THEN 3 ELSE 4 END, full_name`;
  return {
    subject: campaign.subject, body: campaign.body, category: campaign.category, audience: campaign.audience,
    recipients: recipients.map((r) => ({ id: r.participant_id, email: r.email, name: r.full_name, status: r.status, error: r.error, sentAt: r.sent_at })),
  };
}
