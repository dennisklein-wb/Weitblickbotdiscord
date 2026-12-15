// origin.js — Speichert den freiwilligen Herkunftscode aus dem Modal.

import { MessageFlags } from 'discord.js';
import { recordJoin } from '../../../services/weitblickService.js';

export default [
  {
    name: 'weitblick_origin_modal',
    async execute(interaction) {
      const code = interaction.fields.getTextInputValue('code').trim().toUpperCase();
      await recordJoin(interaction.guildId, { userId: interaction.user.id, source: code, viaInviteCode: null });
      return interaction.reply({ content: `Danke! Deine Herkunft wurde als **${code}** gespeichert.`, flags: MessageFlags.Ephemeral });
    },
  },
];
