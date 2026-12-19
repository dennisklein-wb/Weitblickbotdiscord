'use strict';

/**
 * Modul: analytics — Analytics & Reporting (Section 14).
 * Aggregiert ausschließlich anonymisierte Kennzahlen (keine PII) und stellt
 * ein Statistik-Dashboard, CRM-Pipeline-Übersicht sowie einen automatischen
 * Wöchentlichen WEITBLICK-Report bereit.
 */

const { SlashCommandBuilder, Events, MessageFlags } = require('discord.js');

const { hasAdminPermission, isTeamMember, denyEmbed } = require('../../core/permissions');
const { embed, success, error, theme } = require('../../utils/embeds');
const { formatNumber, dateKey } = require('../../utils/helpers');
const { increment, sumLastDays } = require('../../services/analyticsService');

const { leadStatuses } = require('../../config/weitblick');

const MODULE = 'analytics';
const DAY_MS = 86400000;

/* ------------------------------------------------------------------ *
 * Hilfsfunktionen
 * ------------------------------------------------------------------ */

function isStaff(client, member) {
  if (!member) return false;
  if (hasAdminPermission(member)) return true;
  const teamRoles = client.config.get(member.guild.id, 'crm', 'teamRoles', []) || [];
  return isTeamMember(member, teamRoles);
}

