-- Minimise the persisted clan vault events.
--
-- `vault_events` no longer keeps the member name or the raw clan-log message:
-- the member name is personal data and the raw line is behavioural history.
-- The tiers the roll-up needs are read from the message here, before the
-- message is dropped, and stored as the two integer columns below. Rows that
-- already carry a message keep their tier information; the table still holds
-- only the non-identifying facts needed for dedupe and roll-up:
-- clan_name, event_key, kind, item_name, quantity, from_tier, to_tier,
-- happened_at.
ALTER TABLE vault_events
  ADD COLUMN IF NOT EXISTS from_tier INTEGER,
  ADD COLUMN IF NOT EXISTS to_tier INTEGER;

UPDATE vault_events
SET from_tier = CASE
      WHEN kind = 'move' THEN (regexp_match(message, 'from tier (\d+) to tier (\d+)'))[1]::int
      WHEN kind = 'withdraw' THEN (regexp_match(message, 'from tier (\d+)'))[1]::int
      ELSE NULL
    END,
    to_tier = CASE
      WHEN kind = 'move' THEN (regexp_match(message, 'from tier (\d+) to tier (\d+)'))[2]::int
      WHEN kind = 'deposit' THEN (regexp_match(message, '\(tier (\d+)\)'))[1]::int
      ELSE NULL
    END
WHERE kind IN ('deposit', 'withdraw', 'move') AND message IS NOT NULL;

-- The old key was a hash of member username, raw message and timestamp. A
-- stable hash of those inputs is still linkable to the person, so the key is
-- recomputed from the non-identifying facts that remain. Existing deliveries
-- are remapped with the events so a deploy does not re-post the last window.
CREATE TEMP TABLE _vault_event_key_map AS
SELECT
  clan_name,
  old_key,
  new_key,
  row_number() OVER (PARTITION BY clan_name, new_key ORDER BY old_key) AS rn
FROM (
  SELECT
    clan_name,
    event_key AS old_key,
    encode(
      sha256(
        convert_to(
          concat_ws(
            '|',
            clan_name,
            kind,
            coalesce(item_name, ''),
            quantity::text,
            coalesce(from_tier::text, ''),
            coalesce(to_tier::text, ''),
            to_char(happened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          ),
          'UTF8'
        )
      ),
      'hex'
    ) AS new_key
  FROM vault_events
) keyed;

CREATE TEMP TABLE _vault_delivery_map AS
SELECT
  d.clan_name,
  m.new_key,
  d.channel_id,
  d.delivered_at
FROM vault_deliveries d
JOIN _vault_event_key_map m
  ON m.clan_name = d.clan_name AND m.old_key = d.event_key;

DELETE FROM vault_events e
USING _vault_event_key_map m
WHERE e.clan_name = m.clan_name
  AND e.event_key = m.old_key
  AND m.rn > 1;

DELETE FROM vault_deliveries d
USING _vault_event_key_map m
WHERE d.clan_name = m.clan_name
  AND d.event_key = m.old_key;

-- Move every surviving event out of the old key space first, so a new key can
-- never collide with another row's old key during the update.
UPDATE vault_events
SET event_key = 'tmp:' || event_key;

UPDATE vault_events e
SET event_key = m.new_key
FROM _vault_event_key_map m
WHERE e.clan_name = m.clan_name
  AND e.event_key = 'tmp:' || m.old_key
  AND m.rn = 1;

INSERT INTO vault_deliveries (clan_name, event_key, channel_id, delivered_at)
SELECT clan_name, new_key, channel_id, delivered_at
FROM _vault_delivery_map
ON CONFLICT (clan_name, event_key, channel_id) DO NOTHING;

DROP TABLE _vault_delivery_map;
DROP TABLE _vault_event_key_map;

ALTER TABLE vault_events
  DROP COLUMN IF EXISTS member_username,
  DROP COLUMN IF EXISTS message;
