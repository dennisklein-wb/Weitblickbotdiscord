// admin.js — Gruppe "admin": zentrales Admin-System.
// Bündelt Modulverwaltung, Kanal-/Rollen-Zuweisung, Quiz-/XP-/AI-/CRM-/Report-
// Konfiguration, Systemstatus, Logs und das interaktive Admin-Panel.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig), autocomplete }

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelType,
} from 'discord.js';
import { readdir, readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info, warn } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isOwner, hasAdminPermission } from '../../../utils/wbPermission.js';
import { WB_MODULES, WB_MODULE_DEFAULTS, WB_THEME } from '../../../config/weitblick.js';
import { get as getConfig, set as setConfig, setMany, getModule, isEnabled } from '../../../services/wbConfig.js';
import { chunk, splitMessage, truncate, discordTimestamp, parseTime } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'admin';
const MODULE = 'admin';

const LEVEL_ICON = { debug: '🔍', info: 'ℹ️', warn: '⚠️', error: '⛔' };
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MAX_BUTTONS = 20;

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOGS_DIR = join(__dirname, '../../../../logs');

/* ------------------------------ Hilfsfunktionen --------------------------- */

/** Modul, die nicht über das Admin-System verwaltet werden sollen. */
const NON_CONFIGURABLE = new Set(['admin']);

/** Alle konfigurierbaren Modulnamen (union aus Übersicht und Standardwerten). */
function listModules() {
  const keys = new Set([...Object.keys(WB_MODULES), ...Object.keys(WB_MODULE_DEFAULTS)]);
  return [...keys].filter((key) => !NON_CONFIGURABLE.has(key));
}

/** Anzeigename eines Moduls (fällt auf den Schlüssel zurück). */
function moduleLabel(key) {
  return WB_MODULES[key]?.label || key;
}

/** Prüft, ob ein Modul Standardwerte besitzt und konfigurierbar ist. */
function isConfigurable(module) {
  return (
    typeof module === 'string' &&
    Object.prototype.hasOwnProperty.call(WB_MODULE_DEFAULTS, module) &&
    !NON_CONFIGURABLE.has(module)
  );
}

/** Alle Konfigurationsschlüssel eines Moduls. */
function keysOf(module) {
  return Object.keys(WB_MODULE_DEFAULTS[module] || {});
}

/** Kanal-/Kategorie-Schlüssel (Standardwert null). */
function channelKeys(module) {
  const def = WB_MODULE_DEFAULTS[module] || {};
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

/** Rollen-Schlüssel eines Moduls. */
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

/** Übersetzt Änderungen in eine lesbare Auflistung. */
function describeUpdates(updates) {
  return Object.entries(updates)
    .map(([key, value]) => `• \`${key}\`: ${formatValue(value)}`)
    .join('\n');
}

/** Ephemere Bearbeitung der (bereits verzögerten) Antwort. */
function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

/* ------------------------------- Log-Zugriff ------------------------------ */

/** Parst den Winston-Zeitstempel "YYYY-MM-DD HH:mm:ss" zu einem Date. */
function parseLogTime(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(str));
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

/** Liest die letzten Log-Einträge aus der aktuellsten Winston-Logdatei. */
async function readRecentLogs(level = null, count = 20) {
  try {
    const files = await readdir(LOGS_DIR);
    const candidates = files.filter((f) => /^combined-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort();
    if (!candidates.length) return [];
    const raw = await readFile(join(LOGS_DIR, candidates[candidates.length - 1]), 'utf8');
    const entries = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (level && obj.level !== level) continue;
        entries.push({
          level: obj.level || 'info',
          module: obj.command || obj.service || 'system',
          message: obj.message || '',
          created_at: parseLogTime(obj.timestamp),
        });
      } catch {
        /* ungültige Zeile überspringen */
      }
    }
    return entries.slice(-count).reverse();
  } catch {
    return [];
  }
}

/* ------------------------------- Panel-Builder ---------------------------- */

