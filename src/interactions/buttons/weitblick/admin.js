// admin.js — Buttons des Admin-Panels (nur Administratoren/Owner).
//   admin_toggle:<modul> • admin_refresh

import { MessageFlags } from 'discord.js';
import { error } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isOwner, hasAdminPermission } from '../../../utils/wbPermission.js';
import { set as setConfig, isEnabled } from '../../../services/wbConfig.js';
import { buildPanel, listModules } from '../../../commands/Weitblick/modules/admin.js';
import { logger } from '../../../utils/logger.js';

/** Admin-/Owner-Kontrolle für Panel-Interaktionen. */
function isAllowed(interaction) {
  return isOwner(interaction.user?.id) || hasAdminPermission(interaction.member);
}

/** Einheitliche Fehlerantwort für Interaktionen (ephemer). */
function replyError(interaction, err) {
  const payload = { embeds: [error(`Aktion fehlgeschlagen: ${err.message}`)], flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
  return interaction.reply(payload).catch(() => {});
}

export default [
  {
    name: 'admin_toggle',
    async execute(interaction, client, args) {
      try {
        if (!isAllowed(interaction)) {
          return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
        }
        const module = args[0];
        if (!module || !listModules().includes(module)) {
          return interaction.reply({ embeds: [error('Unbekanntes Modul.')], flags: MessageFlags.Ephemeral });
        }
        const next = !(await isEnabled(interaction.guildId, module));
        await setConfig(interaction.guildId, module, 'enabled', next);
        logger.info(`[Weitblick][admin] Modul "${module}" ${next ? 'aktiviert' : 'deaktiviert'}.`);
        return interaction.update(await buildPanel(client, interaction.guildId));
      } catch (err) {
        logger.error(`[Weitblick][admin] Panel-Toggle: ${err.stack || err.message}`);
        return replyError(interaction, err);
      }
    },
  },
  {
    name: 'admin_refresh',
    async execute(interaction, client) {
      try {
        if (!isAllowed(interaction)) {
          return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
        }
        return interaction.update(await buildPanel(client, interaction.guildId));
      } catch (err) {
        logger.error(`[Weitblick][admin] Panel-Refresh: ${err.stack || err.message}`);
        return replyError(interaction, err);
      }
    },
  },
];
