// wbConfig.js — Kompatibilitäts-Fassade für die Weitblick-Modulkonfiguration.
// Bildet die frühere client.config.*-API (get/set/setMany/isEnabled/getModule)
// auf die modulare Konfiguration aus weitblickService.js ab.

import { getConfig, updateConfig } from './weitblickService.js';

/** Liest einen einzelnen Konfigurationswert eines Moduls. */
export async function get(guildId, module, key, fallback = null) {
  const cfg = await getConfig(guildId);
  const section = cfg?.[module];
  if (!section || typeof section !== 'object') return fallback;
  const value = section[key];
  return value === undefined ? fallback : value;
}

/** Liefert die komplette (gemergte) Konfiguration eines Moduls. */
export async function getModule(guildId, module) {
  const cfg = await getConfig(guildId);
  return { ...(cfg?.[module] || {}) };
}

/** Prüft, ob ein Modul aktiviert ist (Standard: true). */
export async function isEnabled(guildId, module) {
  return (await get(guildId, module, 'enabled', true)) !== false;
}

/** Setzt einen einzelnen Konfigurationswert eines Moduls. */
export async function set(guildId, module, key, value) {
  const cfg = await getConfig(guildId);
  const section = { ...(cfg?.[module] || {}), [key]: value };
  await updateConfig(guildId, { [module]: section });
  return value;
}

/** Setzt mehrere Konfigurationswerte eines Moduls auf einmal. */
export async function setMany(guildId, module, updates = {}) {
  const cfg = await getConfig(guildId);
  const section = { ...(cfg?.[module] || {}), ...updates };
  await updateConfig(guildId, { [module]: section });
  return section;
}
