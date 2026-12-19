'use strict';

/**
 * Modul: duel (Section 4 – 1v1 Quiz-Duelle)
 * Zwei Mitglieder treten mit identischen Fragen gegeneinander an.
 * Antworten werden per Privatnachricht (DM) eingeholt, damit sie für den
 * Gegner verborgen bleiben – echte Ephemeral-Nachrichten sind nur als direkte
 * Antwort auf eine eigene Interaktion möglich und hier nicht praktikabel.
 */

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const { embed, theme } = require('../../utils/embeds');
const { shuffle, pick, clamp, truncate } = require('../../utils/helpers');
const xpService = require('../../services/xpService');
const analytics = require('../../services/analyticsService');
const { questions } = require('../../config/quizDatabase');
const { createLogger } = require('../../core/logger');

const log = createLogger('duel');
const MODULE = 'duel';

/** Laufende Duelle: duelId -> { questionCount }. */
const duelMeta = new Map();

/** Fragen-Embed für eine einzelne Duellfrage (privat). */
function questionEmbed(question, number, timeoutSeconds) {
  return embed({
    title: `⚔️ Duell – Frage ${number}`,
    description: `**${question.question}**`,
    color: theme.primary,
    footer: `Antworte innerhalb von ${timeoutSeconds} Sekunden.`,
  });
}

/** Antwort-Feedback nach einer Frage. */
function feedbackEmbed(question, chosen) {
  const correct = chosen === question.correct;
  return embed({
    title: correct ? '✅ Richtig' : '❌ Falsch',
    description: `**${question.question}**`,
    color: correct ? theme.success : theme.danger,
    fields: [
      {
        name: 'Richtige Antwort',
        value: `${String.fromCharCode(65 + question.correct)}) ${question.answers[question.correct]}`,
      },
    ],
    footer: null,
  });
}

/** Deaktivierte Antwort-Buttons mit Markierung. */
function disabledRow(duelId, qIndex, question, chosen) {
  const row = new ActionRowBuilder();
  question.answers.forEach((answer, i) => {
    let style = ButtonStyle.Secondary;
    if (i === question.correct) style = ButtonStyle.Success;
    else if (i === chosen) style = ButtonStyle.Danger;
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`duel_answer:${duelId}:${qIndex}:${i}`)
        .setLabel(truncate(`${String.fromCharCode(65 + i)}) ${answer}`, 80))
        .setStyle(style)
        .setDisabled(true)
    );
  });
  return [row];
}

/**
 * Stellt einem Spieler eine Frage per DM und wartet auf die Antwort.
 * @returns {Promise<number|null>} gewählter Antwortindex oder null (Timeout/DM fehlgeschlagen)
 */
function askQuestion(client, duelId, user, question, qIndex, timeoutSeconds) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    (async () => {
      let message;
      try {
        const row = new ActionRowBuilder().addComponents(
          question.answers.map((answer, i) =>
            new ButtonBuilder()
              .setCustomId(`duel_answer:${duelId}:${qIndex}:${i}`)
              .setLabel(truncate(`${String.fromCharCode(65 + i)}) ${answer}`, 80))
              .setStyle(ButtonStyle.Secondary)
          )
        );
        message = await user.send({ embeds: [questionEmbed(question, qIndex + 1, timeoutSeconds)], components: [row] });
      } catch {
        // DM nicht möglich (z. B. blockiert) -> als nicht beantwortet werten
        finish(null);
        return;
      }

      let chosen = null;
      let collector;
      try {
        collector = message.createMessageComponentCollector({
          filter: (i) => i.user.id === user.id,
          time: Math.max(5, timeoutSeconds) * 1000,
          max: 1,
        });
      } catch {
        finish(null);
        return;
      }

      collector.on('collect', async (interaction) => {
        chosen = Number(interaction.customId.split(':')[3]);
        await interaction.deferUpdate().catch(() => {});
      });

      collector.on('end', async () => {
        try {
          await message
            .edit({ embeds: [feedbackEmbed(question, chosen)], components: disabledRow(duelId, qIndex, question, chosen) })
            .catch(() => {});
        } finally {
          finish(chosen);
        }
      });
    })();
  });
}

