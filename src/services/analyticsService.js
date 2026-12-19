'use strict';

const { dateKey } = require('../utils/helpers');

/**
 * Analytik-Dienst: aggregierte Tageszähler pro Metrik.
 * Es werden bewusst nur aggregierte, nicht personenbezogene Werte gespeichert.
 */

/** Erhöht einen Tageszähler. */
async function increment(db, guildId, metric, amount = 1) {
  const day = dateKey();
  await db
    .prepare(
      `INSERT INTO analytics_daily (guild_id, date, metric, value) VALUES (?,?,?,?)
       ON CONFLICT(guild_id, date, metric) DO UPDATE SET value = analytics_daily.value + excluded.value`
    )
    .run(guildId, day, metric, amount);
}

/** Liest einen Tageswert. */
async function getValue(db, guildId, metric, day = dateKey()) {
  const row = await db
    .prepare('SELECT value FROM analytics_daily WHERE guild_id = ? AND date = ? AND metric = ?')
    .get(guildId, day, metric);
  return row ? row.value : 0;
}

/** Summiert eine Metrik über die letzten n Tage (inkl. heute). */
async function sumLastDays(db, guildId, metric, days = 7) {
  const rows = await db
    .prepare('SELECT value FROM analytics_daily WHERE guild_id = ? AND metric = ? ORDER BY date DESC LIMIT ?')
    .all(guildId, metric, days);
  return rows.reduce((acc, r) => acc + r.value, 0);
}

module.exports = { increment, getValue, sumLastDays };
