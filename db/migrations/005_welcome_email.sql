-- Welcome email for people brought in from the Unstop sheet (/melonlusk, Import from Unstop).
-- The "Run setup" button on the Import page runs these same statements (api/_lib/schema.js). Safe to run twice.
--   welcome_emailed_at  when the welcome email went out (NULL = not yet)
--   welcome_claimed_at  set while a send is in progress, so two admins cannot email the same person twice;
--                       a claim older than 3 minutes is treated as abandoned
--   welcome_error       why the last attempt failed (cleared on success)
ALTER TABLE participants ADD COLUMN IF NOT EXISTS welcome_emailed_at timestamptz;
ALTER TABLE participants ADD COLUMN IF NOT EXISTS welcome_claimed_at timestamptz;
ALTER TABLE participants ADD COLUMN IF NOT EXISTS welcome_error text;
