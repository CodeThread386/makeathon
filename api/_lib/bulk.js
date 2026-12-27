// Bulk email from the admin console. A "campaign" is one message to one category. Its recipient list is built when the
// admin presses Send, and each person is checked against the category again just before their copy goes, so someone who
// has since joined a team or submitted is not sent a wrong reminder. The console asks for one small batch at a time, so
// no request runs long; who got it and who did not is kept in mail_recipients.
import QRCode from 'qrcode';
import { db } from './db.js';
import { EVENT } from './event.js';
import { HttpError } from './http.js';
import { mailConfigured, mailFrom, sendMessage } from './mail.js';
import { mailTemplate } from './mail-template.js';
import { eventReady } from './schema.js';
import { formatDeadline, submissionDeadline } from './settings.js';
import { announced, checkinLink, ensureTeamNumbers, ensureTokens } from './teams.js';
import { tidyName } from './welcome-email.js';

export const BATCH = 10;
// emails started per second. Amazon SES allows 14 a second in production and 1 a second in the sandbox.
const rate = () => Math.max(0.2, Number(process.env.MAIL_RATE) || 5);
const replyTo = () => process.env.MAIL_REPLY_TO || EVENT.contactEmail;

const short = (r) => r.teamId !== null && r.teamSize < EVENT.teamMin;
// team: the category is about teams, so it can go to the leader only or to all members.
// pick: who is in it. needs: 'results' for the ones that only exist after the announcement. qr: each external
// participant's copy carries their check-in QR code (VIT students do not check in).
export const CATEGORIES = [
  { id: 'everyone', label: 'Everyone registered', team: false, pick: () => true },
  { id: 'no_team', label: 'People not in a team', team: false, pick: (r) => r.teamId === null },
  { id: 'no_submission', label: 'Teams that have not submitted an idea', team: true, pick: (r) => r.teamId !== null && !r.submitted },
  { id: 'incomplete', label: `Incomplete teams (fewer than ${EVENT.teamMin} members)`, team: true, pick: short },
  { id: 'submitted', label: 'Teams that have submitted', team: true, pick: (r) => r.teamId !== null && r.submitted },
  { id: 'shortlisted', label: 'Shortlisted teams', team: true, needs: 'results', qr: true, pick: (r) => r.status === 'shortlisted' },
  { id: 'rejected', label: 'Rejected teams', team: true, needs: 'results', pick: (r) => r.status === 'rejected' },
  { id: 'checked_in', label: 'External participants who checked in', team: false, needs: 'results', pick: (r) => r.external && r.checkedIn },
  { id: 'not_checked_in', label: 'External participants not checked in yet', team: false, needs: 'results', qr: true, pick: (r) => r.external && r.status === 'shortlisted' && !r.checkedIn },
];
const LATER = 'Available once results are announced';
// these are all in shortlisted teams, so team placeholders make sense
const inTeams = (c) => c.team || c.needs === 'results';

