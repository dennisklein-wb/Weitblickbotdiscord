'use strict';

const {
  SlashCommandBuilder,
  ChannelType,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
} = require('discord.js');
const { isTeamMember, denyEmbed } = require('../../core/permissions');
const { embed, success, error, warn, progressBar } = require('../../utils/embeds');
const { toUnix, discordTimestamp, truncate } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');

const MODULE = 'polls';
const DEFAULT_DURATION_MIN = 1440;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 10;
const CLOSE_INTERVAL_MS = 60000;

/** Aktuelle Zeit als Unix-Sekunden. */
function nowSec() {
  return toUnix(new Date());
}

/** Discord-Zeitstempel aus Unix-Sekunden. */
function ts(seconds, style = 'F') {
  return discordTimestamp(seconds * 1000, style);
}

/** Ephemere Antwort, robust gegen bereits beantwortete Interaktionen. */
function reply(interaction, payload) {
  const data = { flags: MessageFlags.Ephemeral, ...payload };
  if (interaction.deferred || interaction.replied) return interaction.followUp(data).catch(() => {});
  return interaction.reply(data).catch(() => {});
}

/** Team-Prüfung anhand der zentralen Team-Rollen (crm.teamRoles). */
function isTeam(client, member, guildId) {
  const roles = client.config.get(guildId, 'crm', 'teamRoles', []) || [];
  return isTeamMember(member, roles);
}

/** Optionen aus Nutzereingabe ("A, B, C") parsen. */
function parseOptions(raw) {
  return String(raw || '')
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Gespeicherte Optionen (JSON) fehlertolerant lesen. */
function readOptions(json) {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

/** Stimmenverteilung einer Umfrage. */
async function getCounts(db, pollId, optionCount) {
  const counts = new Array(optionCount).fill(0);
  const rows = await db
    .prepare('SELECT option_index, COUNT(*) AS c FROM poll_votes WHERE poll_id = ? GROUP BY option_index')
    .all(pollId);
  for (const row of rows) {
    if (row.option_index >= 0 && row.option_index < counts.length) counts[row.option_index] = row.c;
  }
  return counts;
}

/** Indizes der Option(en) mit den meisten Stimmen. */
function winningIndices(counts) {
  if (!counts.length) return [];
  const max = Math.max(...counts);
  if (max <= 0) return [];
  return counts
    .map((c, i) => ({ c, i }))
    .filter((x) => x.c === max)
    .map((x) => x.i);
}

/** Baut das Umfrage-Embed inklusive Live-Ergebnis. */
function buildPollEmbed(poll, counts) {
  const options = readOptions(poll.options);
  const total = counts.reduce((a, b) => a + b, 0);
  const ended = poll.status === 'beendet';

  const fields = options.map((opt, i) => ({
    name: `${i + 1}. ${truncate(opt, 80)}`,
    value: `${progressBar(counts[i] || 0, total || 1)} • ${counts[i] || 0} ${counts[i] === 1 ? 'Stimme' : 'Stimmen'}`,
  }));

  let description = poll.question;
  if (ended) {
    const winners = winningIndices(counts);
    if (total === 0) {
      description += '\n\n**Ergebnis:** Keine Stimmen abgegeben.';
    } else {
      const labels = winners.map((i) => `**${options[i]}**`).join(', ');
      const prefix = winners.length > 1 ? 'Gleichstand' : 'Gewinner';
      const winCount = counts[winners[0]];
      description += `\n\n**Ergebnis – ${prefix}:** ${labels} (${winCount} ${winCount === 1 ? 'Stimme' : 'Stimmen'})`;
    }
  }
  description += `\n\n🗳️ **${total} ${total === 1 ? 'Stimme' : 'Stimmen'}** • ${ended ? 'Beendet' : `Endet ${ts(poll.ends_at, 'R')}`}`;

  return embed({
    title: `📊 Umfrage #${poll.id}${ended ? ' – beendet' : ''}`,
    description,
    fields,
    timestamp: ended,
  });
}

/** Baut die Abstimmungs-Buttons (max. 10 Optionen, 5 je Reihe). */
function buildPollComponents(poll, disabled = false) {
  const options = readOptions(poll.options);
  const rows = [];
  let row = new ActionRowBuilder();
  options.forEach((opt, i) => {
    if (row.components.length === 5) {
      rows.push(row);
      row = new ActionRowBuilder();
    }
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`poll_vote:${poll.id}:${i}`)
        .setLabel(truncate(opt, 76))
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled)
    );
  });
  if (row.components.length) rows.push(row);
  return rows;
}

