// Settings an admin changes from the console, kept in the database (table `settings`, migration 006).
// Before that table exists every setting reads as its default, so nothing on the live site depends on it.
import { db } from './db.js';
import { REGISTRATION_DEADLINE } from './event.js';

let exists = false;
async function tableExists() {
  if (!exists) {
    const [row] = await db()`SELECT to_regclass('public.settings') IS NOT NULL AS ok`;
    exists = Boolean(row.ok);
  }
  return exists;
}

export async function getSetting(key, fallback = null) {
  if (!(await tableExists())) return fallback;
  const [row] = await db()`SELECT value FROM settings WHERE key = ${key}`;
  return row ? row.value : fallback;
}

export async function setSetting(key, value, by) {
  await db()`
    INSERT INTO settings (key, value, updated_by) VALUES (${key}, ${JSON.stringify(value)}::jsonb, ${by})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`;
}

// When submissions close. Defaults to the registration deadline.
export const submissionDeadline = () => getSetting('submission_deadline', REGISTRATION_DEADLINE);
export const submissionsOpen = (deadline) => Date.now() <= Date.parse(deadline);

export const formatDeadline = (iso) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
}).format(new Date(iso)) + ' IST';
