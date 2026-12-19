'use strict';

/**
 * Modul: quiz (Section 3 – Finanz-Quiz)
 * Veröffentlicht automatisch Fragen, wertet Antworten aus und pflegt Statistiken.
 */

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  Events,
} = require('discord.js');
const { embed, theme } = require('../../utils/embeds');
const { pick, dateKey, truncate } = require('../../utils/helpers');
const xpService = require('../../services/xpService');
const analytics = require('../../services/analyticsService');
const { questions } = require('../../config/quizDatabase');
const { createLogger } = require('../../core/logger');

const log = createLogger('quiz');
const MODULE = 'quiz';

/** Aktive Reveal-Timer (historyId -> Timeout). */
const revealTimers = new Map();

/** Baut die Antwort-Buttons einer Frage. */
function answerComponents(historyId, question, { disabled = false, reveal = false } = {}) {
  const row = new ActionRowBuilder();
  question.answers.forEach((answer, i) => {
    const isCorrect = i === question.correct;
    const style = reveal && isCorrect ? ButtonStyle.Success : ButtonStyle.Secondary;
    const prefix = reveal && isCorrect ? '✅ ' : `${String.fromCharCode(65 + i)}) `;
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`quiz_answer:${historyId}:${i}`)
        .setLabel(truncate(`${prefix}${answer}`, 80))
        .setStyle(style)
        .setDisabled(disabled)
    );
  });
  return [row];
}

/** Fragt-Embed (Frage ohne Auflösung). */
function questionEmbed(question, { index = null, total = null } = {}) {
  const title = index && total ? `🧠 Finanz-Quiz (${index}/${total})` : '🧠 Finanz-Quiz';
  return embed({
    title,
    description: `**${question.question}**`,
    color: theme.primary,
    fields: [{ name: 'Kategorie', value: `\`${question.category}\``, inline: true }],
    footer: 'Wähle eine der vier Antworten – die Auflösung folgt etwas später.',
  });
}

/** Auflösungs-Embed mit korrekter Antwort und Erklärung. */
function revealEmbed(question) {
  const letter = String.fromCharCode(65 + question.correct);
  return embed({
    title: '🔎 Auflösung',
    description: `**${question.question}**`,
    color: theme.success,
    fields: [
      { name: 'Richtige Antwort', value: `**${letter})** ${question.answers[question.correct]}`, inline: false },
      { name: 'Erklärung', value: question.explanation, inline: false },
    ],
    footer: 'WEITBLICK.Group • Bildungsangebot, keine individuelle Finanzberatung',
  });
}

/** Wählt eine noch nicht verwendete Frage (bei Bedarf zyklisch wiederverwenden). */
async function pickQuestion(db, guildId) {
  const used = new Set(
    (await db.prepare('SELECT question_id FROM quiz_history WHERE guild_id = ?').all(guildId)).map((r) => r.question_id)
  );
  const available = questions.filter((q) => !used.has(q.id));
  return pick(available.length ? available : questions);
}

/** Plant die Auflösung einer Frage nach X Sekunden. */
function scheduleReveal(client, historyId, delaySeconds) {
  const ms = Math.max(5, Number(delaySeconds) || 0) * 1000;
  const existing = revealTimers.get(historyId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    revealTimers.delete(historyId);
    revealQuestion(client, historyId).catch((err) =>
      client.systemLog('error', MODULE, `Auflösung fehlgeschlagen: ${err.message}`)
    );
  }, ms);
  revealTimers.set(historyId, timer);
}

/** Veröffentlicht eine Frage in einem konkreten Kanal. Liefert die historyId. */
async function publishQuestion(client, guild, channelId) {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || typeof channel.send !== 'function') return null;

  const question = await pickQuestion(client.db, guild.id);
  const now = Date.now();
  const inserted = await client.db
    .prepare(
      `INSERT INTO quiz_history (guild_id, channel_id, message_id, question_id, correct_index, published_at, revealed)
       VALUES (?, ?, NULL, ?, ?, ?, 0) RETURNING id`
    )
    .run(guild.id, channelId, question.id, question.correct, now);
  const historyId = Number(inserted.lastInsertRowid);

  const message = await channel.send({
    embeds: [questionEmbed(question)],
    components: answerComponents(historyId, question),
  });

  await client.db.prepare('UPDATE quiz_history SET message_id = ? WHERE id = ?').run(message.id, historyId);

  const delay = client.config.get(guild.id, MODULE, 'revealDelaySeconds', 300);
  scheduleReveal(client, historyId, delay);

  try {
    await analytics.increment(client.db, guild.id, 'quiz_published');
  } catch {
    /* Analytics ist optional */
  }
  return historyId;
}