/** Aktualisiert die Umfrage-Nachricht (Embed + Buttons). */
async function updatePollMessage(client, poll) {
  if (!poll.message_id) return;
  try {
    const channel = await client.channels.fetch(poll.channel_id).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(poll.message_id).catch(() => null);
    if (!message) return;
    const options = readOptions(poll.options);
    const counts = await getCounts(client.db, poll.id, options.length);
    await message.edit({
      embeds: [buildPollEmbed(poll, counts)],
      components: buildPollComponents(poll, poll.status !== 'laufend'),
    });
  } catch (err) {
    client.systemLog('warn', MODULE, `Umfrage #${poll.id} konnte nicht aktualisiert werden: ${err.message}`);
  }
}

/** Schließt eine Umfrage und zeigt das Ergebnis an. */
async function closePoll(client, poll) {
  await client.db.prepare("UPDATE polls SET status = 'beendet' WHERE id = ?").run(poll.id);
  const closed = { ...poll, status: 'beendet' };
  await updatePollMessage(client, closed);
  return closed;
}

/** Schließt alle abgelaufenen Umfragen (Scheduler-Job). */
async function closeExpiredPolls(client) {
  try {
    const rows = await client.db
      .prepare("SELECT * FROM polls WHERE status = 'laufend' AND ends_at IS NOT NULL AND ends_at <= ?")
      .all(nowSec());
    for (const poll of rows) {
      try {
        await closePoll(client, poll);
      } catch (err) {
        client.systemLog('error', MODULE, `Automatisches Schließen von Umfrage #${poll.id} fehlgeschlagen: ${err.message}`);
      }
    }
  } catch (err) {
    client.systemLog('error', MODULE, `Auto-Close-Job fehlgeschlagen: ${err.message}`);
  }
}

/** Unterbefehl: /umfrage erstellen */
async function handleCreate(client, interaction) {
  const guildId = interaction.guildId;
  const question = interaction.options.getString('frage').trim();
  const options = parseOptions(interaction.options.getString('optionen'));
  const duration = interaction.options.getInteger('dauer_minuten') ?? DEFAULT_DURATION_MIN;
  const chosen = interaction.options.getChannel('kanal');

  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
    return reply(interaction, {
      embeds: [error(`Bitte gib zwischen ${MIN_OPTIONS} und ${MAX_OPTIONS} Optionen an (erkannt: ${options.length}).`)],
    });
  }

  const channelId = chosen?.id || client.config.get(guildId, MODULE, 'channel', null);
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, {
      embeds: [error('Kein gültiger Textkanal gefunden. Gib einen Kanal an oder lege einen Standardkanal fest.')],
    });
  }

  const createdAt = nowSec();
  const endsAt = createdAt + duration * 60;
  const info = await client.db
    .prepare(
      'INSERT INTO polls (guild_id, channel_id, question, options, message_id, ends_at, status, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id'
    )
    .run(guildId, channel.id, question, JSON.stringify(options), null, endsAt, 'laufend', createdAt);

  const poll = {
    id: Number(info.lastInsertRowid),
    guild_id: guildId,
    channel_id: channel.id,
    question,
    options: JSON.stringify(options),
    message_id: null,
    ends_at: endsAt,
    status: 'laufend',
    created_at: createdAt,
  };

  let message;
  try {
    const counts = new Array(options.length).fill(0);
    message = await channel.send({ embeds: [buildPollEmbed(poll, counts)], components: buildPollComponents(poll) });
  } catch (err) {
    await client.db.prepare('DELETE FROM polls WHERE id = ?').run(poll.id);
    return reply(interaction, { embeds: [error('Die Umfrage konnte nicht gesendet werden. Fehlen dem Bot Rechte im Kanal?')] });
  }

  await client.db.prepare('UPDATE polls SET message_id = ? WHERE id = ?').run(message.id, poll.id);
  await increment(client.db, guildId, 'poll_created');

  return reply(interaction, {
    embeds: [success(`Umfrage **#${poll.id}** wurde in <#${channel.id}> erstellt und endet ${ts(endsAt, 'R')}.`)],
  });
}

/** Unterbefehl: /umfrage beenden (Team) */
async function handleEnd(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann Umfragen beenden.')] });
  }
  const id = interaction.options.getInteger('id');
  const poll = await client.db.prepare('SELECT * FROM polls WHERE id = ? AND guild_id = ?').get(id, guildId);
  if (!poll) return reply(interaction, { embeds: [error(`Keine Umfrage mit ID **${id}** gefunden.`)] });
  if (poll.status !== 'laufend') return reply(interaction, { embeds: [warn('Diese Umfrage ist bereits beendet.')] });

  await closePoll(client, poll);
  return reply(interaction, { embeds: [success(`Umfrage **#${id}** wurde beendet und ausgewertet.`, '✅ Umfrage beendet')] });
}

