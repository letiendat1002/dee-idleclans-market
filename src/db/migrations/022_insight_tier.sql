-- Hot findings expire in minutes, not a day: a sell-price move claimed over
-- fifteen minutes is no longer hot an hour later, so the queue reads its news
-- horizon per tier (`docs/MARKET-INSIGHTS.md`). Daily rows keep the 24-hour
-- horizon they have always had; `tier` defaults to daily so existing rows and
-- writers keep their meaning.
ALTER TABLE insights ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'daily'
  CHECK (tier IN ('daily', 'hot'));
