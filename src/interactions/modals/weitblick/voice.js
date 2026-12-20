// voice.js — Modals (Umbenennen / Limit) für temporäre Sprachräume.

import { MessageFlags } from 'discord.js';
import { success, error, warn } from '../../../utils/wbEmbeds.js';
import { hasAdminPermission } from '../../../utils/wbPermission.js';
import { getTempVoice } from '../../../services/weitblickService.js';
import { truncate } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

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

export default [
  {
    name: MODAL_PREFIX,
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

        if (action === 'rename') {
          const name = (interaction.fields.getTextInputValue('name') || '').trim();
          if (!name) {
            return interaction.reply({ embeds: [warn('Bitte gib einen gültigen Namen ein.')], flags: MessageFlags.Ephemeral });
          }
          const safe = truncate(name, 100);
          await channel.setName(safe, 'Kanal umbenannt').catch(() => {});
          return interaction.reply({
            embeds: [success(`Der Raum heißt jetzt **${safe}**.`)],
            flags: MessageFlags.Ephemeral,
          });
        }

        if (action === 'limit') {
          const raw = (interaction.fields.getTextInputValue('limit') || '').trim();
          const limit = Number.parseInt(raw, 10);
          if (Number.isNaN(limit) || limit < 0 || limit > 99) {
            return interaction.reply({
              embeds: [warn('Ungültiges Limit. Bitte gib eine Zahl zwischen 0 und 99 an.')],
              flags: MessageFlags.Ephemeral,
            });
          }
          await channel.setUserLimit(limit, 'Limit geändert').catch(() => {});
          return interaction.reply({
            embeds: [success(limit === 0 ? 'Das Limit wurde entfernt (unbegrenzt).' : `Das Limit wurde auf **${limit}** gesetzt.`)],
            flags: MessageFlags.Ephemeral,
          });
        }

        return interaction.reply({ embeds: [error('Unbekannte Aktion.')], flags: MessageFlags.Ephemeral });
      } catch (err) {
        logger.error(`[Weitblick][sprachraum] modal ${action}: ${err.stack || err.message}`);
        const payload = { embeds: [warn('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')], flags: MessageFlags.Ephemeral };
        try {
          if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
          else await interaction.reply(payload);
        } catch {
          /* ignorieren */
        }
      }
    },
  },
];
