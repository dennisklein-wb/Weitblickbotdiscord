// guildMemberAddModerationWeitblick.js — Anti-Raid-Überwachung bei Beitritten.
// Erkennt Beitrittswellen und reagiert mit Alarm (und ggf. Kick junger Konten).

import { Events } from 'discord.js';
import { embed } from '../utils/wbEmbeds.js';
import { getConfig } from '../services/weitblickService.js';
import { logAction, sendToChannel } from '../commands/Weitblick/modules/moderation.js';
import { WB_THEME } from '../config/weitblick.js';
import { logger } from '../utils/logger.js';

const recentJoins = new Map(); // guildId -> Zeitstempel[]
const RAID_WINDOW_MS = 15000;
const RAID_THRESHOLD = 5;

export default {
  name: Events.GuildMemberAdd,
  once: false,
  async execute(member, client) {
    const guild = member.guild;
    if (!guild) return;
    try {
      const cfg = await getConfig(guild.id);
      if (!cfg.moderation.enabled || !cfg.moderation.antiRaidEnabled) return;

      const now = Date.now();
      const arr = (recentJoins.get(guild.id) || []).filter((t) => now - t < RAID_WINDOW_MS);
      arr.push(now);
      recentJoins.set(guild.id, arr);
      if (arr.length < RAID_THRESHOLD) return;

      const minDays = Number(cfg.moderation.minAccountAgeDays ?? 7) || 0;
      const accountAgeMs = now - (member.user?.createdTimestamp || now);
      const tooYoung = accountAgeMs < minDays * 86400000;

      await sendToChannel(client, cfg.moderation.alertChannel, {
        embeds: [
          embed({
            title: '🚨 Anti-Raid Alarm',
            description: `${arr.length} Beitritte innerhalb von ${RAID_WINDOW_MS / 1000} Sekunden erkannt.`,
            color: WB_THEME.danger,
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
          logger.warn(`[Weitblick][moderation] Anti-Raid Kick fehlgeschlagen: ${err.message}`);
        }
      }
    } catch (err) {
      logger.error(`[Weitblick][moderation] guildMemberAdd: ${err.message}`);
    }
  },
};
