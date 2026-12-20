// duel.js — Buttons der Quiz-Duelle (customIds 'duel_accept:<id>', 'duel_decline:<id>').

import { MessageFlags } from 'discord.js';
import { embed, warn } from '../../../utils/wbEmbeds.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { acceptDuel, declineDuel, runDuel } from '../../../commands/Weitblick/modules/duel.js';

export default [
  {
    name: 'duel_accept',
    async execute(interaction, client, args) {
      const result = acceptDuel(args[0], interaction.user.id);
      if (result.error) {
        return interaction.reply({ embeds: [warn(result.error)], flags: MessageFlags.Ephemeral });
      }
      const duel = result.duel;
      await interaction.update({
        content: null,
        embeds: [embed({
          title: 'Duell angenommen',
          description: `<@${duel.challengerId}> vs. <@${duel.opponentId}> – das Duell startet jetzt!`,
          color: WB_THEME.success,
        })],
        components: [],
      });
      runDuel(client, duel, interaction.channel).catch(() => {});
    },
  },
  {
    name: 'duel_decline',
    async execute(interaction, client, args) {
      const result = declineDuel(args[0], interaction.user.id);
      if (result.error) {
        return interaction.reply({ embeds: [warn(result.error)], flags: MessageFlags.Ephemeral });
      }
      const duel = result.duel;
      await interaction.update({
        content: null,
        embeds: [embed({
          title: 'Duell abgelehnt',
          description: `<@${duel.opponentId}> hat die Herausforderung von <@${duel.challengerId}> abgelehnt.`,
          color: WB_THEME.warning,
        })],
        components: [],
      });
      try {
        const challenger = await client.users.fetch(duel.challengerId);
        await challenger.send({
          embeds: [embed({
            title: 'Duell abgelehnt',
            description: `Deine Herausforderung wurde von <@${duel.opponentId}> abgelehnt.`,
            color: WB_THEME.warning,
          })],
        });
      } catch { /* DM ggf. nicht möglich */ }
    },
  },
];
