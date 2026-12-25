-- A team may send several ideas. Same statements as api/_lib/schema-event.js; safe to run twice.
-- Deploy the code before running this: older code saves a submission by its team and stops working once this has run.
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS id serial;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS track text;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS problem_statement text;
CREATE UNIQUE INDEX IF NOT EXISTS submissions_id_key ON submissions (id);
CREATE INDEX IF NOT EXISTS submissions_team_idx ON submissions (team_id);
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS submission_id integer REFERENCES submissions (id) ON DELETE CASCADE;
ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_pkey;
