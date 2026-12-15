// guildMemberAddWeitblick.js — Weitblick-Begrüßung, Invite-Erkennung und Herkunftsfrage.

import {
  Events, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder, ButtonBuilder, ButtonStyle,
} from 'discord.js';
import { getColor } from '../config/bot.js';
import { logger } from '../utils/logger.js';
import { getFromDb, setInDb } from '../utils/database.js';
import { getConfig, recordJoin } from '../services/weitblickService.js';
import { WB_LANGUAGES, WB_INVITE_SOURCES } from '../config/weitblick.js';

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

export default {
  name: Events.GuildMemberAdd,
  once: false,
  async execute(member) {
    try {
      const guild = member.guild;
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
