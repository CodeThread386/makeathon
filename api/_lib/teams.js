// Things review, check-in, mail, judging and the big screen all need to know about teams.
import { randomBytes, randomInt } from 'node:crypto';
import { db } from './db.js';
import { getSetting } from './settings.js';

// { at, by } once the admin has pressed "Announce results", else null
export const announced = () => getSetting('results_announced', null);

// Every shortlisted team gets a 3-digit number, the ID volunteers and judges type. Safe to call again and again.
export async function ensureTeamNumbers() {
  const sql = db();
  for (let round = 0; round < 8; round++) {
    const waiting = await sql`
      SELECT t.id FROM teams t JOIN team_results r ON r.team_id = t.id
      WHERE r.status = 'shortlisted' AND t.team_no IS NULL`;
    if (!waiting.length) return;
    const taken = new Set((await sql`SELECT team_no FROM teams WHERE team_no IS NOT NULL`).map((r) => r.team_no));
    for (const { id } of waiting) {
      if (taken.size >= 900) return; // every number from 100 to 999 is in use
      let n;
      do n = randomInt(100, 1000); while (taken.has(n));
      taken.add(n);
      try {
        await sql`UPDATE teams SET team_no = ${n} WHERE id = ${id} AND team_no IS NULL`;
      } catch (error) {
        if (error?.code !== '23505') throw error; // another request took that number: the next round gets a new one
      }
    }
  }
}

// The secret inside each person's QR code. Created the first time it is needed.
export async function ensureTokens(participantIds) {
  if (!participantIds.length) return new Map();
  const list = JSON.stringify(participantIds.map((id) => ({ id, token: randomBytes(16).toString('base64url') })));
  await db()`
    UPDATE participants p SET checkin_token = x.token
    FROM jsonb_to_recordset(${list}::jsonb) AS x(id int, token text)
    WHERE p.id = x.id AND p.checkin_token IS NULL`;
  const rows = await db()`
    SELECT id, checkin_token FROM participants
    WHERE id IN (SELECT (value)::int FROM jsonb_array_elements_text(${JSON.stringify(participantIds)}::jsonb))`;
  return new Map(rows.map((r) => [r.id, r.checkin_token]));
}

// what the QR code holds: a link, so a phone's ordinary camera opens the check-in page
export const checkinLink = (site, token) => `${site}/checkin#t=${token}`;
