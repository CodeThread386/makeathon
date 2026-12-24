-- Bulk email and admin settings (/melonlusk, Send email). Every statement is idempotent. Apply it in the Neon SQL
-- editor, or press "Run setup" on the Send email page (it runs these same statements from api/_lib/schema.js).

-- Settings an admin can change without a deploy (submission deadline; later: spots, results announcement).
CREATE TABLE IF NOT EXISTS settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

CREATE TABLE IF NOT EXISTS mail_campaigns (
  id         serial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  category   text NOT NULL,
  audience   text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL
);

-- One row per person per campaign: who, when, and whether it went. participant_id has no foreign key on purpose,
-- so the record of what was sent survives a deleted participant.
CREATE TABLE IF NOT EXISTS mail_recipients (
  campaign_id    integer NOT NULL REFERENCES mail_campaigns (id) ON DELETE CASCADE,
  participant_id integer NOT NULL,
  email          text NOT NULL,
  full_name      text NOT NULL,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  error          text,
  claimed_at     timestamptz,
  sent_at        timestamptz,
  PRIMARY KEY (campaign_id, participant_id)
);
CREATE INDEX IF NOT EXISTS mail_recipients_status_idx ON mail_recipients (campaign_id, status);