const SIGN_OFF = 'Regards,\nTeam Makeathon 2027\nSELECT, VIT Vellore';
export const TEMPLATES = [
  // The deadline extension of 27 December 2026: one email per situation, each with its own message.
  {
    id: 'extended', label: 'Registration deadline extended', category: 'everyone', audience: 'all',
    subject: 'Registration deadline extended to 6 January, 11:59 PM',
    body: `Dear {name},\n\nThe registration deadline for Makeathon 2027 has been extended. Registrations now close on ${EVENT.registrationCloses}.\n\nYou can also edit your previous responses until then. Sign in with the same account you registered with to:\n\n- update your profile details\n- change your team's track, problem statement or components (team leader)\n- add to or edit your submitted ideas (team leader)\n\n{link}\n\nIf your team is complete, your idea is submitted and you are happy with both, you do not need to do anything.\n\n${SIGN_OFF}`,
  },
  {
    id: 'extended_no_team', label: 'Still not in a team (deadline extended)', category: 'no_team', audience: 'all',
    subject: 'You are still not in a team for Makeathon 2027',
    body: `Dear {name},\n\nYou have registered for Makeathon 2027, but you are still not in a team. Only teams of ${EVENT.teamMin} to ${EVENT.teamMax} members can take part.\n\nWe are glad to inform you that the registration deadline has been extended to ${EVENT.registrationCloses}, so there is still time. Please do one of these before then:\n\n- Create a team, then share its team code with your friends\n- Join a team, using the code from its team leader\n\n{link}\n\nBoth options are on the Team step after you sign in.\n\n${SIGN_OFF}`,
  },
  {
    id: 'extended_incomplete', label: 'Your team is incomplete (deadline extended)', category: 'incomplete', audience: 'leader',
    subject: 'Your team is incomplete: {team_name}',
    body: `Dear {name},\n\nYou lead {team_name}, which has fewer than ${EVENT.teamMin} members. A team needs ${EVENT.teamMin} to ${EVENT.teamMax} members to be considered for Makeathon 2027.\n\nThe registration deadline has been extended to ${EVENT.registrationCloses}, so please add members to your team before then. Share this team code with them:\n\n{invite_code}\n\nThey sign in on the registration page, fill in their profile and enter the code on the Team step. You can see who has joined here:\n{link}\n\n${SIGN_OFF}`,
  },
  {
    id: 'no_team', label: 'You are not in a team yet', category: 'no_team', audience: 'all',
    subject: 'You are not in a team yet',
    body: `Dear {name},\n\nYou have registered for Makeathon 2027 but you are not in a team yet. Teams need ${EVENT.teamMin} to ${EVENT.teamMax} members to take part.\n\nSign in and create a team, or join one with its team code:\n{link}\n\nThe deadline is {deadline}.\n\nRegards,\nTeam Makeathon 2027\nSELECT, VIT Vellore`,
  },
  {
    id: 'no_submission', label: 'Your team has not submitted an idea yet', category: 'no_submission', audience: 'all',
    subject: '{team_name}: your idea is not submitted yet',
    body: `Dear {name},\n\nYour team {team_name} has not submitted an idea for Makeathon 2027 yet. Teams without a submission cannot be shortlisted.\n\nYour team leader can submit it here:\n{link}\n\nThe deadline is {deadline}.\n\nRegards,\nTeam Makeathon 2027\nSELECT, VIT Vellore`,
  },
  {
    id: 'shortlisted', label: 'Your team is shortlisted', category: 'shortlisted', audience: 'all',
    subject: '{team_name} is shortlisted for Makeathon 2027',
    body: `Dear {name},\n\nWe are pleased to inform you that your team {team_name} has been shortlisted for Makeathon 2027.\n\nYour team ID is {team_no}. Your page:\n{link}\n\nExternal participants: your personal check-in QR code is below (it is also on your page); show it when you first arrive. We will tell you how to pay the fee. Do not pay anyone who has not been announced by the organisers.\n\nRegards,\nTeam Makeathon 2027\nSELECT, VIT Vellore`,
  },
  {
    id: 'rejected', label: 'Your team was not shortlisted', category: 'rejected', audience: 'all',
    subject: 'Your Makeathon 2027 result',
    body: `Dear {name},\n\nThank you for submitting an idea with {team_name}. We had to choose between many good ideas, and your team has not been shortlisted this time.\n\nWe wish you the very best and hope to see you again.\n\nRegards,\nTeam Makeathon 2027\nSELECT, VIT Vellore`,
  },
];

const PLACEHOLDERS = { name: false, team_name: true, invite_code: true, team_no: true, deadline: false, link: false }; // true = needs a team

async function loadRows() {
  const [event, results] = await Promise.all([eventReady(), announced()]);
  if (event && results) await ensureTeamNumbers();
  const rows = await db().query(`
    SELECT p.id, p.email, p.full_name, p.affiliation, t.id AS team_id, t.name AS team_name, t.invite_code, t.leader_id,
           (SELECT count(*) FROM team_members x WHERE x.team_id = t.id)::int AS team_size,
           EXISTS (SELECT 1 FROM submissions s WHERE s.team_id = t.id) AS submitted
           ${event ? `, t.team_no, (SELECT r.status FROM reviews r WHERE r.team_id = t.id) AS status,
           EXISTS (SELECT 1 FROM checkins c WHERE c.participant_id = p.id) AS checked_in` : ''}
    FROM participants p
    LEFT JOIN team_members m ON m.participant_id = p.id
    LEFT JOIN teams t ON t.id = m.team_id
    ORDER BY p.id`);
  return rows.map((r) => ({
    id: r.id, email: r.email, name: r.full_name, teamId: r.team_id ?? null, teamName: r.team_name, inviteCode: r.invite_code,
    isLeader: r.team_id !== null && r.leader_id === r.id, teamSize: r.team_size, submitted: r.submitted === true,
    // nobody counts as shortlisted or rejected until the results are announced
    external: r.affiliation === 'external',
    status: results ? r.status ?? null : null, teamNo: r.team_no ?? null, checkedIn: r.checked_in === true,
  }));
}

