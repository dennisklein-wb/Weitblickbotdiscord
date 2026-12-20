// wbAnalytics.js — Aggregierte Tageszähler pro Metrik für die Weitblick-Module.
// Nutzt den TitanBot-Key-Value-Speicher (client.db). Es werden nur aggregierte,
// nicht personenbezogene Werte gespeichert.

import { getFromDb } from '../utils/database.js';
import { dateKey } from '../utils/wbHelpers.js';

const analyticsKey = (guildId, day, metric) => `guild:${guildId}:weitblick:analytics:${day}:${metric}`;

/** Erhöht einen Tageszähler. */
export async function increment(client, guildId, metric, amount = 1) {
  await client.db.increment(analyticsKey(guildId, dateKey(), metric), amount);
}

/** Liest einen Tageswert. */
export async function getValue(client, guildId, metric, day = dateKey()) {
  const value = await getFromDb(analyticsKey(guildId, day, metric), 0);
  return Number(value) || 0;
}

/** Summiert eine Metrik über die letzten n Tage (inkl. heute). */
export async function sumLastDays(client, guildId, metric, days = 7) {
  let total = 0;
  for (let i = 0; i < days; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    total += await getValue(client, guildId, metric, dateKey(d));
  }
  return total;
}
