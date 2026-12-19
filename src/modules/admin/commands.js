'use strict';

/**
 * Command /weitblick-admin (Section 15 – Central Admin Control).
 * Stellt Subcommands bereit, um Module zu- und abzuschalten, Kanäle/Kategorien
 * und Rollen zuzuweisen, Quiz-/XP-/AI-/CRM-/Report-Einstellungen zu pflegen,
 * Systemlogs einzusehen und ein interaktives Admin-Panel zu posten.
 */

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  ChannelType,
} = require('discord.js');
const { embed, success, error, info, warn, theme } = require('../../utils/embeds');
const { isOwner, hasAdminPermission, denyEmbed } = require('../../core/permissions');
const { modules } = require('../../config/weitblick');
const { chunk, splitMessage, truncate, discordTimestamp, parseTime } = require('../../utils/helpers');
const {
  listModules,
  moduleLabel,
  isConfigurable,
  keysOf,
  channelKeys,
  roleKeys,
  parseValue,
  formatValue,
  formatDuration,
} = require('./shared');
const { buildPanel } = require('./panel');

const LEVEL_ICON = { debug: '🔍', info: 'ℹ️', warn: '⚠️', error: '⛔' };
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

/** Baut den Slash-Command inklusive aller Subcommands. */
const data = new SlashCommandBuilder()
  .setName('weitblick-admin')
  .setDescription('Zentrales Admin-System: Module, Kanäle, Rollen und Systemstatus verwalten.')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setDMPermission(false)
  .addSubcommand((s) => s.setName('status').setDescription('Übersicht aller Module, Befehle und letzten Fehler.'))
  .addSubcommand((s) =>
    s
      .setName('modul')
      .setDescription('Ein Modul aktivieren oder deaktivieren.')
      .addStringOption((o) => o.setName('name').setDescription('Name des Moduls').setRequired(true).setAutocomplete(true))
      .addBooleanOption((o) => o.setName('aktiv').setDescription('true = aktiv, false = inaktiv').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('config')
      .setDescription('Konfiguration eines Moduls anzeigen oder setzen.')
      .addStringOption((o) => o.setName('modul').setDescription('Modulname').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('schluessel').setDescription('Schlüssel (leer = alle Werte des Moduls)').setRequired(false).setAutocomplete(true))
      .addStringOption((o) => o.setName('wert').setDescription('Neuer Wert als JSON (Arrays/Zahlen/Bools/Objekte)').setRequired(false))
  )
  .addSubcommand((s) =>
    s
      .setName('kanal')
      .setDescription('Kanal- oder Kategorie-ID einem Modul zuweisen.')
      .addStringOption((o) => o.setName('modul').setDescription('Modulname').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('schluessel').setDescription('Kanal-Schlüssel (z.B. channel, category)').setRequired(true).setAutocomplete(true))
      .addChannelOption((o) =>
        o
          .setName('kanal')
          .setDescription('Kanal oder Kategorie')
          .setRequired(true)
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory, ChannelType.GuildVoice)
      )
  )
  .addSubcommand((s) =>
    s
      .setName('rolle')
      .setDescription('Rollen-ID einem Modul zuweisen.')
      .addStringOption((o) => o.setName('modul').setDescription('Modulname').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('schluessel').setDescription('Rollen-Schlüssel (z.B. autoRole, teamRoles)').setRequired(true).setAutocomplete(true))
      .addRoleOption((o) => o.setName('rolle').setDescription('Rolle').setRequired(true))
  )
  .addSubcommand((s) =>
    s
      .setName('quiz')
      .setDescription('Quiz-Zeitplan und XP konfigurieren.')
      .addStringOption((o) => o.setName('zeiten').setDescription('Uhrzeiten, kommagetrennt (z.B. 12:00,18:00)').setRequired(false))
      .addIntegerOption((o) => o.setName('teilnahme_xp').setDescription('XP pro Teilnahme').setRequired(false).setMinValue(0).setMaxValue(1000))
      .addIntegerOption((o) => o.setName('korrekt_xp').setDescription('XP pro richtige Antwort').setRequired(false).setMinValue(0).setMaxValue(1000))
      .addIntegerOption((o) => o.setName('streak_xp').setDescription('Bonus-XP pro Streak').setRequired(false).setMinValue(0).setMaxValue(1000))
      .addIntegerOption((o) => o.setName('reveal_sekunden').setDescription('Verzögerung bis zur Auflösung in Sekunden').setRequired(false).setMinValue(10).setMaxValue(86400))
  )
  .addSubcommand((s) =>
    s
      .setName('level')
      .setDescription('XP- und Level-System konfigurieren.')
      .addIntegerOption((o) => o.setName('xp_pro_nachricht').setDescription('XP pro Nachricht').setRequired(false).setMinValue(0).setMaxValue(100))
      .addIntegerOption((o) => o.setName('cooldown_sekunden').setDescription('Cooldown zwischen XP-Vergaben').setRequired(false).setMinValue(0).setMaxValue(3600))
  )
  .addSubcommand((s) =>
    s
      .setName('ai')
      .setDescription('AI-Interesse-Erkennung konfigurieren.')
      .addStringOption((o) => o.setName('kategorien').setDescription('Kategorien, kommagetrennt').setRequired(false))
      .addIntegerOption((o) => o.setName('sensitivitaet').setDescription('1 = streng, 2 = ausgewogen, 3 = sensibel').setRequired(false).setMinValue(1).setMaxValue(3))
      .addChannelOption((o) => o.setName('alert_kanal').setDescription('Warnkanal für Hinweise').setRequired(false).addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('kanal_hinzufuegen').setDescription('Überwachten Kanal hinzufügen').setRequired(false).addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('kanal_entfernen').setDescription('Überwachten Kanal entfernen').setRequired(false).addChannelTypes(ChannelType.GuildText))
  )
  .addSubcommand((s) =>
    s
      .setName('crm')
      .setDescription('CRM-Zugriff und Aufbewahrung konfigurieren.')
      .addIntegerOption((o) => o.setName('retention_tage').setDescription('Aufbewahrungstage der Leads').setRequired(false).setMinValue(1).setMaxValue(3650))
      .addRoleOption((o) => o.setName('teamrolle').setDescription('Team-Rolle mit CRM-Zugriff (wird hinzugefügt)').setRequired(false))
      .addChannelOption((o) => o.setName('kategorie').setDescription('Kategorie für CRM-Kanäle').setRequired(false).addChannelTypes(ChannelType.GuildCategory))
  )
  .addSubcommand((s) =>
    s
      .setName('report')
      .setDescription('Analytics-Wochenreport konfigurieren.')
      .addChannelOption((o) => o.setName('kanal').setDescription('Report-Kanal').setRequired(false).addChannelTypes(ChannelType.GuildText))
      .addIntegerOption((o) => o.setName('wochentag').setDescription('0 = Sonntag … 6 = Samstag').setRequired(false).setMinValue(0).setMaxValue(6))
      .addStringOption((o) => o.setName('zeit').setDescription('Uhrzeit HH:MM').setRequired(false))
  )
  .addSubcommand((s) =>
    s
      .setName('logs')
      .setDescription('Letzte System-Log-Einträge anzeigen.')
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
  )
  .addSubcommand((s) => s.setName('panel').setDescription('Interaktives Admin-Panel in diesem Kanal posten.'));

