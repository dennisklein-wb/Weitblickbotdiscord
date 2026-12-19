'use strict';

const { Pool } = require('pg');
const { env } = require('./env');
const { createLogger } = require('./logger');

const log = createLogger('db');

let instance = null;

/**
 * Wandelt SQLite-Platzhalter (?) in Postgres-Platzhalter ($1, $2, ...) um.
 * Ermöglicht, bestehende Abfragen unverändert weiterzuverwenden.
 */
function toPgPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

/** Normalisiert Argumente: erlaubt sowohl (a, b) als auch ([a, b]). */
function normalizeParams(args) {
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return args;
}

/** Kompatibilitätsschicht: bildet die prepare().get/all/run-Oberfläche asynchron ab. */
class Statement {
  constructor(database, sql) {
    this.database = database;
    this.text = toPgPlaceholders(sql);
  }

  async get(...args) {
    const res = await this.database.pool.query(this.text, normalizeParams(args));
    return res.rows[0];
  }

  async all(...args) {
    const res = await this.database.pool.query(this.text, normalizeParams(args));
    return res.rows;
  }

  async run(...args) {
    const res = await this.database.pool.query(this.text, normalizeParams(args));
    return {
      lastInsertRowid: res.rows[0] && res.rows[0].id !== undefined ? Number(res.rows[0].id) : null,
      changes: res.rowCount,
      rows: res.rows,
    };
  }
}

class Database {
  constructor(pool) {
    this.pool = pool;
  }

  prepare(sql) {
    return new Statement(this, sql);
  }

  query(text, params = []) {
    return this.pool.query(toPgPlaceholders(text), params);
  }

  exec(sql) {
    return this.pool.query(sql);
  }

  close() {
    return this.pool.end();
  }
}

function buildPoolConfig() {
  const pg = env.postgres;
  const base = {
    max: pg.max,
    min: pg.min,
    idleTimeoutMillis: pg.idleTimeoutMillis,
    connectionTimeoutMillis: pg.connectionTimeoutMillis,
  };
  if (pg.ssl) base.ssl = { rejectUnauthorized: false };
  if (pg.url) return { ...base, connectionString: pg.url };
  return {
    ...base,
    host: pg.host,
    port: pg.port,
    user: pg.user,
    password: pg.password,
    database: pg.database,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Baut die Verbindung mit Wiederholungsversuchen (konfigurierbar) auf. */
async function connectWithRetry(pool) {
  const pg = env.postgres;
  let attempt = 0;
  let delay = pg.backoffBase;
  for (;;) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      attempt += 1;
      if (attempt > pg.retries) throw err;
      log.warn(`DB-Verbindung fehlgeschlagen (Versuch ${attempt}/${pg.retries}): ${err.message}`);
      await sleep(delay);
      delay = Math.max(delay, 1) * Math.max(pg.backoffMultiplier, 1);
    }
  }
}

/** Stellt die Datenbankverbindung her, prüft das Schema und liefert die DB-Instanz. */
async function initDatabase() {
  if (instance) return instance;

  const pool = new Pool(buildPoolConfig());
  pool.on('error', (err) => log.error(`Unerwarteter DB-Fehler im Pool: ${err.message}`));

  await connectWithRetry(pool);
  await pool.query(SCHEMA);

  instance = new Database(pool);
  log.info('PostgreSQL verbunden und Schema geprüft.');
  return instance;
}

function getDb() {
  if (!instance) throw new Error('Datenbank wurde nicht initialisiert. initDatabase() zuerst aufrufen.');
  return instance;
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
  id         SERIAL PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  type       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Quiz-Auswertung pro Teilnahme
CREATE TABLE IF NOT EXISTS quiz_participation (
  id           SERIAL PRIMARY KEY,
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
  id            SERIAL PRIMARY KEY,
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
  id               SERIAL PRIMARY KEY,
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
  id           SERIAL PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason       TEXT,
  created_at   INTEGER NOT NULL
);

-- Moderations-Log
CREATE TABLE IF NOT EXISTS moderation_log (
  id           SERIAL PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  action       TEXT NOT NULL,
  moderator_id TEXT,
  target_id    TEXT,
  reason       TEXT,
  created_at   INTEGER NOT NULL
);

-- CRM Leads
CREATE TABLE IF NOT EXISTS leads (
  id             SERIAL PRIMARY KEY,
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
  id         SERIAL PRIMARY KEY,
  lead_id    INTEGER NOT NULL,
  author_id  TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lead_audit (
  id         SERIAL PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  lead_id    INTEGER,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  detail     TEXT,
  created_at INTEGER NOT NULL
);

-- AI-Interesse Warnungen (nur zur menschlichen Prüfung)
CREATE TABLE IF NOT EXISTS ai_alerts (
  id         SERIAL PRIMARY KEY,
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
  id         SERIAL PRIMARY KEY,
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
  id            SERIAL PRIMARY KEY,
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
  id         SERIAL PRIMARY KEY,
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
  id          SERIAL PRIMARY KEY,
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
  id          SERIAL PRIMARY KEY,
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
  id           SERIAL PRIMARY KEY,
  challenge_id INTEGER NOT NULL,
  user_id      TEXT NOT NULL,
  value        DOUBLE PRECISION,
  correct      INTEGER,
  created_at   INTEGER NOT NULL,
  FOREIGN KEY (challenge_id) REFERENCES challenges(id) ON DELETE CASCADE
);

-- XP-Verlauf (für Analytics)
CREATE TABLE IF NOT EXISTS xp_log (
  id         SERIAL PRIMARY KEY,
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
  id         SERIAL PRIMARY KEY,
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
  id         SERIAL PRIMARY KEY,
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