async function sendToChannel(client, channelId, payload) {
  if (!channelId) return null;
  try {
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch && typeof ch.send === 'function') return await ch.send(payload);
  } catch (err) {
    client.logger.warn(`Konnte Report-Kanal ${channelId} nicht bespielen: ${err.message}`);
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

/* ------------------------------------------------------------------ *
 * Aggregationen (nur Kennzahlen, keine personenbezogenen Daten)
 * ------------------------------------------------------------------ */

/** Mitgliederwachstum der letzten n Tage. */
async function growthStats(client, guildId, days = 7) {
  const cutoff = Date.now() - days * DAY_MS;
  try {
    const joins = (await client.db
      .prepare("SELECT COUNT(*) AS c FROM member_events WHERE guild_id = ? AND type LIKE '%join%' AND created_at >= ?")
      .get(guildId, cutoff)).c;
    const leaves = (await client.db
      .prepare("SELECT COUNT(*) AS c FROM member_events WHERE guild_id = ? AND type LIKE '%leave%' AND created_at >= ?")
      .get(guildId, cutoff)).c;
    const aj = await sumLastDays(client.db, guildId, 'member_join', days);
    const al = await sumLastDays(client.db, guildId, 'member_leave', days);
    const j = joins || aj;
    const l = leaves || al;
    return { joins: j, leaves: l, net: j - l };
  } catch {
    return { joins: 0, leaves: 0, net: 0 };
  }
}

/** Aktivität: XP und Nachrichten. */
async function activityStats(client, guildId, days = 7) {
  const cutoff = Date.now() - days * DAY_MS;
  try {
    const xpWeek = (await client.db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM xp_log WHERE guild_id = ? AND created_at >= ?')
      .get(guildId, cutoff)).s;
    const messagesTotal = (await client.db.prepare('SELECT COALESCE(SUM(messages), 0) AS s FROM members WHERE guild_id = ?').get(guildId)).s;
    const xpTotal = (await client.db.prepare('SELECT COALESCE(SUM(xp), 0) AS s FROM members WHERE guild_id = ?').get(guildId)).s;
    return { xpWeek, messagesTotal, xpTotal };
  } catch {
    return { xpWeek: 0, messagesTotal: 0, xpTotal: 0 };
  }
}

/** Quiz-Kennzahlen der letzten n Tage. */
async function quizStats(client, guildId, days = 7) {
  const cutoff = Date.now() - days * DAY_MS;
  try {
    const part = await client.db
      .prepare('SELECT COUNT(*) AS c, COALESCE(SUM(correct), 0) AS s FROM quiz_participation WHERE guild_id = ? AND created_at >= ?')
      .get(guildId, cutoff);
    const players = (await client.db.prepare('SELECT COUNT(*) AS c FROM quiz_stats WHERE guild_id = ?').get(guildId)).c;
    const bestStreak = (await client.db.prepare('SELECT COALESCE(MAX(best_streak), 0) AS s FROM quiz_stats WHERE guild_id = ?').get(guildId)).s;
    return { participations: part.c, correct: part.s, players, bestStreak };
  } catch {
    return { participations: 0, correct: 0, players: 0, bestStreak: 0 };
  }
}

/** Community-/Feature-Kennzahlen der letzten n Tage. */
async function featureStats(client, guildId, days = 7) {
  try {
    const pollCreated = await sumLastDays(client.db, guildId, 'poll_created', days);
    const pollVote = await sumLastDays(client.db, guildId, 'poll_vote', days);
    const giveawayCreated = await sumLastDays(client.db, guildId, 'giveaway_created', days);
    const giveawayEntry = await sumLastDays(client.db, guildId, 'giveaway_entry', days);
    const eventSignup = await sumLastDays(client.db, guildId, 'event_signup', days);
    const challengeEntry = await sumLastDays(client.db, guildId, 'challenge_entry', days);
    return { pollCreated, pollVote, giveawayCreated, giveawayEntry, eventSignup, challengeEntry };
  } catch {
    return { pollCreated: 0, pollVote: 0, giveawayCreated: 0, giveawayEntry: 0, eventSignup: 0, challengeEntry: 0 };
  }
}

/** Nutzung der Finanzrechner (Top-Werkzeuge) der letzten n Tage. */
async function toolStats(client, guildId, days = 7) {
  const cutoff = Date.now() - days * DAY_MS;
  try {
    const rows = await client.db
      .prepare('SELECT tool, COUNT(*) AS c FROM tool_usage WHERE guild_id = ? AND created_at >= ? GROUP BY tool ORDER BY c DESC LIMIT 5')
      .all(guildId, cutoff);
    const total = (await client.db
      .prepare('SELECT COUNT(*) AS c FROM tool_usage WHERE guild_id = ? AND created_at >= ?')
      .get(guildId, cutoff)).c;
    return { total, rows };
  } catch {
    return { total: 0, rows: [] };
  }
}

/** CRM-Pipeline: Leads je Status. */
async function pipelineStats(client, guildId) {
  try {
    const rows = await client.db.prepare('SELECT status, COUNT(*) AS c FROM leads WHERE guild_id = ? GROUP BY status').all(guildId);
    const counts = {};
    for (const r of rows) counts[r.status] = r.c;
    const total = rows.reduce((acc, r) => acc + r.c, 0);
    return { counts, total };
  } catch {
    return { counts: {}, total: 0 };
  }
}

/* ------------------------------------------------------------------ *
 * Embed-Builder
 * ------------------------------------------------------------------ */

/** Gemeinsame Kennzahlenfelder für Übersicht und Report. */
async function metricsFields(client, guildId, days) {
  const growth = await growthStats(client, guildId, days);
  const act = await activityStats(client, guildId, days);
  const quiz = await quizStats(client, guildId, days);
  const feat = await featureStats(client, guildId, days);
  const tools = await toolStats(client, guildId, days);
  const pipe = await pipelineStats(client, guildId);
  return { growth, act, quiz, feat, tools, pipe };
}

async function buildOverviewEmbed(client, guild) {
  const m = await metricsFields(client, guild.id, 7);
  return embed({
    title: '📊 Analytics-Übersicht',
    description: `Kennzahlen für **${guild.name}** (letzte 7 Tage, aggregiert).`,
    color: theme.primary,
    fields: [
      { name: '👥 Mitglieder', value: `Gesamt: **${formatNumber(guild.memberCount, 0)}**\nBeitritte: **${m.growth.joins}**\nAustritte: **${m.growth.leaves}**\nNetto: **${m.growth.net >= 0 ? '+' : ''}${m.growth.net}**` },
      { name: '💬 Aktivität', value: `XP (7 T.): **${formatNumber(m.act.xpWeek, 0)}**\nNachrichten ges.: **${formatNumber(m.act.messagesTotal, 0)}**\nXP ges.: **${formatNumber(m.act.xpTotal, 0)}**` },
      { name: '🧠 Quiz', value: `Teilnahmen (7 T.): **${m.quiz.participations}**\nRichtig (7 T.): **${m.quiz.correct}**\nSpieler: **${m.quiz.players}**` },
      { name: '🎉 Community', value: `Polls: **${m.feat.pollCreated}** (Stimmen: ${m.feat.pollVote})\nGiveaways: **${m.feat.giveawayCreated}** (Teiln.: ${m.feat.giveawayEntry})\nEvent-Anmeldungen: **${m.feat.eventSignup}**` },
      { name: '🧮 Rechner-Nutzung', value: `Aufrufe (7 T.): **${formatNumber(m.tools.total, 0)}**` },
      { name: '🎯 CRM-Pipeline', value: `Leads gesamt: **${m.pipe.total}**` },
    ],
    timestamp: true,
  });
}

async function buildReportEmbed(client, guild, days = 7) {
  const m = await metricsFields(client, guild.id, days);
  const end = dateKey();
  const start = dateKey(new Date(Date.now() - (days - 1) * DAY_MS));
  const period = `${fmtDate(start)} – ${fmtDate(end)}`;

  const toolsText = m.tools.rows.length ? m.tools.rows.map((t) => `• \`${t.tool}\`: ${t.c}`).join('\n') : '• keine Nutzung';

  return embed({
    title: 'Wöchentlicher WEITBLICK-Report',
    description: `Zeitraum: **${period}**\nServer: **${guild.name}**`,
    color: theme.primary,
    fields: [
      { name: '👥 Mitgliederwachstum', value: `Beitritte: **${m.growth.joins}**\nAustritte: **${m.growth.leaves}**\nNetto: **${m.growth.net >= 0 ? '+' : ''}${m.growth.net}**` },
      { name: '💬 Aktivität', value: `XP (Zeitraum): **${formatNumber(m.act.xpWeek, 0)}**\nNachrichten ges.: **${formatNumber(m.act.messagesTotal, 0)}**\nXP ges.: **${formatNumber(m.act.xpTotal, 0)}**` },
      { name: '🧠 Quiz', value: `Teilnahmen: **${m.quiz.participations}**\nRichtige Antworten: **${m.quiz.correct}**\nAktive Spieler: **${m.quiz.players}**\nBester Streak: **${m.quiz.bestStreak}**` },
      { name: '🎉 Community & Events', value: `Polls erstellt: **${m.feat.pollCreated}** • Stimmen: **${m.feat.pollVote}**\nGiveaways: **${m.feat.giveawayCreated}** • Teilnahmen: **${m.feat.giveawayEntry}**\nEvent-Anmeldungen: **${m.feat.eventSignup}**\nChallenge-Teilnahmen: **${m.feat.challengeEntry}**` },
      { name: '🧮 Finanzrechner (Nutzung)', value: `Aufrufe gesamt: **${formatNumber(m.tools.total, 0)}**\n${toolsText}` },
      { name: '🎯 CRM-Pipeline', value: pipelineText(m.pipe) },
    ],
    timestamp: true,
    footer: 'WEITBLICK.Group • Aggregierte Kennzahlen, keine personenbezogenen Daten',
  });
}

function pipelineText(pipe) {
  if (!pipe.total) return 'Keine Leads vorhanden.';
  const lines = leadStatuses.map((s) => `• ${s}: **${pipe.counts[s] || 0}**`);
  lines.push(`**Gesamt: ${pipe.total}**`);
  return lines.join('\n');
}

async function buildPipelinesEmbed(client, guild) {
  const pipe = await pipelineStats(client, guild.id);
  const fields = leadStatuses.map((s) => ({
    name: s,
    value: String(pipe.counts[s] || 0),
    inline: true,
  }));
  return embed({
    title: '🎯 CRM-Pipeline',
    description: `Leads gesamt: **${pipe.total}**`,
    color: theme.primary,
    fields,
    timestamp: true,
  });
}

/* ------------------------------------------------------------------ *
 * Automatischer Wochenreport
 * ------------------------------------------------------------------ */

async function runWeeklyReport(client, guildId) {
  try {
    if (!client.config.isEnabled(guildId, MODULE)) return;
    const day = Number(client.config.get(guildId, MODULE, 'weeklyReportDay', 1));
    if (weekdayInTz() !== day) return;

    const channelId = client.config.get(guildId, MODULE, 'reportChannel', null);
    if (!channelId) return;

    const guild = await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) return;

    await sendToChannel(client, channelId, { embeds: [await buildReportEmbed(client, guild)] });
    client.systemLog('info', MODULE, `Wochenreport für Guild ${guildId} veröffentlicht.`);
  } catch (err) {
    client.logger.error(`runWeeklyReport (${guildId}): ${err.message}`);
  }
}

