// crm.js — Modal des Lead-Managements (customId 'crm_note:<id>').

import { MessageFlags } from 'discord.js';
import { error, success } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { get as getConfig } from '../../../services/wbConfig.js';
import { getLead, addLeadNote, addLeadAudit, updateLead } from '../../../services/weitblickService.js';
import { truncate } from '../../../utils/wbHelpers.js';

export default [
  {
    // Notiz-Modal: crm_note:<id>
    name: 'crm_note',
    async execute(interaction, client, args) {
      const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
      if (!isTeamMember(interaction.member, roles)) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }

      const id = args[0];
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

      const text = interaction.fields.getTextInputValue('text');
      await addLeadNote(interaction.guildId, id, interaction.user.id, text);
      await addLeadAudit(interaction.guildId, { leadId: id, actorId: interaction.user.id, action: 'notiz', detail: truncate(text, 200) });
      await updateLead(interaction.guildId, id, {});

      return interaction.reply({ embeds: [success(`Notiz zu Lead **#${id}** hinzugefügt.`)], flags: MessageFlags.Ephemeral });
    },
  },
];
