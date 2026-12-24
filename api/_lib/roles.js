// Who may do what. Admins (ADMIN_EMAILS) can do everything; OC members only review submissions; check-in volunteers only
// check people in. Every API function calls one of these, so hiding a page is never the only protection.
import { db } from './db.js';
import { HttpError } from './http.js';
import { eventReady, schemaReady } from './schema.js';
import { requireSession } from './session.js';

const NOT_SET_UP = 'This part is not set up yet. An admin has to press "Run setup" in the admin console once.';

export async function needEvent() {
  if (!(await schemaReady()) || !(await eventReady())) throw new HttpError(409, NOT_SET_UP);
}

export async function requireAdmin(req) {
  const session = await requireSession(req);
  if (!session.admin) throw new HttpError(403, 'This account does not have admin access');
  await needEvent();
  return session;
}

// role: 'oc' or 'volunteer'
export async function requireRole(req, role) {
  const session = await requireSession(req);
  await needEvent();
  if (session.admin) return session;
  const [row] = await db()`SELECT 1 AS ok FROM staff WHERE email = ${session.email} AND role = ${role}`;
  if (!row) {
    throw new HttpError(403, role === 'oc'
      ? 'This account is not on the review team. Ask an admin to add it.'
      : 'This account is not a check-in volunteer. Ask an admin to add it.');
  }
  return session;
}

export const posId = (value, what) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Choose a ${what}`);
  return n;
};

export const text = (value, max, { multiline = false } = {}) => {
  const s = String(value ?? '').replace(multiline ? /\r\n?/g : /\s+/g, multiline ? '\n' : ' ').trim();
  return s.slice(0, max);
};
