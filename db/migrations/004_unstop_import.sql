-- Unstop import and admin activity log (/melonlusk).
-- Every statement is idempotent. Apply it in the Neon SQL editor, or press "Run setup" on the
-- Import page of /melonlusk (it runs these same statements from api/_lib/schema.js).

-- Imported people arrive without a date of birth; they add it when they sign in and finish the form.
ALTER TABLE participants ALTER COLUMN dob DROP NOT NULL;
ALTER TABLE participants ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website';
ALTER TABLE participants ADD COLUMN IF NOT EXISTS location text;

-- A team created from an Unstop sheet remembers its Unstop team id, so importing again never duplicates it.
ALTER TABLE teams ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website';
ALTER TABLE teams ADD COLUMN IF NOT EXISTS unstop_team_id text;
CREATE UNIQUE INDEX IF NOT EXISTS teams_unstop_team_id_key ON teams (unstop_team_id) WHERE unstop_team_id IS NOT NULL;

-- One row per email found in an Unstop sheet: what Unstop said about that person.
CREATE TABLE IF NOT EXISTS unstop_registrations (
  email            text PRIMARY KEY,
  participant_id   integer REFERENCES participants (id) ON DELETE SET NULL,
  unstop_team_id   text,
  team_name        text,
  role             text,
  full_name        text,
  phone            text,
  gender           text,
  location         text,
  user_type        text,
  course           text,
  specialization   text,
  graduation_year  text,
  organisation     text,
  ref_code         text,
  reg_status       text,
  registered_at    timestamptz,
  first_imported_at timestamptz NOT NULL DEFAULT now(),
  last_imported_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unstop_registrations_participant_idx ON unstop_registrations (participant_id);

-- What the admins did (imports, edits, deletes), newest first in the dashboard.
CREATE TABLE IF NOT EXISTS admin_log (
  id          serial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  admin_email text NOT NULL,
  action      text NOT NULL,
  summary     text NOT NULL,
  detail      jsonb
);
CREATE INDEX IF NOT EXISTS admin_log_at_idx ON admin_log (at DESC);
