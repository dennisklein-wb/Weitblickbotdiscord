// voice.js — Control-Panel-Buttons für temporäre Sprachräume.

import {
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import { success, error, warn } from '../../../utils/wbEmbeds.js';
import { hasAdminPermission } from '../../../utils/wbPermission.js';
import { getTempVoice, deleteTempVoice } from '../../../services/weitblickService.js';
import { truncate } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const CTRL_PREFIX = 'wb_voice_ctrl';
const MODAL_PREFIX = 'wb_voice_modal';

/** Lädt einen Kanal robust über Cache oder Fetch. */
async function fetchChannel(guild, id) {
  if (!id || !guild) return null;
  const cached = guild.channels.cache.get(id);
  if (cached) return cached;
  try {
    return await guild.channels.fetch(id);
  } catch {
    return null;
  }
}

/** Autorisierung: Besitzer oder Admin. Sendet bei Ablehnung eine Ephemeral-Nachricht. */
async function authorize(interaction, row) {
  if (interaction.user.id === row.ownerId) return true;
  if (hasAdminPermission(interaction.member)) return true;
  await interaction
    .reply({
      embeds: [error('Nur der Besitzer des Raums oder ein Admin kann diesen Raum steuern.')],
      flags: MessageFlags.Ephemeral,
    })
    .catch(() => {});
  return false;
}

export default [
  {
    name: CTRL_PREFIX,
    async execute(interaction, client, args) {
      const [action, channelId] = Array.isArray(args) ? args : [];
      try {
        const row = await getTempVoice(interaction.guildId, channelId);
        if (!row) {
          return interaction.reply({
            embeds: [error('Dieser Sprachkanal ist nicht (mehr) als temporärer Raum registriert.')],
            flags: MessageFlags.Ephemeral,
          });
        }
        if (!(await authorize(interaction, row))) return;

        const channel = await fetchChannel(interaction.guild, channelId);
        if (!channel) {
          return interaction.reply({
            embeds: [error('Der Sprachkanal wurde nicht gefunden.')],
            flags: MessageFlags.Ephemeral,
          });
        }

        const everyone = interaction.guild.roles.everyone;

        switch (action) {
          case 'rename': {
            const input = new TextInputBuilder()
              .setCustomId('name')
              .setLabel('Neuer Kanalname')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(100)
              .setValue(truncate(channel.name, 100))
              .setRequired(true);
            const modal = new ModalBuilder()
              .setCustomId(`${MODAL_PREFIX}:rename:${channelId}`)
              .setTitle('Kanal umbenennen')
              .addComponents(new ActionRowBuilder().addComponents(input));
            return interaction.showModal(modal);
          }
          case 'limit': {
            const input = new TextInputBuilder()
              .setCustomId('limit')
              .setLabel('Nutzerlimit (0–99)')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(2)
              .setValue(String(channel.userLimit || 0))
              .setRequired(true);
            const modal = new ModalBuilder()
              .setCustomId(`${MODAL_PREFIX}:limit:${channelId}`)
              .setTitle('Nutzerlimit festlegen')
              .addComponents(new ActionRowBuilder().addComponents(input));
            return interaction.showModal(modal);
          }
          case 'lock': {
            await channel.permissionOverwrites.edit(everyone, { Connect: false }, { reason: 'Raum gesperrt' });
            return interaction.reply({ embeds: [success('Der Raum ist jetzt gesperrt. 🔒')], flags: MessageFlags.Ephemeral });
          }
          case 'unlock': {
            await channel.permissionOverwrites.edit(everyone, { Connect: true }, { reason: 'Raum entsperrt' });
            return interaction.reply({ embeds: [success('Der Raum ist jetzt entsperrt. 🔓')], flags: MessageFlags.Ephemeral });
          }
          case 'private': {
            await channel.permissionOverwrites.edit(everyone, { Connect: false }, { reason: 'Raum privat' });
            await channel.permissionOverwrites.edit(
              row.ownerId,
              { ViewChannel: true, Connect: true, Speak: true },
              { reason: 'Besitzerrechte' }
            );
            return interaction.reply({ embeds: [success('Der Raum ist jetzt privat. 🙈')], flags: MessageFlags.Ephemeral });
          }
          case 'public': {
            await channel.permissionOverwrites.edit(everyone, { Connect: true }, { reason: 'Raum öffentlich' });
            return interaction.reply({ embeds: [success('Der Raum ist jetzt öffentlich. 🌍')], flags: MessageFlags.Ephemeral });
          }
          case 'delete': {
            await interaction.reply({ embeds: [success('Der Sprachraum wird gelöscht. 🗑️')], flags: MessageFlags.Ephemeral });
            await deleteTempVoice(interaction.guildId, channelId);
            await channel.delete('Raum durch Besitzer gelöscht').catch(() => {});
            return;
          }
          default:
            return interaction.reply({ embeds: [error('Unbekannte Aktion.')], flags: MessageFlags.Ephemeral });
        }
      } catch (err) {
        logger.error(`[Weitblick][sprachraum] button ${action}: ${err.stack || err.message}`);
        return errorReply(interaction);
      }
    },
  },
];

/** Einheitliche Fehlerantwort für Interaktionen. */
async function errorReply(interaction) {
  const payload = { embeds: [warn('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')], flags: MessageFlags.Ephemeral };
  try {
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
    else await interaction.reply(payload);
  } catch {
    /* ignorieren */
  }
}
