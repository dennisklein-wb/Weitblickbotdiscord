// voice.js — User-Selects (einladen / entfernen / Besitz übertragen) für temporäre Sprachräume.

import { MessageFlags } from 'discord.js';
import { success, error, warn } from '../../../utils/wbEmbeds.js';
import { hasAdminPermission } from '../../../utils/wbPermission.js';
import { getTempVoice, setTempVoiceOwner } from '../../../services/weitblickService.js';
import { buildControlPanel } from '../../../commands/Weitblick/modules/voice.js';
import { logger } from '../../../utils/logger.js';

const INVITE_SELECT = 'wb_voice_invite';
const KICK_SELECT = 'wb_voice_kick';
const TRANSFER_SELECT = 'wb_voice_transfer';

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

/** Autorisierung: Besitzer oder Admin. */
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

async function onSelect(interaction) {
  const [base, channelId] = interaction.customId.split(':');
  const targetId = interaction.values[0];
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

    if (base === INVITE_SELECT) {
      await channel.permissionOverwrites
        .edit(targetId, { ViewChannel: true, Connect: true }, { reason: 'Nutzer eingeladen' })
        .catch(() => {});
      return interaction.reply({
        embeds: [success(`<@${targetId}> darf dem Raum nun beitreten. ✅`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (base === KICK_SELECT) {
      const target = await interaction.guild.members.fetch(targetId).catch(() => null);
      if (target?.voice?.channelId === channelId) {
        await target.voice.disconnect('Aus dem Raum entfernt').catch(() => {});
      }
      return interaction.reply({
        embeds: [success(`<@${targetId}> wurde aus dem Raum entfernt. 👢`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (base === TRANSFER_SELECT) {
      await setTempVoiceOwner(interaction.guildId, channelId, targetId);

      await channel.permissionOverwrites
        .edit(
          targetId,
          { ManageChannels: true, ViewChannel: true, Connect: true, Speak: true, MoveMembers: true },
          { reason: 'Besitz übertragen' }
        )
        .catch(() => {});

      // Panel mit neuem Besitzer erneut posten
      await channel
        .send({ content: `<@${targetId}> ist jetzt Besitzer dieses Raums.`, ...buildControlPanel(channelId, targetId) })
        .catch(() => {});

      return interaction.reply({
        embeds: [success(`Die Besitzrechte wurden an <@${targetId}> übertragen. 👑`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    return interaction.reply({ embeds: [error('Unbekannte Auswahl.')], flags: MessageFlags.Ephemeral });
  } catch (err) {
    logger.error(`[Weitblick][sprachraum] select ${base}: ${err.stack || err.message}`);
    const payload = { embeds: [warn('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')], flags: MessageFlags.Ephemeral };
    try {
      if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch {
      /* ignorieren */
    }
  }
}

export default [
  { name: INVITE_SELECT, execute: onSelect },
  { name: KICK_SELECT, execute: onSelect },
  { name: TRANSFER_SELECT, execute: onSelect },
];