/* ------------------------------------------------------------------ *
 * Command-Handler
 * ------------------------------------------------------------------ */

async function handleStatistik(client, interaction) {
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();

  if (sub === 'uebersicht') {
    return interaction.reply({ embeds: [await buildOverviewEmbed(client, guild)], flags: MessageFlags.Ephemeral });
  }

  if (sub === 'pipelines') {
    return interaction.reply({ embeds: [await buildPipelinesEmbed(client, guild)], flags: MessageFlags.Ephemeral });
  }

  if (sub === 'report') {
    const em = await buildReportEmbed(client, guild);
    const channelId = client.config.get(guild.id, MODULE, 'reportChannel', null);
    if (channelId) {
      const posted = await sendToChannel(client, channelId, { embeds: [em] });
      if (posted) return interaction.reply({ embeds: [success(`Wochenreport in <#${channelId}> veröffentlicht.`)], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [error(`Report konnte nicht in <#${channelId}> veröffentlicht werden.`), em], flags: MessageFlags.Ephemeral });
    }
    return interaction.reply({ embeds: [em], flags: MessageFlags.Ephemeral });
  }
}

/* ------------------------------------------------------------------ *
 * Definitionen
 * ------------------------------------------------------------------ */

const commands = [
  {
    data: new SlashCommandBuilder()
      .setName('statistik')
      .setDescription('Analytics & Reporting')
      .addSubcommand((s) => s.setName('uebersicht').setDescription('Kennzahlen-Dashboard anzeigen'))
      .addSubcommand((s) => s.setName('report').setDescription('Erstellt sofort einen Wochenreport'))
      .addSubcommand((s) => s.setName('pipelines').setDescription('CRM-Pipeline-Übersicht anzeigen')),
    async execute(client, interaction) {
      if (!isStaff(client, interaction.member)) return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      return handleStatistik(client, interaction);
    },
  },
];