const pickFrom = (rows, category, audience) =>
  rows.filter((r) => category.pick(r) && (!category.team || audience === 'all' || r.isLeader));

const lockedReason = async (c) => (c.needs === 'results' && !((await eventReady()) && (await announced())) ? LATER : null);

async function categoryOf(id) {
  const c = CATEGORIES.find((x) => x.id === id);
  if (!c) throw new HttpError(400, 'Choose who to email', { field: 'category' });
  const why = await lockedReason(c);
  if (why) throw new HttpError(409, why, { field: 'category' });
  return c;
}

// The admin's message, checked. Throws on a placeholder that would reach people as "{something}".
async function draft(input) {
  const category = await categoryOf(input?.category);
  const audience = category.team && input.audience === 'leader' ? 'leader' : 'all';
  const subject = String(input.subject ?? '').replace(/\s+/g, ' ').trim();
  const body = String(input.body ?? '').replace(/\r\n?/g, '\n').trim();
  if (subject.length < 3 || subject.length > 150) throw new HttpError(400, 'Write a subject of 3 to 150 characters', { field: 'subject' });
  if (body.length < 10 || body.length > 5000) throw new HttpError(400, 'Write a message of 10 to 5000 characters', { field: 'body' });
  for (const [whole, key] of `${subject}\n${body}`.matchAll(/\{([^{}\n]{0,30})\}/g)) {
    if (!Object.hasOwn(PLACEHOLDERS, key)) throw new HttpError(400, `${whole} is not a placeholder. Use ${Object.keys(PLACEHOLDERS).map((k) => `{${k}}`).join(', ')}.`, { field: 'body' });
    if (PLACEHOLDERS[key] && !inTeams(category)) {
      throw new HttpError(400, `${whole} only works for team categories: some of these people have no team.`, { field: 'body' });
    }
  }
  return { category, audience, subject, body };
}

export function render({ subject, body }, person, { deadline, site, extra }) {
  const link = `${site}/register`;
  const values = {
    name: tidyName(person.name) || 'there', team_name: person.teamName ?? '', invite_code: person.inviteCode ?? '', team_no: person.teamNo ?? '',
    deadline: formatDeadline(deadline), link,
  };
  const fill = (text) => text.replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(values, key) ? values[key] : whole));
  const text = fill(body);
  const title = fill(subject).replace(/[\r\n]+/g, ' ');
  return { subject: title, text, html: mailTemplate({ subject: title, text, site, link, extra }) };
}

// The check-in QR code, under the message.
const qrBlock = (src) => `<div style="margin:6px 0 18px;text-align:center;"><img src="${src}" width="240" height="240" alt="Your check-in QR code" style="display:inline-block;background:#fff;border:1px solid #DCE2DE;"></div>`;

const SAMPLE = { name: 'Aarav Sharma', teamName: 'Team Sparkforge', inviteCode: 'K7QW9P', teamNo: 427 };

