// Tables for the event itself: team roles, review, check-in, judging (db/migrations/007_event_day.sql is the same list).
// Every statement is idempotent, so "Run setup" can be pressed again safely.
export const EVENT_STATEMENTS = [
  // OC members and check-in volunteers. Admins are still the ADMIN_EMAILS list and can do everything.
  `CREATE TABLE IF NOT EXISTS staff (
  email    text NOT NULL,
  role     text NOT NULL CHECK (role IN ('oc', 'volunteer')),
  name     text,
  added_at timestamptz NOT NULL DEFAULT now(),
  added_by text,
  PRIMARY KEY (email, role)
)`,
  // One row per submission that has entered review. The OC only ever sees \`code\`.
  `CREATE TABLE IF NOT EXISTS reviews (
  team_id         integer PRIMARY KEY REFERENCES teams (id) ON DELETE CASCADE,
  code            text NOT NULL UNIQUE,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'shortlisted', 'rejected')),
  comment         text,
  decided_by      text,
  decided_at      timestamptz,
  original_status text,
  original_by     text,
  original_at     timestamptz,
  lock_by         text,
  lock_at         timestamptz,
  redacted        jsonb,
  hide_document   boolean NOT NULL DEFAULT false
)`,
  `ALTER TABLE teams ADD COLUMN IF NOT EXISTS team_no integer`,
  `CREATE UNIQUE INDEX IF NOT EXISTS teams_team_no_key ON teams (team_no) WHERE team_no IS NOT NULL`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS checkin_token text`,
  `CREATE UNIQUE INDEX IF NOT EXISTS participants_checkin_token_key ON participants (checkin_token) WHERE checkin_token IS NOT NULL`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS paid_at timestamptz`,
  `ALTER TABLE participants ADD COLUMN IF NOT EXISTS paid_by text`,
  // the primary key is what stops two volunteers checking the same person in twice
  `CREATE TABLE IF NOT EXISTS checkins (
  participant_id integer PRIMARY KEY REFERENCES participants (id) ON DELETE CASCADE,
  at             timestamptz NOT NULL DEFAULT now(),
  by             text NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS judges (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  code       text NOT NULL UNIQUE,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
)`,
  `CREATE TABLE IF NOT EXISTS phases (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  position   integer NOT NULL DEFAULT 0,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  only_teams jsonb
)`,
  `CREATE TABLE IF NOT EXISTS categories (
  id        serial PRIMARY KEY,
  phase_id  integer NOT NULL REFERENCES phases (id) ON DELETE CASCADE,
  name      text NOT NULL,
  max_marks integer NOT NULL CHECK (max_marks BETWEEN 1 AND 1000),
  position  integer NOT NULL DEFAULT 0
)`,
  // marks: { "<category id>": number }
  `CREATE TABLE IF NOT EXISTS scorecards (
  judge_id     integer NOT NULL REFERENCES judges (id) ON DELETE CASCADE,
  phase_id     integer NOT NULL REFERENCES phases (id) ON DELETE CASCADE,
  team_id      integer NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  marks        jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted    boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  PRIMARY KEY (judge_id, phase_id, team_id)
)`,
];
