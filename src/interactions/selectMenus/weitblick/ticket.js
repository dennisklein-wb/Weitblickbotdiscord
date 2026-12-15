// ticket.js — Erstellt ein privates Beratungs-Ticket aus der Kategorieauswahl.

import {
  ChannelType, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder,
  ButtonBuilder, ButtonStyle, MessageFlags,
} from 'discord.js';
import { getColor } from '../../../config/bot.js';
import { getConfig, createTicket } from '../../../services/weitblickService.js';
import { WB_TICKET_CATEGORIES, WB_SENSITIVE_WARNING } from '../../../config/weitblick.js';

export default [
  {
    name: 'weitblick_ticket_open',
    async execute(interaction) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { guild, member } = interaction;
      const categoryId = interaction.values[0];
      const cfg = await getConfig(guild.id);

      const overwrites = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
      ];
      if (cfg.tickets.staffRoleId) {
        overwrites.push({ id: cfg.tickets.staffRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
      }

      const channel = await guild.channels.create({
        name: `ticket-${member.user.username}`.slice(0, 90),
        type: ChannelType.GuildText,
        parent: cfg.tickets.categoryId || undefined,
        permissionOverwrites: overwrites,
      });

      const meta = WB_TICKET_CATEGORIES[categoryId];
      const ticket = await createTicket(guild.id, { userId: member.id, category: categoryId, channelId: channel.id, subject: meta?.label });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`weitblick_consent:${ticket.id}`).setLabel('Kontakt-Einwilligung').setEmoji('📝').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`weitblick_ticket_claim:${ticket.id}`).setLabel('Übernehmen').setEmoji('🙋').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`weitblick_ticket_close:${ticket.id}`).setLabel('Schließen').setEmoji('🔒').setStyle(ButtonStyle.Danger),
      );

      const embed = new EmbedBuilder().setColor(getColor('primary')).setTitle(`Ticket #${ticket.number} – ${meta?.label || 'Anfrage'}`)
        .setDescription(`${member}, ein Mitarbeiter kümmert sich um dein Anliegen.\n\n${WB_SENSITIVE_WARNING}`);
      await channel.send({ content: member.toString(), embeds: [embed], components: [row] });
      await interaction.editReply({ content: `Dein Ticket wurde erstellt: <#${channel.id}>` });

      if (cfg.tickets.logChannelId) {
        const log = guild.channels.cache.get(cfg.tickets.logChannelId);
        if (log) log.send({ embeds: [new EmbedBuilder().setColor(getColor('info')).setDescription(`Ticket #${ticket.number} von ${member} geöffnet (<#${channel.id}>).`)] }).catch(() => {});
      }
    },
  },
];