/** Ephemere Antwort mit einem oder mehreren Embeds. */
function eph(interaction, embeds) {
  return interaction.reply({ embeds: Array.isArray(embeds) ? embeds : [embeds], flags: MessageFlags.Ephemeral });
}

/** Übersetzt Änderungen in eine lesbare Auflistung. */
function describeUpdates(updates) {
  return Object.entries(updates)
    .map(([key, value]) => `• \`${key}\`: ${formatValue(value)}`)
    .join('\n');
}

// --- Subcommand-Handler -----------------------------------------------------

async function cmdStatus(client, interaction, guildId) {
  const mods = listModules();
  const lines = mods.map((key) => `${client.config.isEnabled(guildId, key) ? '✅' : '⛔'} **${moduleLabel(key)}** \`${key}\``);

  const errorRows = await client.db
    .prepare("SELECT module, message, created_at FROM system_log WHERE level = 'error' ORDER BY created_at DESC LIMIT 5")
    .all();
  const errorText = errorRows.length
    ? errorRows
        .map((row) => `• ${discordTimestamp(new Date(row.created_at), 'R')} **${row.module || 'system'}**: ${truncate(row.message, 80)}`)
        .join('\n')
    : 'Keine Fehler protokolliert. ✅';

  const fields = [];
  const groups = chunk(lines, 8);
  groups.forEach((group, index) => {
    fields.push({
      name: groups.length > 1 ? `Module (${index + 1}/${groups.length})` : 'Module',
      value: group.join('\n'),
    });
  });
  fields.push({ name: 'Registrierte Befehle', value: String(client.commands.size), inline: true });
  fields.push({ name: 'Geladene Module', value: String(client.modules.size), inline: true });
  fields.push({ name: 'Uptime', value: formatDuration(client.uptime || 0), inline: true });
  fields.push({ name: 'Letzte Fehler (max. 5)', value: truncate(errorText, 1024) });

  const statusEmbed = embed({ title: '📊 Systemstatus', fields, timestamp: true });
  return eph(interaction, statusEmbed);
}

