// challenges.js — Buttons der Challenges (customIds 'challenge_entry:<id>', 'challenge_tf:<id>:<0|1>').

import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from 'discord.js';
import { warn } from '../../../utils/wbEmbeds.js';
import { getChallenge, storeChallengeEntry } from '../../../services/weitblickService.js';

async function loadActive(interaction, id) {
  const challenge = await getChallenge(interaction.guildId, id);
  if (!challenge || challenge.status !== 'laufend' || Number(challenge.endsAt) <= Date.now()) {
    await interaction.reply({ embeds: [warn('Diese Challenge ist nicht mehr aktiv.')], flags: MessageFlags.Ephemeral });
    return null;
  }
  return challenge;
}

export default [
  {
    name: 'challenge_entry',
    async execute(interaction, client, args) {
      const challenge = await loadActive(interaction, args[0]);
      if (!challenge) return;
      const data = challenge.data || {};
      const modal = new ModalBuilder().setCustomId(`challenge_entry:${challenge.id}`).setTitle('Challenge-Teilnahme');

      let input;
      if (data.kind === 'estimation') {
        input = new TextInputBuilder().setCustomId('wert').setLabel(`Deine Schätzung (${data.unit})`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(30);
      } else if (data.kind === 'math') {
        input = new TextInputBuilder().setCustomId('wert').setLabel('Dein Ergebnis').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(30);
      } else if (data.kind === 'term') {
        input = new TextInputBuilder().setCustomId('wert').setLabel('Welcher Begriff ist gesucht?').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60);
      } else {
        input = new TextInputBuilder().setCustomId('beitrag').setLabel('Dein Beitrag').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(300);
      }
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    },
  },
  {
    name: 'challenge_tf',
    async execute(interaction, client, args) {
      const challenge = await loadActive(interaction, args[0]);
      if (!challenge) return;
      const value = Number(args[1]);
      const data = challenge.data || {};
      const correct = value === (data.correct ? 1 : 0) ? 1 : 0;
      await storeChallengeEntry(interaction.guildId, challenge.id, interaction.user.id, { value, correct });
      return interaction.reply({
        embeds: [warn('Danke für deine Teilnahme – die Auflösung folgt am Ende.', 'Antwort gespeichert')],
        flags: MessageFlags.Ephemeral,
      });
    },
  },
];
