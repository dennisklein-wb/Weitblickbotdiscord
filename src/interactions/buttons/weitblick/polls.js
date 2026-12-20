// polls.js — Button der Umfragen (customId 'poll_vote:<id>:<index>').

import { MessageFlags } from 'discord.js';
import { error, success, warn } from '../../../utils/wbEmbeds.js';
import { truncate } from '../../../utils/wbHelpers.js';
import { increment } from '../../../services/wbAnalytics.js';
import { getPoll, votePoll } from '../../../services/weitblickService.js';
import { closePoll, updatePollMessage } from '../../../commands/Weitblick/modules/polls.js';

export default [
  {
    name: 'poll_vote',
    async execute(interaction, client, args) {
      const pollId = Number(args[0]);
      const index = Number(args[1]);
      if (!Number.isInteger(pollId) || !Number.isInteger(index)) {
        return interaction.reply({ embeds: [error('Ungültige Umfrage-Interaktion.')], flags: MessageFlags.Ephemeral });
      }

      const guildId = interaction.guildId;
      const poll = await getPoll(guildId, pollId);
      if (!poll) {
        return interaction.reply({ embeds: [error('Diese Umfrage existiert nicht mehr.')], flags: MessageFlags.Ephemeral });
      }
      if (poll.status !== 'laufend') {
        return interaction.reply({ embeds: [warn('Diese Umfrage ist bereits beendet.')], flags: MessageFlags.Ephemeral });
      }
      if (Math.floor(Date.now() / 1000) >= Number(poll.endsAt)) {
        await closePoll(client, poll);
        return interaction.reply({ embeds: [warn('Diese Umfrage ist soeben abgelaufen.')], flags: MessageFlags.Ephemeral });
      }
      if (index < 0 || index >= poll.options.length) {
        return interaction.reply({ embeds: [error('Ungültige Option.')], flags: MessageFlags.Ephemeral });
      }

      const { action } = await votePoll(guildId, pollId, interaction.user.id, index);
      const message = action === 'removed'
        ? `Deine Stimme für **${truncate(poll.options[index], 80)}** wurde entfernt.`
        : `Deine Stimme für **${truncate(poll.options[index], 80)}** wurde gespeichert.`;

      await increment(client, guildId, 'poll_vote').catch(() => {});
      await updatePollMessage(client, poll);
      return interaction.reply({ embeds: [success(message, 'Stimme erfasst')], flags: MessageFlags.Ephemeral });
    },
  },
];
