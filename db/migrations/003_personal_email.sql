-- External participants give a personal email in addition to the account they sign in with.
ALTER TABLE participants ADD COLUMN IF NOT EXISTS personal_email text;
