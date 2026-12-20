// moderation.js — Gruppe "moderation": Verwarnungen, Timeout/Kick/Ban,
// Moderations-Log, Wort-Filter und Sicherheitseinstellungen (Anti-Raid, Auto-Mod).
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import { ChannelType } from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info, warn } from '../../../utils/wbEmbeds.js';
import { denyEmbed, hasAdminPermission, isOwner, isTeamMember } from '../../../utils/wbPermission.js';
import { getModule, setMany, set as setConfig } from '../../../services/wbConfig.js';
import {
  addModerationWarning, listModerationWarnings, countModerationWarnings, removeModerationWarning,
  addModerationLog, listModerationLog,
} from '../../../services/weitblickService.js';
import { increment } from '../../../services/wbAnalytics.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { truncate, discordTimestamp } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'moderation';
const MODULE = 'moderation';

/* ----------------------------- Hilfsfunktionen ---------------------------- */

/** Ephemere Bearbeitung der (bereits verzögerten) Antwort. */
function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

/** Teamprüfung: Administrator/Owner ODER Mitglied einer CRM-Teamrolle. */
export async function isStaffMember(member) {
  if (!member) return false;
  if (hasAdminPermission(member)) return true;
  const teamRoles = (await getModule(member.guild.id, 'crm')).teamRoles || [];
  return isTeamMember(member, teamRoles);
}

/** Sendet ein Payload an einen Kanal (robust, ohne zu werfen). */
export async function sendToChannel(client, channelId, payload) {
  if (!channelId) return null;
  try {
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch && typeof ch.send === 'function') return await ch.send(payload);
  } catch (err) {
    logger.warn(`[Weitblick][moderation] Konnte Kanal nicht bespielen: ${err.message}`);
  }
  return null;
}

/** Schreibt einen Moderations-Log-Eintrag und zählt die Metrik. */
export async function logAction(client, guildId, action, moderatorId, targetId, reason) {
  try {
    await addModerationLog(guildId, { action, moderatorId: moderatorId || null, targetId: targetId || null, reason: reason || null });
    await increment(client, guildId, 'mod_action');
  } catch (err) {
    logger.error(`[Weitblick][moderation] Log-Schreibfehler: ${err.message}`);
  }
}

/* ----------------------- Muster der Inhaltserkennung ---------------------- */

const LINK_REGEX = /https?:\/\/[^\s<>]+/gi;
const INVITE_REGEX = /(discord\.gg|discord(?:app)?\.com\/invite)\/[a-z0-9-]+/i;
const SHORTENER_REGEX = /(bit\.ly|tinyurl\.com|t\.co\/|cutt\.ly|is\.gd|shorturl\.at|rb\.gy|rebrand\.ly)/i;
const SCAM_REGEX = /(free\s*nitro|nitro\s*gift|steam\s*gift|steam\s*community\s*gift|free\s*robux|kostenlos(?:es)?\s*nitro|gift\s*card|airdrop)/i;
const REPEAT_CHAR_REGEX = /(.)\1{7,}/;
const REPEAT_WORD_REGEX = /(\b\w+\b)(?:\s+\1){4,}/i;

/** Prüft eine Nachricht auf Regelverstöße (leer = unauffällig). */
export function analyzeMessage(message, cfg) {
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
export async function handleViolation(client, message, cfg, reasons) {
  const guild = message.guild;
  const member = message.member;
  const reasonText = reasons.join('; ');

  try {
    if (message.deletable) await message.delete();
  } catch (err) {
    logger.warn(`[Weitblick][moderation] Nachricht konnte nicht gelöscht werden: ${err.message}`);
  }

  try {
    const notice = await message.channel.send({
      content: `⚠️ <@${message.author.id}>, deine Nachricht wurde entfernt: ${truncate(reasonText, 200)}`,
    });
    setTimeout(() => notice.delete().catch(() => {}), 8000);
  } catch {
    /* Kanal nicht beschreibbar – ignorieren */
  }

  try {
    await addModerationWarning(guild.id, {
      userId: message.author.id,
      moderatorId: 'auto',
      reason: `Auto-Moderation: ${reasonText}`,
    });
  } catch (err) {
    logger.error(`[Weitblick][moderation] Warnung konnte nicht gespeichert werden: ${err.message}`);
  }

  await logAction(client, guild.id, 'delete_spam', 'auto', message.author.id, reasonText);

  const logEmbed = embed({
    title: '🧹 Auto-Moderation',
    description: `Nachricht von <@${message.author.id}> in <#${message.channel.id}> entfernt.`,
    color: WB_THEME.warning,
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
  const count = await countModerationWarnings(guild.id, message.author.id);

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
            color: WB_THEME.danger,
            timestamp: true,
          }),
        ],
      });
    } catch (err) {
      logger.warn(`[Weitblick][moderation] Automatischer Timeout fehlgeschlagen: ${err.message}`);
    }
  }
}