/** Führt ein komplettes Duell durch. */
async function runDuel(client, guild, duel, questionCount, channel) {
  const db = client.db;
  const timeout = Number(client.config.get(guild.id, MODULE, 'answerTimeoutSeconds', 30)) || 30;

  let challenger;
  let opponent;
  try {
    challenger = await client.users.fetch(duel.challenger_id);
    opponent = await client.users.fetch(duel.opponent_id);
  } catch (err) {
    client.systemLog('error', MODULE, `Duel-Spieler konnten nicht geladen werden: ${err.message}`);
    await db.prepare("UPDATE duels SET status = 'beendet', finished_at = ? WHERE id = ?").run(Date.now(), duel.id);
    duelMeta.delete(duel.id);
    return;
  }

  try {
    await channel?.send({
      embeds: [
        embed({
          title: '⚔️ Duell gestartet',
          description: `<@${duel.challenger_id}> vs. <@${duel.opponent_id}> – ${Math.min(questionCount, questions.length)} Fragen.\nBeide Personen erhalten ihre Fragen privat.`,
          color: theme.primary,
        }),
      ],
    });
  } catch {
    /* Kanalnachricht optional */
  }

  const pool = shuffle(questions);
  const chosen = pool.slice(0, Math.min(questionCount, pool.length));
  let scoreC = 0;
  let scoreO = 0;

  for (let qi = 0; qi < chosen.length; qi++) {
    const question = chosen[qi];
    const [cAns, oAns] = await Promise.all([
      askQuestion(client, duel.id, challenger, question, qi, timeout),
      askQuestion(client, duel.id, opponent, question, qi, timeout),
    ]);
    if (cAns === question.correct) scoreC++;
    if (oAns === question.correct) scoreO++;
  }

  // Bei Gleichstand eine Tie-Breaker-Frage
  if (scoreC === scoreO) {
    const tbPool = questions.filter((q) => !chosen.includes(q));
    const tiebreak = pick(tbPool.length ? tbPool : questions);
    const tbIndex = chosen.length;
    const [cAns, oAns] = await Promise.all([
      askQuestion(client, duel.id, challenger, tiebreak, tbIndex, timeout),
      askQuestion(client, duel.id, opponent, tiebreak, tbIndex, timeout),
    ]);
    if (cAns === tiebreak.correct) scoreC++;
    if (oAns === tiebreak.correct) scoreO++;
  }

  let winnerId = null;
  if (scoreC > scoreO) winnerId = duel.challenger_id;
  else if (scoreO > scoreC) winnerId = duel.opponent_id;

  await db.prepare(
    "UPDATE duels SET status = 'beendet', score_challenger = ?, score_opponent = ?, winner_id = ?, finished_at = ? WHERE id = ?"
  ).run(scoreC, scoreO, winnerId, Date.now(), duel.id);
  duelMeta.delete(duel.id);

  const xpPerWin = Number(client.config.get(guild.id, MODULE, 'xpPerWin', 50)) || 0;
  if (winnerId && xpPerWin > 0) {
    await xpService.addXp(client, guild.id, winnerId, xpPerWin, 'duel');
  }

  try {
    await analytics.increment(db, guild.id, 'duel_played');
    if (winnerId) await analytics.increment(db, guild.id, 'duel_won');
  } catch {
    /* optional */
  }

  const total = (await db.prepare("SELECT COUNT(*) AS c FROM duels WHERE guild_id = ? AND status = 'beendet'").get(guild.id)).c;
  const wins = winnerId
    ? (await db.prepare("SELECT COUNT(*) AS c FROM duels WHERE guild_id = ? AND status = 'beendet' AND winner_id = ?").get(guild.id, winnerId)).c
    : 0;

  const fields = [
    { name: 'Endstand', value: `<@${duel.challenger_id}> **${scoreC}** : **${scoreO}** <@${duel.opponent_id}>`, inline: false },
    {
      name: 'Ausgang',
      value: winnerId ? `🏆 Sieger: <@${winnerId}> (+${xpPerWin} XP)` : '🤝 Unentschieden – kein Sieger',
      inline: false,
    },
    { name: 'Duelle auf dem Server', value: `${total}`, inline: true },
    { name: 'Siege des Gewinners', value: winnerId ? `${wins}` : '–', inline: true },
  ];
  const resultEmbed = embed({
    title: '⚔️ Duell beendet',
    description: `**${chosen.length}** Fragen gespielt.`,
    color: winnerId ? theme.success : theme.neutral,
    fields,
  });

  try {
    await channel?.send({ embeds: [resultEmbed] });
  } catch {
    /* Kanalnachricht optional */
  }
  for (const user of [challenger, opponent]) {
    user.send({ embeds: [resultEmbed] }).catch(() => {});
  }

  log.info(`Duell ${duel.id} beendet: ${scoreC}:${scoreO} (Sieger ${winnerId || 'keiner'}).`);
}