/** Publiziert eine Frage für alle aktivierten Guilds (Scheduler-Einstieg). */
async function publishToGuild(client, guildId) {
  try {
    if (!client.config.isEnabled(guildId, MODULE)) return;
    const channelId = client.config.get(guildId, MODULE, 'channel', null);
    if (!channelId) {
      log.warn(`Quiz-Kanal für Guild ${guildId} nicht konfiguriert.`);
      return;
    }
    const guild = await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) return;
    await publishQuestion(client, guild, channelId);
  } catch (err) {
    client.systemLog('error', MODULE, `Quiz-Veröffentlichung fehlgeschlagen: ${err.message}`);
  }
}

/** Löst eine Frage auf: markiert die korrekte Antwort und zeigt die Erklärung. */
async function revealQuestion(client, historyId) {
  const row = await client.db.prepare('SELECT * FROM quiz_history WHERE id = ?').get(historyId);
  if (!row || row.revealed) return;

  const question = questions.find((q) => q.id === row.question_id);
  await client.db.prepare('UPDATE quiz_history SET revealed = 1 WHERE id = ?').run(historyId);
  if (!question) return;

  const channel = await client.channels.fetch(row.channel_id).catch(() => null);
  if (!channel) return;
  const message = await channel.messages.fetch(row.message_id).catch(() => null);
  if (!message) return;

  await message.edit({
    embeds: [revealEmbed(question)],
    components: answerComponents(historyId, question, { disabled: true, reveal: true }),
  });
}