async function cmdModul(client, interaction, guildId) {
  const name = interaction.options.getString('name', true).toLowerCase().trim();
  const aktiv = interaction.options.getBoolean('aktiv', true);
  if (!isConfigurable(name)) {
    return eph(interaction, error(`Unbekanntes Modul \`${name}\`. Verfügbar: ${listModules().map((k) => `\`${k}\``).join(', ')}`));
  }
  await client.config.set(guildId, name, 'enabled', aktiv);
  client.systemLog('info', 'admin', `Modul "${name}" ${aktiv ? 'aktiviert' : 'deaktiviert'} (durch ${interaction.user.id}).`);
  return eph(interaction, success(`Modul **${moduleLabel(name)}** (\`${name}\`) ist jetzt ${aktiv ? '✅ aktiv' : '⛔ inaktiv'}.`));
}

async function cmdConfig(client, interaction, guildId) {
  const module = interaction.options.getString('modul', true).toLowerCase().trim();
  const key = interaction.options.getString('schluessel');
  const rawValue = interaction.options.getString('wert');
  if (!isConfigurable(module)) {
    return eph(interaction, error(`Unbekanntes Modul \`${module}\`.`));
  }
  const keys = keysOf(module);

  // Alle Werte anzeigen
  if (key === null || key === undefined) {
    const config = client.config.getModule(guildId, module);
    const fields = keys.map((k) => ({ name: k, value: truncate(formatValue(config[k]), 1024), inline: true }));
    return eph(
      interaction,
      embed({
        title: `⚙️ Konfiguration • ${moduleLabel(module)}`,
        description: modules[module]?.description || null,
        fields: fields.slice(0, 25),
        timestamp: true,
      })
    );
  }

  // Einzelnen Wert anzeigen
  if (rawValue === null || rawValue === undefined) {
    const value = client.config.get(guildId, module, key);
    const known = keys.includes(key);
    return eph(
      interaction,
      embed({
        title: `⚙️ ${moduleLabel(module)} → ${key}`,
        description: `Aktueller Wert: ${formatValue(value)}${known ? '' : '\n\nℹ️ Dieser Schlüssel ist nicht in den Standardwerten definiert.'}`,
        color: theme.info,
      })
    );
  }

  // Wert setzen
  const value = parseValue(rawValue);
  const known = keys.includes(key);
  await client.config.set(guildId, module, key, value);
  client.systemLog('info', 'admin', `Config ${module}.${key} gesetzt (durch ${interaction.user.id}).`);
  return eph(
    interaction,
    success(
      `\`${module}.${key}\` wurde auf ${formatValue(value)} gesetzt.${
        known ? '' : '\n\nℹ️ Hinweis: Der Schlüssel existiert nicht in den Standardwerten und wird als freier Wert gespeichert.'
      }`
    )
  );
}

async function cmdKanal(client, interaction, guildId) {
  const module = interaction.options.getString('modul', true).toLowerCase().trim();
  const key = interaction.options.getString('schluessel', true).trim();
  const channel = interaction.options.getChannel('kanal', true);
  if (!isConfigurable(module)) {
    return eph(interaction, error(`Unbekanntes Modul \`${module}\`.`));
  }
  await client.config.set(guildId, module, key, channel.id);
  client.systemLog('info', 'admin', `Kanal ${module}.${key} = ${channel.id} (durch ${interaction.user.id}).`);
  return eph(interaction, success(`\`${module}.${key}\` zeigt jetzt auf ${channel} (\`${channel.id}\`).`));
}

async function cmdRolle(client, interaction, guildId) {
  const module = interaction.options.getString('modul', true).toLowerCase().trim();
  const key = interaction.options.getString('schluessel', true).trim();
  const role = interaction.options.getRole('rolle', true);
  if (!isConfigurable(module)) {
    return eph(interaction, error(`Unbekanntes Modul \`${module}\`.`));
  }

  const current = client.config.get(guildId, module, key, null);
  if (Array.isArray(current)) {
    // Mehrfach-Rollen-Schlüssel: Rolle ergänzen (dedupliziert)
    if (current.includes(role.id)) {
      return eph(interaction, info(`${role} ist in \`${module}.${key}\` bereits eingetragen.`));
    }
    const next = [...current, role.id];
    await client.config.set(guildId, module, key, next);
    client.systemLog('info', 'admin', `Rolle ${role.id} zu ${module}.${key} hinzugefügt (durch ${interaction.user.id}).`);
    return eph(interaction, success(`${role} wurde zu \`${module}.${key}\` hinzugefügt.\nAktuell: ${formatValue(next)}`));
  }

  await client.config.set(guildId, module, key, role.id);
  client.systemLog('info', 'admin', `Rolle ${module}.${key} = ${role.id} (durch ${interaction.user.id}).`);
  return eph(interaction, success(`\`${module}.${key}\` ist jetzt ${role} (\`${role.id}\`).`));
}

