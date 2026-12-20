// analytics.js — Gruppe "statistik": Kennzahlen-Dashboard, CRM-Pipeline und
// automatischer Wochenreport. Es werden ausschließlich aggregierte Kennzahlen
// (keine personenbezogenen Daten) ausgewertet.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { formatNumber, dateKey } from '../../../utils/wbHelpers.js';
import { get as getConfig, isEnabled } from '../../../services/wbConfig.js';
import { sumLastDays, getValue } from '../../../services/wbAnalytics.js';
import { listQuizResults, countLeadsByStatus } from '../../../services/weitblickService.js';
import { WB_THEME, WB_LEAD_STATUSES } from '../../../config/weitblick.js';
import { CALC_BY_NAME } from './calculators.js';
import { logger } from '../../../utils/logger.js';

const group = 'statistik';
const MODULE = 'analytics';
const DAY_MS = 86400000;

/** Werkzeugliste aus den Finanzrechnern (Name + Kurzlabel). */
const TOOLS = Object.values(CALC_BY_NAME).map((c) => ({ name: c.name, label: c.short || c.label }));

/** Team-Prüfung anhand der zentralen Team-Rollen (crm.teamRoles). */
async function isStaff(interaction) {
  const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
  return isTeamMember(interaction.member, roles);
}

/** Sendet eine Nachricht an einen Kanal (falls vorhanden). */
async function sendToChannel(client, channelId, payload) {
  if (!channelId) return null;
  try {
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch && ch.isTextBased()) return await ch.send(payload);
  } catch (err) {
    logger.warn(`[Weitblick] Report-Kanal ${channelId} nicht erreichbar: ${err.message}`);
  }
  return null;
}

/** Formatiert "YYYY-MM-DD" als "DD.MM.YYYY". */
function fmtDate(dk) {
  const [y, m, d] = String(dk).split('-');
  return `${d}.${m}.${y}`;
}

/** Aktueller Wochentag (0=So..6=Sa) in der konfigurierten Zeitzone. */
function weekdayInTz() {
  const tz = process.env.TIMEZONE || 'Europe/Berlin';
  try {
    const short = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(new Date());
    const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return map[short] ?? new Date().getDay();
  } catch {
    return new Date().getDay();
  }
}

/* ----------------------------- Aggregationen ----------------------------- */

async function growthStats(client, guildId, days) {
  const joins = await sumLastDays(client, guildId, 'member_join', days);
  const leaves = await sumLastDays(client, guildId, 'member_leave', days);
  return { joins, leaves, net: joins - leaves };
}

async function activityStats(client, guildId, days) {
  const xpWeek = await sumLastDays(client, guildId, 'xp_awarded', days);
  const messagesWeek = await sumLastDays(client, guildId, 'messages', days);
  const xpTotal = await getValue(client, guildId, 'xp_total');
  return { xpWeek, messagesWeek, xpTotal };
}

async function quizStats(guildId) {
  const results = await listQuizResults(guildId);
  const participations = results.reduce((a, r) => a + (r.total || 0), 0);
  const correct = results.reduce((a, r) => a + (r.correct || 0), 0);
  return { participations, correct, players: results.length };
}

async function featureStats(client, guildId, days) {
  const pollCreated = await sumLastDays(client, guildId, 'poll_created', days);
  const pollVote = await sumLastDays(client, guildId, 'poll_vote', days);
  const giveawayCreated = await sumLastDays(client, guildId, 'giveaway_created', days);
  const giveawayEntry = await sumLastDays(client, guildId, 'giveaway_entry', days);
  const eventSignup = await sumLastDays(client, guildId, 'event_signup', days);
  const challengeEntry = await sumLastDays(client, guildId, 'challenge_played', days);
  const duelPlayed = await sumLastDays(client, guildId, 'duel_played', days);
  return { pollCreated, pollVote, giveawayCreated, giveawayEntry, eventSignup, challengeEntry, duelPlayed };
}

async function toolStats(client, guildId, days) {
  const rows = [];
  let total = 0;
  for (const t of TOOLS) {
    const c = await sumLastDays(client, guildId, `tool_${t.name}`, days);
    total += c;
    if (c > 0) rows.push({ tool: t.name, label: t.label, c });
  }
  rows.sort((a, b) => b.c - a.c);
  return { total, rows: rows.slice(0, 5) };
}

