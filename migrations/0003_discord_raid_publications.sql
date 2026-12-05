CREATE TABLE discord_raid_publications (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL CHECK (channel_name = 'testtest'),
  announcement_message_id TEXT NOT NULL,
  team_a_message_id TEXT NOT NULL,
  team_b_message_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL CHECK (plan_version >= 1),
  assignments_json TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