async function cmdQuiz(client, interaction, guildId) {
  const updates = {};
  const zeiten = interaction.options.getString('zeiten');
  if (zeiten !== null && zeiten !== undefined) {
    const parts = zeiten.split(',').map((t) => t.trim()).filter(Boolean);
    if (!parts.length) return eph(interaction, error('Bitte mindestens eine gültige Uhrzeit angeben (HH:MM).'));
    for (const part of parts) {
      if (parseTime(part) === null) return eph(interaction, error(`Ungültige Uhrzeit: \`${part}\`. Erwartet wird HH:MM.`));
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

  if (!Object.keys(updates).length) return eph(interaction, warn('Keine Änderungen angegeben.'));
  await client.config.setMany(guildId, 'quiz', updates);
  client.systemLog('info', 'admin', `Quiz-Konfiguration aktualisiert (durch ${interaction.user.id}).`);
  return eph(interaction, success(`Quiz-Konfiguration aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdLevel(client, interaction, guildId) {
  const updates = {};
  const xp = interaction.options.getInteger('xp_pro_nachricht');
  if (xp !== null) updates.xpPerMessage = xp;
  const cooldown = interaction.options.getInteger('cooldown_sekunden');
  if (cooldown !== null) updates.messageCooldownSeconds = cooldown;

  if (!Object.keys(updates).length) return eph(interaction, warn('Keine Änderungen angegeben.'));
  await client.config.setMany(guildId, 'xp', updates);
  client.systemLog('info', 'admin', `XP-Konfiguration aktualisiert (durch ${interaction.user.id}).`);
  return eph(interaction, success(`XP-System aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdAi(client, interaction, guildId) {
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
    let monitored = client.config.get(guildId, 'aiInterest', 'monitoredChannels', []) || [];
    monitored = Array.isArray(monitored) ? [...monitored] : [];
    if (hinzu && !monitored.includes(hinzu.id)) monitored.push(hinzu.id);
    if (entfernen) monitored = monitored.filter((id) => id !== entfernen.id);
    updates.monitoredChannels = monitored;
  }

  if (!Object.keys(updates).length) return eph(interaction, warn('Keine Änderungen angegeben.'));
  await client.config.setMany(guildId, 'aiInterest', updates);
  client.systemLog('info', 'admin', `AI-Konfiguration aktualisiert (durch ${interaction.user.id}).`);
  return eph(interaction, success(`AI-Interesse-Erkennung aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdCrm(client, interaction, guildId) {
  const updates = {};
  const retention = interaction.options.getInteger('retention_tage');
  if (retention !== null) updates.retentionDays = retention;

  const teamrolle = interaction.options.getRole('teamrolle');
  if (teamrolle) {
    let roles = client.config.get(guildId, 'crm', 'teamRoles', []) || [];
    roles = Array.isArray(roles) ? [...roles] : [];
    if (!roles.includes(teamrolle.id)) roles.push(teamrolle.id);
    updates.teamRoles = roles;
  }

  const kategorie = interaction.options.getChannel('kategorie');
  if (kategorie) updates.category = kategorie.id;

  if (!Object.keys(updates).length) return eph(interaction, warn('Keine Änderungen angegeben.'));
  await client.config.setMany(guildId, 'crm', updates);
  client.systemLog('info', 'admin', `CRM-Konfiguration aktualisiert (durch ${interaction.user.id}).`);
  return eph(interaction, success(`CRM-Konfiguration aktualisiert:\n${describeUpdates(updates)}`));
}

async function cmdReport(client, interaction, guildId) {
  const updates = {};
  const kanal = interaction.options.getChannel('kanal');
  if (kanal) updates.reportChannel = kanal.id;

  const wochentag = interaction.options.getInteger('wochentag');
  if (wochentag !== null) updates.weeklyReportDay = wochentag;

  const zeit = interaction.options.getString('zeit');
  if (zeit !== null && zeit !== undefined) {
    if (parseTime(zeit) === null) return eph(interaction, error(`Ungültige Uhrzeit: \`${zeit}\`. Erwartet wird HH:MM.`));
    updates.weeklyReportTime = zeit.trim();
  }

  if (!Object.keys(updates).length) return eph(interaction, warn('Keine Änderungen angegeben.'));
  await client.config.setMany(guildId, 'analytics', updates);
  const extra = wochentag !== null ? `\nWochentag: ${WEEKDAYS[wochentag]}` : '';
  client.systemLog('info', 'admin', `Report-Konfiguration aktualisiert (durch ${interaction.user.id}).`);
  return eph(interaction, success(`Analytics-Report aktualisiert:\n${describeUpdates(updates)}${extra}`));
}

async function cmdLogs(client, interaction) {
  const anzahl = interaction.options.getInteger('anzahl') ?? 20;
  const level = interaction.options.getString('level');

  let sql = 'SELECT level, module, message, created_at FROM system_log';
  const params = [];
  if (level) {
    sql += ' WHERE level = ?';
    params.push(level);
  }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(anzahl);

  const rows = await client.db.prepare(sql).all(...params);
  if (!rows.length) return eph(interaction, info('Keine Log-Einträge gefunden.'));

  const text = rows
    .map((row) => `${LEVEL_ICON[row.level] || '•'} ${discordTimestamp(new Date(row.created_at), 'R')} \`${row.level}\` **${row.module || 'system'}**: ${truncate(row.message, 120)}`)
    .join('\n');

  const parts = splitMessage(text, 1000).slice(0, 10);
  const embeds = parts.map((part, index) =>
    embed({
      title: index === 0 ? `📜 System-Logs (${rows.length}${level ? ` • ${level}` : ''})` : '📜 System-Logs (Fortsetzung)',
      description: part,
      color: theme.neutral,
    })
  );
  return eph(interaction, embeds);
}

async function cmdPanel(client, interaction, guildId) {
  await interaction.channel.send(buildPanel(client, guildId));
  client.systemLog('info', 'admin', `Admin-Panel gepostet (durch ${interaction.user.id}).`);
  return eph(interaction, success('Das Admin-Panel wurde in diesem Kanal gepostet.'));
}

/** Führt das jeweilige Subcommand aus (mit zentralen Permission-Checks). */
async function execute(client, interaction) {
  // Admin-Kontrolle: nur Administrator oder Owner
  if (!hasAdminPermission(interaction.member) && !isOwner(interaction.user.id)) {
    return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
  }

  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;

  try {
    switch (sub) {
      case 'status':
        return await cmdStatus(client, interaction, guildId);
      case 'modul':
        return await cmdModul(client, interaction, guildId);
      case 'config':
        return await cmdConfig(client, interaction, guildId);
      case 'kanal':
        return await cmdKanal(client, interaction, guildId);
      case 'rolle':
        return await cmdRolle(client, interaction, guildId);
      case 'quiz':
        return await cmdQuiz(client, interaction, guildId);
      case 'level':
        return await cmdLevel(client, interaction, guildId);
      case 'ai':
        return await cmdAi(client, interaction, guildId);
      case 'crm':
        return await cmdCrm(client, interaction, guildId);
      case 'report':
        return await cmdReport(client, interaction, guildId);
      case 'logs':
        return await cmdLogs(client, interaction);
      case 'panel':
        return await cmdPanel(client, interaction, guildId);
      default:
        return eph(interaction, warn('Unbekanntes Subcommand.'));
    }
  } catch (err) {
    client.systemLog('error', 'admin', `${sub}: ${err.stack || err.message}`);
    const payload = { embeds: [error(`Aktion fehlgeschlagen: ${err.message}`)], flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
    return interaction.reply(payload).catch(() => {});
  }
}

/** Autocomplete für Modul- und Schlüssel-Optionen. */
async function autocomplete(client, interaction) {
  try {
    const focused = interaction.options.getFocused(true);
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    let choices = [];

    if (focused.name === 'name' || focused.name === 'modul') {
      choices = listModules().map((key) => ({ name: `${moduleLabel(key)} (${key})`, value: key }));
    } else if (focused.name === 'schluessel') {
      const module = interaction.options.getString('modul');
      if (module && isConfigurable(module.toLowerCase().trim())) {
        const mod = module.toLowerCase().trim();
        let keys;
        if (sub === 'kanal') keys = channelKeys(mod);
        else if (sub === 'rolle') keys = roleKeys(mod);
        else keys = keysOf(mod);
        choices = keys.map((key) => ({
          name: `${key}  =  ${truncate(String(formatValue(client.config.get(guildId, mod, key))), 70)}`,
          value: key,
        }));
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
}

module.exports = { data, execute, autocomplete };
