// ticket.js — Einwilligung, Übernahme und Schließen von Beratungs-Tickets.

import { PermissionFlagsBits, MessageFlags } from 'discord.js';
import { getConfig, updateTicket, addConsent, assignTicket, appendTicketNote } from '../../../services/weitblickService.js';
import { WB_TICKET_STATUS } from '../../../config/weitblick.js';

async function isStaff(interaction, cfg) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    || !!(cfg.tickets.staffRoleId && interaction.member?.roles?.cache?.has(cfg.tickets.staffRoleId));
}

export default [
  {
    name: 'weitblick_consent',
    async execute(interaction, client, args) {
      const ref = args[0];
      await addConsent(interaction.guildId, interaction.user.id, { purpose: `ticket:${ref}`, ticketId: ref, grantedBy: interaction.user.id });
      await updateTicket(interaction.guildId, ref, { consentGranted: true });
      return interaction.reply({ content: 'Danke! Deine Kontaktaufnahme-Einwilligung wurde mit Zeitpunkt und Zweck dokumentiert.', flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'weitblick_ticket_claim',
    async execute(interaction, client, args) {
      const cfg = await getConfig(interaction.guildId);
      if (!(await isStaff(interaction, cfg))) return interaction.reply({ content: 'Nur Mitarbeiter können Tickets übernehmen.', flags: MessageFlags.Ephemeral });
      await assignTicket(interaction.guildId, args[0], interaction.user.id);
      await appendTicketNote(interaction.guildId, args[0], { by: interaction.user.id, text: 'Ticket übernommen' });
      return interaction.reply({ content: 'Ticket übernommen.', flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'weitblick_ticket_close',
    async execute(interaction, client, args) {
      const cfg = await getConfig(interaction.guildId);
      if (!(await isStaff(interaction, cfg))) return interaction.reply({ content: 'Nur Mitarbeiter können Tickets schließen.', flags: MessageFlags.Ephemeral });
      await updateTicket(interaction.guildId, args[0], { status: WB_TICKET_STATUS.CLOSED, closedAt: new Date().toISOString() });
      await interaction.reply({ content: 'Ticket wird in 5 Sekunden geschlossen.' });
      setTimeout(() => interaction.channel?.delete().catch(() => {}), 5000);
    },
  },
];
