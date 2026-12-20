// origin.js — Öffnet das Modal für den freiwilligen Herkunftscode (Invite-Fallback).

import { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } from 'discord.js';

export default [
  {
    name: 'weitblick_origin',
    async execute(interaction) {
      const modal = new ModalBuilder().setCustomId('weitblick_origin_modal').setTitle('Wie hast du uns gefunden?')
        .addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('code').setLabel('Herkunftscode (z.B. COLD_CALL)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40),
        ));
      await interaction.showModal(modal);
    },
  },
];
