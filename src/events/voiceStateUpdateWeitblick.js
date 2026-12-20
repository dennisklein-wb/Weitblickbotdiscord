// voiceStateUpdateWeitblick.js — Temporäre Sprachkanäle über einen Hub-Kanal.
// Join-to-Create: Beitritt in den Hub erzeugt einen eigenen Raum mit
// Control-Panel; leere Räume werden automatisch entfernt.

import { Events, ChannelType, PermissionFlagsBits } from 'discord.js';
import { getConfig } from '../services/weitblickService.js';
import { getTempVoice, setTempVoice, deleteTempVoice } from '../services/weitblickService.js';
import { buildControlPanel } from '../commands/Weitblick/modules/voice.js';
import { truncate } from '../utils/wbHelpers.js';
import { logger } from '../utils/logger.js';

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

/** Erstellt einen temporären Sprachkanal und verschiebt das Mitglied hinein. */
async function createTempChannel(guild, member, cfg) {
  const template = cfg.roomNameTemplate || '🔊 {user}s Raum';
  const name = truncate(template.replace(/\{user\}/g, member.displayName), 100);
  const limit = Math.max(0, Math.min(99, Number(cfg.defaultLimit) || 0));

  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildVoice,
    parent: cfg.categoryId || member.voice?.channel?.parentId || undefined,
    userLimit: limit,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
      },
      {
        id: member.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.MoveMembers,
        ],
      },
    ],
    reason: `Temporärer Sprachkanal für ${member.user?.tag || member.id}`,
  });

  await setTempVoice(guild.id, channel.id, member.id);
  await member.voice.setChannel(channel, 'Eigener temporärer Raum').catch(() => {});

  // Control-Panel posten (Sprachkanal oder Fallback-Panelkanal)
  try {
    await channel.send({ content: `<@${member.id}>`, ...buildControlPanel(channel.id, member.id) });
  } catch {
    const fallback = cfg.panelChannelId ? await fetchChannel(guild, cfg.panelChannelId) : null;
    if (fallback?.isTextBased?.()) {
      await fallback
        .send({ content: `<@${member.id}> – dein temporärer Sprachraum **${truncate(channel.name, 100)}**:`, ...buildControlPanel(channel.id, member.id) })
        .catch(() => {});
    }
  }
}

/** Löscht einen leeren temporären Kanal und entfernt den Eintrag. */
async function cleanupTempChannel(guild, channelId) {
  const row = await getTempVoice(guild.id, channelId);
  if (!row) return;

  const channel = await fetchChannel(guild, channelId);
  if (channel && channel.members.size === 0) {
    await deleteTempVoice(guild.id, channelId);
    await channel.delete('Temporärer Sprachkanal ist leer').catch(() => {});
  } else if (!channel) {
    await deleteTempVoice(guild.id, channelId);
  }
}

export default {
  name: Events.VoiceStateUpdate,
  once: false,
  async execute(oldState, newState) {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;
    const guild = newState.guild || oldState.guild;
    if (!guild) return;

    try {
      const cfg = await getConfig(guild.id);
      if (!cfg.voice.enabled || !cfg.voice.hubChannelId) return;

      // Beitritt in den Hub -> neuen Raum erstellen
      if (newState.channelId === cfg.voice.hubChannelId && oldState.channelId !== cfg.voice.hubChannelId) {
        await createTempChannel(guild, member, cfg.voice);
      }

      // Verlassen eines temporären Kanals -> ggf. aufräumen
      if (oldState.channelId && oldState.channelId !== cfg.voice.hubChannelId && oldState.channelId !== newState.channelId) {
        await cleanupTempChannel(guild, oldState.channelId);
      }
    } catch (error) {
      logger.error('[Weitblick][sprachraum] voiceStateUpdate:', error);
    }
  },
};
