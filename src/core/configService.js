'use strict';

const { getDb } = require('./database');
const { defaults } = require('../config/weitblick');

/**
 * ConfigService liest/schreibt die pro-Guild Konfiguration aus der Tabelle guild_config.
 * Werte werden als JSON gespeichert, sodass auch Arrays/Objekte möglich sind.
 *
 * Lese-Zugriffe (get/getModule/isEnabled) laufen synchron aus einem In-Memory-Cache.
 * Der Cache wird beim Start (Ready-Event) über loadGuild() aus der DB befüllt.
 * Schreib-Zugriffe (set/setMany) sind asynchron und halten den Cache aktuell.
 */
class ConfigService {
  constructor() {
    this.cache = new Map(); // key: guildId:module -> { key: value }
  }

  _cacheKey(guildId, module) {
    return `${guildId}:${module}`;
  }

  /** Liefert die Modul-Konfiguration aus dem Cache (bzw. Standardwerte, falls nicht geladen). */
  _loadModule(guildId, module) {
    const key = this._cacheKey(guildId, module);
    if (!this.cache.has(key)) {
      this.cache.set(key, { ...(defaults[module] || {}) });
    }
    return this.cache.get(key);
  }

  /** Lädt die persistierte Konfiguration einer Guild aus der Datenbank in den Cache. */
  async loadGuild(guildId) {
    const rows = await getDb()
      .prepare('SELECT module, key, value FROM guild_config WHERE guild_id = ?')
      .all(guildId);

    const byModule = new Map();
    for (const row of rows) {
      if (!byModule.has(row.module)) byModule.set(row.module, {});
      let parsed;
      try {
        parsed = JSON.parse(row.value);
      } catch {
        parsed = row.value;
      }
      byModule.get(row.module)[row.key] = parsed;
    }

    for (const module of Object.keys(defaults)) {
      this.cache.set(this._cacheKey(guildId, module), {
        ...(defaults[module] || {}),
        ...(byModule.get(module) || {}),
      });
    }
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
  async set(guildId, module, key, value) {
    const serialized = JSON.stringify(value);
    await getDb()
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
  async setMany(guildId, module, entries) {
    for (const [key, value] of Object.entries(entries)) {
      await this.set(guildId, module, key, value);
    }
  }

  /** Ist ein Modul aktiv? (Standard: aktiv, sofern nicht explizit deaktiviert) */
  isEnabled(guildId, module) {
    if (!defaults[module]) return true;
    return this.get(guildId, module, 'enabled', true) !== false;
  }

  /** Lädt (bzw. initialisiert) die Konfiguration einer Guild. */
  async ensureGuildDefaults(guildId) {
    await this.loadGuild(guildId);
  }

  clearCache() {
    this.cache.clear();
  }
}

module.exports = new ConfigService();
