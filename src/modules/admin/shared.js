'use strict';

/**
 * Gemeinsame Hilfsfunktionen des Admin-Moduls.
 * Arbeitet dynamisch mit den Standardwerten und der Modulübersicht aus
 * config/weitblick.js, damit neue Module automatisch verfügbar sind.
 */

const { modules, defaults } = require('../../config/weitblick');

/** Module, die nicht über das Admin-System verwaltet werden sollen. */
const NON_CONFIGURABLE = new Set(['admin']);

/** Liefert alle konfigurierbaren Modulnamen (dynamisch, ohne Admin selbst). */
function listModules() {
  const keys = new Set([...Object.keys(modules), ...Object.keys(defaults)]);
  return [...keys].filter((key) => !NON_CONFIGURABLE.has(key));
}

/** Anzeigename eines Moduls (fällt auf den Schlüssel zurück). */
function moduleLabel(key) {
  return modules[key]?.label || key;
}

/** Prüft, ob ein Modul in den Standardwerten existiert und konfigurierbar ist. */
function isConfigurable(module) {
  return (
    typeof module === 'string' &&
    Object.prototype.hasOwnProperty.call(defaults, module) &&
    !NON_CONFIGURABLE.has(module)
  );
}

/** Alle Konfigurationsschlüssel eines Moduls. */
function keysOf(module) {
  return Object.keys(defaults[module] || {});
}

/**
 * Schlüssel, die auf einen Kanal/eine Kategorie hindeuten:
 * Standardwert ist null und der Name endet auf "Channel"/"channel"/"Category"/"category".
 * Kanal-ähnliche Schlüssel stehen zuerst, danach alle übrigen Nullwerte.
 */
function channelKeys(module) {
  const def = defaults[module] || {};
  const channelLike = [];
  const nullish = [];
  for (const [key, value] of Object.entries(def)) {
    if (value !== null) continue;
    nullish.push(key);
    if (/(channel|category)/i.test(key)) channelLike.push(key);
  }
  const seen = new Set();
  return [...channelLike, ...nullish].filter((k) => (seen.has(k) ? false : seen.add(k)));
}

/** Rollen-Schlüssel eines Moduls (Name enthält "role"/"roles"). */
function roleKeys(module) {
  return keysOf(module).filter((key) => /roles?/i.test(key));
}

/** Wandelt eine Text-Eingabe in einen typisierten Wert (JSON, sonst String). */
function parseValue(raw) {
  const text = String(raw).trim();
  if (text === '') return '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Formatiert einen Konfigurationswert lesbar für Embeds. */
function formatValue(value) {
  if (value === null || value === undefined) return '`null`';
  if (typeof value === 'string') return `\`${value}\``;
  if (Array.isArray(value)) return value.length ? `\`${JSON.stringify(value)}\`` : '`[]` (leer)';
  if (typeof value === 'object') return `\`${JSON.stringify(value)}\``;
  return `\`${String(value)}\``;
}

/** Formatiert eine Millisekunden-Dauer kompakt auf Deutsch. */
function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const parts = [];
  if (days) parts.push(`${days} T`);
  if (hours) parts.push(`${hours} Std`);
  if (minutes) parts.push(`${minutes} Min`);
  if (!days && !hours) parts.push(`${seconds} Sek`);
  return parts.join(' ') || '0 Sek';
}

module.exports = {
  NON_CONFIGURABLE,
  listModules,
  moduleLabel,
  isConfigurable,
  keysOf,
  channelKeys,
  roleKeys,
  parseValue,
  formatValue,
  formatDuration,
};