async function pipelineStats(guildId) {
  const counts = await countLeadsByStatus(guildId);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { counts, total };
}

async function metricsFields(client, guildId, days) {
  const [growth, act, quiz, feat, tools, pipe] = await Promise.all([
    growthStats(client, guildId, days),
    activityStats(client, guildId, days),
    quizStats(guildId),
    featureStats(client, guildId, days),
    toolStats(client, guildId, days),
    pipelineStats(guildId),
  ]);
  return { growth, act, quiz, feat, tools, pipe };
}

/* ------------------------------- Embeds ---------------------------------- */

function pipelineText(pipe) {
  if (!pipe.total) return 'Keine Leads vorhanden.';
  const lines = WB_LEAD_STATUSES.map((s) => `• ${s}: **${pipe.counts[s] || 0}**`);
  lines.push(`**Gesamt: ${pipe.total}**`);
  return lines.join('\n');
}

async function buildOverviewEmbed(client, guild) {
  const m = await metricsFields(client, guild.id, 7);
  return embed({
    title: 'Analytics-Übersicht',
    description: `Kennzahlen für **${guild.name}** (letzte 7 Tage, aggregiert).`,
    color: WB_THEME.primary,
    fields: [
      { name: 'Mitglieder', value: `Gesamt: **${formatNumber(guild.memberCount, 0)}**\nBeitritte: **${m.growth.joins}**\nAustritte: **${m.growth.leaves}**\nNetto: **${m.growth.net >= 0 ? '+' : ''}${m.growth.net}**` },
      { name: 'Aktivität', value: `XP (7 T.): **${formatNumber(m.act.xpWeek, 0)}**\nNachrichten (7 T.): **${formatNumber(m.act.messagesWeek, 0)}**\nXP gesamt: **${formatNumber(m.act.xpTotal, 0)}**` },
      { name: 'Quiz', value: `Teilnahmen (gesamt): **${m.quiz.participations}**\nRichtige Antworten: **${m.quiz.correct}**\nSpieler: **${m.quiz.players}**` },
      { name: 'Community', value: `Umfragen: **${m.feat.pollCreated}** (Stimmen: ${m.feat.pollVote})\nGiveaways: **${m.feat.giveawayCreated}** (Teiln.: ${m.feat.giveawayEntry})\nEvents: **${m.feat.eventSignup}**\nChallenges: **${m.feat.challengeEntry}**\nDuelle: **${m.feat.duelPlayed}**` },
      { name: 'Rechner-Nutzung', value: `Aufrufe (7 T.): **${formatNumber(m.tools.total, 0)}**` },
      { name: 'CRM-Pipeline', value: `Leads gesamt: **${m.pipe.total}**` },
      { name: 'Datenschutz', value: 'Rein aggregierte Kennzahlen – keine personenbezogenen Daten.' },
    ],
    timestamp: true,
  });
}

async function buildPipelinesEmbed(client, guild) {
  const pipe = await pipelineStats(guild.id);
  const fields = WB_LEAD_STATUSES.map((s) => ({ name: s, value: String(pipe.counts[s] || 0), inline: true }));
  return embed({
    title: 'CRM-Pipeline',
    description: `Leads gesamt: **${pipe.total}**`,
    color: WB_THEME.primary,
    fields,
    timestamp: true,
  });
}

