// calculators.js — Buttons der Weitblick-Finanzrechner (customId 'calc_tool:<name>').

import { MessageFlags } from 'discord.js';
import { CALC_BY_NAME, buildModal, resultEmbed } from '../../../commands/Weitblick/modules/calculators.js';
import { embed } from '../../../utils/wbEmbeds.js';
import { WB_THEME } from '../../../config/weitblick.js';

export default [
  {
    name: 'calc_tool',
    async execute(interaction, client, args) {
      const name = args[0];
      const calc = CALC_BY_NAME[name];
      if (!calc) {
        return interaction.reply({ embeds: [embed({ title: 'Fehler', description: 'Unbekannter Rechner.', color: WB_THEME.danger, footer: null })], flags: MessageFlags.Ephemeral });
      }
      if (calc.noInput) {
        const result = calc.compute({});
        return interaction.reply({ embeds: [resultEmbed(calc, result)], flags: MessageFlags.Ephemeral });
      }
      if (Array.isArray(calc.modal) && calc.modal.length > 0) {
        return interaction.showModal(buildModal(calc));
      }
      return interaction.reply({
        embeds: [embed({ title: 'Information', description: `Dieser Rechner hat zu viele Eingaben für ein Formular. Bitte nutze \`/weitblick rechner ${calc.name}\` mit den Optionen.`, color: WB_THEME.info, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    },
  },
];
