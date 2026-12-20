// calculators.js — Modals der Weitblick-Finanzrechner (customId 'calc_modal:<name>').

import { MessageFlags } from 'discord.js';
import { CALC_BY_NAME, resultEmbed, parseAmount } from '../../../commands/Weitblick/modules/calculators.js';
import { embed } from '../../../utils/wbEmbeds.js';
import { WB_THEME } from '../../../config/weitblick.js';

export default [
  {
    name: 'calc_modal',
    async execute(interaction, client, args) {
      const name = args[0];
      const calc = CALC_BY_NAME[name];
      if (!calc) {
        return interaction.reply({ embeds: [embed({ title: 'Fehler', description: 'Unbekannter Rechner.', color: WB_THEME.danger, footer: null })], flags: MessageFlags.Ephemeral });
      }
      const v = {};
      for (const f of calc.modal) {
        const raw = interaction.fields.getTextInputValue(f.id);
        if (f.required === false && String(raw ?? '').trim() === '') { v[f.id] = 0; continue; }
        const n = parseAmount(raw);
        if (!Number.isFinite(n) || n < 0) {
          return interaction.reply({
            embeds: [embed({ title: 'Eingabefehler', description: `Bitte für „${f.label}“ eine gültige positive Zahl eingeben.`, color: WB_THEME.danger, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        v[f.id] = n;
      }
      const result = calc.compute(v);
      return interaction.reply({ embeds: [resultEmbed(calc, result)], flags: MessageFlags.Ephemeral });
    },
  },
];
