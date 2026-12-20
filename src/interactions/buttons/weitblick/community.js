// community.js — Regeln bestätigen, Event-Anmeldung und Quiz-Auswertung.

import { EmbedBuilder, MessageFlags } from 'discord.js';
import { getColor } from '../../../config/bot.js';
import { logger } from '../../../utils/logger.js';
import {
  getConfig, findMember, upsertMember, toggleEventParticipation, recordQuizResult,
} from '../../../services/weitblickService.js';
import { WB_DAILY_QUESTIONS, WB_INTERESTS } from '../../../config/weitblick.js';

async function assignNamedRole(guild, member, roleName, configuredId) {
  let role = configuredId ? guild.roles.cache.get(configuredId) : null;
  if (!role && roleName) role = guild.roles.cache.find((r) => r.name === roleName);
  if (!role || !member) return;
  if (guild.members.me.roles.highest.position <= role.position) return;
  try { await member.roles.add(role); } catch (e) { logger.debug(`[Weitblick] Rolle ${roleName} fehlgeschlagen: ${e.message}`); }
}

export default [
  {
    name: 'weitblick_rules',
    async execute(interaction) {
      await upsertMember(interaction.guildId, interaction.user.id, { rulesAccepted: true, rulesAcceptedAt: new Date().toISOString() });
      const guild = interaction.guild;
      const cfg = await getConfig(guild.id);
      const member = await guild.members.fetch(interaction.user.id).catch(() => null);
      const record = await findMember(guild.id, interaction.user.id);
      if (member && record) {
        for (const id of record.interests || []) {
          await assignNamedRole(guild, member, WB_INTERESTS[id]?.role, cfg.roles[id]);
        }
      }
      await interaction.update({
        embeds: [new EmbedBuilder().setColor(getColor('success')).setTitle('Willkommen bei Weitblick!')
          .setDescription('Deine Einrichtung ist abgeschlossen und deine Rollen wurden vergeben.')],
        components: [],
      });
    },
  },
  {
    name: 'weitblick_event_join',
    async execute(interaction, client, args) {
      const result = await toggleEventParticipation(interaction.guildId, args[0], interaction.user.id);
      if (!result) return interaction.reply({ content: 'Event nicht gefunden.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ content: result.joined ? 'Du bist dabei! ✅' : 'Du hast dich ausgetragen.', flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'weitblick_event_leave',
    async execute(interaction, client, args) {
      const result = await toggleEventParticipation(interaction.guildId, args[0], interaction.user.id);
      if (!result) return interaction.reply({ content: 'Event nicht gefunden.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ content: result.joined ? 'Du bist dabei! ✅' : 'Du hast dich ausgetragen.', flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'weitblick_quiz',
    async execute(interaction, client, args) {
      const q = WB_DAILY_QUESTIONS.find((x) => x.id === args[0]);
      if (!q) return interaction.reply({ content: 'Frage nicht gefunden.', flags: MessageFlags.Ephemeral });
      const correct = Number(args[1]) === q.correct;
      await recordQuizResult(interaction.guildId, interaction.user.id, { correct, points: 1 });
      return interaction.reply({ content: `${correct ? '✅ Richtig!' : '❌ Leider falsch.'}\n${q.explanation}`, flags: MessageFlags.Ephemeral });
    },
  },
];
