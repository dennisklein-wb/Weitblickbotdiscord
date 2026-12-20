// aiInterest.js — Button der AI-Interesse-Erkennung (customId 'ai_alert_mark:<id>:<status>').

import { MessageFlags } from 'discord.js';
import { error, success } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { get as getConfig } from '../../../services/wbConfig.js';
import { getAlert, updateAlert } from '../../../services/weitblickService.js';
import { ALERT_STATUSES } from '../../../commands/Weitblick/modules/aiInterest.js';

const MODULE = 'aiInterest';

export default [
  {
    name: 'ai_alert_mark',
    async execute(interaction, client, args) {
      const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
      if (!isTeamMember(interaction.member, roles)) {
        return interaction.reply({ embeds: [denyEmbed('Diese Aktion ist dem Team vorbehalten.')], flags: MessageFlags.Ephemeral });
      }

      const alertId = Number(args[0]);
      const status = args[1];
      if (!Number.isInteger(alertId) || !ALERT_STATUSES.includes(status)) {
        return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
      }

      const alert = await getAlert(interaction.guildId, alertId);
      if (!alert) {
        return interaction.reply({ embeds: [error('Hinweis nicht gefunden.')], flags: MessageFlags.Ephemeral });
      }

      await updateAlert(interaction.guildId, alertId, { status, reviewedBy: interaction.user.id, reviewedAt: Date.now() });

      return interaction.reply({
        embeds: [success(`Hinweis **#${alertId}** wurde als **${status}** markiert.`)],
        flags: MessageFlags.Ephemeral,
      });
    },
  },
];