async function buildReportEmbed(client, guild, days = 7) {
  const m = await metricsFields(client, guild.id, days);
  const end = dateKey();
  const start = dateKey(new Date(Date.now() - (days - 1) * DAY_MS));
  const period = `${fmtDate(start)} – ${fmtDate(end)}`;
  const toolsText = m.tools.rows.length ? m.tools.rows.map((t) => `• ${t.label}: ${t.c}`).join('\n') : '• keine Nutzung';

  return embed({
    title: 'Wöchentlicher WEITBLICK-Report',
    description: `Zeitraum: **${period}**\nServer: **${guild.name}**`,
    color: WB_THEME.primary,
    fields: [
      { name: 'Mitgliederwachstum', value: `Beitritte: **${m.growth.joins}**\nAustritte: **${m.growth.leaves}**\nNetto: **${m.growth.net >= 0 ? '+' : ''}${m.growth.net}**` },
      { name: 'Aktivität', value: `XP (Zeitraum): **${formatNumber(m.act.xpWeek, 0)}**\nNachrichten: **${formatNumber(m.act.messagesWeek, 0)}**\nXP gesamt: **${formatNumber(m.act.xpTotal, 0)}**` },
      { name: 'Quiz', value: `Teilnahmen: **${m.quiz.participations}**\nRichtige Antworten: **${m.quiz.correct}**\nAktive Spieler: **${m.quiz.players}**` },
      { name: 'Community & Events', value: `Umfragen: **${m.feat.pollCreated}** • Stimmen: **${m.feat.pollVote}**\nGiveaways: **${m.feat.giveawayCreated}** • Teilnahmen: **${m.feat.giveawayEntry}**\nEvent-Anmeldungen: **${m.feat.eventSignup}**\nChallenges: **${m.feat.challengeEntry}**\nDuelle: **${m.feat.duelPlayed}**` },
      { name: 'Finanzrechner (Nutzung)', value: `Aufrufe gesamt: **${formatNumber(m.tools.total, 0)}**\n${toolsText}` },
      { name: 'CRM-Pipeline', value: pipelineText(m.pipe) },
      { name: 'Datenschutz', value: 'Aggregierte Kennzahlen, keine personenbezogenen Daten.' },
    ],
    timestamp: true,
  });
}

/* ------------------------- Automatischer Wochenreport -------------------- */

/** Prüft für alle Server, ob der Wochenreport jetzt fällig ist, und postet ihn. */
export async function runWeeklyReports(client) {
  const weekday = weekdayInTz();
  const hour = new Date().getHours();
  for (const guildId of client.guilds.cache.keys()) {
    try {
      if (!(await isEnabled(guildId, MODULE))) continue;
      const day = Number(await getConfig(guildId, MODULE, 'weeklyReportDay', 1));
      if (weekday !== day) continue;
      const time = String((await getConfig(guildId, MODULE, 'weeklyReportTime', '09:00')) || '09:00');
      const [hh] = time.split(':').map(Number);
      if (hour !== hh) continue;

      const channelId = await getConfig(guildId, MODULE, 'reportChannel', null);
      if (!channelId) continue;
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      if (!guild) continue;

      await sendToChannel(client, channelId, { embeds: [await buildReportEmbed(client, guild)] });
      logger.info(`[Weitblick] Wochenreport für Guild ${guildId} veröffentlicht.`);
    } catch (err) {
      logger.error(`[Weitblick] Wochenreport ${guildId}: ${err.message}`);
    }
  }
}

/* ------------------------------ Subcommands ------------------------------ */

async function handleReport(interaction, client) {
  const guild = interaction.guild;
  const em = await buildReportEmbed(client, guild);
  const channelId = await getConfig(guild.id, MODULE, 'reportChannel', null);
  if (channelId) {
    const posted = await sendToChannel(client, channelId, { embeds: [em] });
    if (posted) {
      return InteractionHelper.safeEditReply(interaction, { embeds: [success(`Wochenreport in <#${channelId}> veröffentlicht.`)] });
    }
  }
  return InteractionHelper.safeEditReply(interaction, { embeds: [em] });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Kennzahlen, CRM-Pipeline und Wochenreport (Team)');
    g.addSubcommand((s) => s.setName('uebersicht').setDescription('Kennzahlen-Dashboard anzeigen'));
    g.addSubcommand((s) => s.setName('report').setDescription('Erstellt sofort einen Wochenreport'));
    g.addSubcommand((s) => s.setName('pipelines').setDescription('CRM-Pipeline-Übersicht anzeigen'));
    return g;
  },

  async handle(interaction, client, sub) {
    if (!(await isStaff(interaction))) {
      return InteractionHelper.safeEditReply(interaction, { embeds: [denyEmbed()] });
    }
    switch (sub) {
      case 'uebersicht':
        return InteractionHelper.safeEditReply(interaction, { embeds: [await buildOverviewEmbed(client, interaction.guild)] });
      case 'pipelines':
        return InteractionHelper.safeEditReply(interaction, { embeds: [await buildPipelinesEmbed(client, interaction.guild)] });
      case 'report':
        return handleReport(interaction, client);
      default:
        return InteractionHelper.safeEditReply(interaction, { content: 'Unbekanntes Unterkommando.' });
    }
  },
};

export { MODULE };
