// duel.js — Gruppe "duell": 1v1-Quiz-Duelle zwischen Mitgliedern.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }
//
// Nach Annahme erhalten beide Spieler die identischen Fragen per DM, damit die
// Antworten verborgen bleiben. Die DM-Buttons (duel_answer:...) werden von einem
// Message-Collector verarbeitet und sind in collectorComponents.js als
// collector-managed markiert, damit der globale Dispatcher sie ignoriert.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, warn } from '../../../utils/wbEmbeds.js';
import { shuffle, pick, clamp, truncate, uid } from '../../../utils/wbHelpers.js';
import { questions } from '../../../config/wbQuizDatabase.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig } from '../../../services/wbConfig.js';
import { recordDuelResult, getDuelStats, getDuelSummary } from '../../../services/weitblickService.js';
import { WB_THEME } from '../../../config/weitblick.js';

const group = 'duell';
const MODULE = 'duel';

/** Offene und laufende Duelle (kurzlebig, daher im Arbeitsspeicher). */
const duels = new Map();

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

/* -------------------------------- Engine --------------------------------- */

export function getDuel(id) {
  return duels.get(id) || null;
}

export function createDuel({ guildId, channelId, challengerId, opponentId, questionCount, timeoutSeconds }) {
  const id = uid('duel');
  const duel = { id, guildId, channelId, challengerId, opponentId, questionCount, timeoutSeconds, status: 'offen', createdAt: Date.now() };
  duels.set(id, duel);
  return duel;
}

export function acceptDuel(id, userId) {
  const duel = duels.get(id);
  if (!duel) return { error: 'Dieses Duell existiert nicht (mehr).' };
  if (duel.status !== 'offen') return { error: 'Dieses Duell ist nicht mehr offen.' };
  if (userId !== duel.opponentId) return { error: 'Nur die herausgeforderte Person kann annehmen.' };
  duel.status = 'laufend';
  return { duel };
}

export function declineDuel(id, userId) {
  const duel = duels.get(id);
  if (!duel || duel.status !== 'offen') return { error: 'Dieses Duell ist nicht (mehr) offen.' };
  if (userId !== duel.opponentId) return { error: 'Nur die herausgeforderte Person kann ablehnen.' };
  duel.status = 'abgelehnt';
  duels.delete(id);
  return { duel };
}

/* ------------------------------ DM-Fragen -------------------------------- */

function questionEmbed(question, number) {
  return embed({ title: `Duell – Frage ${number}`, description: `**${question.question}**`, color: WB_THEME.primary });
}

function feedbackEmbed(question, chosen) {
  const correct = chosen === question.correct;
  return embed({
    title: correct ? 'Richtig' : 'Falsch',
    description: `**${question.question}**`,
    color: correct ? WB_THEME.success : WB_THEME.danger,
    fields: [{ name: 'Richtige Antwort', value: `${String.fromCharCode(65 + question.correct)}) ${question.answers[question.correct]}` }],
    footer: null,
  });
}

function answerRow(duelId, qIndex, question, { disabled = false, chosen = null } = {}) {
  const row = new ActionRowBuilder();
  question.answers.forEach((answer, i) => {
    let style = ButtonStyle.Secondary;
    if (disabled) {
      if (i === question.correct) style = ButtonStyle.Success;
      else if (i === chosen) style = ButtonStyle.Danger;
    }
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`duel_answer:${duelId}:${qIndex}:${i}`)
        .setLabel(truncate(`${String.fromCharCode(65 + i)}) ${answer}`, 80))
        .setStyle(style)
        .setDisabled(disabled),
    );
  });
  return row;
}

