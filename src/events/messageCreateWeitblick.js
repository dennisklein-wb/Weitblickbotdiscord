// messageCreateWeitblick.js — Nachrichten-Scan der AI-Interesse-Erkennung.
// Prüft ausschließlich explizit freigegebene, öffentliche Kanäle, respektiert
// Opt-outs und erzeugt lediglich Hinweise zur menschlichen Prüfung.

import { Events } from 'discord.js';
import { logger } from '../utils/logger.js';
import { isEnabled } from '../services/wbConfig.js';
import { scanMessage } from '../commands/Weitblick/modules/aiInterest.js';

export default {
  name: Events.MessageCreate,
  once: false,
  async execute(message) {
    if (message.author?.bot || !message.guildId) return;
    try {
      if (!(await isEnabled(message.guildId, 'aiInterest'))) return;
      await scanMessage(message.client, message);
    } catch (err) {
      logger.error(`[Weitblick] messageCreate aiInterest: ${err.stack || err.message}`);
    }
  },
};