/** Baut das interaktive Admin-Panel (Embed + Select + Buttons). */
async function buildPanel(client, guildId) {
  const mods = listModules();
  const status = {};
  for (const key of mods) status[key] = await isEnabled(guildId, key);
  const active = mods.filter((key) => status[key]).length;

  const lines = mods.map((key) => `${status[key] ? '✅' : '⛔'} **${moduleLabel(key)}** \`${key}\``);

  const fields = [
    { name: 'Status', value: `${active}/${mods.length} Module aktiv`, inline: true },
    { name: 'Registrierte Befehle', value: String(client.commands?.size ?? 0), inline: true },
    { name: 'Uptime', value: formatDuration(client.uptime || 0), inline: true },
  ];
  const groups = chunk(lines, 8);
  groups.forEach((groupLines, index) => {
    fields.push({
      name: groups.length > 1 ? `Module (${index + 1}/${groups.length})` : 'Module',
      value: groupLines.join('\n'),
    });
  });

  let description = 'Module verwalten und den Systemstatus prüfen. Wähle ein Modul für Details oder schalte es per Knopfdruck um.';
  if (mods.length > MAX_BUTTONS) {
    description += `\n\nℹ️ Es werden nur die ersten ${MAX_BUTTONS} Module als Buttons angezeigt. Nutze \`/weitblick admin modul\` für weitere.`;
  }

  const panelEmbed = embed({ title: '🛡️ Zentrales Admin-Panel', description, fields, timestamp: true });

  const components = [];

  const select = new StringSelectMenuBuilder()
    .setCustomId('admin_panel_select')
    .setPlaceholder('🔍 Modul auswählen… (Details anzeigen)')
    .addOptions(
      mods.slice(0, 25).map((key) => ({
        label: moduleLabel(key).slice(0, 100),
        value: key,
        description: `Status: ${status[key] ? 'aktiv' : 'inaktiv'}`.slice(0, 100),
      }))
    );
  components.push(new ActionRowBuilder().addComponents(select));

  const shown = mods.slice(0, MAX_BUTTONS);
  for (let i = 0; i < shown.length; i += 5) {
    const row = new ActionRowBuilder();
    for (const key of shown.slice(i, i + 5)) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`admin_toggle:${key}`)
          .setLabel(`${status[key] ? '✅' : '⛔'} ${moduleLabel(key)}`.slice(0, 80))
          .setStyle(status[key] ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
    }
    components.push(row);
  }

  components.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('admin_refresh').setLabel('🔄 Aktualisieren').setStyle(ButtonStyle.Primary)
    )
  );

  return { embeds: [panelEmbed], components };
}

/** Baut ein Detail-Embed mit allen Werten eines Moduls. */
async function buildModuleDetail(client, guildId, module) {
  const config = await getModule(guildId, module);
  const on = await isEnabled(guildId, module);
  const fields = keysOf(module).map((key) => ({ name: key, value: formatValue(config[key]), inline: true }));
  return embed({
    title: `📦 ${moduleLabel(module)}`,
    description: `${WB_MODULES[module]?.description || 'Keine Beschreibung.'}\nStatus: ${on ? '✅ aktiv' : '⛔ inaktiv'}`,
    fields: fields.slice(0, 25),
    timestamp: true,
  });
}

/* ------------------------------ Subcommand-Logik -------------------------- */

async function cmdStatus(client, interaction, guildId) {
  const mods = listModules();
  const lines = [];
  for (const key of mods) {
    const on = await isEnabled(guildId, key);
    lines.push(`${on ? '✅' : '⛔'} **${moduleLabel(key)}** \`${key}\``);
  }

  const errorRows = await readRecentLogs('error', 5);
  const errorText = errorRows.length
    ? errorRows
        .map((row) => `• ${discordTimestamp(row.created_at, 'R')} **${row.module}**: ${truncate(row.message, 80)}`)
        .join('\n')
    : 'Keine Fehler protokolliert. ✅';

  const fields = [];
  const groups = chunk(lines, 8);
  groups.forEach((groupLines, index) => {
    fields.push({
      name: groups.length > 1 ? `Module (${index + 1}/${groups.length})` : 'Module',
      value: groupLines.join('\n'),
    });
  });
  fields.push({ name: 'Registrierte Befehle', value: String(client.commands?.size ?? 0), inline: true });
  fields.push({ name: 'Weitblick-Module', value: String(Object.keys(WB_MODULES).length), inline: true });
  fields.push({ name: 'Uptime', value: formatDuration(client.uptime || 0), inline: true });
  fields.push({ name: 'Letzte Fehler (max. 5)', value: truncate(errorText, 1024) });

  return reply(interaction, embed({ title: '📊 Systemstatus', fields, timestamp: true }));
}

