// crm.js — Buttons des Lead-Managements (nur Team).
//   crm_lead_status:<id>:<status> • crm_lead_view:<id> • crm_lead_delete:<id> • crm_lead_note:<id>

import {
  MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
} from 'discord.js';
import { error, success } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig } from '../../../services/wbConfig.js';
import { getLead, updateLead, deleteLead, addLeadAudit } from '../../../services/weitblickService.js';
import { buildLeadEmbed, buildLeadComponents, leadStatuses } from '../../../commands/Weitblick/modules/crm.js';

async function ensureTeam(interaction) {
  const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
  return isTeamMember(interaction.member, roles);
}

export default [
  {
    // Statusänderung direkt: crm_lead_status:<id>:<status>
    name: 'crm_lead_status',
    async execute(interaction, client, args) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = args[0];
      const status = args[1];
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
      if (!leadStatuses.includes(status)) {
        return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
      }

      const old = lead.status;
      await updateLead(interaction.guildId, id, { status });
      await addLeadAudit(interaction.guildId, { leadId: id, actorId: interaction.user.id, action: 'status_change', detail: `${old} -> ${status}` });
      await increment(client, interaction.guildId, 'lead_status_change').catch(() => {});

      const updated = await getLead(interaction.guildId, id);
      return interaction.update({
        embeds: [await buildLeadEmbed(interaction.guildId, updated)],
        components: buildLeadComponents(updated),
      });
    },
  },
  {
    // Details anzeigen: crm_lead_view:<id>
    name: 'crm_lead_view',
    async execute(interaction) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const lead = await getLead(interaction.guildId, args0(interaction));
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
      return interaction.reply({
        embeds: [await buildLeadEmbed(interaction.guildId, lead)],
        components: buildLeadComponents(lead),
        flags: MessageFlags.Ephemeral,
      });
    },
  },
  {
    // Löschen: crm_lead_delete:<id>
    name: 'crm_lead_delete',
    async execute(interaction) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = args0(interaction);
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

      await addLeadAudit(interaction.guildId, { leadId: id, actorId: interaction.user.id, action: 'delete', detail: `Nutzer ${lead.userId}` });
      await deleteLead(interaction.guildId, id);

      return interaction.update({ embeds: [success(`Lead **#${id}** wurde entfernt.`)], components: [] });
    },
  },
  {
    // Notiz-Modal öffnen: crm_lead_note:<id>
    name: 'crm_lead_note',
    async execute(interaction) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = args0(interaction);
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

      const modal = new ModalBuilder().setCustomId(`crm_note:${id}`).setTitle(`Notiz zu Lead #${id}`);
      const input = new TextInputBuilder()
        .setCustomId('text')
        .setLabel('Notiz')
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(1500)
        .setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    },
  },
];

/** Liest das zweite customId-Segment (die Lead-ID) aus der Interaktion. */
function args0(interaction) {
  const parts = interaction.customId.split(':');
  return parts[1];
}