/** Stellt einem Spieler eine Frage per DM und wartet auf die Antwort. */
function askQuestion(duelId, user, question, qIndex, timeoutSeconds) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    (async () => {
      let message;
      try {
        message = await user.send({ embeds: [questionEmbed(question, qIndex + 1)], components: [answerRow(duelId, qIndex, question)] });
      } catch { finish(null); return; }

      let chosen = null;
      let collector;
      try {
        collector = message.createMessageComponentCollector({
          filter: (i) => i.user.id === user.id,
          time: Math.max(5, timeoutSeconds) * 1000,
          max: 1,
        });
      } catch { finish(null); return; }

      collector.on('collect', async (i) => {
        chosen = Number(i.customId.split(':')[3]);
        await i.deferUpdate().catch(() => {});
      });
      collector.on('end', async () => {
        try {
          await message
            .edit({ embeds: [feedbackEmbed(question, chosen)], components: [answerRow(duelId, qIndex, question, { disabled: true, chosen })] })
            .catch(() => {});
        } finally {
          finish(chosen);
        }
      });
    })();
  });
}

/** Führt ein komplettes Duell durch (nach Bestätigung). */
export async function runDuel(client, duel, channel) {
  let challenger;
  let opponent;
  try {
    [challenger, opponent] = await Promise.all([
      client.users.fetch(duel.challengerId),
      client.users.fetch(duel.opponentId),
    ]);
  } catch {
    duels.delete(duel.id);
    return;
  }

  const pool = shuffle(questions);
  const chosen = pool.slice(0, Math.min(duel.questionCount, pool.length));
  let scoreC = 0;
  let scoreO = 0;

  try {
    await channel?.send({
      embeds: [embed({
        title: 'Duell gestartet',
        description: `<@${duel.challengerId}> vs. <@${duel.opponentId}> – ${chosen.length} Fragen.\nBeide erhalten ihre Fragen privat.`,
        color: WB_THEME.primary,
      })],
    });
  } catch { /* Kanalnachricht optional */ }

  for (let qi = 0; qi < chosen.length; qi++) {
    const question = chosen[qi];
    const [cAns, oAns] = await Promise.all([
      askQuestion(duel.id, challenger, question, qi, duel.timeoutSeconds),
      askQuestion(duel.id, opponent, question, qi, duel.timeoutSeconds),
    ]);
    if (cAns === question.correct) scoreC++;
    if (oAns === question.correct) scoreO++;
  }

  // Bei Gleichstand entscheidet eine Tie-Breaker-Frage.
  if (scoreC === scoreO) {
    const rest = questions.filter((q) => !chosen.includes(q));
    const tiebreak = pick(rest.length ? rest : questions);
    const [cAns, oAns] = await Promise.all([
      askQuestion(duel.id, challenger, tiebreak, chosen.length, duel.timeoutSeconds),
      askQuestion(duel.id, opponent, tiebreak, chosen.length, duel.timeoutSeconds),
    ]);
    if (cAns === tiebreak.correct) scoreC++;
    if (oAns === tiebreak.correct) scoreO++;
  }

  const winnerId = scoreC > scoreO ? duel.challengerId : (scoreO > scoreC ? duel.opponentId : null);
  duels.delete(duel.id);

  const xpPerWin = Number(await getConfig(duel.guildId, MODULE, 'xpPerWin', 50)) || 0;

  try {
    await recordDuelResult(duel.guildId, {
      challengerId: duel.challengerId,
      opponentId: duel.opponentId,
      scoreChallenger: scoreC,
      scoreOpponent: scoreO,
      winnerId,
    });
    await increment(client, duel.guildId, 'duel_played');
    if (winnerId) await increment(client, duel.guildId, 'duel_won');
  } catch { /* Persistenz optional */ }

  if (winnerId && xpPerWin > 0) {
    try {
      const { addXp } = await import('../../../services/leveling/xpSystem.js');
      const member = channel?.guild ? await channel.guild.members.fetch(winnerId).catch(() => null) : null;
      if (member) await addXp(client, channel.guild, member, xpPerWin);
    } catch { /* XP-Vergabe optional */ }
  }

  const summary = await getDuelSummary(duel.guildId).catch(() => ({ total: 0 }));
  const winnerStats = winnerId ? await getDuelStats(duel.guildId, winnerId).catch(() => ({ wins: 0 })) : null;

  const resultEmbed = embed({
    title: 'Duell beendet',
    description: `**${chosen.length}** Fragen gespielt.`,
    color: winnerId ? WB_THEME.success : WB_THEME.neutral,
    fields: [
      { name: 'Endstand', value: `<@${duel.challengerId}> **${scoreC}** : **${scoreO}** <@${duel.opponentId}>` },
      { name: 'Ausgang', value: winnerId ? `Sieger: <@${winnerId}> (+${xpPerWin} XP)` : 'Unentschieden – kein Sieger' },
      { name: 'Duelle auf dem Server', value: `${summary.total}`, inline: true },
      { name: 'Siege des Gewinners', value: winnerId ? `${winnerStats.wins}` : '–', inline: true },
    ],
  });

  try { await channel?.send({ embeds: [resultEmbed] }); } catch { /* optional */ }
  for (const user of [challenger, opponent]) {
    user.send({ embeds: [resultEmbed] }).catch(() => {});
  }
}

