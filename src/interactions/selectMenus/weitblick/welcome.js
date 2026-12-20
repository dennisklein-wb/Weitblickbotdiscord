// welcome.js — Selbstrollen: Interessen- und Benachrichtigungsrollen zuweisen/entfernen.

import { MessageFlags } from 'discord.js';
import { success, error } from '../../../utils/wbEmbeds.js';
import { getModule } from '../../../services/wbConfig.js';
import { logger } from '../../../utils/logger.js';

export default [
  {
    name: 'wb_welcome_role_select',
    async execute(interaction) {
      try {
        const cfg = await getModule(interaction.guildId, 'welcome');
        const member = interaction.member;
        const allRoles = [...new Set([...(cfg.interestRoles || []), ...(cfg.notifyRoles || [])])].filter(Boolean);
        const selected = new Set(interaction.values);
        const added = [];
        const removed = [];

        for (const roleId of allRoles) {
          const has = member.roles.cache.has(roleId);
          if (selected.has(roleId) && !has) {
            try {
              await member.roles.add(roleId);
              added.push(roleId);
            } catch {
              /* Rolle nicht zuweisbar (Hierarchie/Rechte) -> überspringen */
            }
          } else if (!selected.has(roleId) && has) {
            try {
              await member.roles.remove(roleId);
              removed.push(roleId);
            } catch {
              /* überspringen */
            }
          }
        }

        const names = (ids) => ids.map((id) => interaction.guild.roles.cache.get(id)?.name || id).join(', ');
        const parts = [];
        if (added.length) parts.push(`✅ Hinzugefügt: ${names(added)}`);
        if (removed.length) parts.push(`➖ Entfernt: ${names(removed)}`);
        const description = parts.length ? parts.join('\n') : 'Es wurden keine Änderungen vorgenommen.';

        return interaction.reply({
          embeds: [success(description, '🎭 Rollen aktualisiert')],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        logger.error(`[Weitblick][willkommen] roleSelect: ${err.stack || err.message}`);
        return interaction
          .reply({ embeds: [error('Die Rollen konnten nicht aktualisiert werden.')], flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
    },
  },
];
