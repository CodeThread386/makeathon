-- The OC reads all the ideas of a team together and picks one of them or none: one review per team, and
-- reviews.submission_id is the idea that was picked (empty unless the team is shortlisted).
-- Same statements as the end of api/_lib/schema-event.js; safe to run twice.
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS redacted jsonb;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS hide_document boolean NOT NULL DEFAULT false;
DROP VIEW IF EXISTS team_results;
UPDATE reviews SET submission_id = NULL WHERE status <> 'shortlisted';
UPDATE reviews r SET submission_id = s.id FROM submissions s WHERE s.team_id = r.team_id AND r.status = 'shortlisted' AND r.submission_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM submissions o WHERE o.team_id = s.team_id AND o.id <> s.id);
CREATE UNIQUE INDEX IF NOT EXISTS reviews_team_key ON reviews (team_id);
