// welcome.js — Regeln-Akzeptanz: vergibt die Freischaltrolle.

import { MessageFlags } from 'discord.js';
import { success, error, info } from '../../../utils/wbEmbeds.js';
import { getModule } from '../../../services/wbConfig.js';
import { logger } from '../../../utils/logger.js';

export default [
  {
    name: 'wb_welcome_rules_accept',
    async execute(interaction) {
      try {
        const cfg = await getModule(interaction.guildId, 'welcome');
        const member = interaction.member;

        if (!cfg.memberRole) {
          return interaction.reply({
            embeds: [info('Es ist derzeit keine Freischaltrolle konfiguriert. Bitte wende dich an das Team.')],
            flags: MessageFlags.Ephemeral,
          });
        }

        if (member.roles.cache.has(cfg.memberRole)) {
          return interaction.reply({
            embeds: [info('Du hast die Regeln bereits akzeptiert. ✅', 'Bereits akzeptiert')],
            flags: MessageFlags.Ephemeral,
          });
        }

        await member.roles.add(cfg.memberRole, 'Regeln akzeptiert');
        return interaction.reply({
          embeds: [success('Danke! Du hast die Regeln akzeptiert und erhältst Zugriff. ✅', '📜 Regeln akzeptiert')],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        logger.error(`[Weitblick][willkommen] rulesAccept: ${err.stack || err.message}`);
        return interaction
          .reply({ embeds: [error('Die Rolle konnte nicht vergeben werden. Bitte wende dich an das Team.')], flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
    },
  },
];
