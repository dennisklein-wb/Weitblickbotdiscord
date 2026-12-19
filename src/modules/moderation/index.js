'use strict';

/**
 * Modul: moderation — Moderation & Sicherheit (Section 13).
 * Enthält Anti-Spam/Scam/Link-Filter, Anti-Raid, Verwarnungen, Timeout/Kick/Ban,
 * Moderations-Log, Wort-Filter-Verwaltung und leichtes Permission-Monitoring.
 *
 * Es werden nur moderations-relevante Daten gespeichert. Keine Ausgabe von
 * Discord-IDs an Dritte, Reports bleiben intern (Log-/Alert-Kanäle).
 */

const { SlashCommandBuilder, Events, MessageFlags, PermissionFlagsBits } = require('discord.js');

const { hasAdminPermission, isTeamMember, denyEmbed } = require('../../core/permissions');
const { embed, success, error, info, theme } = require('../../utils/embeds');
const { truncate, discordTimestamp } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');

const MODULE = 'moderation';

/* ------------------------------------------------------------------ *
 * Hilfsfunktionen
 * ------------------------------------------------------------------ */

/** Lädt die Modul-Konfiguration einer Guild. */
function getCfg(client, guildId) {
  return client.config.getModule(guildId, MODULE);
}

/** Teamprüfung: Administrator/Owner ODER Mitglied einer CRM-Teamrolle. */
function isStaff(client, member) {
  if (!member) return false;
  if (hasAdminPermission(member)) return true;
  const teamRoles = client.config.get(member.guild.id, 'crm', 'teamRoles', []) || [];
  return isTeamMember(member, teamRoles);
}

/** Schreibt einen Moderations-Log-Eintrag und zählt die Metrik. */
async function logAction(client, guildId, action, moderatorId, targetId, reason) {
  try {
    await client.db
      .prepare('INSERT INTO moderation_log (guild_id, action, moderator_id, target_id, reason, created_at) VALUES (?,?,?,?,?,?)')
      .run(guildId, action, moderatorId || null, targetId || null, reason ? String(reason) : null, Date.now());
    await increment(client.db, guildId, 'mod_action');
  } catch (err) {
    client.logger.error(`moderation_log Schreibfehler: ${err.message}`);
  }
}

