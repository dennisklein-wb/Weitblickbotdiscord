// messageCreateModerationWeitblick.js — Auto-Moderation eingehender Nachrichten.
// Nutzt denselben MessageCreate-Event wie das Leveling (mehrere Listener erlaubt).

import { Events } from 'discord.js';
import { getConfig } from '../services/weitblickService.js';
import { isStaffMember, analyzeMessage, handleViolation } from '../commands/Weitblick/modules/moderation.js';
import { logger } from '../utils/logger.js';

export default {
  name: Events.MessageCreate,
  once: false,
  async execute(message, client) {
    try {
      if (!message.guild || message.author?.bot) return;
      const cfg = await getConfig(message.guild.id);
      if (!cfg.moderation.enabled) return;

      const member = message.member;
      if (!member) return;
      if (await isStaffMember(member)) return;

      const reasons = analyzeMessage(message, cfg.moderation);
      if (!reasons.length) return;
      await handleViolation(client, message, cfg.moderation, reasons);
    } catch (err) {
      logger.error(`[Weitblick][moderation] messageCreate: ${err.message}`);
    }
  },
};