const events = [
  {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
      try {
        if (!client.scheduler?.register) return;
        for (const guild of client.guilds.cache.values()) {
          try {
            if (!client.config.isEnabled(guild.id, MODULE)) continue;
            const time = client.config.get(guild.id, MODULE, 'weeklyReportTime', '09:00') || '09:00';
            client.scheduler.register(`analytics_week_${guild.id}`, {
              type: 'daily',
              times: [time],
              handler: (c) => runWeeklyReport(c, guild.id),
            });
            client.logger.debug(`Wochenreport-Job für Guild ${guild.id} um ${time} registriert.`);
          } catch (err) {
            client.logger.warn(`Wochenreport-Job für ${guild.id} konnte nicht registriert werden: ${err.message}`);
          }
        }
      } catch (err) {
        client.logger.error(`ClientReady (analytics): ${err.message}`);
      }
    },
  },
  {
    name: Events.GuildMemberAdd,
    async execute(client, member) {
      try {
        const guild = member.guild;
        if (!guild || !client.config.isEnabled(guild.id, MODULE)) return;
        await increment(client.db, guild.id, 'member_join');
      } catch (err) {
        client.logger.error(`guildMemberAdd (analytics): ${err.message}`);
      }
    },
  },
  {
    name: Events.GuildMemberRemove,
    async execute(client, member) {
      try {
        const guild = member.guild;
        if (!guild || !client.config.isEnabled(guild.id, MODULE)) return;
        await increment(client.db, guild.id, 'member_leave');
      } catch (err) {
        client.logger.error(`guildMemberRemove (analytics): ${err.message}`);
      }
    },
  },
];

module.exports = { name: MODULE, commands, buttons: [], selects: [], modals: [], events };