async function cmdModul(interaction, guildId) {
  const name = String(interaction.options.getString('name', true)).toLowerCase().trim();
  const aktiv = interaction.options.getBoolean('aktiv', true);
  if (!isConfigurable(name)) {
    return reply(interaction, error(`Unbekanntes Modul \`${name}\`. Verfügbar: ${listModules().map((k) => `\`${k}\``).join(', ')}`));
  }
  await setConfig(guildId, name, 'enabled', aktiv);
  logger.info(`[Weitblick][admin] Modul "${name}" ${aktiv ? 'aktiviert' : 'deaktiviert'}.`);
  return reply(interaction, success(`Modul **${moduleLabel(name)}** (\`${name}\`) ist jetzt ${aktiv ? '✅ aktiv' : '⛔ inaktiv'}.`));
}

async function cmdConfig(interaction, guildId) {
  const module = String(interaction.options.getString('modul', true)).toLowerCase().trim();
  const key = interaction.options.getString('schluessel');
  const rawValue = interaction.options.getString('wert');
  if (!isConfigurable(module)) {
    return reply(interaction, error(`Unbekanntes Modul \`${module}\`.`));
  }
  const keys = keysOf(module);

  if (key === null || key === undefined) {
    const config = await getModule(guildId, module);
    const fields = keys.map((k) => ({ name: k, value: truncate(formatValue(config[k]), 1024), inline: true }));
    return reply(
      interaction,
      embed({
        title: `⚙️ Konfiguration • ${moduleLabel(module)}`,
        description: WB_MODULES[module]?.description || null,
        fields: fields.slice(0, 25),
        timestamp: true,
      })
    );
  }

  if (rawValue === null || rawValue === undefined) {
    const value = await getConfig(guildId, module, key);
    const known = keys.includes(key);
    return reply(
      interaction,
      embed({
        title: `⚙️ ${moduleLabel(module)} → ${key}`,
        description: `Aktueller Wert: ${formatValue(value)}${known ? '' : '\n\nℹ️ Dieser Schlüssel ist nicht in den Standardwerten definiert.'}`,
        color: WB_THEME.info,
      })
    );
  }

  const value = parseValue(rawValue);
  const known = keys.includes(key);
  await setConfig(guildId, module, key, value);
  logger.info(`[Weitblick][admin] Config ${module}.${key} gesetzt.`);
  return reply(
    interaction,
    success(
      `\`${module}.${key}\` wurde auf ${formatValue(value)} gesetzt.${
        known ? '' : '\n\nℹ️ Hinweis: Der Schlüssel existiert nicht in den Standardwerten und wird als freier Wert gespeichert.'
      }`
    )
  );
}

async function cmdKanal(interaction, guildId) {
  const module = String(interaction.options.getString('modul', true)).toLowerCase().trim();
  const key = String(interaction.options.getString('schluessel', true)).trim();
  const channel = interaction.options.getChannel('kanal', true);
  if (!isConfigurable(module)) {
    return reply(interaction, error(`Unbekanntes Modul \`${module}\`.`));
  }
  await setConfig(guildId, module, key, channel.id);
  logger.info(`[Weitblick][admin] Kanal ${module}.${key} gesetzt.`);
  return reply(interaction, success(`\`${module}.${key}\` zeigt jetzt auf ${channel} (\`${channel.id}\`).`));
}

async function cmdRolle(interaction, guildId) {
  const module = String(interaction.options.getString('modul', true)).toLowerCase().trim();
  const key = String(interaction.options.getString('schluessel', true)).trim();
  const role = interaction.options.getRole('rolle', true);
  if (!isConfigurable(module)) {
    return reply(interaction, error(`Unbekanntes Modul \`${module}\`.`));
  }

  const current = await getConfig(guildId, module, key, null);
  if (Array.isArray(current)) {
    if (current.includes(role.id)) {
      return reply(interaction, info(`${role} ist in \`${module}.${key}\` bereits eingetragen.`));
    }
    const next = [...current, role.id];
    await setConfig(guildId, module, key, next);
    logger.info(`[Weitblick][admin] Rolle zu ${module}.${key} hinzugefügt.`);
    return reply(interaction, success(`${role} wurde zu \`${module}.${key}\` hinzugefügt.\nAktuell: ${formatValue(next)}`));
  }

  await setConfig(guildId, module, key, role.id);
  logger.info(`[Weitblick][admin] Rolle ${module}.${key} gesetzt.`);
  return reply(interaction, success(`\`${module}.${key}\` ist jetzt ${role} (\`${role.id}\`).`));
}

