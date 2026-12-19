'use strict';

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { env } = require('./env');

let db = null;

/** Erstellt bzw. öffnet die SQLite-Datenbank und führt alle Migrationen aus. */
function initDatabase(customPath) {
  const dbPath = customPath || env.databasePath;
  const isMemory = dbPath === ':memory:';
  const resolved = isMemory ? ':memory:' : path.resolve(dbPath);

  if (!isMemory) {
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  db = new DatabaseSync(resolved);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(SCHEMA);
  return db;
}

function getDb() {
  if (!db) throw new Error('Datenbank wurde nicht initialisiert. initDatabase() zuerst aufrufen.');
  return db;
}

const SCHEMA = `
-- Flexible Konfiguration pro Guild/Modul/Schlüssel
CREATE TABLE IF NOT EXISTS guild_config (
  guild_id TEXT NOT NULL,
  module   TEXT NOT NULL,
  key      TEXT NOT NULL,
  value    TEXT,
  PRIMARY KEY (guild_id, module, key)
);

-- Mitglieder / XP
CREATE TABLE IF NOT EXISTS members (
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  xp              INTEGER NOT NULL DEFAULT 0,
  level           INTEGER NOT NULL DEFAULT 1,
  messages        INTEGER NOT NULL DEFAULT 0,
  last_message_xp INTEGER NOT NULL DEFAULT 0,
  joined_at       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

-- Mitglieder-Ereignisse (Wachstum)
CREATE TABLE IF NOT EXISTS member_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  type       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Quiz-Auswertung pro Teilnahme
CREATE TABLE IF NOT EXISTS quiz_participation (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  question_id  TEXT NOT NULL,
  correct      INTEGER NOT NULL DEFAULT 0,
  answer_index INTEGER,
  created_at   INTEGER NOT NULL
);

-- Aggregierte Quiz-Statistik pro Nutzer
CREATE TABLE IF NOT EXISTS quiz_stats (
  guild_id       TEXT NOT NULL,
  user_id        TEXT NOT NULL,
  participated   INTEGER NOT NULL DEFAULT 0,
  correct        INTEGER NOT NULL DEFAULT 0,
  streak         INTEGER NOT NULL DEFAULT 0,
  best_streak    INTEGER NOT NULL DEFAULT 0,
  last_played_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

-- Veröffentlichte Quiz-Nachrichten (für Reveal)
CREATE TABLE IF NOT EXISTS quiz_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  channel_id    TEXT NOT NULL,
  message_id    TEXT,
  question_id   TEXT NOT NULL,
  correct_index INTEGER NOT NULL,
  published_at  INTEGER NOT NULL,
  revealed      INTEGER NOT NULL DEFAULT 0
);

-- Duelle
CREATE TABLE IF NOT EXISTS duels (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  challenger_id    TEXT NOT NULL,
  opponent_id      TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'offen',
  score_challenger INTEGER NOT NULL DEFAULT 0,
  score_opponent   INTEGER NOT NULL DEFAULT 0,
  winner_id        TEXT,
  created_at       INTEGER NOT NULL,
  finished_at      INTEGER
);

-- Verwarnungen
CREATE TABLE IF NOT EXISTS warnings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason       TEXT,
  created_at   INTEGER NOT NULL
);

-- Moderations-Log
CREATE TABLE IF NOT EXISTS moderation_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  action       TEXT NOT NULL,
  moderator_id TEXT,
  target_id    TEXT,
  reason       TEXT,
  created_at   INTEGER NOT NULL
);

-- CRM Leads
CREATE TABLE IF NOT EXISTS leads (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  user_id        TEXT NOT NULL,
  added_by       TEXT,
  topic          TEXT,
  categories     TEXT,
  status         TEXT NOT NULL DEFAULT 'neu',
  priority       TEXT NOT NULL DEFAULT 'normal',
  source         TEXT,
  follow_up_at   INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lead_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id    INTEGER NOT NULL,
  author_id  TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lead_audit (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  lead_id    INTEGER,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  detail     TEXT,
  created_at INTEGER NOT NULL
);

-- AI-Interesse Warnungen (nur zur menschlichen Prüfung)
CREATE TABLE IF NOT EXISTS ai_alerts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  category   TEXT,
  reason     TEXT,
  snippet    TEXT,
  status     TEXT NOT NULL DEFAULT 'neu',
  created_at INTEGER NOT NULL
);

-- Vorschläge
CREATE TABLE IF NOT EXISTS suggestions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  content    TEXT NOT NULL,
  message_id TEXT,
  status     TEXT NOT NULL DEFAULT 'offen',
  upvotes    INTEGER NOT NULL DEFAULT 0,
  downvotes  INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS suggestion_votes (
  suggestion_id INTEGER NOT NULL,
  user_id       TEXT NOT NULL,
  value         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (suggestion_id, user_id),
  FOREIGN KEY (suggestion_id) REFERENCES suggestions(id) ON DELETE CASCADE
);

-- Gewinnspiele
CREATE TABLE IF NOT EXISTS giveaways (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  channel_id    TEXT NOT NULL,
  prize         TEXT NOT NULL,
  host_id       TEXT,
  message_id    TEXT,
  winners_count INTEGER NOT NULL DEFAULT 1,
  ends_at       INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'laufend',
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS giveaway_entries (
  giveaway_id INTEGER NOT NULL,
  user_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (giveaway_id, user_id),
  FOREIGN KEY (giveaway_id) REFERENCES giveaways(id) ON DELETE CASCADE
);

-- Umfragen
CREATE TABLE IF NOT EXISTS polls (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  question   TEXT NOT NULL,
  options    TEXT NOT NULL,
  message_id TEXT,
  ends_at    INTEGER,
  status     TEXT NOT NULL DEFAULT 'laufend',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id      INTEGER NOT NULL,
  user_id      TEXT NOT NULL,
  option_index INTEGER NOT NULL,
  PRIMARY KEY (poll_id, user_id),
  FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
);

-- Events / Webinare
CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  channel_id  TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT,
  location    TEXT,
  starts_at   INTEGER NOT NULL,
  capacity    INTEGER NOT NULL DEFAULT 0,
  message_id  TEXT,
  status      TEXT NOT NULL DEFAULT 'geplant',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_signups (
  event_id   INTEGER NOT NULL,
  user_id    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'angemeldet',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id),
  FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
);

-- Challenges
CREATE TABLE IF NOT EXISTS challenges (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  channel_id  TEXT,
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT,
  data        TEXT,
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'geplant',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS challenge_entries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  challenge_id INTEGER NOT NULL,
  user_id      TEXT NOT NULL,
  value        REAL,
  correct      INTEGER,
  created_at   INTEGER NOT NULL,
  FOREIGN KEY (challenge_id) REFERENCES challenges(id) ON DELETE CASCADE
);

-- XP-Verlauf (für Analytics)
CREATE TABLE IF NOT EXISTS xp_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  source     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Analytics-Tageswerte
CREATE TABLE IF NOT EXISTS analytics_daily (
  guild_id TEXT NOT NULL,
  date     TEXT NOT NULL,
  metric   TEXT NOT NULL,
  value    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, date, metric)
);

-- Nutzung der Finanzrechner
CREATE TABLE IF NOT EXISTS tool_usage (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  tool       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Geburtstage
CREATE TABLE IF NOT EXISTS birthdays (
  guild_id TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  day      INTEGER NOT NULL,
  month    INTEGER NOT NULL,
  year     INTEGER,
  PRIMARY KEY (guild_id, user_id)
);

-- Temporäre Sprachkanäle
CREATE TABLE IF NOT EXISTS temp_voice (
  channel_id TEXT PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- System-Log / Statusanzeige
CREATE TABLE IF NOT EXISTS system_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT,
  level      TEXT NOT NULL,
  module     TEXT,
  message    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quiz_part_guild_user ON quiz_participation(guild_id, user_id);
CREATE INDEX IF NOT EXISTS idx_members_xp ON members(guild_id, xp DESC);
CREATE INDEX IF NOT EXISTS idx_leads_guild ON leads(guild_id, status);
CREATE INDEX IF NOT EXISTS idx_xp_log_guild_created ON xp_log(guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_alerts_guild ON ai_alerts(guild_id, status);
`;

module.exports = { initDatabase, getDb };
