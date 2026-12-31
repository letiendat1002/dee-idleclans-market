-- The member who added a channel subscription is not needed for the bot to
-- run, and a Discord ID stored for attribution is data the legal review told
-- us not to keep. Preserve the guild subscription itself; drop the attribution.
ALTER TABLE digest_channels  ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE vault_channels   ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE insight_channels ALTER COLUMN created_by DROP NOT NULL;

UPDATE digest_channels  SET created_by = NULL WHERE created_by IS NOT NULL;
UPDATE vault_channels   SET created_by = NULL WHERE created_by IS NOT NULL;
UPDATE insight_channels SET created_by = NULL WHERE created_by IS NOT NULL;
