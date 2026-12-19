'use strict';

require('dotenv').config();

function parseList(value) {
  if (!value) return [];
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

const env = {
  token: process.env.DISCORD_TOKEN || '',
  clientId: process.env.CLIENT_ID || '',
  guildId: process.env.GUILD_ID || '',
  ownerIds: parseList(process.env.OWNER_IDS),
  databasePath: process.env.DATABASE_PATH || 'data/weitblick.db',
  timezone: process.env.TIMEZONE || 'Europe/Berlin',
  logLevel: (process.env.LOG_LEVEL || 'info').toLowerCase(),
};

function validateEnv() {
  const missing = [];
  if (!env.token) missing.push('DISCORD_TOKEN');
  if (!env.clientId) missing.push('CLIENT_ID');
  return missing;
}

module.exports = { env, validateEnv };