/** Button-Handler: Abstimmung (customId 'poll_vote:<id>:<index>'). */
async function handleVote(client, interaction) {
  const [, idPart, indexPart] = interaction.customId.split(':');
  const pollId = Number(idPart);
  const index = Number(indexPart);
  if (!Number.isInteger(pollId) || !Number.isInteger(index)) {
    return reply(interaction, { embeds: [error('Ungültige Umfrage-Interaktion.')] });
  }

  const guildId = interaction.guildId;
  const poll = await client.db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll || (guildId && poll.guild_id !== guildId)) {
    return reply(interaction, { embeds: [error('Diese Umfrage existiert nicht mehr.')] });
  }
  if (poll.status !== 'laufend') {
    return reply(interaction, { embeds: [warn('Diese Umfrage ist bereits beendet.')] });
  }
  if (nowSec() >= poll.ends_at) {
    await closePoll(client, poll);
    return reply(interaction, { embeds: [warn('Diese Umfrage ist soeben abgelaufen.')] });
  }

  const options = readOptions(poll.options);
  if (index < 0 || index >= options.length) {
    return reply(interaction, { embeds: [error('Ungültige Option.')] });
  }

  const existing = await client.db
    .prepare('SELECT option_index FROM poll_votes WHERE poll_id = ? AND user_id = ?')
    .get(pollId, interaction.user.id);

  let message;
  if (existing && existing.option_index === index) {
    await client.db.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?').run(pollId, interaction.user.id);
    message = `Deine Stimme für **${truncate(options[index], 80)}** wurde entfernt.`;
  } else {
    await client.db
      .prepare(
        `INSERT INTO poll_votes (poll_id, user_id, option_index) VALUES (?,?,?)
         ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index`
      )
      .run(pollId, interaction.user.id, index);
    message = `Deine Stimme für **${truncate(options[index], 80)}** wurde gespeichert.`;
  }

  await increment(client.db, guildId, 'poll_vote');
  await updatePollMessage(client, poll);
  return reply(interaction, { embeds: [success(message, '🗳️ Stimme erfasst')] });
}

module.exports = {
  name: MODULE,
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('umfrage')
        .setDescription('Erstellt und verwaltet Umfragen.')
        .addSubcommand((sub) =>
          sub
            .setName('erstellen')
            .setDescription('Erstellt eine neue Umfrage.')
            .addStringOption((o) => o.setName('frage').setDescription('Die Frage der Umfrage.').setRequired(true).setMaxLength(256))
            .addStringOption((o) =>
              o.setName('optionen').setDescription('Optionen, durch Kommas getrennt (2–10).').setRequired(true).setMaxLength(1000)
            )
            .addIntegerOption((o) =>
              o.setName('dauer_minuten').setDescription('Laufzeit in Minuten (Standard 1440 = 24 h).').setMinValue(1).setMaxValue(43200)
            )
            .addChannelOption((o) =>
              o.setName('kanal').setDescription('Zielkanal (sonst Standardkanal des Moduls).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('beenden')
            .setDescription('Beendet eine Umfrage vorzeitig (Team).')
            .addIntegerOption((o) => o.setName('id').setDescription('ID der Umfrage.').setRequired(true).setMinValue(1))
        ),
      async execute(client, interaction) {
        try {
          const sub = interaction.options.getSubcommand();
          if (sub === 'erstellen') return await handleCreate(client, interaction);
          if (sub === 'beenden') return await handleEnd(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Befehl /umfrage fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.')] });
        }
      },
    },
  ],
  buttons: [
    {
      customId: 'poll_vote',
      async execute(client, interaction) {
        try {
          await handleVote(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Abstimmung fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Deine Stimme konnte nicht verarbeitet werden.')] });
        }
      },
    },
  ],
  selects: [],
  modals: [],
  events: [
    {
      name: Events.ClientReady,
      once: true,
      execute(client) {
        try {
          client.scheduler.register('polls:auto-close', {
            type: 'interval',
            everyMs: CLOSE_INTERVAL_MS,
            handler: (c) => closeExpiredPolls(c),
          });
          client.systemLog('info', MODULE, 'Umfragen-Modul initialisiert (Auto-Close alle 60 s).');
        } catch (err) {
          client.systemLog('error', MODULE, `Initialisierung fehlgeschlagen: ${err.message}`);
        }
      },
    },
  ],
};
