// guildMemberRemoveWeitblick.js — Aggregierte Analytics und Leave-Log beim Austritt.

import { Events, EmbedBuilder } from 'discord.js';
import { logger } from '../utils/logger.js';
import { increment } from '../services/wbAnalytics.js';
import { isEnabled, getModule } from '../services/wbConfig.js';
import { recordMemberEvent } from '../services/weitblickService.js';
import { WB_THEME } from '../config/weitblick.js';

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

export default {
  name: Events.GuildMemberRemove,
  once: false,
  async execute(member) {
    try {
      const guild = member.guild;

      if (await isEnabled(guild.id, 'analytics')) {
        await increment(member.client, guild.id, 'member_leave').catch(() => {});
      }

      if (!(await isEnabled(guild.id, 'welcome'))) return;
      const cfg = await getModule(guild.id, 'welcome');

      await recordMemberEvent(guild.id, { userId: member.id, type: 'leave' });

      if (!cfg.leaveLogChannel) return;
      const channel = await fetchChannel(guild, cfg.leaveLogChannel);
      if (!channel || !channel.isTextBased?.()) return;

      await channel
        .send({
          embeds: [
            new EmbedBuilder()
              .setColor(WB_THEME.neutral)
              .setTitle('👋 Mitglied verlassen')
              .setDescription(`**${member.user?.tag || member.displayName || 'Unbekannt'}** (<@${member.id}>) hat den Server verlassen.`)
              .setTimestamp(),
          ],
        })
        .catch(() => {});
    } catch (error) {
      logger.error('[Weitblick] guildMemberRemove Handler:', error);
    }
  },
};
