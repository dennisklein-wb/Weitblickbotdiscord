// guildMemberUpdateModerationWeitblick.js — Leichtes Permission-Monitoring.
// Meldet die Vergabe von Verwaltungsrollen an den Log-Kanal.

import { Events, PermissionFlagsBits } from 'discord.js';
import { embed } from '../utils/wbEmbeds.js';
import { getConfig } from '../services/weitblickService.js';
import { logAction, sendToChannel } from '../commands/Weitblick/modules/moderation.js';
import { WB_THEME } from '../config/weitblick.js';
import { logger } from '../utils/logger.js';

export default {
  name: Events.GuildMemberUpdate,
  once: false,
  async execute(oldMember, newMember, client) {
    const guild = newMember.guild;
    if (!guild) return;
    try {
      const cfg = await getConfig(guild.id);
      if (!cfg.moderation.enabled) return;
      if (oldMember.roles.cache.size === newMember.roles.cache.size) return;

      const added = newMember.roles.cache.filter((r) => !oldMember.roles.cache.has(r.id));
      if (!added.size) return;

      const adminRoles = added.filter((r) => r.permissions.has(PermissionFlagsBits.Administrator));
      if (!adminRoles.size) return;

      const names = adminRoles.map((r) => `@${r.name}`).join(', ');
      await sendToChannel(client, cfg.moderation.logChannel, {
        embeds: [
          embed({
            title: '🔐 Rollenänderung',
            description: `<@${newMember.id}> hat Verwaltungsrolle(n) erhalten: ${names}`,
            color: WB_THEME.info,
            timestamp: true,
          }),
        ],
      });
      await logAction(client, guild.id, 'role_grant', 'auto', newMember.id, `Verwaltungsrolle vergeben: ${names}`);
    } catch (err) {
      logger.error(`[Weitblick][moderation] guildMemberUpdate: ${err.message}`);
    }
  },
};
