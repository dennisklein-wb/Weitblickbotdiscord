// guildMemberAddWeitblick.js — Weitblick-Begrüßung, Invite-Erkennung, Herkunftsfrage
// sowie das Willkommens-Modul (Auto-Rolle, öffentliche Nachricht, DM, Kontoalter-Hinweis).

import {
  Events, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder, ButtonBuilder, ButtonStyle,
} from 'discord.js';
import { getColor } from '../config/bot.js';
import { logger } from '../utils/logger.js';
import { getFromDb, setInDb } from '../utils/database.js';
import { info, warn } from '../utils/wbEmbeds.js';
import { getConfig, recordJoin, hasPreviousJoin, recordMemberEvent } from '../services/weitblickService.js';
import { increment } from '../services/wbAnalytics.js';
import { isEnabled, getModule } from '../services/wbConfig.js';
import { WB_LANGUAGES, WB_INVITE_SOURCES, WB_THEME } from '../config/weitblick.js';
import { buildWelcomeDm } from '../commands/Weitblick/modules/welcome.js';

async function detectInviteSource(guild) {
  try {
    const invites = await guild.invites.fetch();
    const currentUses = {};
    for (const inv of invites.values()) currentUses[inv.code] = inv.uses ?? 0;
    const cacheKey = `guild:${guild.id}:weitblick:invite_cache`;
    const previous = await getFromDb(cacheKey, null);
    await setInDb(cacheKey, { uses: currentUses, at: Date.now() });
    if (previous?.uses) {
      for (const [code, uses] of Object.entries(currentUses)) {
        if ((previous.uses[code] || 0) < uses) return code;
      }
    }
  } catch (e) {
    logger.debug(`[Weitblick] Invite-Erkennung fehlgeschlagen: ${e.message}`);
  }
  return null;
}

/** Lädt einen Kanal robust über Cache oder Fetch. */
async function fetchChannel(guild, id) {
  if (!id || !guild) return null;
  const cached = guild.channels.cache.get(id);
  if (cached) return cached;
  try {
    return await guild.channels.fetch(id);
  } catch {
    return null;
  }
}

/** Formatiert das Kontoalter in Tagen/Stunden. */
function formatAccountAge(createdTimestamp) {
  const ms = Date.now() - createdTimestamp;
  const days = Math.floor(ms / 86400000);
  if (days >= 1) return `${days} Tag${days === 1 ? '' : 'e'}`;
  const hours = Math.max(1, Math.floor(ms / 3600000));
  return `${hours} Stunde${hours === 1 ? '' : 'n'}`;
}

/** Vergibt eine Rolle still (Fehler werden protokolliert, nicht geworfen). */
async function assignRole(member, roleId) {
  try {
    const role = member.guild.roles.cache.get(roleId);
    if (!role) return;
    if (!member.roles.cache.has(roleId)) await member.roles.add(role, 'Automatische Rollenvergabe');
  } catch (e) {
    logger.warn(`[Weitblick] Auto-Rolle ${roleId} konnte nicht vergeben werden: ${e.message}`);
  }
}