/** Löst ein Mitglied robust über Options-Cache oder Fetch auf. */
async function resolveMember(interaction, name) {
  const cached = interaction.options.getMember(name);
  if (cached) return cached;
  const user = interaction.options.getUser(name);
  if (!user) return null;
  return interaction.guild.members.fetch(user.id).catch(() => null);
}

/* -------------------------------- Subcommands ----------------------------- */

async function handleWarn(interaction, guildId) {
  const member = await resolveMember(interaction, 'mitglied');
  if (!member) return reply(interaction, error('Mitglied nicht gefunden.'));
  if (await isStaffMember(member)) return reply(interaction, error('Teammitglieder können nicht verwarnt werden.'));

  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  const warning = await addModerationWarning(guildId, {
    userId: member.id,
    moderatorId: interaction.user.id,
    reason,
  });
  await logAction(interaction.client, guildId, 'warn', interaction.user.id, member.id, reason);

  const count = await countModerationWarnings(guildId, member.id);
  const cfg = await getModule(guildId, MODULE);

  await sendToChannel(interaction.client, cfg.logChannel, {
    embeds: [
      embed({
        title: '⚠️ Verwarnung',
        description: `<@${member.id}> wurde verwarnt.`,
        color: WB_THEME.warning,
        fields: [
          { name: 'Grund', value: truncate(reason, 1024) },
          { name: 'Verwarnungen gesamt', value: String(count), inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
        ],
        timestamp: true,
      }),
    ],
  });

  return reply(interaction, success(`<@${member.id}> wurde verwarnt (ID \`${warning.id}\`). Grund: ${truncate(reason, 200)}`));
}

async function handleWarnList(interaction, guildId) {
  const member = await resolveMember(interaction, 'mitglied');
  if (!member) return reply(interaction, error('Mitglied nicht gefunden.'));

  const rows = await listModerationWarnings(guildId, member.id, 20);
  if (!rows.length) return reply(interaction, info(`<@${member.id}> hat keine Verwarnungen.`));

  const lines = rows.map(
    (r) => `**#${r.id}** • ${truncate(r.reason || '—', 80)} • von ${r.moderatorId === 'auto' ? 'Auto' : `<@${r.moderatorId}>`} • ${discordTimestamp(r.createdAt, 'R')}`
  );
  return reply(interaction, embed({ title: `Verwarnungen von ${member.user.username}`, description: lines.join('\n') }));
}

async function handleWarnRemove(interaction, guildId) {
  const id = interaction.options.getInteger('id');
  const removed = await removeModerationWarning(guildId, id);
  if (!removed) return reply(interaction, error('Verwarnung nicht gefunden.'));
  await logAction(interaction.client, guildId, 'warn_remove', interaction.user.id, removed.userId, `Verwarnung #${id} entfernt`);
  return reply(interaction, success(`Verwarnung #${id} wurde entfernt.`));
}

async function handleTimeout(interaction, guildId) {
  const member = await resolveMember(interaction, 'mitglied');
  const minutes = interaction.options.getInteger('minuten');
  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  if (!member) return reply(interaction, error('Mitglied nicht gefunden.'));
  if (!member.moderatable) return reply(interaction, error('Ich kann dieses Mitglied nicht stummschalten (Rollen-Hierarchie).'));

  try {
    await member.timeout(minutes * 60000, `${reason} (durch ${interaction.user.tag})`);
    await logAction(interaction.client, guildId, 'timeout', interaction.user.id, member.id, `${minutes} Min.: ${reason}`);
    const cfg = await getModule(guildId, MODULE);
    await sendToChannel(interaction.client, cfg.logChannel, {
      embeds: [
        embed({
          title: '⏱️ Timeout',
          description: `<@${member.id}> wurde für ${minutes} Minuten stummgeschaltet.`,
          color: WB_THEME.warning,
          fields: [
            { name: 'Grund', value: truncate(reason, 1024) },
            { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ],
          timestamp: true,
        }),
      ],
    });
    return reply(interaction, success(`<@${member.id}> wurde für ${minutes} Minuten stummgeschaltet.`));
  } catch (err) {
    logger.error(`[Weitblick][moderation] timeout fehlgeschlagen: ${err.message}`);
    return reply(interaction, error('Timeout konnte nicht ausgeführt werden.'));
  }
}

async function handleKick(interaction, guildId) {
  const member = await resolveMember(interaction, 'mitglied');
  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  if (!member) return reply(interaction, error('Mitglied nicht gefunden.'));
  if (!member.kickable) return reply(interaction, error('Ich kann dieses Mitglied nicht kicken (Rollen-Hierarchie).'));

  try {
    await member.kick(`${reason} (durch ${interaction.user.tag})`);
    await logAction(interaction.client, guildId, 'kick', interaction.user.id, member.id, reason);
    const cfg = await getModule(guildId, MODULE);
    await sendToChannel(interaction.client, cfg.logChannel, {
      embeds: [
        embed({
          title: '👢 Kick',
          description: `<@${member.id}> wurde vom Server entfernt.`,
          color: WB_THEME.danger,
          fields: [
            { name: 'Grund', value: truncate(reason, 1024) },
            { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ],
          timestamp: true,
        }),
      ],
    });
    return reply(interaction, success(`<@${member.id}> wurde gekickt.`));
  } catch (err) {
    logger.error(`[Weitblick][moderation] kick fehlgeschlagen: ${err.message}`);
    return reply(interaction, error('Kick konnte nicht ausgeführt werden.'));
  }
}

async function handleBan(interaction, guildId) {
  const user = interaction.options.getUser('mitglied');
  const reason = interaction.options.getString('grund') || 'Kein Grund angegeben';
  if (!user) return reply(interaction, error('Mitglied nicht gefunden.'));

  try {
    await interaction.guild.members.ban(user.id, { reason: `${reason} (durch ${interaction.user.tag})` });
    await logAction(interaction.client, guildId, 'ban', interaction.user.id, user.id, reason);
    const cfg = await getModule(guildId, MODULE);
    await sendToChannel(interaction.client, cfg.logChannel, {
      embeds: [
        embed({
          title: '🔨 Bann',
          description: `<@${user.id}> wurde gebannt.`,
          color: WB_THEME.danger,
          fields: [
            { name: 'Grund', value: truncate(reason, 1024) },
            { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ],
          timestamp: true,
        }),
      ],
    });
    return reply(interaction, success(`<@${user.id}> wurde gebannt.`));
  } catch (err) {
    logger.error(`[Weitblick][moderation] ban fehlgeschlagen: ${err.message}`);
    return reply(interaction, error('Bann konnte nicht ausgeführt werden.'));
  }
}

async function handleModlogs(interaction, guildId) {
  const target = interaction.options.getUser('mitglied');
  const rows = await listModerationLog(guildId, { targetId: target ? target.id : null, limit: 15 });
  if (!rows.length) return reply(interaction, info('Keine Moderations-Einträge vorhanden.'));

  const lines = rows.map((r) => {
    const tgt = r.targetId ? `<@${r.targetId}>` : '—';
    const mod = r.moderatorId && r.moderatorId !== 'auto' ? `<@${r.moderatorId}>` : 'Auto';
    return `**\`${r.action}\`** • ${tgt} • ${truncate(r.reason || '—', 60)} • ${mod} • ${discordTimestamp(r.createdAt, 'R')}`;
  });
  return reply(interaction, embed({ title: '📋 Moderations-Log', description: lines.join('\n') }));
}

async function handleFilterList(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  const words = Array.isArray(cfg.blockedWords) ? cfg.blockedWords : [];
  if (!words.length) return reply(interaction, info('Der Wort-Filter ist leer.'));
  return reply(interaction, embed({ title: '🚫 Wort-Filter', description: words.map((w) => `• \`${w}\``).join('\n') }));
}

async function handleFilterAdd(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  const words = Array.isArray(cfg.blockedWords) ? [...cfg.blockedWords] : [];
  const wort = (interaction.options.getString('wort') || '').trim().toLowerCase();
  if (!wort) return reply(interaction, error('Ungültiges Wort.'));
  if (words.includes(wort)) return reply(interaction, info(`\`${wort}\` ist bereits im Filter.`));
  words.push(wort);
  await setConfig(guildId, MODULE, 'blockedWords', words);
  await logAction(interaction.client, guildId, 'filter_add', interaction.user.id, null, `Wort hinzugefügt: ${wort}`);
  return reply(interaction, success(`\`${wort}\` wurde zum Filter hinzugefügt.`));
}

async function handleFilterRemove(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  const words = Array.isArray(cfg.blockedWords) ? [...cfg.blockedWords] : [];
  const wort = (interaction.options.getString('wort') || '').trim().toLowerCase();
  if (!words.includes(wort)) return reply(interaction, info(`\`${wort}\` ist nicht im Filter.`));
  const next = words.filter((w) => w !== wort);
  await setConfig(guildId, MODULE, 'blockedWords', next);
  await logAction(interaction.client, guildId, 'filter_remove', interaction.user.id, null, `Wort entfernt: ${wort}`);
  return reply(interaction, success(`\`${wort}\` wurde aus dem Filter entfernt.`));
}

async function handleSetup(interaction, guildId) {
  const updates = {};

  const logChannel = interaction.options.getChannel('log_kanal');
  const alertChannel = interaction.options.getChannel('alert_kanal');
  if (logChannel) updates.logChannel = logChannel.id;
  if (alertChannel) updates.alertChannel = alertChannel.id;

  const antiRaid = interaction.options.getBoolean('anti_raid');
  if (antiRaid !== null) updates.antiRaidEnabled = antiRaid;
  const maxMentions = interaction.options.getInteger('max_erwaehnungen');
  if (maxMentions !== null) updates.maxMentions = maxMentions;
  const maxLinkCount = interaction.options.getInteger('max_links');
  if (maxLinkCount !== null) updates.maxLinkCount = maxLinkCount;
  const minAccountAgeDays = interaction.options.getInteger('min_kontoalter_tage');
  if (minAccountAgeDays !== null) updates.minAccountAgeDays = minAccountAgeDays;
  const autoTimeoutMinutes = interaction.options.getInteger('auto_timeout_minuten');
  if (autoTimeoutMinutes !== null) updates.autoTimeoutMinutes = autoTimeoutMinutes;

  await setMany(guildId, MODULE, updates);
  await logAction(interaction.client, guildId, 'setup', interaction.user.id, null, 'Moderations-Einstellungen aktualisiert');

  const summary = Object.entries(updates)
    .map(([k, v]) => `• **${k}**: ${v === null ? '—' : v}`)
    .join('\n');
  return reply(interaction, success(`Einstellungen gespeichert:\n${summary}`, '✅ Moderation konfiguriert'));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Moderation & Sicherheit');
    g.addSubcommand((sc) =>
      sc
        .setName('verwarnen')
        .setDescription('Verwarnt ein Mitglied')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
        .addStringOption((o) => o.setName('grund').setDescription('Grund der Verwarnung').setMaxLength(500))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('verwarnungen')
        .setDescription('Verwarnungen eines Mitglieds anzeigen')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('verwarnung-entfernen')
        .setDescription('Entfernt eine Verwarnung')
        .addIntegerOption((o) => o.setName('id').setDescription('Verwarnungs-ID').setRequired(true))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('timeout')
        .setDescription('Schaltet ein Mitglied temporär stumm')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
        .addIntegerOption((o) => o.setName('minuten').setDescription('Dauer in Minuten').setRequired(true).setMinValue(1).setMaxValue(40320))
        .addStringOption((o) => o.setName('grund').setDescription('Grund').setMaxLength(500))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('kick')
        .setDescription('Entfernt ein Mitglied vom Server')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
        .addStringOption((o) => o.setName('grund').setDescription('Grund').setMaxLength(500))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('ban')
        .setDescription('Bannt ein Mitglied')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true))
        .addStringOption((o) => o.setName('grund').setDescription('Grund').setMaxLength(500))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('modlogs')
        .setDescription('Zeigt die letzten Moderations-Einträge')
        .addUserOption((o) => o.setName('mitglied').setDescription('Optional: nur Einträge zu diesem Mitglied'))
    );
    g.addSubcommand((sc) => sc.setName('filter-liste').setDescription('Zeigt alle gefilterten Wörter'));
    g.addSubcommand((sc) =>
      sc
        .setName('filter-hinzufuegen')
        .setDescription('Fügt ein Wort zum Filter hinzu')
        .addStringOption((o) => o.setName('wort').setDescription('Wort').setRequired(true).setMaxLength(100))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('filter-entfernen')
        .setDescription('Entfernt ein Wort aus dem Filter')
        .addStringOption((o) => o.setName('wort').setDescription('Wort').setRequired(true).setMaxLength(100))
    );
    g.addSubcommand((sc) =>
      sc
        .setName('setup')
        .setDescription('Legt Log-/Alert-Kanal und Sicherheitseinstellungen fest')
        .addChannelOption((o) =>
          o
            .setName('log_kanal')
            .setDescription('Kanal für Moderations-Logs')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
        )
        .addChannelOption((o) =>
          o
            .setName('alert_kanal')
            .setDescription('Kanal für Sicherheits-Alarme')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
        )
        .addBooleanOption((o) => o.setName('anti_raid').setDescription('Anti-Raid aktivieren'))
        .addIntegerOption((o) => o.setName('max_erwaehnungen').setDescription('Max. Erwähnungen pro Nachricht').setMinValue(0))
        .addIntegerOption((o) => o.setName('max_links').setDescription('Max. Links pro Nachricht').setMinValue(0))
        .addIntegerOption((o) => o.setName('min_kontoalter_tage').setDescription('Min. Kontoalter (Tage) bei Anti-Raid').setMinValue(0))
        .addIntegerOption((o) => o.setName('auto_timeout_minuten').setDescription('Timeout-Dauer (Min.) bei Eskalation').setMinValue(1))
    );
    return g;
  },

  async handle(interaction, client, sub) {
    if (!isOwner(interaction.user?.id) && !(await isStaffMember(interaction.member))) {
      return reply(interaction, denyEmbed('Nur Teammitglieder können die Moderation verwalten.'));
    }
    const guildId = interaction.guildId;

    try {
      switch (sub) {
        case 'verwarnen':
          return await handleWarn(interaction, guildId);
        case 'verwarnungen':
          return await handleWarnList(interaction, guildId);
        case 'verwarnung-entfernen':
          return await handleWarnRemove(interaction, guildId);
        case 'timeout':
          return await handleTimeout(interaction, guildId);
        case 'kick':
          return await handleKick(interaction, guildId);
        case 'ban':
          return await handleBan(interaction, guildId);
        case 'modlogs':
          return await handleModlogs(interaction, guildId);
        case 'filter-liste':
          return await handleFilterList(interaction, guildId);
        case 'filter-hinzufuegen':
          return await handleFilterAdd(interaction, guildId);
        case 'filter-entfernen':
          return await handleFilterRemove(interaction, guildId);
        case 'setup':
          return await handleSetup(interaction, guildId);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][moderation] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.'));
    }
  },
};

export { MODULE };