/** Registriert die täglichen Quiz-Jobs je Guild. */
function registerScheduler(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const times = client.config.get(guild.id, MODULE, 'times', ['12:00', '18:00']);
      if (!Array.isArray(times) || times.length === 0) continue;
      times.forEach((time, i) => {
        const id = `quiz_daily_${guild.id}_${i}`;
        client.scheduler.unregister(id);
        client.scheduler.register(id, {
          type: 'daily',
          times: [time],
          handler: (c) => publishToGuild(c, guild.id),
        });
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Quiz-Jobs für Guild ${guild.id} fehlgeschlagen: ${err.message}`);
    }
  }
}

const command = {
  data: new SlashCommandBuilder()
    .setName('quiz')
    .setDescription('Finanz-Quiz: Info, Ranking und Beispiel-Frage.')
    .addSubcommand((sub) => sub.setName('info').setDescription('Zeigt Konfiguration und deine Quiz-Statistik.'))
    .addSubcommand((sub) =>
      sub
        .setName('ranking')
        .setDescription('Zeigt das Quiz-Ranking.')
        .addStringOption((opt) =>
          opt
            .setName('zeitraum')
            .setDescription('Zeitraum des Rankings.')
            .addChoices(
              { name: 'Heute', value: 'daily' },
              { name: 'Letzte 7 Tage', value: 'weekly' },
              { name: 'Letzte 30 Tage', value: 'monthly' },
              { name: 'Gesamt', value: 'alltime' }
            )
        )
    )
    .addSubcommand((sub) => sub.setName('frage').setDescription('Veröffentlicht sofort eine Beispiel-Frage (Team).')),
  async execute(client, interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    try {
      if (sub === 'info') {
        const channelId = client.config.get(guildId, MODULE, 'channel', null);
        const times = client.config.get(guildId, MODULE, 'times', ['12:00', '18:00']);
        const stats = await client.db
          .prepare('SELECT participated, correct, streak, best_streak FROM quiz_stats WHERE guild_id = ? AND user_id = ?')
          .get(guildId, interaction.user.id);
        const participated = stats?.participated || 0;
        const correct = stats?.correct || 0;
        const accuracy = participated ? Math.round((correct / participated) * 100) : 0;
        return interaction.reply({
          embeds: [
            embed({
              title: '🧠 Finanz-Quiz',
              description: 'Teste dein Finanzwissen und sammle XP in der Community.',
              color: theme.primary,
              fields: [
                { name: 'Kanal', value: channelId ? `<#${channelId}>` : 'nicht konfiguriert', inline: true },
                { name: 'Zeiten', value: times.join(', ') || '–', inline: true },
                { name: 'Deine Teilnahmen', value: `${participated}`, inline: true },
                { name: 'Richtig', value: `${correct}`, inline: true },
                { name: 'Genauigkeit', value: `${accuracy} %`, inline: true },
                {
                  name: 'Serie',
                  value: `aktuell ${stats?.streak || 0} • Bestwert ${stats?.best_streak || 0}`,
                  inline: true,
                },
              ],
            }),
          ],
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'ranking') {
        const zeitraum = interaction.options.getString('zeitraum') || 'alltime';
        let rows = [];
        if (zeitraum === 'alltime') {
          rows = await client.db
            .prepare('SELECT user_id, correct, participated FROM quiz_stats WHERE guild_id = ? ORDER BY correct DESC, participated ASC LIMIT 10')
            .all(guildId);
        } else {
          const now = Date.now();
          let since = now;
          if (zeitraum === 'daily') {
            const d = new Date();
            d.setHours(0, 0, 0, 0);
            since = d.getTime();
          } else if (zeitraum === 'weekly') {
            since = now - 7 * 86400000;
          } else if (zeitraum === 'monthly') {
            since = now - 30 * 86400000;
          }
          rows = await client.db
            .prepare(
              `SELECT user_id, SUM(correct) AS correct, COUNT(*) AS participated
               FROM quiz_participation WHERE guild_id = ? AND created_at >= ?
               GROUP BY user_id ORDER BY correct DESC, participated ASC LIMIT 10`
            )
            .all(guildId, since);
        }

        const label = { daily: 'Heute', weekly: 'Letzte 7 Tage', monthly: 'Letzte 30 Tage', alltime: 'Gesamt' }[zeitraum];
        const medals = ['🥇', '🥈', '🥉'];
        const lines = rows.length
          ? rows.map((r, i) => {
              const acc = r.participated ? Math.round((r.correct / r.participated) * 100) : 0;
              const rank = medals[i] || `\`${i + 1}.\``;
              return `${rank} <@${r.user_id}> — **${r.correct}** richtig • ${acc} % (${r.participated})`;
            })
          : ['Noch keine Teilnahmen in diesem Zeitraum.'];

        return interaction.reply({
          embeds: [
            embed({
              title: `🏆 Quiz-Ranking – ${label}`,
              description: lines.join('\n'),
              color: theme.accent,
            }),
          ],
        });
      }

      if (sub === 'frage') {
        if (!isTeam(client, interaction)) {
          return interaction.reply({
            embeds: [embed({ title: '⛔ Kein Zugriff', description: 'Nur das Team kann Testfragen auslösen.', color: theme.danger, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        const channelId = client.config.get(guildId, MODULE, 'channel', null) || interaction.channelId;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const historyId = await publishQuestion(client, interaction.guild, channelId);
        return interaction.editReply({
          embeds: [
            embed({
              title: '✅ Frage veröffentlicht',
              description: historyId
                ? `Neue Frage in <#${channelId}> gepostet (ID ${historyId}).`
                : 'Es konnte keine Frage veröffentlicht werden. Prüfe den Kanal.',
              color: theme.success,
            }),
          ],
        });
      }
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler im /quiz-Befehl: ${err.message}`);
      const payload = { embeds: [embed({ title: '⚠️ Fehler', description: 'Es ist ein Fehler aufgetreten.', color: theme.danger, footer: null })], flags: MessageFlags.Ephemeral };
      if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
      return interaction.reply(payload).catch(() => {});
    }
  },
};

/** Prüft, ob ein Interaktions-Ausführender zum Team gehört. */
function isTeam(client, interaction) {
  const { isTeamMember } = require('../../core/permissions');
  const teamRoles = client.config.get(interaction.guildId, 'crm', 'teamRoles', []);
  return isTeamMember(interaction.member, teamRoles);
}

const answerButton = {
  customId: 'quiz_answer',
  async execute(client, interaction) {
    const parts = interaction.customId.split(':');
    const historyId = Number(parts[1]);
    const index = Number(parts[2]);
    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    const reply = (description, color = theme.info, extraFields = []) =>
      interaction
        .reply({
          embeds: [embed({ title: color === theme.success ? '✅ Richtig' : '❌ Antwort gespeichert', description, color, fields: extraFields, footer: null })],
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});

    try {
      if (!guildId || Number.isNaN(historyId) || Number.isNaN(index)) return;

      const row = await client.db.prepare('SELECT * FROM quiz_history WHERE id = ?').get(historyId);
      if (!row || row.guild_id !== guildId) {
        return interaction.reply({ embeds: [embed({ title: '⚠️ Hinweis', description: 'Diese Frage ist nicht mehr verfügbar.', color: theme.warning, footer: null })], flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      if (row.revealed) {
        return interaction.reply({ embeds: [embed({ title: '⚠️ Bereits aufgelöst', description: 'Diese Frage wurde schon aufgelöst.', color: theme.warning, footer: null })], flags: MessageFlags.Ephemeral }).catch(() => {});
      }

      const already = await client.db
        .prepare('SELECT id FROM quiz_participation WHERE guild_id = ? AND user_id = ? AND question_id = ?')
        .get(guildId, userId, row.question_id);
      if (already) {
        return interaction.reply({ embeds: [embed({ title: '⚠️ Bereits beantwortet', description: 'Du hast bei dieser Frage schon abgestimmt.', color: theme.warning, footer: null })], flags: MessageFlags.Ephemeral }).catch(() => {});
      }

      const correct = index === row.correct_index ? 1 : 0;
      const now = Date.now();

      await client.db
        .prepare(
          'INSERT INTO quiz_participation (guild_id, user_id, question_id, correct, answer_index, created_at) VALUES (?,?,?,?,?,?)'
        )
        .run(guildId, userId, row.question_id, correct, index, now);

      // Statistik inkl. Streak-Logik
      const stats = await client.db.prepare('SELECT * FROM quiz_stats WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
      let streak = 0;
      if (correct) {
        const yesterday = dateKey(new Date(now - 86400000));
        const lastDay = stats?.last_played_at ? dateKey(new Date(stats.last_played_at)) : null;
        streak = lastDay === yesterday ? (stats.streak || 0) + 1 : 1;
      }
      const best = Math.max(stats?.best_streak || 0, streak);
      await client.db
        .prepare(
          `INSERT INTO quiz_stats (guild_id, user_id, participated, correct, streak, best_streak, last_played_at)
           VALUES (?,?,1,?,?,?,?)
           ON CONFLICT(guild_id, user_id) DO UPDATE SET
             participated = quiz_stats.participated + 1,
             correct = quiz_stats.correct + excluded.correct,
             streak = excluded.streak,
             best_streak = excluded.best_streak,
             last_played_at = excluded.last_played_at`
        )
        .run(guildId, userId, correct, streak, best, now);

      // XP vergeben
      const xpParticipation = Number(client.config.get(guildId, MODULE, 'xpPerParticipation', 5)) || 0;
      const xpCorrect = correct ? Number(client.config.get(guildId, MODULE, 'xpPerCorrect', 15)) || 0 : 0;
      const xpStreak = correct && streak >= 2 ? Number(client.config.get(guildId, MODULE, 'streakBonusXp', 5)) || 0 : 0;
      const totalXp = xpParticipation + xpCorrect + xpStreak;
      const xpResult = await xpService.addXp(client, guildId, userId, totalXp, 'quiz');

      try {
        await analytics.increment(client.db, guildId, 'quiz_participation');
        if (correct) await analytics.increment(client.db, guildId, 'quiz_correct');
      } catch {
        /* optional */
      }

      const parts2 = [`**${status(correct)}** — +**${totalXp}** XP gesammelt.`];
      if (correct) parts2.push(`Aktuelle Serie: **${streak}** 🔥`);
      const fields = [];
      if (xpResult.leveledUp) fields.push({ name: '🎉 Level-Up', value: `Du bist jetzt Level **${xpResult.newLevel}** (${xpResult.levelName}).`, inline: false });

      return reply(parts2.join('\n'), correct ? theme.success : theme.danger, fields);
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler bei Quiz-Antwort: ${err.message}`);
      interaction
        .reply({ embeds: [embed({ title: '⚠️ Fehler', description: 'Antwort konnte nicht verarbeitet werden.', color: theme.danger, footer: null })], flags: MessageFlags.Ephemeral })
        .catch(() => {});
    }
  },
};

/** Kurzer Statushinweis für die Antwort. */
function status(correct) {
  return correct ? 'Richtig beantwortet' : 'Leider falsch – die Auflösung folgt';
}

const readyEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try {
      registerScheduler(client);
    } catch (err) {
      client.systemLog('error', MODULE, `Scheduler-Registrierung fehlgeschlagen: ${err.message}`);
    }
  },
};

module.exports = {
  name: 'quiz',
  commands: [command],
  buttons: [answerButton],
  selects: [],
  modals: [],
  events: [readyEvent],
};
