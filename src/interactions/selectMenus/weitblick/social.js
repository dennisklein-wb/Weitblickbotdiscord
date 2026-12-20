// social.js — Select der selbst zuweisbaren Rollen (customId 'social_role_select').

import { MessageFlags } from 'discord.js';
import { error, info } from '../../../utils/wbEmbeds.js';
import { get as getConfig } from '../../../services/wbConfig.js';

export default [
  {
    name: 'social_role_select',
    async execute(interaction) {
      const member = interaction.member;
      if (!member || !interaction.guild) {
        return interaction.reply({ embeds: [error('Diese Aktion ist nur auf dem Server möglich.')], flags: MessageFlags.Ephemeral });
      }
      const configured = await getConfig(interaction.guildId, 'social', 'reactionRoles', []);
      const roles = Array.isArray(configured) ? configured : [];
      const allowed = new Set(roles.map((r) => r.id));
      const selected = interaction.values.filter((v) => allowed.has(v));

      const added = [];
      const removed = [];
      for (const roleId of roles.map((r) => r.id)) {
        const has = member.roles.cache.has(roleId);
        const want = selected.includes(roleId);
        try {
          if (want && !has) { await member.roles.add(roleId); added.push(roleId); }
          else if (!want && has) { await member.roles.remove(roleId); removed.push(roleId); }
        } catch { /* ggf. Rollenhierarchie – ignorieren */ }
      }

      const parts = [];
      if (added.length) parts.push(`Hinzugefügt: ${added.map((r) => `<@&${r}>`).join(', ')}`);
      if (removed.length) parts.push(`Entfernt: ${removed.map((r) => `<@&${r}>`).join(', ')}`);
      return interaction.reply({
        embeds: [info(parts.length ? parts.join('\n') : 'Keine Änderungen vorgenommen.')],
        flags: MessageFlags.Ephemeral,
      });
    },
  },
];
