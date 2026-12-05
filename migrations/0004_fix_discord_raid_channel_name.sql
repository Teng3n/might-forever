CREATE TABLE discord_raid_publications_v2 (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL CHECK (channel_name = 'testest'),
  announcement_message_id TEXT NOT NULL,
  team_a_message_id TEXT NOT NULL,
  team_b_message_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL CHECK (plan_version >= 1),
  assignments_json TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO discord_raid_publications_v2 (
  id,
  channel_id,
  channel_name,
  announcement_message_id,
  team_a_message_id,
  team_b_message_id,
  plan_version,
  assignments_json,
  published_at,
  updated_at
)
SELECT
  id,
  channel_id,
  'testest',
  announcement_message_id,
  team_a_message_id,
  team_b_message_id,
  plan_version,
  assignments_json,
  published_at,
  updated_at
FROM discord_raid_publications;

DROP TABLE discord_raid_publications;

ALTER TABLE discord_raid_publications_v2 RENAME TO discord_raid_publications;
