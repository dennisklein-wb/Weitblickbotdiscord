// social.js — Buttons der Social-Community (customIds 'suggestion_vote:<up|down>:<id>', 'suggestion_status:<id>:<status>').

import { MessageFlags } from 'discord.js';
import { embed, error, info, success } from '../../../utils/wbEmbeds.js';
import { denyEmbed } from '../../../utils/wbPermission.js';
import { getSuggestion, updateSuggestion, voteSuggestion } from '../../../services/weitblickService.js';
import { suggestionEmbed, STATUSES, STATUS_LABELS, STATUS_COLORS, isTeam } from '../../../commands/Weitblick/modules/social.js';
import { WB_THEME } from '../../../config/weitblick.js';

async function notifyAuthor(client, userId, builder) {
  try {
    const user = await client.users.fetch(userId);
    await user.send({ embeds: [builder] });
  } catch { /* DMs ggf. deaktiviert */ }
}

export default [
  {
    name: 'suggestion_vote',
    async execute(interaction, client, args) {
      const [dir, idStr] = args;
      const id = Number(idStr);
      const existing = await getSuggestion(interaction.guildId, id);
      if (!existing) {
        return interaction.reply({ embeds: [error('Dieser Vorschlag existiert nicht mehr.')], flags: MessageFlags.Ephemeral });
      }
      const value = dir === 'up' ? 1 : -1;
      const { action } = await voteSuggestion(interaction.guildId, id, interaction.user.id, value);
      const response = action === 'removed'
        ? 'Deine Stimme wurde entfernt.'
        : (value === 1 ? 'Du hast **dafür** gestimmt.' : 'Du hast **dagegen** gestimmt.');

      const fresh = await getSuggestion(interaction.guildId, id);
      await interaction.message.edit({ embeds: [suggestionEmbed(fresh)] }).catch(() => {});
      return interaction.reply({ embeds: [info(response)], flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'suggestion_status',
    async execute(interaction, client, args) {
      const [idStr, status] = args;
      if (!isTeam(interaction)) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = Number(idStr);
      if (!STATUSES.includes(status)) {
        return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
      }
      const row = await getSuggestion(interaction.guildId, id);
      if (!row) {
        return interaction.reply({ embeds: [error('Dieser Vorschlag existiert nicht mehr.')], flags: MessageFlags.Ephemeral });
      }
      if (row.status === status) {
        return interaction.reply({ embeds: [info('Dieser Status ist bereits gesetzt.')], flags: MessageFlags.Ephemeral });
      }

      await updateSuggestion(interaction.guildId, id, { status });
      const fresh = await getSuggestion(interaction.guildId, id);
      await interaction.message.edit({ embeds: [suggestionEmbed(fresh)] }).catch(() => {});

      await notifyAuthor(client, fresh.userId, embed({
        title: `Dein Vorschlag #${fresh.id}`,
        description: `Der Status deines Vorschlags wurde geändert zu: **${STATUS_LABELS[status] || status}**.`,
        color: STATUS_COLORS[status] || WB_THEME.primary,
      }));

      return interaction.reply({ embeds: [success(`Status auf **${STATUS_LABELS[status] || status}** gesetzt.`)], flags: MessageFlags.Ephemeral });
    },
  },
];