async function cmdQuiz(interaction, guildId) {
  const updates = {};
  const zeiten = interaction.options.getString('zeiten');
  if (zeiten !== null && zeiten !== undefined) {
    const parts = zeiten.split(',').map((t) => t.trim()).filter(Boolean);
    if (!parts.length) return reply(interaction, error('Bitte mindestens eine gültige Uhrzeit angeben (HH:MM).'));
    for (const part of parts) {
      if (parseTime(part) === null) return reply(interaction, error(`Ungültige Uhrzeit: \`${part}\`. Erwartet wird HH:MM.`));
    }
    updates.times = parts;
  }
  const teilnahme = interaction.options.getInteger('teilnahme_xp');
  if (teilnahme !== null) updates.xpPerParticipation = teilnahme;
  const korrekt = interaction.options.getInteger('korrekt_xp');
  if (korrekt !== null) updates.xpPerCorrect = korrekt;
  const streak = interaction.options.getInteger('streak_xp');
  if (streak !== null) updates.streakBonusXp = streak;
  const reveal = interaction.options.getInteger('reveal_sekunden');
  if (reveal !== null) updates.revealDelaySeconds = reveal;

  if (!Object.keys(updates).length) return reply(interaction, warn('Keine Änderungen angegeben.'));
  await setMany(guildId, 'quiz', updates);
  logger.info('[Weitblick][admin] Quiz-Konfiguration aktualisiert.');
  return reply(interaction, success(`Quiz-Konfiguration aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdLevel(interaction, guildId) {
  const updates = {};
  const xp = interaction.options.getInteger('xp_pro_nachricht');
  if (xp !== null) updates.xpPerMessage = xp;
  const cooldown = interaction.options.getInteger('cooldown_sekunden');
  if (cooldown !== null) updates.messageCooldownSeconds = cooldown;

  if (!Object.keys(updates).length) return reply(interaction, warn('Keine Änderungen angegeben.'));
  await setMany(guildId, 'xp', updates);
  logger.info('[Weitblick][admin] XP-Konfiguration aktualisiert.');
  return reply(interaction, success(`XP-System aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdAi(interaction, guildId) {
  const updates = {};
  const kategorien = interaction.options.getString('kategorien');
  if (kategorien !== null && kategorien !== undefined) {
    updates.categories = kategorien.split(',').map((c) => c.trim()).filter(Boolean);
  }
  const sensitivitaet = interaction.options.getInteger('sensitivitaet');
  if (sensitivitaet !== null) updates.sensitivity = sensitivitaet;

  const alertKanal = interaction.options.getChannel('alert_kanal');
  if (alertKanal) updates.alertChannel = alertKanal.id;

  const hinzu = interaction.options.getChannel('kanal_hinzufuegen');
  const entfernen = interaction.options.getChannel('kanal_entfernen');
  if (hinzu || entfernen) {
    let monitored = await getConfig(guildId, 'aiInterest', 'monitoredChannels', []);
    monitored = Array.isArray(monitored) ? [...monitored] : [];
    if (hinzu && !monitored.includes(hinzu.id)) monitored.push(hinzu.id);
    if (entfernen) monitored = monitored.filter((id) => id !== entfernen.id);
    updates.monitoredChannels = monitored;
  }

  if (!Object.keys(updates).length) return reply(interaction, warn('Keine Änderungen angegeben.'));
  await setMany(guildId, 'aiInterest', updates);
  logger.info('[Weitblick][admin] AI-Konfiguration aktualisiert.');
  return reply(interaction, success(`AI-Interesse-Erkennung aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdCrm(interaction, guildId) {
  const updates = {};
  const retention = interaction.options.getInteger('retention_tage');
  if (retention !== null) updates.retentionDays = retention;

  const teamrolle = interaction.options.getRole('teamrolle');
  if (teamrolle) {
    let roles = await getConfig(guildId, 'crm', 'teamRoles', []);
    roles = Array.isArray(roles) ? [...roles] : [];
    if (!roles.includes(teamrolle.id)) roles.push(teamrolle.id);
    updates.teamRoles = roles;
  }

  const kategorie = interaction.options.getChannel('kategorie');
  if (kategorie) updates.category = kategorie.id;

  if (!Object.keys(updates).length) return reply(interaction, warn('Keine Änderungen angegeben.'));
  await setMany(guildId, 'crm', updates);
  logger.info('[Weitblick][admin] CRM-Konfiguration aktualisiert.');
  return reply(interaction, success(`CRM-Konfiguration aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdReport(interaction, guildId) {
  const updates = {};
  const kanal = interaction.options.getChannel('kanal');
  if (kanal) updates.reportChannel = kanal.id;

  const wochentag = interaction.options.getInteger('wochentag');
  if (wochentag !== null) updates.weeklyReportDay = wochentag;

  const zeit = interaction.options.getString('zeit');
  if (zeit !== null && zeit !== undefined) {
    if (parseTime(zeit) === null) return reply(interaction, error(`Ungültige Uhrzeit: \`${zeit}\`. Erwartet wird HH:MM.`));
    updates.weeklyReportTime = zeit.trim();
  }

  if (!Object.keys(updates).length) return reply(interaction, warn('Keine Änderungen angegeben.'));
  await setMany(guildId, 'analytics', updates);
  const extra = wochentag !== null ? `\nWochentag: ${WEEKDAYS[wochentag]}` : '';
  logger.info('[Weitblick][admin] Report-Konfiguration aktualisiert.');
  return reply(interaction, success(`Analytics-Report aktualisiert:\n${describeUpdates(updates)}${extra}`));
}

async function cmdLogs(interaction) {
  const anzahl = interaction.options.getInteger('anzahl') ?? 20;
  const level = interaction.options.getString('level');

  const rows = await readRecentLogs(level, anzahl);
  if (!rows.length) return reply(interaction, info('Keine Log-Einträge gefunden.'));

  const text = rows
    .map((row) => `${LEVEL_ICON[row.level] || '•'} ${discordTimestamp(row.created_at, 'R')} \`${row.level}\` **${row.module}**: ${truncate(row.message, 120)}`)
    .join('\n');

  const parts = splitMessage(text, 1000).slice(0, 10);
  const embeds = parts.map((part, index) =>
    embed({
      title: index === 0 ? `📜 System-Logs (${rows.length}${level ? ` • ${level}` : ''})` : '📜 System-Logs (Fortsetzung)',
      description: part,
      color: WB_THEME.neutral,
    })
  );
  return reply(interaction, embeds);
}

async function cmdPanel(client, interaction, guildId) {
  await interaction.channel.send(await buildPanel(client, guildId));
  logger.info('[Weitblick][admin] Admin-Panel gepostet.');
  return reply(interaction, success('Das Admin-Panel wurde in diesem Kanal gepostet.'));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Zentrale Verwaltung: Module, Kanäle, Rollen, Status und Panel');
    g.addSubcommand((s) => s.setName('status').setDescription('Übersicht aller Module, Befehle und letzten Fehler'));
    g.addSubcommand((s) =>
      s
        .setName('modul')
        .setDescription('Ein Modul aktivieren oder deaktivieren')
        .addStringOption((o) => o.setName('name').setDescription('Name des Moduls').setRequired(true).setAutocomplete(true))
        .addBooleanOption((o) => o.setName('aktiv').setDescription('true = aktiv, false = inaktiv').setRequired(true))
    );
    g.addSubcommand((s) =>
      s
        .setName('config')
        .setDescription('Konfiguration eines Moduls anzeigen oder setzen')
        .addStringOption((o) => o.setName('modul').setDescription('Modulname').setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName('schluessel').setDescription('Schlüssel (leer = alle Werte des Moduls)').setRequired(false).setAutocomplete(true))
        .addStringOption((o) => o.setName('wert').setDescription('Neuer Wert als JSON (Arrays/Zahlen/Bools/Objekte)').setRequired(false))
    );
    g.addSubcommand((s) =>
      s
        .setName('kanal')
        .setDescription('Kanal- oder Kategorie-ID einem Modul zuweisen')
        .addStringOption((o) => o.setName('modul').setDescription('Modulname').setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName('schluessel').setDescription('Kanal-Schlüssel (z.B. channel, category)').setRequired(true).setAutocomplete(true))
        .addChannelOption((o) =>
          o
            .setName('kanal')
            .setDescription('Kanal oder Kategorie')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory, ChannelType.GuildVoice)
        )
    );
    g.addSubcommand((s) =>
      s
        .setName('rolle')
        .setDescription('Rollen-ID einem Modul zuweisen')
        .addStringOption((o) => o.setName('modul').setDescription('Modulname').setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName('schluessel').setDescription('Rollen-Schlüssel (z.B. autoRole, teamRoles)').setRequired(true).setAutocomplete(true))
        .addRoleOption((o) => o.setName('rolle').setDescription('Rolle').setRequired(true))
    );
    g.addSubcommand((s) =>
      s
        .setName('quiz')
        .setDescription('Quiz-Zeitplan und XP konfigurieren')
        .addStringOption((o) => o.setName('zeiten').setDescription('Uhrzeiten, kommagetrennt (z.B. 12:00,18:00)').setRequired(false))
        .addIntegerOption((o) => o.setName('teilnahme_xp').setDescription('XP pro Teilnahme').setRequired(false).setMinValue(0).setMaxValue(1000))
        .addIntegerOption((o) => o.setName('korrekt_xp').setDescription('XP pro richtige Antwort').setRequired(false).setMinValue(0).setMaxValue(1000))
        .addIntegerOption((o) => o.setName('streak_xp').setDescription('Bonus-XP pro Streak').setRequired(false).setMinValue(0).setMaxValue(1000))
        .addIntegerOption((o) => o.setName('reveal_sekunden').setDescription('Verzögerung bis zur Auflösung in Sekunden').setRequired(false).setMinValue(10).setMaxValue(86400))
    );
    g.addSubcommand((s) =>
      s
        .setName('level')
        .setDescription('XP- und Level-System konfigurieren')
        .addIntegerOption((o) => o.setName('xp_pro_nachricht').setDescription('XP pro Nachricht').setRequired(false).setMinValue(0).setMaxValue(100))
        .addIntegerOption((o) => o.setName('cooldown_sekunden').setDescription('Cooldown zwischen XP-Vergaben').setRequired(false).setMinValue(0).setMaxValue(3600))
    );
    g.addSubcommand((s) =>
      s
        .setName('ai')
        .setDescription('AI-Interesse-Erkennung konfigurieren')
        .addStringOption((o) => o.setName('kategorien').setDescription('Kategorien, kommagetrennt').setRequired(false))
        .addIntegerOption((o) => o.setName('sensitivitaet').setDescription('1 = streng, 2 = ausgewogen, 3 = sensibel').setRequired(false).setMinValue(1).setMaxValue(3))
        .addChannelOption((o) => o.setName('alert_kanal').setDescription('Warnkanal für Hinweise').setRequired(false).addChannelTypes(ChannelType.GuildText))
        .addChannelOption((o) => o.setName('kanal_hinzufuegen').setDescription('Überwachten Kanal hinzufügen').setRequired(false).addChannelTypes(ChannelType.GuildText))
        .addChannelOption((o) => o.setName('kanal_entfernen').setDescription('Überwachten Kanal entfernen').setRequired(false).addChannelTypes(ChannelType.GuildText))
    );
    g.addSubcommand((s) =>
      s
        .setName('crm')
        .setDescription('CRM-Zugriff und Aufbewahrung konfigurieren')
        .addIntegerOption((o) => o.setName('retention_tage').setDescription('Aufbewahrungstage der Leads').setRequired(false).setMinValue(1).setMaxValue(3650))
        .addRoleOption((o) => o.setName('teamrolle').setDescription('Team-Rolle mit CRM-Zugriff (wird hinzugefügt)').setRequired(false))
        .addChannelOption((o) => o.setName('kategorie').setDescription('Kategorie für CRM-Kanäle').setRequired(false).addChannelTypes(ChannelType.GuildCategory))
    );
    g.addSubcommand((s) =>
      s
        .setName('report')
        .setDescription('Analytics-Wochenreport konfigurieren')
        .addChannelOption((o) => o.setName('kanal').setDescription('Report-Kanal').setRequired(false).addChannelTypes(ChannelType.GuildText))
        .addIntegerOption((o) => o.setName('wochentag').setDescription('0 = Sonntag … 6 = Samstag').setRequired(false).setMinValue(0).setMaxValue(6))
        .addStringOption((o) => o.setName('zeit').setDescription('Uhrzeit HH:MM').setRequired(false))
    );
    g.addSubcommand((s) =>
      s
        .setName('logs')
        .setDescription('Letzte System-Log-Einträge anzeigen')
        .addIntegerOption((o) => o.setName('anzahl').setDescription('Anzahl der Einträge (1–50)').setRequired(false).setMinValue(1).setMaxValue(50))
        .addStringOption((o) =>
          o
            .setName('level')
            .setDescription('Log-Level filtern')
            .setRequired(false)
            .addChoices(
              { name: 'debug', value: 'debug' },
              { name: 'info', value: 'info' },
              { name: 'warn', value: 'warn' },
              { name: 'error', value: 'error' }
            )
        )
    );
    g.addSubcommand((s) => s.setName('panel').setDescription('Interaktives Admin-Panel in diesem Kanal posten'));
    return g;
  },

  async handle(interaction, client, sub) {
    if (!isOwner(interaction.user?.id) && !hasAdminPermission(interaction.member)) {
      return reply(interaction, denyEmbed('Dieser Bereich ist Administratoren vorbehalten.'));
    }
    const guildId = interaction.guildId;

    try {
      switch (sub) {
        case 'status':
          return await cmdStatus(client, interaction, guildId);
        case 'modul':
          return await cmdModul(interaction, guildId);
        case 'config':
          return await cmdConfig(interaction, guildId);
        case 'kanal':
          return await cmdKanal(interaction, guildId);
        case 'rolle':
          return await cmdRolle(interaction, guildId);
        case 'quiz':
          return await cmdQuiz(interaction, guildId);
        case 'level':
          return await cmdLevel(interaction, guildId);
        case 'ai':
          return await cmdAi(interaction, guildId);
        case 'crm':
          return await cmdCrm(interaction, guildId);
        case 'report':
          return await cmdReport(interaction, guildId);
        case 'logs':
          return await cmdLogs(interaction);
        case 'panel':
          return await cmdPanel(client, interaction, guildId);
        default:
          return reply(interaction, warn('Unbekanntes Subcommand.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][admin] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error(`Aktion fehlgeschlagen: ${err.message}`));
    }
  },

  async autocomplete(interaction, client, sub) {
    try {
      const focused = interaction.options.getFocused(true);
      const guildId = interaction.guildId;
      let choices = [];

      if (focused.name === 'name' || focused.name === 'modul') {
        choices = listModules().map((key) => ({ name: `${moduleLabel(key)} (${key})`, value: key }));
      } else if (focused.name === 'schluessel') {
        const mod = String(interaction.options.getString('modul') || '').toLowerCase().trim();
        if (mod && isConfigurable(mod)) {
          let keys;
          if (sub === 'kanal') keys = channelKeys(mod);
          else if (sub === 'rolle') keys = roleKeys(mod);
          else keys = keysOf(mod);
          for (const key of keys) {
            const value = await getConfig(guildId, mod, key);
            choices.push({ name: `${key}  =  ${truncate(String(formatValue(value)), 70)}`, value: key });
          }
        }
      }

      const search = String(focused.value || '').toLowerCase();
      const filtered = choices
        .filter((c) => c.name.toLowerCase().includes(search) || c.value.toLowerCase().includes(search))
        .slice(0, 25);
      return interaction.respond(filtered);
    } catch {
      try {
        return interaction.respond([]);
      } catch {
        /* Autocomplete darf niemals einen Fehler werfen */
      }
    }
  },
};

export { MODULE, buildPanel, buildModuleDetail, listModules, isConfigurable, keysOf, channelKeys, roleKeys, formatValue, formatDuration };
