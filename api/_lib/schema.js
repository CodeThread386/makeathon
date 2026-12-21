// Database setup for the Unstop import, shared by the "Run setup" button in /melonlusk and
// db/migrations/004_unstop_import.sql (the same statements, for pasting into the Neon SQL editor).
// Every statement is idempotent, so running it twice is harmless.
import { db } from './db.js';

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

export async function runSetup() {
  const sql = db();
  for (const statement of SETUP_STATEMENTS) await sql.query(statement);
  ready = false;
  return schemaReady();
}