const duelCommand = {
  data: new SlashCommandBuilder()
    .setName('duell')
    .setDescription('Fordere ein Mitglied zu einem 1v1 Quiz-Duell heraus.')
    .addUserOption((opt) => opt.setName('mitglied').setDescription('Der Gegner.').setRequired(true))
    .addIntegerOption((opt) =>
      opt.setName('fragen').setDescription('Anzahl der Fragen (3–15).').setMinValue(3).setMaxValue(15)
    ),
  async execute(client, interaction) {
    const guildId = interaction.guildId;
    const target = interaction.options.getUser('mitglied', true);

    try {
      if (target.bot) {
        return interaction.reply({
          embeds: [embed({ title: '⚠️ Hinweis', description: 'Bots können nicht an Duellen teilnehmen.', color: theme.warning, footer: null })],
          flags: MessageFlags.Ephemeral,
        });
      }
      if (target.id === interaction.user.id) {
        return interaction.reply({
          embeds: [embed({ title: '⚠️ Hinweis', description: 'Du kannst dich nicht selbst herausfordern.', color: theme.warning, footer: null })],
          flags: MessageFlags.Ephemeral,
        });
      }

      let count = interaction.options.getInteger('fragen') ?? (Number(client.config.get(guildId, MODULE, 'questionCount', 10)) || 10);
      count = clamp(count, 3, 15);
      const timeout = Number(client.config.get(guildId, MODULE, 'answerTimeoutSeconds', 30)) || 30;

      const inserted = await client.db
        .prepare("INSERT INTO duels (guild_id, challenger_id, opponent_id, status, created_at) VALUES (?,?,?,'offen',?) RETURNING id")
        .run(guildId, interaction.user.id, target.id, Date.now());
      const duelId = Number(inserted.lastInsertRowid);
      duelMeta.set(duelId, { questionCount: count });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`duel_accept:${duelId}`).setLabel('Annehmen').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`duel_decline:${duelId}`).setLabel('Ablehnen').setStyle(ButtonStyle.Danger)
      );

      return interaction.reply({
        content: `${target}`,
        embeds: [
          embed({
            title: '⚔️ Quiz-Duell',
            description: `<@${interaction.user.id}> fordert dich zu einem Duell über **${count}** Fragen heraus!\nZeit pro Frage: **${timeout} s**.`,
            color: theme.primary,
            footer: 'Nur der Herausgeforderte kann antworten.',
          }),
        ],
        components: [row],
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler beim Erstellen eines Duells: ${err.message}`);
      return interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Das Duell konnte nicht erstellt werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

const statsCommand = {
  data: new SlashCommandBuilder()
    .setName('duell-statistik')
    .setDescription('Zeigt die Duell-Statistik eines Mitglieds.')
    .addUserOption((opt) => opt.setName('mitglied').setDescription('Mitglied (Standard: du selbst).')),
  async execute(client, interaction) {
    const guildId = interaction.guildId;
    const target = interaction.options.getUser('mitglied') || interaction.user;
    try {
      const row = await client.db
        .prepare(
          `SELECT
             COUNT(*) AS total,
             SUM(CASE WHEN winner_id = ? THEN 1 ELSE 0 END) AS wins
           FROM duels WHERE guild_id = ? AND status = 'beendet' AND (challenger_id = ? OR opponent_id = ?)`
        )
        .get(target.id, guildId, target.id, target.id);
      const total = row?.total || 0;
      const wins = row?.wins || 0;
      const losses = Math.max(0, total - wins);
      const winrate = total ? Math.round((wins / total) * 100) : 0;

      return interaction.reply({
        embeds: [
          embed({
            title: `⚔️ Duell-Statistik – ${target.username}`,
            color: theme.accent,
            thumbnail: target.displayAvatarURL?.({ size: 128 }),
            fields: [
              { name: 'Duelle', value: `${total}`, inline: true },
              { name: 'Siege', value: `${wins}`, inline: true },
              { name: 'Unentschieden/Niederlagen', value: `${losses}`, inline: true },
              { name: 'Siegquote', value: `${winrate} %`, inline: true },
            ],
          }),
        ],
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler in /duell-statistik: ${err.message}`);
      return interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Statistik konnte nicht geladen werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

const acceptButton = {
  customId: 'duel_accept',
  async execute(client, interaction) {
    const duelId = Number(interaction.customId.split(':')[1]);
    try {
      const duel = await client.db.prepare('SELECT * FROM duels WHERE id = ?').get(duelId);
      if (!duel) {
        return interaction.reply({ embeds: [embed({ title: '⚠️ Hinweis', description: 'Dieses Duell existiert nicht.', color: theme.warning, footer: null })], flags: MessageFlags.Ephemeral });
      }
      if (duel.status !== 'offen') {
        return interaction.reply({ embeds: [embed({ title: '⚠️ Hinweis', description: 'Dieses Duell ist nicht mehr offen.', color: theme.warning, footer: null })], flags: MessageFlags.Ephemeral });
      }
      if (interaction.user.id !== duel.opponent_id) {
        return interaction.reply({ embeds: [embed({ title: '⛔ Kein Zugriff', description: 'Nur die herausgeforderte Person kann annehmen.', color: theme.danger, footer: null })], flags: MessageFlags.Ephemeral });
      }

      await client.db.prepare("UPDATE duels SET status = 'laufend' WHERE id = ?").run(duelId);

      await interaction.update({
        content: null,
        embeds: [
          embed({
            title: '⚔️ Duell angenommen',
            description: `<@${duel.challenger_id}> vs. <@${duel.opponent_id}> – das Duell startet jetzt!`,
            color: theme.success,
          }),
        ],
        components: [],
      });

      let count = duelMeta.get(duelId)?.questionCount ?? (Number(client.config.get(interaction.guildId, MODULE, 'questionCount', 10)) || 10);
      count = clamp(count, 3, 15);
      const updated = await client.db.prepare('SELECT * FROM duels WHERE id = ?').get(duelId);
      runDuel(client, interaction.guild, updated, count, interaction.channel).catch((err) =>
        client.systemLog('error', MODULE, `Duell-Ablauf fehlgeschlagen: ${err.message}`)
      );
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler bei Duell-Annahme: ${err.message}`);
      interaction.followUp({ embeds: [embed({ title: '⚠️ Fehler', description: 'Das Duell konnte nicht gestartet werden.', color: theme.danger, footer: null })], flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  },
};

const declineButton = {
  customId: 'duel_decline',
  async execute(client, interaction) {
    const duelId = Number(interaction.customId.split(':')[1]);
    try {
      const duel = await client.db.prepare('SELECT * FROM duels WHERE id = ?').get(duelId);
      if (!duel || duel.status !== 'offen') {
        return interaction.reply({ embeds: [embed({ title: '⚠️ Hinweis', description: 'Dieses Duell ist nicht (mehr) offen.', color: theme.warning, footer: null })], flags: MessageFlags.Ephemeral });
      }
      if (interaction.user.id !== duel.opponent_id) {
        return interaction.reply({ embeds: [embed({ title: '⛔ Kein Zugriff', description: 'Nur die herausgeforderte Person kann ablehnen.', color: theme.danger, footer: null })], flags: MessageFlags.Ephemeral });
      }

      await client.db.prepare("UPDATE duels SET status = 'abgelehnt', finished_at = ? WHERE id = ?").run(Date.now(), duelId);
      duelMeta.delete(duelId);

      await interaction.update({
        content: null,
        embeds: [
          embed({
            title: '⚔️ Duell abgelehnt',
            description: `<@${duel.opponent_id}> hat die Herausforderung von <@${duel.challenger_id}> abgelehnt.`,
            color: theme.warning,
          }),
        ],
        components: [],
      });

      try {
        const challenger = await client.users.fetch(duel.challenger_id);
        await challenger.send({
          embeds: [
            embed({
              title: '⚔️ Duell abgelehnt',
              description: `Deine Herausforderung wurde von <@${duel.opponent_id}> abgelehnt.`,
              color: theme.warning,
            }),
          ],
        });
      } catch {
        /* DM ggf. nicht möglich */
      }
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler bei Duell-Ablehnung: ${err.message}`);
    }
  },
};

module.exports = {
  name: 'duel',
  commands: [duelCommand, statsCommand],
  buttons: [acceptButton, declineButton],
  selects: [],
  modals: [],
  events: [],
};
