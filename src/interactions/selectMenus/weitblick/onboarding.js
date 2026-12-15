// onboarding.js — Sprach-, Projekt- und Interessenauswahl im Onboarding.

import {
  ActionRowBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
  ButtonBuilder, ButtonStyle, EmbedBuilder,
} from 'discord.js';
import { getColor } from '../../../config/bot.js';
import { logger } from '../../../utils/logger.js';
import { upsertMember } from '../../../services/weitblickService.js';
import { WB_LANGUAGES, WB_PROJECTS, WB_INTERESTS } from '../../../config/weitblick.js';

async function assignNamedRole(guild, member, roleName) {
  if (!roleName || !member) return;
  const role = guild.roles.cache.find((r) => r.name === roleName);
  if (!role) return;
  if (guild.members.me.roles.highest.position <= role.position) return;
  try { await member.roles.add(role); } catch (e) { logger.debug(`[Weitblick] Rolle ${roleName} fehlgeschlagen: ${e.message}`); }
}

function projectMenu() {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('weitblick_onboard_proj').setPlaceholder('Projekt wählen...').setMinValues(1).setMaxValues(2)
      .addOptions(Object.values(WB_PROJECTS).map((p) => new StringSelectMenuOptionBuilder().setLabel(p.label).setValue(p.id).setEmoji(p.emoji))),
  );
}

function interestMenu() {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('weitblick_onboard_int').setPlaceholder('Interessen wählen...').setMinValues(1).setMaxValues(6)
      .addOptions(Object.values(WB_INTERESTS).map((i) => new StringSelectMenuOptionBuilder().setLabel(i.label).setValue(i.id).setEmoji(i.emoji))),
  );
}

export default [
  {
    name: 'weitblick_onboard_lang',
    async execute(interaction) {
      const lang = interaction.values[0];
      await upsertMember(interaction.guildId, interaction.user.id, { language: lang });
      await assignNamedRole(interaction.guild, interaction.member, WB_LANGUAGES[lang]?.role);
      await interaction.update({
        embeds: [new EmbedBuilder().setColor(getColor('primary')).setTitle('Projekt wählen').setDescription('Welches Projekt interessiert dich?')],
        components: [projectMenu()],
      });
    },
  },
  {
    name: 'weitblick_onboard_proj',
    async execute(interaction) {
      const projects = interaction.values;
      await upsertMember(interaction.guildId, interaction.user.id, { projects });
      for (const p of projects) await assignNamedRole(interaction.guild, interaction.member, WB_PROJECTS[p]?.role);
      await interaction.update({
        embeds: [new EmbedBuilder().setColor(getColor('primary')).setTitle('Interessen wählen').setDescription('Was interessiert dich besonders?')],
        components: [interestMenu()],
      });
    },
  },
  {
    name: 'weitblick_onboard_int',
    async execute(interaction) {
      await upsertMember(interaction.guildId, interaction.user.id, { interests: interaction.values });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('weitblick_rules').setLabel('Regeln akzeptieren').setEmoji('✅').setStyle(ButtonStyle.Success),
      );
      await interaction.update({
        embeds: [new EmbedBuilder().setColor(getColor('warning')).setTitle('Regeln bestätigen').setDescription('Bitte bestätige die Serverregeln, um fortzufahren.')],
        components: [row],
      });
    },
  },
];
