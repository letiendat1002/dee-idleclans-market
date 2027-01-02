-- A table of aggregate daily usage counts is self-collected telemetry with no
-- functional purpose. Drop it and its history.
DROP TABLE IF EXISTS bot_daily;
