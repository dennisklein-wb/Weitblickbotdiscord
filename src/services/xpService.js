'use strict';

const { levels } = require('../config/weitblick');

/**
 * XP- und Level-Dienst – wird von Quiz, Duellen und Challenges genutzt.
 * Regeln: XP werden gespeichert und in xp_log protokolliert (für Analytics).
 */

/** Ermittelt Level-Info zu einem XP-Wert. */
function levelFromXp(xp) {
  const value = Math.max(0, Number(xp) || 0);
  let current = levels[0];
  for (const lv of levels) {
    if (value >= lv.xp) current = lv;
    else break;
  }
  const next = levels.find((l) => l.xp > value) || null;
  return {
    level: current.level,
    name: current.name,
    xp: value,
    xpAtLevel: current.xp,
    xpToNext: next ? next.xp - value : 0,
    nextLevelXp: next ? next.xp : null,
    progress: next ? value - current.xp : 0,
    progressTotal: next ? next.xp - current.xp : 0,
  };
}

/** Liefert (und erstellt bei Bedarf) den Mitgliedsdatensatz. */
async function getMember(db, guildId, userId) {
  let row = await db.prepare('SELECT * FROM members WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  if (!row) {
    await db
      .prepare(
        'INSERT INTO members (guild_id, user_id, xp, level, messages, joined_at) VALUES (?,?,0,1,0,?) ON CONFLICT (guild_id, user_id) DO NOTHING'
      )
      .run(guildId, userId, Date.now());
    row = await db.prepare('SELECT * FROM members WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  }
  return row;
}

/**
 * Vergibt XP und aktualisiert das Level.
 * @returns {{ leveledUp:boolean, oldLevel:number, newLevel:number, totalXp:number, levelName:string }}
 */
async function addXp(client, guildId, userId, amount, source = 'generic') {
  const xpAmount = Math.round(Number(amount) || 0);
  if (xpAmount === 0) {
    const row = await getMember(client.db, guildId, userId);
    const info = levelFromXp(row.xp);
    return { leveledUp: false, oldLevel: row.level, newLevel: row.level, totalXp: row.xp, levelName: info.name };
  }

  const row = await getMember(client.db, guildId, userId);
  const oldLevel = row.level;
  const newXp = Math.max(0, row.xp + xpAmount);
  const info = levelFromXp(newXp);

  await client.db
    .prepare('UPDATE members SET xp = ?, level = ? WHERE guild_id = ? AND user_id = ?')
    .run(newXp, info.level, guildId, userId);

  await client.db
    .prepare('INSERT INTO xp_log (guild_id, user_id, amount, source, created_at) VALUES (?,?,?,?,?)')
    .run(guildId, userId, xpAmount, source, Date.now());

  return { leveledUp: info.level > oldLevel, oldLevel, newLevel: info.level, totalXp: newXp, levelName: info.name };
}

module.exports = { levelFromXp, getMember, addXp, LEVELS: levels };
