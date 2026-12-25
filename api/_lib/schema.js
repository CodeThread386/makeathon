// Database setup for the Unstop import and the welcome email, shared by the "Run setup" button in /melonlusk and
// db/migrations/004_unstop_import.sql + 005_welcome_email.sql (the same statements, for pasting into the Neon SQL editor).
// Every statement is idempotent, so running it twice is harmless.
import { db } from './db.js';
import { EVENT_STATEMENTS } from './schema-event.js';

export const SETUP_STATEMENTS = [
  `ALTER TABLE participants ALTER COLUMN dob DROP NOT NULL`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website'`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS location text`,
  `ALTER TABLE teams ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website'`,
  `ALTER TABLE teams ADD COLUMN IF NOT EXISTS unstop_team_id text`,
  `CREATE UNIQUE INDEX IF NOT EXISTS teams_unstop_team_id_key ON teams (unstop_team_id) WHERE unstop_team_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS unstop_registrations (
    email             text PRIMARY KEY,
    participant_id    integer REFERENCES participants (id) ON DELETE SET NULL,
    unstop_team_id    text,
    team_name         text,
    role              text,
    full_name         text,
    phone             text,
    gender            text,
    location          text,
    user_type         text,
    course            text,
    specialization    text,
    graduation_year   text,
    organisation      text,
    ref_code          text,
    reg_status        text,
    registered_at     timestamptz,
    first_imported_at timestamptz NOT NULL DEFAULT now(),
    last_imported_at  timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS unstop_registrations_participant_idx ON unstop_registrations (participant_id)`,
  `CREATE TABLE IF NOT EXISTS admin_log (
    id          serial PRIMARY KEY,
    at          timestamptz NOT NULL DEFAULT now(),
    admin_email text NOT NULL,
    action      text NOT NULL,
    summary     text NOT NULL,
    detail      jsonb
  )`,
  `CREATE INDEX IF NOT EXISTS admin_log_at_idx ON admin_log (at DESC)`,
  // welcome emails (db/migrations/005_welcome_email.sql)
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS welcome_emailed_at timestamptz`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS welcome_claimed_at timestamptz`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS welcome_error text`,
  // bulk email and settings (db/migrations/006_bulk_email.sql)
  `CREATE TABLE IF NOT EXISTS settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
)`,
  `CREATE TABLE IF NOT EXISTS mail_campaigns (
  id         serial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  category   text NOT NULL,
  audience   text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS mail_recipients (
  campaign_id    integer NOT NULL REFERENCES mail_campaigns (id) ON DELETE CASCADE,
  participant_id integer NOT NULL,
  email          text NOT NULL,
  full_name      text NOT NULL,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  error          text,
  claimed_at     timestamptz,
  sent_at        timestamptz,
  PRIMARY KEY (campaign_id, participant_id)
)`,
  `CREATE INDEX IF NOT EXISTS mail_recipients_status_idx ON mail_recipients (campaign_id, status)`,
  ...EVENT_STATEMENTS,
];

let ready = false;

// True once migration 004 has been applied. Once true it stays true, so the check costs nothing afterwards.
export async function schemaReady() {
  if (ready) return true;
  const [row] = await db()`
    SELECT
      EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'participants' AND column_name = 'dob' AND is_nullable = 'YES') AS dob_ok,
      EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'participants' AND column_name = 'source') AS source_ok,
      EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'teams' AND column_name = 'unstop_team_id') AS team_ok,
      to_regclass('public.unstop_registrations') IS NOT NULL AS unstop_ok,
      to_regclass('public.admin_log') IS NOT NULL AS log_ok`;
  ready = Boolean(row.dob_ok && row.source_ok && row.team_ok && row.unstop_ok && row.log_ok);
  return ready;
}

// True once migration 005 has been applied (the welcome email needs it; the import itself does not).
let welcomeOk = false;
export async function welcomeReady() {
  if (welcomeOk) return true;
  const [row] = await db()`
    SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'participants'
      AND column_name IN ('welcome_emailed_at', 'welcome_claimed_at', 'welcome_error')`;
  welcomeOk = row.n === 3;
  return welcomeOk;
}

// True once migration 006 has been applied (bulk email and settings).
let bulkOk = false;
export async function bulkReady() {
  if (bulkOk) return true;
  const [row] = await db()`
    SELECT to_regclass('public.settings') IS NOT NULL AND to_regclass('public.mail_recipients') IS NOT NULL AS ok`;
  bulkOk = Boolean(row.ok);
  return bulkOk;
}

// True once migrations 007 and 008 have been applied (review, check-in, judging, big screen, several ideas per team).
let eventOk = false;
export async function eventReady() {
  if (eventOk) return true;
  const [row] = await db()`
    SELECT to_regclass('public.scorecards') IS NOT NULL AND to_regclass('public.checkins') IS NOT NULL
       AND to_regclass('public.team_results') IS NOT NULL AS ok`;
  eventOk = Boolean(row.ok);
  return eventOk;
}

export async function runSetup() {
  const sql = db();
  for (const statement of SETUP_STATEMENTS) await sql.query(statement);
  ready = false;
  welcomeOk = false;
  bulkOk = false;
  eventOk = false;
  return schemaReady();
}