/** Zählt die Verwarnungen eines Nutzers. */
async function countWarnings(client, guildId, userId) {
  try {
    const row = await client.db.prepare('SELECT COUNT(*) AS c FROM warnings WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
    return row ? row.c : 0;
  } catch {
    return 0;
  }
}

/** Sendet ein Payload an einen Kanal (robust, ohne zu werfen). */
async function sendToChannel(client, channelId, payload) {
  if (!channelId) return null;
  try {
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch && typeof ch.send === 'function') return await ch.send(payload);
  } catch (err) {
    client.logger.warn(`Konnte Kanal ${channelId} nicht bespielen: ${err.message}`);
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Muster für die Inhaltserkennung
 * ------------------------------------------------------------------ */

const LINK_REGEX = /https?:\/\/[^\s<>]+/gi;
const INVITE_REGEX = /(discord\.gg|discord(?:app)?\.com\/invite)\/[a-z0-9-]+/i;
const SHORTENER_REGEX = /(bit\.ly|tinyurl\.com|t\.co\/|cutt\.ly|is\.gd|shorturl\.at|rb\.gy|rebrand\.ly)/i;
const SCAM_REGEX = /(free\s*nitro|nitro\s*gift|steam\s*gift|steam\s*community\s*gift|free\s*robux|kostenlos(?:es)?\s*nitro|gift\s*card|airdrop)/i;
const REPEAT_CHAR_REGEX = /(.)\1{7,}/;
const REPEAT_WORD_REGEX = /(\b\w+\b)(?:\s+\1){4,}/i;

/**
 * Prüft eine Nachricht auf Regelverstöße.
 * @returns {string[]} Liste der Verstoßbegründungen (leer = unauffällig).
 */
function analyzeMessage(message, cfg) {
  const reasons = [];
  const content = message.content || '';
  const lower = content.toLowerCase();

  // (a) verbotene Wörter
  const blocked = Array.isArray(cfg.blockedWords) ? cfg.blockedWords : [];
  for (const raw of blocked) {
    const w = String(raw).trim().toLowerCase();
    if (w && lower.includes(w)) {
      reasons.push(`verbotenes Wort „${truncate(raw, 30)}“`);
      break;
    }
  }

  // (b) Links / Scam
  const links = content.match(LINK_REGEX) || [];
  const maxLinks = Number(cfg.maxLinkCount ?? 3);
  if (links.length > maxLinks) reasons.push(`zu viele Links (${links.length} > ${maxLinks})`);
  if (INVITE_REGEX.test(content)) reasons.push('Discord-Einladungslink');
  if (SHORTENER_REGEX.test(content)) reasons.push('verkürzter Link (Spam-Verdacht)');
  if (SCAM_REGEX.test(lower)) reasons.push('Scam-Verdacht (Nitro/Gift)');

  // (c) Erwähnungen
  const mentionCount =
    (message.mentions?.users?.size || 0) + (message.mentions?.roles?.size || 0) + (message.mentions?.everyone ? 1 : 0);
  const maxMentions = Number(cfg.maxMentions ?? 8);
  if (mentionCount > maxMentions) reasons.push(`zu viele Erwähnungen (${mentionCount} > ${maxMentions})`);

  // (d) Spam durch Wiederholungen
  if (REPEAT_CHAR_REGEX.test(content) || REPEAT_WORD_REGEX.test(content)) reasons.push('Spam (Wiederholungen)');

  return reasons;
}

/** Behandelt einen Verstoß: löschen, verwarnen, protokollieren, eskalieren. */
async function handleViolation(client, message, cfg, reasons) {
  const guild = message.guild;
  const member = message.member;
  const reasonText = reasons.join('; ');

  // Nachricht löschen (falls Berechtigung vorhanden)
  try {
    if (message.deletable) await message.delete();
  } catch (err) {
    client.logger.warn(`Nachricht konnte nicht gelöscht werden: ${err.message}`);
  }

  // Kurze Kanal-Nachricht (selbstlöschend)
  try {
    const notice = await message.channel.send({
      content: `⚠️ <@${message.author.id}>, deine Nachricht wurde entfernt: ${truncate(reasonText, 200)}`,
    });
    setTimeout(() => notice.delete().catch(() => {}), 8000);
  } catch {
    /* Kanal nicht beschreibbar – ignorieren */
  }

  // Verwarnung persistieren (zählt für die Eskalation)
  try {
    await client.db
      .prepare('INSERT INTO warnings (guild_id, user_id, moderator_id, reason, created_at) VALUES (?,?,?,?,?)')
      .run(guild.id, message.author.id, 'auto', `Auto-Moderation: ${reasonText}`, Date.now());
  } catch (err) {
    client.logger.error(`Warnung konnte nicht gespeichert werden: ${err.message}`);
  }

  await logAction(client, guild.id, 'delete_spam', 'auto', message.author.id, reasonText);

  const logEmbed = embed({
    title: '🧹 Auto-Moderation',
    description: `Nachricht von <@${message.author.id}> in <#${message.channel.id}> entfernt.`,
    color: theme.warning,
    fields: [
      { name: 'Gründe', value: truncate(reasonText, 1024) },
      { name: 'Inhalt', value: truncate(message.content || '*(leer)*', 1024) },
    ],
    timestamp: true,
  });
  await sendToChannel(client, cfg.logChannel, { embeds: [logEmbed] });

  // Eskalation über die Verwarn-Schwellen
  const thresholds = (Array.isArray(cfg.warnThresholds) ? cfg.warnThresholds : [])
    .map(Number)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const count = await countWarnings(client, guild.id, message.author.id);

  if (thresholds.length && count >= thresholds[0] && member && member.moderatable) {
    const minutes = Number(cfg.autoTimeoutMinutes ?? 10) || 10;
    try {
      await member.timeout(minutes * 60000, 'Auto-Moderation: wiederholte Verstöße');
      await logAction(client, guild.id, 'timeout', 'auto', member.id, `Automatischer Timeout (${minutes} Min.) nach ${count} Verwarnungen`);
      await sendToChannel(client, cfg.alertChannel, {
        embeds: [
          embed({
            title: '⏱️ Automatischer Timeout',
            description: `<@${member.id}> wurde für ${minutes} Minuten stummgeschaltet (Verwarnungen: ${count}).`,
            color: theme.danger,
            timestamp: true,
          }),
        ],
      });
    } catch (err) {
      client.logger.warn(`Automatischer Timeout fehlgeschlagen: ${err.message}`);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Anti-Raid (in-memory)
 * ------------------------------------------------------------------ */

const recentJoins = new Map(); // guildId -> Zeitstempel[]
const RAID_WINDOW_MS = 15000;
const RAID_THRESHOLD = 5;

async function handleMemberAdd(client, member) {
  const guild = member.guild;
  if (!guild) return;
  if (!client.config.isEnabled(guild.id, MODULE)) return;
  const cfg = getCfg(client, guild.id);
  if (!cfg.antiRaidEnabled) return;

  const now = Date.now();
  const arr = (recentJoins.get(guild.id) || []).filter((t) => now - t < RAID_WINDOW_MS);
  arr.push(now);
  recentJoins.set(guild.id, arr);
  if (arr.length < RAID_THRESHOLD) return;

  const minDays = Number(cfg.minAccountAgeDays ?? 7) || 0;
  const accountAgeMs = now - (member.user?.createdTimestamp || now);
  const tooYoung = accountAgeMs < minDays * 86400000;

  await sendToChannel(client, cfg.alertChannel, {
    embeds: [
      embed({
        title: '🚨 Anti-Raid Alarm',
        description: `${arr.length} Beitritte innerhalb von ${RAID_WINDOW_MS / 1000} Sekunden erkannt.`,
        color: theme.danger,
        fields: [
          { name: 'Letzter Beitritt', value: `<@${member.id}>`, inline: true },
          { name: 'Kontoalter', value: `${Math.max(0, Math.floor(accountAgeMs / 86400000))} Tage`, inline: true },
          { name: 'Maßnahme', value: tooYoung ? 'Junges Konto – Kick (falls möglich)' : 'Beobachtung', inline: true },
        ],
        timestamp: true,
      }),
    ],
  });
  await logAction(client, guild.id, 'anti_raid', 'auto', member.id, `Raid-Verdacht: ${arr.length} Joins/${RAID_WINDOW_MS / 1000}s`);

  if (tooYoung && member.kickable) {
    try {
      await member.kick('Anti-Raid: junges Konto während Raid');
      await logAction(client, guild.id, 'kick', 'auto', member.id, 'Anti-Raid: Kick junges Konto');
    } catch (err) {
      client.logger.warn(`Anti-Raid Kick fehlgeschlagen: ${err.message}`);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Permission-Monitoring (leicht): Vergabe von Verwaltungsrollen
 * ------------------------------------------------------------------ */

async function handleMemberUpdate(client, oldMember, newMember) {
  const guild = newMember.guild;
  if (!guild || !client.config.isEnabled(guild.id, MODULE)) return;
  if (oldMember.roles.cache.size === newMember.roles.cache.size) return;

  const added = newMember.roles.cache.filter((r) => !oldMember.roles.cache.has(r.id));
  if (!added.size) return;

  const adminRoles = added.filter((r) => r.permissions.has(PermissionFlagsBits.Administrator));
  if (!adminRoles.size) return;

  const cfg = getCfg(client, guild.id);
  const names = adminRoles.map((r) => `@${r.name}`).join(', ');
  await sendToChannel(client, cfg.logChannel, {
    embeds: [
      embed({
        title: '🔐 Rollenänderung',
        description: `<@${newMember.id}> hat Verwaltungsrolle(n) erhalten: ${names}`,
        color: theme.info,
        timestamp: true,
      }),
    ],
  });
  await logAction(client, guild.id, 'role_grant', 'auto', newMember.id, `Verwaltungsrolle vergeben: ${names}`);
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

async function handleWarn(client, interaction) {
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();
  const teamRoles = client.config.get(guild.id, 'crm', 'teamRoles', []) || [];

  if (sub === 'geben') {
    const member = interaction.options.getMember('mitglied');
    if (!member) return interaction.reply({ embeds: [error('Mitglied nicht gefunden.')], flags: MessageFlags.Ephemeral });
    if (isTeamMember(member, teamRoles)) return interaction.reply({ embeds: [error('Teammitglieder können nicht verwarnt werden.')], flags: MessageFlags.Ephemeral });

    const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
    try {
      const res = await client.db
        .prepare('INSERT INTO warnings (guild_id, user_id, moderator_id, reason, created_at) VALUES (?,?,?,?,?) RETURNING id')
        .run(guild.id, member.id, interaction.user.id, reason, Date.now());
      const id = res.lastInsertRowid;
      await logAction(client, guild.id, 'warn', interaction.user.id, member.id, reason);
      const count = await countWarnings(client, guild.id, member.id);
      const cfg = getCfg(client, guild.id);

      await sendToChannel(client, cfg.logChannel, {
        embeds: [
          embed({
            title: '⚠️ Verwarnung',
            description: `<@${member.id}> wurde verwarnt.`,
            color: theme.warning,
            fields: [
              { name: 'Grund', value: truncate(reason, 1024) },
              { name: 'Verwarnungen gesamt', value: String(count), inline: true },
              { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
            ],
            timestamp: true,
          }),
        ],
      });

      return interaction.reply({
        embeds: [success(`<@${member.id}> wurde verwarnt (ID \`${id}\`). Grund: ${truncate(reason, 200)}`)],
        flags: MessageFlags.Ephemeral,
      });
    } catch (err) {
      client.logger.error(`warn geben fehlgeschlagen: ${err.message}`);
      return interaction.reply({ embeds: [error('Verwarnung konnte nicht gespeichert werden.')], flags: MessageFlags.Ephemeral });
    }
  }

  if (sub === 'liste') {
    const member = interaction.options.getMember('mitglied');
    if (!member) return interaction.reply({ embeds: [error('Mitglied nicht gefunden.')], flags: MessageFlags.Ephemeral });
    const rows = await client.db
      .prepare('SELECT id, moderator_id, reason, created_at FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 20')
      .all(guild.id, member.id);
    if (!rows.length) return interaction.reply({ embeds: [info(`<@${member.id}> hat keine Verwarnungen.`)], flags: MessageFlags.Ephemeral });

    const lines = rows.map(
      (r) => `**#${r.id}** • ${truncate(r.reason || '—', 80)} • von <@${r.moderator_id}> • ${discordTimestamp(r.created_at, 'R')}`
    );
    return interaction.reply({
      embeds: [embed({ title: `Verwarnungen von ${member.user.username}`, description: lines.join('\n'), color: theme.primary })],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'entfernen') {
    const id = interaction.options.getInteger('id');
    const row = await client.db.prepare('SELECT id, user_id FROM warnings WHERE id = ? AND guild_id = ?').get(id, guild.id);
    if (!row) return interaction.reply({ embeds: [error('Verwarnung nicht gefunden.')], flags: MessageFlags.Ephemeral });
    await client.db.prepare('DELETE FROM warnings WHERE id = ? AND guild_id = ?').run(id, guild.id);
    await logAction(client, guild.id, 'warn_remove', interaction.user.id, row.user_id, `Verwarnung #${id} entfernt`);
    return interaction.reply({ embeds: [success(`Verwarnung #${id} wurde entfernt.`)], flags: MessageFlags.Ephemeral });
  }
}

async function handleTimeout(client, interaction) {
  const guild = interaction.guild;
  const member = interaction.options.getMember('mitglied');
  const minutes = interaction.options.getInteger('minuten');
  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  if (!member) return interaction.reply({ embeds: [error('Mitglied nicht gefunden.')], flags: MessageFlags.Ephemeral });
  if (!member.moderatable) return interaction.reply({ embeds: [error('Ich kann dieses Mitglied nicht stummschalten (Rollen-Hierarchie).')], flags: MessageFlags.Ephemeral });

  try {
    await member.timeout(minutes * 60000, `${reason} (durch ${interaction.user.tag})`);
    await logAction(client, guild.id, 'timeout', interaction.user.id, member.id, `${minutes} Min.: ${reason}`);
    const cfg = getCfg(client, guild.id);
    await sendToChannel(client, cfg.logChannel, {
      embeds: [
        embed({
          title: '⏱️ Timeout',
          description: `<@${member.id}> wurde für ${minutes} Minuten stummgeschaltet.`,
          color: theme.warning,
          fields: [
            { name: 'Grund', value: truncate(reason, 1024) },
            { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ],
          timestamp: true,
        }),
      ],
    });
    return interaction.reply({ embeds: [success(`<@${member.id}> wurde für ${minutes} Minuten stummgeschaltet.`)], flags: MessageFlags.Ephemeral });
  } catch (err) {
    client.logger.error(`timeout fehlgeschlagen: ${err.message}`);
    return interaction.reply({ embeds: [error('Timeout konnte nicht ausgeführt werden.')], flags: MessageFlags.Ephemeral });
  }
}

async function handleKick(client, interaction) {
  const guild = interaction.guild;
  const member = interaction.options.getMember('mitglied');
  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  if (!member) return interaction.reply({ embeds: [error('Mitglied nicht gefunden.')], flags: MessageFlags.Ephemeral });
  if (!member.kickable) return interaction.reply({ embeds: [error('Ich kann dieses Mitglied nicht kicken (Rollen-Hierarchie).')], flags: MessageFlags.Ephemeral });

  try {
    await member.kick(`${reason} (durch ${interaction.user.tag})`);
    await logAction(client, guild.id, 'kick', interaction.user.id, member.id, reason);
    const cfg = getCfg(client, guild.id);
    await sendToChannel(client, cfg.logChannel, {
      embeds: [
        embed({
          title: '👢 Kick',
          description: `<@${member.id}> wurde vom Server entfernt.`,
          color: theme.danger,
          fields: [
            { name: 'Grund', value: truncate(reason, 1024) },
            { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ],
          timestamp: true,
        }),
      ],
    });
    return interaction.reply({ embeds: [success(`<@${member.id}> wurde gekickt.`)], flags: MessageFlags.Ephemeral });
  } catch (err) {
    client.logger.error(`kick fehlgeschlagen: ${err.message}`);
    return interaction.reply({ embeds: [error('Kick konnte nicht ausgeführt werden.')], flags: MessageFlags.Ephemeral });
  }
}

async function handleBan(client, interaction) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('mitglied');
  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  if (!user) return interaction.reply({ embeds: [error('Mitglied nicht gefunden.')], flags: MessageFlags.Ephemeral });

  try {
    await guild.members.ban(user.id, { reason: `${reason} (durch ${interaction.user.tag})` });
    await logAction(client, guild.id, 'ban', interaction.user.id, user.id, reason);
    const cfg = getCfg(client, guild.id);
    await sendToChannel(client, cfg.logChannel, {
      embeds: [
        embed({
          title: '🔨 Bann',
          description: `<@${user.id}> wurde gebannt.`,
          color: theme.danger,
          fields: [
            { name: 'Grund', value: truncate(reason, 1024) },
            { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ],
          timestamp: true,
        }),
      ],
    });
    return interaction.reply({ embeds: [success(`<@${user.id}> wurde gebannt.`)], flags: MessageFlags.Ephemeral });
  } catch (err) {
    client.logger.error(`ban fehlgeschlagen: ${err.message}`);
    return interaction.reply({ embeds: [error('Bann konnte nicht ausgeführt werden.')], flags: MessageFlags.Ephemeral });
  }
}

async function handleModlogs(client, interaction) {
  const guild = interaction.guild;
  const target = interaction.options.getUser('mitglied');
  let rows;
  if (target) {
    rows = await client.db
      .prepare('SELECT action, moderator_id, target_id, reason, created_at FROM moderation_log WHERE guild_id = ? AND target_id = ? ORDER BY id DESC LIMIT 15')
      .all(guild.id, target.id);
  } else {
    rows = await client.db
      .prepare('SELECT action, moderator_id, target_id, reason, created_at FROM moderation_log WHERE guild_id = ? ORDER BY id DESC LIMIT 15')
      .all(guild.id);
  }
  if (!rows.length) return interaction.reply({ embeds: [info('Keine Moderations-Einträge vorhanden.')], flags: MessageFlags.Ephemeral });

  const lines = rows.map((r) => {
    const tgt = r.target_id ? `<@${r.target_id}>` : '—';
    const mod = r.moderator_id && r.moderator_id !== 'auto' ? `<@${r.moderator_id}>` : 'Auto';
    return `**\`${r.action}\`** • ${tgt} • ${truncate(r.reason || '—', 60)} • ${mod} • ${discordTimestamp(r.created_at, 'R')}`;
  });
  return interaction.reply({
    embeds: [embed({ title: '📋 Moderations-Log', description: lines.join('\n'), color: theme.primary })],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleFilter(client, interaction) {
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();
  const cfg = getCfg(client, guild.id);
  const words = Array.isArray(cfg.blockedWords) ? [...cfg.blockedWords] : [];

  if (sub === 'liste') {
    if (!words.length) return interaction.reply({ embeds: [info('Der Wort-Filter ist leer.')], flags: MessageFlags.Ephemeral });
    return interaction.reply({
      embeds: [embed({ title: '🚫 Wort-Filter', description: words.map((w) => `• \`${w}\``).join('\n'), color: theme.primary })],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'hinzufuegen') {
    const wort = (interaction.options.getString('wort') || '').trim().toLowerCase();
    if (!wort) return interaction.reply({ embeds: [error('Ungültiges Wort.')], flags: MessageFlags.Ephemeral });
    if (words.includes(wort)) return interaction.reply({ embeds: [info(`\`${wort}\` ist bereits im Filter.`)], flags: MessageFlags.Ephemeral });
    words.push(wort);
    await client.config.set(guild.id, MODULE, 'blockedWords', words);
    await logAction(client, guild.id, 'filter_add', interaction.user.id, null, `Wort hinzugefügt: ${wort}`);
    return interaction.reply({ embeds: [success(`\`${wort}\` wurde zum Filter hinzugefügt.`)], flags: MessageFlags.Ephemeral });
  }

  if (sub === 'entfernen') {
    const wort = (interaction.options.getString('wort') || '').trim().toLowerCase();
    if (!words.includes(wort)) return interaction.reply({ embeds: [info(`\`${wort}\` ist nicht im Filter.`)], flags: MessageFlags.Ephemeral });
    const next = words.filter((w) => w !== wort);
    await client.config.set(guild.id, MODULE, 'blockedWords', next);
    await logAction(client, guild.id, 'filter_remove', interaction.user.id, null, `Wort entfernt: ${wort}`);
    return interaction.reply({ embeds: [success(`\`${wort}\` wurde aus dem Filter entfernt.`)], flags: MessageFlags.Ephemeral });
  }
}

async function handleSetup(client, interaction) {
  const guild = interaction.guild;
  const updates = {};

  const logChannel = interaction.options.getChannel('logChannel');
  const alertChannel = interaction.options.getChannel('alertChannel');
  updates.logChannel = logChannel ? logChannel.id : null;
  updates.alertChannel = alertChannel ? alertChannel.id : null;

  const antiRaid = interaction.options.getBoolean('antiRaid');
  if (antiRaid !== null) updates.antiRaidEnabled = antiRaid;
  const maxMentions = interaction.options.getInteger('maxMentions');
  if (maxMentions !== null) updates.maxMentions = maxMentions;
  const maxLinkCount = interaction.options.getInteger('maxLinkCount');
  if (maxLinkCount !== null) updates.maxLinkCount = maxLinkCount;
  const minAccountAgeDays = interaction.options.getInteger('minAccountAgeDays');
  if (minAccountAgeDays !== null) updates.minAccountAgeDays = minAccountAgeDays;
  const autoTimeoutMinutes = interaction.options.getInteger('autoTimeoutMinutes');
  if (autoTimeoutMinutes !== null) updates.autoTimeoutMinutes = autoTimeoutMinutes;

  await client.config.setMany(guild.id, MODULE, updates);
  await logAction(client, guild.id, 'setup', interaction.user.id, null, 'Moderations-Einstellungen aktualisiert');

  const summary = Object.entries(updates)
    .map(([k, v]) => `• **${k}**: ${v === null ? '—' : v}`)
    .join('\n');
  return interaction.reply({
    embeds: [success(`Einstellungen gespeichert:\n${summary}`, '✅ Moderation konfiguriert')],
    flags: MessageFlags.Ephemeral,
  });
}

/* ------------------------------------------------------------------ *
 * Definition der Slash-Commands
 * ------------------------------------------------------------------ */

const commands = [
  {
    data: new SlashCommandBuilder()
      .setName('warn')
      .setDescription('Verwarnungen verwalten')
      .addSubcommand((s) =>
        s
          .setName('geben')
          .setDescription('Verwarnt ein Mitglied')
          .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
          .addStringOption((o) => o.setName('grund').setDescription('Grund der Verwarnung').setMaxLength(500))
      )
      .addSubcommand((s) =>
        s
          .setName('liste')
          .setDescription('Verwarnungen eines Mitglieds anzeigen')
          .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
      )
      .addSubcommand((s) =>
        s
          .setName('entfernen')
          .setDescription('Entfernt eine Verwarnung')
          .addIntegerOption((o) => o.setName('id').setDescription('Verwarnungs-ID').setRequired(true))
      ),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleWarn(client, interaction);
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('timeout')
      .setDescription('Schaltet ein Mitglied temporär stumm')
      .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
      .addIntegerOption((o) => o.setName('minuten').setDescription('Dauer in Minuten').setRequired(true).setMinValue(1).setMaxValue(40320))
      .addStringOption((o) => o.setName('grund').setDescription('Grund').setMaxLength(500)),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleTimeout(client, interaction);
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('kick')
      .setDescription('Entfernt ein Mitglied vom Server')
      .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
      .addStringOption((o) => o.setName('grund').setDescription('Grund').setMaxLength(500)),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleKick(client, interaction);
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('ban')
      .setDescription('Bannt ein Mitglied')
      .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
      .addStringOption((o) => o.setName('grund').setDescription('Grund').setMaxLength(500)),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleBan(client, interaction);
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('modlogs')
      .setDescription('Zeigt die letzten Moderations-Einträge')
      .addUserOption((o) => o.setName('mitglied').setDescription('Optional: nur Einträge zu diesem Mitglied')),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleModlogs(client, interaction);
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('filter')
      .setDescription('Wort-Filter verwalten')
      .addSubcommand((s) => s.setName('liste').setDescription('Zeigt alle gefilterten Wörter'))
      .addSubcommand((s) =>
        s
          .setName('hinzufuegen')
          .setDescription('Fügt ein Wort zum Filter hinzu')
          .addStringOption((o) => o.setName('wort').setDescription('Wort').setRequired(true).setMaxLength(100))
      )
      .addSubcommand((s) =>
        s
          .setName('entfernen')
          .setDescription('Entfernt ein Wort aus dem Filter')
          .addStringOption((o) => o.setName('wort').setDescription('Wort').setRequired(true).setMaxLength(100))
      ),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleFilter(client, interaction);
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName('moderation')
      .setDescription('Moderation & Sicherheit konfigurieren')
      .addSubcommand((s) =>
        s
          .setName('setup')
          .setDescription('Legt Log-/Alert-Kanal und Sicherheitseinstellungen fest')
          .addChannelOption((o) => o.setName('logchannel').setDescription('Kanal für Moderations-Logs').setRequired(true))
          .addChannelOption((o) => o.setName('alertchannel').setDescription('Kanal für Sicherheits-Alarme').setRequired(true))
          .addBooleanOption((o) => o.setName('antiraid').setDescription('Anti-Raid aktivieren'))
          .addIntegerOption((o) => o.setName('maxmentions').setDescription('Max. Erwähnungen pro Nachricht').setMinValue(0))
          .addIntegerOption((o) => o.setName('maxlinkcount').setDescription('Max. Links pro Nachricht').setMinValue(0))
          .addIntegerOption((o) => o.setName('minaccountagedays').setDescription('Min. Kontoalter (Tage) bei Anti-Raid').setMinValue(0))
          .addIntegerOption((o) => o.setName('autotimeoutminutes').setDescription('Timeout-Dauer (Min.) bei Eskalation').setMinValue(1))
      ),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleSetup(client, interaction);
    },
  },
];

/* ------------------------------------------------------------------ *
 * Events
 * ------------------------------------------------------------------ */

const events = [
  {
    name: Events.MessageCreate,
    async execute(client, message) {
      try {
        if (!message.guild || message.author?.bot) return;
        if (!client.config.isEnabled(message.guild.id, MODULE)) return;
        const member = message.member;
        if (!member) return;
        if (isStaff(client, member)) return;

        const cfg = getCfg(client, message.guild.id);
        const reasons = analyzeMessage(message, cfg);
        if (!reasons.length) return;
        await handleViolation(client, message, cfg, reasons);
      } catch (err) {
        client.logger.error(`messageCreate (moderation): ${err.message}`);
      }
    },
  },
  {
    name: Events.GuildMemberAdd,
    async execute(client, member) {
      try {
        await handleMemberAdd(client, member);
      } catch (err) {
        client.logger.error(`guildMemberAdd (moderation): ${err.message}`);
      }
    },
  },
  {
    name: Events.GuildMemberUpdate,
    async execute(client, oldMember, newMember) {
      try {
        await handleMemberUpdate(client, oldMember, newMember);
      } catch (err) {
        client.logger.error(`guildMemberUpdate (moderation): ${err.message}`);
      }
    },
  },
];

module.exports = { name: MODULE, commands, buttons: [], selects: [], modals: [], events };
