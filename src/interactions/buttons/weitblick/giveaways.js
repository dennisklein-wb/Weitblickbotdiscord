// giveaways.js — Buttons der Weitblick-Gewinnspiele (Teilnehmen/Zurückziehen).

import { MessageFlags } from 'discord.js';
import { getGiveaway, joinGiveaway, leaveGiveaway } from '../../../services/weitblickService.js';
import { updateGiveawayMessage } from '../../../commands/Weitblick/modules/giveaways.js';

export default [
  {
    name: 'wb_giveaway_join',
    async execute(interaction, client, args) {
      const id = String(args[0]);
      const giveaway = await getGiveaway(interaction.guildId, id);
      if (!giveaway) return interaction.reply({ content: 'Dieses Gewinnspiel existiert nicht mehr.', flags: MessageFlags.Ephemeral });
      if (giveaway.status !== 'laufend') return interaction.reply({ content: 'Dieses Gewinnspiel ist bereits beendet.', flags: MessageFlags.Ephemeral });

      const res = await joinGiveaway(interaction.guildId, id, interaction.user.id);
      if (res.status === 'already') return interaction.reply({ content: 'Du nimmst bereits an diesem Gewinnspiel teil.', flags: MessageFlags.Ephemeral });

      await updateGiveawayMessage(client, res.giveaway);
      return interaction.reply({ content: 'Deine Teilnahme wurde registriert. Viel Glück! 🍀', flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'wb_giveaway_leave',
    async execute(interaction, client, args) {
      const id = String(args[0]);
      const giveaway = await getGiveaway(interaction.guildId, id);
      if (!giveaway) return interaction.reply({ content: 'Dieses Gewinnspiel existiert nicht mehr.', flags: MessageFlags.Ephemeral });
      if (giveaway.status !== 'laufend') return interaction.reply({ content: 'Dieses Gewinnspiel ist bereits beendet.', flags: MessageFlags.Ephemeral });

      const res = await leaveGiveaway(interaction.guildId, id, interaction.user.id);
      if (res.status !== 'left') return interaction.reply({ content: 'Du nimmst (noch) nicht an diesem Gewinnspiel teil.', flags: MessageFlags.Ephemeral });

      await updateGiveawayMessage(client, res.giveaway);
      return interaction.reply({ content: 'Deine Teilnahme wurde zurückgezogen.', flags: MessageFlags.Ephemeral });
    },
  },
];
