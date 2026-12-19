'use strict';

require('dotenv').config();

function parseList(value) {
  if (!value) return [];
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function parseBool(value) {
  return /^(1|true|yes|require|required)$/i.test(String(value || '').trim());
}

function parseNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const env = {
  token: process.env.DISCORD_TOKEN || '',
  clientId: process.env.CLIENT_ID || '',
  guildId: process.env.GUILD_ID || '',
  ownerIds: parseList(process.env.OWNER_IDS),
  timezone: process.env.TIMEZONE || 'Europe/Berlin',
  logLevel: (process.env.LOG_LEVEL || 'info').toLowerCase(),
  postgres: {
    url: process.env.DATABASE_URL || process.env.POSTGRES_URL || '',
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseNumber(process.env.POSTGRES_PORT, 5432),
    user: process.env.POSTGRES_USER || 'postgres',
    password: process.env.POSTGRES_PASSWORD || '',
    database: process.env.POSTGRES_DB || '',
    ssl: parseBool(process.env.POSTGRES_SSL),
    max: parseNumber(process.env.POSTGRES_MAX_CONNECTIONS, 20),
    min: parseNumber(process.env.POSTGRES_MIN_CONNECTIONS, 2),
    idleTimeoutMillis: parseNumber(process.env.POSTGRES_IDLE_TIMEOUT, 30000),
    connectionTimeoutMillis: parseNumber(process.env.POSTGRES_CONNECTION_TIMEOUT, 10000),
    retries: parseNumber(process.env.POSTGRES_RETRIES, 3),
    backoffBase: parseNumber(process.env.POSTGRES_BACKOFF_BASE, 100),
    backoffMultiplier: parseNumber(process.env.POSTGRES_BACKOFF_MULTIPLIER, 2),
  },
};

function validateEnv() {
  const missing = [];
  if (!env.token) missing.push('DISCORD_TOKEN');
  if (!env.clientId) missing.push('CLIENT_ID');
  if (!env.postgres.url && !env.postgres.database) missing.push('DATABASE_URL/POSTGRES_URL oder POSTGRES_DB');
  return missing;
}

module.exports = { env, validateEnv };
