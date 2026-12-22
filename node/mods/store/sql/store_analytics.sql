CREATE TABLE IF NOT EXISTS store_analytics_daily (
  store_key TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store_key, day, kind, target_id)
);

CREATE INDEX IF NOT EXISTS store_analytics_daily_store_day_idx
  ON store_analytics_daily (store_key, day);
