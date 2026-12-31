-- Purpose-specific consent records.
--
-- One row per (person, purpose, policy version). Keeping every version means a
-- later policy cannot silently rewrite what the person agreed to; the current
-- version is the only one that satisfies a new write. The timestamp and the
-- source event code and the exact notice text are the verifiable part required for consent.
CREATE TABLE IF NOT EXISTS privacy_consents (
  discord_user_id BIGINT      NOT NULL,
  purpose         TEXT        NOT NULL CHECK (purpose IN ('alerts', 'digest', 'insight', 'vault')),
  policy_version  TEXT        NOT NULL,
  source          TEXT        NOT NULL,
  notice_text     TEXT        NOT NULL,
  consented_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (discord_user_id, purpose, policy_version)
);

CREATE INDEX IF NOT EXISTS idx_privacy_consents_user ON privacy_consents (discord_user_id);