// One person's copy with their check-in QR code: inside the email itself, so it shows without loading anything.
async function renderWithQr(campaign, person, token, { deadline, site }) {
  const png = await QRCode.toBuffer(checkinLink(site, token), { width: 480, margin: 2 });
  return {
    ...render(campaign, person, { deadline, site, extra: qrBlock('cid:checkin-qr') }),
    attachments: [{ filename: 'makeathon-check-in.png', content: png, cid: 'checkin-qr' }],
  };
}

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
    categories: await Promise.all(CATEGORIES.map(async (c) => {
      const why = await lockedReason(c);
      return {
        id: c.id, label: c.label, team: c.team, inTeams: inTeams(c), qr: c.qr === true, unavailable: why,
        counts: why ? null : { all: pickFrom(rows, c, 'all').length, leader: pickFrom(rows, c, 'leader').length },
      };
    })),
    campaigns: campaigns.map((c) => ({
      id: c.id, createdAt: c.created_at, createdBy: c.created_by, category: c.category, audience: c.audience, subject: c.subject,
      total: c.total, sent: c.sent, failed: c.failed, skipped: c.skipped, waiting: c.waiting,
    })),
  };
}

export async function previewMail(input, site) {
  const d = await draft(input);
  const [rows, deadline] = await Promise.all([loadRows(), submissionDeadline()]);
  const people = pickFrom(rows, d.category, d.audience);
  const person = people[0] ?? SAMPLE;
  // a sample code: a preview must not show a real person's
  const extra = d.category.qr ? qrBlock(await QRCode.toDataURL(checkinLink(site, 'sample'), { width: 480, margin: 2 })) : '';
  const mail = render(d, person, { deadline, site, extra });
  return { ...mail, count: people.length, to: people[0]?.email ?? null };
}

export async function testMail(input, adminEmail, site) {
  if (!mailConfigured()) throw new HttpError(409, 'Email is not set up on the server (SMTP_HOST is missing)');
  const d = await draft(input);
  const [rows, deadline] = await Promise.all([loadRows(), submissionDeadline()]);
  const person = pickFrom(rows, d.category, d.audience)[0] ?? SAMPLE;
  // the sample code, so a test never carries someone else's real one
  const mail = d.category.qr ? await renderWithQr(d, person, 'sample', { deadline, site }) : render(d, person, { deadline, site });
  try {
    await sendMessage({ to: adminEmail, replyTo: replyTo(), subject: `[Test] ${mail.subject}`, text: mail.text, html: mail.html, attachments: mail.attachments });
  } catch (error) {
    throw new HttpError(502, `The mail server refused it: ${reason(error)}`);
  }
}

export async function startCampaign(input, adminEmail) {
  if (!mailConfigured()) throw new HttpError(409, 'Email is not set up on the server (SMTP_HOST is missing)');
  const d = await draft(input);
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
  const category = await categoryOf(campaign.category);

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
    const tokens = category.qr ? await ensureTokens(claimed.map((c) => c.participant_id).filter((id) => eligible.get(id)?.external)) : null;
    const results = await Promise.all(claimed.map(async ({ participant_id: id }, i) => {
      const person = eligible.get(id);
      if (!person) return { id, status: 'skipped', error: 'No longer in this category' };
      await pause((i * 1000) / rate());
      try {
        const mail = tokens?.has(id) ? await renderWithQr(campaign, person, tokens.get(id), { deadline, site }) : render(campaign, person, { deadline, site });
        await sendMessage({ to: { name: tidyName(person.name).replace(/["<>\r\n]/g, ''), address: person.email }, replyTo: replyTo(), subject: mail.subject, text: mail.text, html: mail.html, attachments: mail.attachments });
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

// The Email log: one row per person per send, newest first.
export async function mailLog() {
  const rows = await db()`
    SELECT r.campaign_id, r.participant_id, r.email, r.full_name, r.status, r.error, COALESCE(r.sent_at, r.claimed_at, c.created_at) AS at,
           c.subject, c.category, c.audience, c.created_by, c.created_at AS started
    FROM mail_recipients r JOIN mail_campaigns c ON c.id = r.campaign_id
    ORDER BY at DESC, r.participant_id LIMIT 10000`;
  const label = (r) => {
    const c = CATEGORIES.find((x) => x.id === r.category);
    return `${c?.label ?? r.category}${c?.team && r.audience === 'leader' ? ' (leaders)' : ''}`;
  };
  return rows.map((r) => ({
    send: r.campaign_id, participantId: r.participant_id, email: r.email, name: r.full_name, status: r.status, error: r.error, at: r.at,
    subject: r.subject, group: label(r), by: r.created_by, started: r.started,
  }));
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
