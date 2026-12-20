// challenges.js — Modal der Challenge-Teilnahme (customId 'challenge_entry:<id>').

import { MessageFlags } from 'discord.js';
import { success, warn } from '../../../utils/wbEmbeds.js';
import { getChallenge, storeChallengeEntry } from '../../../services/weitblickService.js';

export default [
  {
    name: 'challenge_entry',
    async execute(interaction, client, args) {
      const challenge = await getChallenge(interaction.guildId, args[0]);
      if (!challenge || challenge.status !== 'laufend' || Number(challenge.endsAt) <= Date.now()) {
        return interaction.reply({ embeds: [warn('Diese Challenge ist nicht mehr aktiv.')], flags: MessageFlags.Ephemeral });
      }

      const data = challenge.data || {};
      let value = null;
      let correct = null;
      let note = 'Dein Beitrag wurde gespeichert. Viel Erfolg!';

      if (data.kind === 'estimation' || data.kind === 'math') {
        const raw = String(interaction.fields.getTextInputValue('wert') || '').replace(',', '.').trim();
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          return interaction.reply({ embeds: [warn('Bitte gib eine Zahl ein (z. B. `12,5`).', 'Ungültige Eingabe')], flags: MessageFlags.Ephemeral });
        }
        value = num;
        correct = Math.abs(num - data.answer) <= Math.abs(data.answer) * (data.tolerancePct / 100) ? 1 : 0;
        note = 'Deine Schätzung wurde gespeichert – die Auflösung folgt am Ende.';
      } else if (data.kind === 'term') {
        const answer = String(interaction.fields.getTextInputValue('wert') || '').trim().toLowerCase();
        correct = answer === String(data.term).toLowerCase() ? 1 : 0;
        note = 'Deine Antwort wurde gespeichert.';
      } else {
        const text = String(interaction.fields.getTextInputValue('beitrag') || '').trim();
        const num = Number(text.replace(',', '.'));
        value = Number.isFinite(num) ? num : null;
        note = 'Dein Beitrag wurde gespeichert. Danke fürs Mitmachen!';
      }

      await storeChallengeEntry(interaction.guildId, challenge.id, interaction.user.id, { value, correct });
      return interaction.reply({ embeds: [success(note, 'Teilnahme registriert')], flags: MessageFlags.Ephemeral });
    },
  },
];
