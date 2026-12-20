// quiz.js — Gruppe "quiz": Finanz-Quiz (Info, Ranking, Testfrage).
// Die tägliche Frage wird per Cron (runDailyQuiz) veröffentlicht und über den
// Button weitblick_quiz ausgewertet; hier kommen nur die Verwaltungsbefehle.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info, warn } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { get as getConfig, isEnabled } from '../../../services/wbConfig.js';
import { getQuizStats, getQuizRanking } from '../../../services/weitblickService.js';
import { WB_DAILY_QUESTIONS, WB_THEME } from '../../../config/weitblick.js';
import { pick, formatNumber } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'quiz';
const MODULE = 'quiz';

const PERIOD_LABELS = { daily: 'Heute', weekly: 'Letzte 7 Tage', monthly: 'Letzte 30 Tage', alltime: 'Gesamt' };
const MEDALS = ['🥇', '🥈', '🥉'];

function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

/** Team-Prüfung über die CRM-Teamrollen. */
async function isTeam(interaction) {
  const teamRoles = await getConfig(interaction.guildId, 'crm', 'teamRoles', []);
  return isTeamMember(interaction.member, teamRoles);
}

/** Veröffentlicht sofort eine Quizfrage im Zielkanal. */
async function publishTestQuestion(client, guildId, channelId, question) {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || typeof channel.send !== 'function') return false;
  const row = new ActionRowBuilder().addComponents(
    ...question.options.map((opt, i) =>
      new ButtonBuilder().setCustomId(`weitblick_quiz:${question.id}:${i}`).setLabel(opt).setStyle(ButtonStyle.Secondary)
    )
  );
  await channel.send({
    embeds: [embed({ title: '🧠 Finanzfrage', description: question.question, color: WB_THEME.primary })],
    components: [row],
  });
  return true;
}

async function handleInfo(interaction, guildId) {
  const channelId = await getConfig(guildId, MODULE, 'channel', null);
  const times = (await getConfig(guildId, MODULE, 'times', ['12:00', '18:00'])) || [];
  const stats = await getQuizStats(guildId, interaction.user.id);
  const participated = stats?.total || 0;
  const correct = stats?.correct || 0;

  return reply(
    interaction,
    embed({
      title: '🧠 Finanz-Quiz',
      description: 'Teste dein Finanzwissen und sammle XP in der Community.',
      color: WB_THEME.primary,
      fields: [
        { name: 'Kanal', value: channelId ? `<#${channelId}>` : 'nicht konfiguriert', inline: true },
        { name: 'Zeiten', value: times.join(', ') || '–', inline: true },
        { name: 'Deine Teilnahmen', value: formatNumber(participated, 0), inline: true },
        { name: 'Richtig', value: formatNumber(correct, 0), inline: true },
        { name: 'Genauigkeit', value: `${stats?.accuracy || 0} %`, inline: true },
        { name: 'Serie', value: `aktuell ${stats?.streak || 0} • Bestwert ${stats?.bestStreak || 0}`, inline: true },
      ],
    })
  );
}

async function handleRanking(interaction, guildId) {
  const zeitraum = interaction.options.getString('zeitraum') || 'alltime';
  const rows = await getQuizRanking(guildId, zeitraum, 10);
  const lines = rows.length
    ? rows
        .map((r, i) => {
          const acc = r.total ? Math.round((r.correct / r.total) * 100) : 0;
          const rank = MEDALS[i] || `\`${i + 1}.\``;
          return `${rank} <@${r.userId}> — **${r.correct}** richtig • ${acc} % (${r.total})`;
        })
        .join('\n')
    : 'Noch keine Teilnahmen in diesem Zeitraum.';
  return reply(interaction, embed({ title: `🏆 Quiz-Ranking – ${PERIOD_LABELS[zeitraum]}`, description: lines, color: WB_THEME.accent }));
}

async function handleFrage(interaction, client, guildId) {
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann Testfragen auslösen.'));
  }
  const channelId = (await getConfig(guildId, MODULE, 'channel', null)) || interaction.channelId;
  const question = pick(WB_DAILY_QUESTIONS);
  const ok = await publishTestQuestion(client, guildId, channelId, question);
  if (!ok) {
    return reply(interaction, error('Es konnte keine Frage veröffentlicht werden. Prüfe den konfigurierten Kanal.'));
  }
  return reply(interaction, success(`Neue Frage in <#${channelId}> gepostet.`));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Finanz-Quiz: Info, Ranking und Testfrage');
    g.addSubcommand((s) => s.setName('info').setDescription('Zeigt Konfiguration und deine Quiz-Statistik'));
    g.addSubcommand((s) =>
      s
        .setName('ranking')
        .setDescription('Zeigt das Quiz-Ranking')
        .addStringOption((o) =>
          o
            .setName('zeitraum')
            .setDescription('Zeitraum des Rankings')
            .addChoices(
              { name: 'Heute', value: 'daily' },
              { name: 'Letzte 7 Tage', value: 'weekly' },
              { name: 'Letzte 30 Tage', value: 'monthly' },
              { name: 'Gesamt', value: 'alltime' }
            )
        )
    );
    g.addSubcommand((s) => s.setName('frage').setDescription('Veröffentlicht sofort eine Beispiel-Frage (Team)'));
    return g;
  },

  async handle(interaction, client, sub, guildConfig) {
    const guildId = interaction.guildId;
    if (!(await isEnabled(guildId, MODULE))) {
      guildConfig; // Modul deaktiviert → Hinweis (Konfiguration über /weitblick admin)
    }
    try {
      switch (sub) {
        case 'info':
          return await handleInfo(interaction, guildId);
        case 'ranking':
          return await handleRanking(interaction, guildId);
        case 'frage':
          return await handleFrage(interaction, client, guildId);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][quiz] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error(`Aktion fehlgeschlagen: ${err.message}`));
    }
  },
};

export { MODULE };
