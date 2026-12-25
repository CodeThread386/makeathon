-- A team may send several ideas, each reviewed on its own. Same statements as the end of api/_lib/schema-event.js; safe to run twice.
-- Deploy the code before running this: older code saves a submission by its team and stops working once this has run.
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS id serial;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS track text;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS problem_statement text;
CREATE UNIQUE INDEX IF NOT EXISTS submissions_id_key ON submissions (id);
CREATE INDEX IF NOT EXISTS submissions_team_idx ON submissions (team_id);
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS submission_id integer REFERENCES submissions (id) ON DELETE CASCADE;
UPDATE reviews r SET submission_id = s.id FROM submissions s WHERE s.team_id = r.team_id AND r.submission_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS reviews_submission_key ON reviews (submission_id);
CREATE INDEX IF NOT EXISTS reviews_team_idx ON reviews (team_id);
ALTER TABLE reviews DROP CONSTRAINT IF EXISTS reviews_pkey;
ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_pkey;
CREATE OR REPLACE VIEW team_results AS
  SELECT team_id, CASE WHEN bool_or(status = 'shortlisted') THEN 'shortlisted' WHEN bool_and(status = 'rejected') THEN 'rejected' ELSE 'pending' END AS status
  FROM reviews GROUP BY team_id;