/** Willkommens-Modul: Auto-Rolle, öffentliche Nachricht, DM, Kontoalter-Hinweis. */
async function runWelcomeModule(member) {
  const guild = member.guild;
  if (!(await isEnabled(guild.id, 'welcome'))) return;
  const cfg = await getModule(guild.id, 'welcome');

  const isRejoin = await hasPreviousJoin(guild.id, member.id);
  await recordMemberEvent(guild.id, { userId: member.id, type: isRejoin ? 'rejoin' : 'join' });

  if (cfg.autoRole) await assignRole(member, cfg.autoRole);

  if (cfg.welcomeChannel) {
    const channel = await fetchChannel(guild, cfg.welcomeChannel);
    if (channel && channel.isTextBased?.()) {
      const template = cfg.publicMessage || 'Willkommen {user} auf {server}! 🎉';
      const text = template
        .replace(/\{user\}/g, `<@${member.id}>`)
        .replace(/\{server\}/g, guild.name);
      const welcomeEmbed = new EmbedBuilder()
        .setColor(WB_THEME.primary)
        .setTitle(isRejoin ? '👋 Willkommen zurück!' : '🎉 Willkommen!')
        .setDescription(text)
        .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
        .setTimestamp();
      await channel.send({ content: `<@${member.id}>`, embeds: [welcomeEmbed] }).catch(() => {});
    }
  }

  if (cfg.dmEnabled) {
    try {
      await member.send({ embeds: [buildWelcomeDm(member, cfg)] });
    } catch {
      if (cfg.joinLogChannel) {
        const logChannel = await fetchChannel(guild, cfg.joinLogChannel);
        if (logChannel && logChannel.isTextBased?.()) {
          await logChannel
            .send({ embeds: [info(`Die Willkommens-DM an <@${member.id}> konnte nicht zugestellt werden (DMs geschlossen).`, 'ℹ️ DM-Hinweis')] })
            .catch(() => {});
        }
      }
    }
  }

  const minAge = Number(cfg.minAccountAgeDays) || 0;
  if (minAge > 0) {
    const ageDays = (Date.now() - member.user.createdTimestamp) / 86400000;
    if (ageDays < minAge && cfg.joinLogChannel) {
      const logChannel = await fetchChannel(guild, cfg.joinLogChannel);
      if (logChannel && logChannel.isTextBased?.()) {
        await logChannel
          .send({
            embeds: [
              warn(
                `Neues Mitglied **${member.user.tag}** (<@${member.id}>) hat ein Kontoalter von nur **${formatAccountAge(
                  member.user.createdTimestamp
                )}** (Minimum: ${minAge} Tage). Bitte manuell prüfen – es erfolgt kein automatischer Kick.`,
                '⚠️ Sicherheitshinweis'
              ),
            ],
          })
          .catch(() => {});
      }
    }
  }
}

export default {
  name: Events.GuildMemberAdd,
  once: false,
  async execute(member) {
    try {
      const guild = member.guild;

      // Aggregierte Analytics (unabhängig von der Onboarding-Aktivierung).
      if (await isEnabled(guild.id, 'analytics')) {
        await increment(member.client, guild.id, 'member_join').catch(() => {});
      }

      // Willkommens-Modul (eigenständig, per eigenem enabled-Flag steuerbar).
      await runWelcomeModule(member);

      const cfg = await getConfig(guild.id);
      if (!cfg.enabled) return;

      const code = await detectInviteSource(guild);
      const source = code && WB_INVITE_SOURCES[code] ? code : (code ? `INVITE:${code}` : 'UNKNOWN');
      await recordJoin(guild.id, { userId: member.id, source, viaInviteCode: code });

      if (cfg.onboarding.channelId) {
        const channel = guild.channels.cache.get(cfg.onboarding.channelId);
        if (channel) {
          const langMenu = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder().setCustomId('weitblick_onboard_lang').setPlaceholder('Sprache wählen...')
              .addOptions(Object.values(WB_LANGUAGES).map((l) => new StringSelectMenuOptionBuilder().setLabel(l.label).setValue(l.id).setEmoji(l.emoji))),
          );
          const originRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('weitblick_origin').setLabel('Herkunft angeben').setEmoji('🔗').setStyle(ButtonStyle.Secondary),
          );
          const embed = new EmbedBuilder().setColor(getColor('primary')).setTitle('Willkommen bei Weitblick')
            .setDescription(`${member}, schön, dass du da bist! Bitte richte dich kurz ein.${cfg.onboarding.rulesChannelId ? `\n\nRegeln: <#${cfg.onboarding.rulesChannelId}>` : ''}`);
          await channel.send({ content: member.toString(), embeds: [embed], components: [langMenu, originRow] }).catch(() => {});
        }
      }
    } catch (error) {
      logger.error('[Weitblick] guildMemberAdd Handler:', error);
    }
  },
};
