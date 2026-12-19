'use strict';

const { getDb } = require('./database');
const { defaults } = require('../config/weitblick');

/**
 * ConfigService liest/schreibt die pro-Guild Konfiguration aus der Tabelle guild_config.
 * Werte werden als JSON gespeichert, sodass auch Arrays/Objekte möglich sind.
 * Ein In-Memory-Cache verhindert unnötige DB-Zugriffe.
 */
class ConfigService {
  constructor() {
    this.cache = new Map(); // key: guildId:module -> { key: value }
  }

  _cacheKey(guildId, module) {
    return `${guildId}:${module}`;
  }

  _loadModule(guildId, module) {
    const key = this._cacheKey(guildId, module);
    if (this.cache.has(key)) return this.cache.get(key);

    const base = { ...(defaults[module] || {}) };
    const rows = getDb()
      .prepare('SELECT key, value FROM guild_config WHERE guild_id = ? AND module = ?')
      .all(guildId, module);
    for (const row of rows) {
      try {
        base[row.key] = JSON.parse(row.value);
      } catch {
        base[row.key] = row.value;
      }
    }
    this.cache.set(key, base);
    return base;
  }

  /** Liefert einen einzelnen Konfigurationswert (mit Fallback auf Standard). */
  get(guildId, module, key, fallback = null) {
    const mod = this._loadModule(guildId, module);
    if (mod[key] === undefined || mod[key] === null) {
      if (fallback !== null) return fallback;
      return defaults[module] ? defaults[module][key] ?? null : null;
    }
    return mod[key];
  }

  /** Liefert die komplette Konfiguration eines Moduls. */
  getModule(guildId, module) {
    return { ...this._loadModule(guildId, module) };
  }

  /** Setzt einen Wert und persistiert ihn. */
  set(guildId, module, key, value) {
    const serialized = JSON.stringify(value);
    getDb()
      .prepare(
        `INSERT INTO guild_config (guild_id, module, key, value) VALUES (?, ?, ?, ?)
         ON CONFLICT(guild_id, module, key) DO UPDATE SET value = excluded.value`
      )
      .run(guildId, module, key, serialized);
    const mod = this._loadModule(guildId, module);
    mod[key] = value;
    return value;
  }

  /** Setzt mehrere Werte eines Moduls auf einmal. */
  setMany(guildId, module, entries) {
    for (const [key, value] of Object.entries(entries)) {
      this.set(guildId, module, key, value);
    }
  }

  /** Ist ein Modul aktiv? (Standard: aktiv, sofern nicht explizit deaktiviert) */
  isEnabled(guildId, module) {
    if (!defaults[module]) return true;
    return this.get(guildId, module, 'enabled', true) !== false;
  }

  /** Schreibt die Standardwerte aller Module für eine Guild (nur fehlende). */
  ensureGuildDefaults(guildId) {
    for (const [module] of Object.entries(defaults)) {
      this._loadModule(guildId, module);
    }
  }

  clearCache() {
    this.cache.clear();
  }
}

module.exports = new ConfigService();