/* ------------------------------ Subcommands ------------------------------ */

async function handleStart(interaction, client) {
  const target = interaction.options.getUser('mitglied', true);
  if (target.bot) return reply(interaction, { embeds: [warn('Bots können nicht an Duellen teilnehmen.')] });
  if (target.id === interaction.user.id) return reply(interaction, { embeds: [warn('Du kannst dich nicht selbst herausfordern.')] });

  const guildId = interaction.guildId;
  let count = interaction.options.getInteger('fragen') ?? (Number(await getConfig(guildId, MODULE, 'questionCount', 10)) || 10);
  count = clamp(count, 3, 15);
  const timeout = Number(await getConfig(guildId, MODULE, 'answerTimeoutSeconds', 30)) || 30;

  const duel = createDuel({
    guildId,
    channelId: interaction.channelId,
    challengerId: interaction.user.id,
    opponentId: target.id,
    questionCount: count,
    timeoutSeconds: timeout,
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`duel_accept:${duel.id}`).setLabel('Annehmen').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`duel_decline:${duel.id}`).setLabel('Ablehnen').setStyle(ButtonStyle.Danger),
  );

  try {
    await interaction.channel.send({
      content: `<@${target.id}>`,
      embeds: [embed({
        title: 'Quiz-Duell',
        description: `<@${interaction.user.id}> fordert dich zu einem Duell über **${count}** Fragen heraus!\nZeit pro Frage: **${timeout} s**.`,
        color: WB_THEME.primary,
      })],
      components: [row],
    });
  } catch {
    return reply(interaction, { embeds: [error('Die Herausforderung konnte nicht gesendet werden (fehlende Rechte?).')] });
  }
  return reply(interaction, { embeds: [success(`Herausforderung an ${target} gesendet.`)] });
}

async function handleStats(interaction) {
  const target = interaction.options.getUser('mitglied') || interaction.user;
  const stats = await getDuelStats(interaction.guildId, target.id);
  return reply(interaction, {
    embeds: [embed({
      title: `Duell-Statistik – ${target.username}`,
      color: WB_THEME.accent,
      thumbnail: target.displayAvatarURL?.({ size: 128 }),
      fields: [
        { name: 'Duelle', value: `${stats.total}`, inline: true },
        { name: 'Siege', value: `${stats.wins}`, inline: true },
        { name: 'Niederlagen', value: `${stats.losses}`, inline: true },
        { name: 'Unentschieden', value: `${stats.draws}`, inline: true },
        { name: 'Siegquote', value: `${stats.winrate} %`, inline: true },
      ],
    })],
  });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('1v1-Quiz-Duelle zwischen Mitgliedern');

    g.addSubcommand((s) => s.setName('start').setDescription('Fordere ein Mitglied zu einem Quiz-Duell heraus.')
      .addUserOption((o) => o.setName('mitglied').setDescription('Der Gegner.').setRequired(true))
      .addIntegerOption((o) => o.setName('fragen').setDescription('Anzahl der Fragen (3–15).').setMinValue(3).setMaxValue(15)));

    g.addSubcommand((s) => s.setName('statistik').setDescription('Duell-Statistik eines Mitglieds anzeigen.')
      .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied (Standard: du selbst).')));

    return g;
  },

  async handle(interaction, client, sub) {
    switch (sub) {
      case 'start': return handleStart(interaction, client);
      case 'statistik': return handleStats(interaction);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};
