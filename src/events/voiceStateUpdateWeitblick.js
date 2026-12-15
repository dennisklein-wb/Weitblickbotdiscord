// voiceStateUpdateWeitblick.js — Temporäre Voice-Channels über einen Hub-Kanal.

import { Events, ChannelType, PermissionFlagsBits } from 'discord.js';
import { getFromDb, setInDb } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { getConfig } from '../services/weitblickService.js';

const ownerKey = (g, c) => `guild:${g}:weitblick:tempvoice:${c}`;

export default {
  name: Events.VoiceStateUpdate,
  once: false,
  async execute(oldState, newState) {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;
    const guild = newState.guild;
    try {
      const cfg = await getConfig(guild.id);
      if (!cfg.voice.enabled || !cfg.voice.hubChannelId) return;

      if (!oldState.channel && newState.channel?.id === cfg.voice.hubChannelId) {
        const channel = await guild.channels.create({
          name: `${member.user.username}s Raum`.slice(0, 90),
          type: ChannelType.GuildVoice,
          parent: newState.channel.parentId || undefined,
          permissionOverwrites: [
            { id: member.id, allow: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.Connect] },
          ],
        });
        await member.voice.setChannel(channel).catch(() => {});
        await setInDb(ownerKey(guild.id, channel.id), member.id);
      }

      if (oldState.channel && oldState.channel.id !== newState.channel?.id) {
        const owner = await getFromDb(ownerKey(guild.id, oldState.channel.id), null);
        if (owner && oldState.channel.members.size === 0) {
          await oldState.channel.delete().catch(() => {});
        }
      }
    } catch (error) {
      logger.error('[Weitblick] voiceStateUpdate:', error);
    }
  },
};
