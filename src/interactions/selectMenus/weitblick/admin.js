// admin.js — Select-Menü des Admin-Panels (nur Administratoren/Owner).
//   admin_panel_select (value = Modulname → Detail-Embed)

import { MessageFlags } from 'discord.js';
import { error } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isOwner, hasAdminPermission } from '../../../utils/wbPermission.js';
import { buildModuleDetail, listModules } from '../../../commands/Weitblick/modules/admin.js';
import { logger } from '../../../utils/logger.js';

/** Admin-/Owner-Kontrolle für Panel-Interaktionen. */
function isAllowed(interaction) {
  return isOwner(interaction.user?.id) || hasAdminPermission(interaction.member);
}

export default [
  {
    name: 'admin_panel_select',
    async execute(interaction) {
      try {
        if (!isAllowed(interaction)) {
          return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
        }
        const module = interaction.values?.[0];
        if (!module || !listModules().includes(module)) {
          return interaction.reply({ embeds: [error('Unbekanntes Modul.')], flags: MessageFlags.Ephemeral });
        }
        return interaction.reply({
          embeds: [await buildModuleDetail(interaction.client, interaction.guildId, module)],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        logger.error(`[Weitblick][admin] Panel-Select: ${err.stack || err.message}`);
        const payload = { embeds: [error(`Aktion fehlgeschlagen: ${err.message}`)], flags: MessageFlags.Ephemeral };
        if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
        return interaction.reply(payload).catch(() => {});
      }
    },
  },
];
