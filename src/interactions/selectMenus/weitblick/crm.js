// crm.js — Select-Menüs des Lead-Managements (nur Team).
//   crm_lead_view • crm_lead_status • crm_lead_setstatus:<id> • crm_assign_select:<id>

import {
  MessageFlags, ActionRowBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { error, success, info } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig } from '../../../services/wbConfig.js';
import { getLead, updateLead, addLeadAudit } from '../../../services/weitblickService.js';
import { buildLeadEmbed, buildLeadComponents, leadStatuses } from '../../../commands/Weitblick/modules/crm.js';

async function ensureTeam(interaction) {
  const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
  return isTeamMember(interaction.member, roles);
}

export default [
  {
    // Details über die Liste: crm_lead_view (value = Lead-ID)
    name: 'crm_lead_view',
    async execute(interaction) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const lead = await getLead(interaction.guildId, interaction.values[0]);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
      return interaction.reply({
        embeds: [await buildLeadEmbed(interaction.guildId, lead)],
        components: buildLeadComponents(lead),
        flags: MessageFlags.Ephemeral,
      });
    },
  },
  {
    // Statusänderung Schritt 1: crm_lead_status (value = Lead-ID)
    name: 'crm_lead_status',
    async execute(interaction) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = interaction.values[0];
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

      const statusSelect = new StringSelectMenuBuilder()
        .setCustomId(`crm_lead_setstatus:${id}`)
        .setPlaceholder('Neuen Status wählen')
        .addOptions(leadStatuses.map((s) => ({ label: s, value: s })));

      return interaction.reply({
        embeds: [info(`Lead **#${id}** (aktuell: ${lead.status}) – bitte neuen Status wählen.`)],
        components: [new ActionRowBuilder().addComponents(statusSelect)],
        flags: MessageFlags.Ephemeral,
      });
    },
  },
  {
    // Statusänderung Schritt 2: crm_lead_setstatus:<id> (value = Status)
    name: 'crm_lead_setstatus',
    async execute(interaction, client, args) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = args[0];
      const status = interaction.values[0];
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
      if (!leadStatuses.includes(status)) {
        return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
      }

      const old = lead.status;
      await updateLead(interaction.guildId, id, { status });
      await addLeadAudit(interaction.guildId, { leadId: id, actorId: interaction.user.id, action: 'status_change', detail: `${old} -> ${status}` });
      await increment(client, interaction.guildId, 'lead_status_change').catch(() => {});

      return interaction.update({ embeds: [success(`Status von Lead **#${id}** geändert: ${old} → ${status}`)], components: [] });
    },
  },
  {
    // Berater zuweisen: crm_assign_select:<id> (value = User-ID)
    name: 'crm_assign_select',
    async execute(interaction, client, args) {
      if (!(await ensureTeam(interaction))) {
        return interaction.reply({ embeds: [denyEmbed()], flags: MessageFlags.Ephemeral });
      }
      const id = args[0];
      const lead = await getLead(interaction.guildId, id);
      if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

      const berater = interaction.values[0];
      await addLeadAudit(interaction.guildId, { leadId: id, actorId: interaction.user.id, action: 'berater_zuweisung', detail: berater });
      await updateLead(interaction.guildId, id, {});

      return interaction.reply({ embeds: [success(`Lead **#${id}** wurde \`${berater}\` als Berater zugewiesen.`)], flags: MessageFlags.Ephemeral });
    },
  },
];
