// polls.js — Gruppe "umfrage": Abstimmungen mit Live-Ergebnis und Auto-Close.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, warn, progressBar } from '../../../utils/wbEmbeds.js';
import { discordTimestamp, truncate } from '../../../utils/wbHelpers.js';
import { isTeamMember, denyEmbed } from '../../../utils/wbPermission.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig } from '../../../services/wbConfig.js';
import {
  createPoll, getPoll, listPolls, updatePoll, deletePoll, getPollCounts, votePoll,
} from '../../../services/weitblickService.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { logger } from '../../../utils/logger.js';

const group = 'umfrage';
const MODULE = 'polls';
const DEFAULT_DURATION_MIN = 1440;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 10;

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

const nowSec = () => Math.floor(Date.now() / 1000);
const ts = (seconds, style = 'F') => discordTimestamp(Number(seconds) * 1000, style);

async function isTeam(interaction) {
  const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
  return isTeamMember(interaction.member, roles);
}

/** Optionen aus Nutzereingabe ("A, B, C") parsen. */
function parseOptions(raw) {
  return String(raw || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

/** Indizes der Option(en) mit den meisten Stimmen. */
function winningIndices(counts) {
  if (!counts.length) return [];
  const max = Math.max(...counts);
  if (max <= 0) return [];
  return counts.map((c, i) => ({ c, i })).filter((x) => x.c === max).map((x) => x.i);
}

/** Baut das Umfrage-Embed inklusive Live-Ergebnis. */
export function buildPollEmbed(poll, counts) {
  const options = poll.options;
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
  description += `\n\n**${total} ${total === 1 ? 'Stimme' : 'Stimmen'}** • ${ended ? 'Beendet' : `Endet ${ts(poll.endsAt, 'R')}`}`;

  return embed({ title: `Umfrage #${poll.id}${ended ? ' – beendet' : ''}`, description, fields });
}

/** Baut die Abstimmungs-Buttons (max. 10 Optionen, 5 je Reihe). */
export function buildPollComponents(poll, disabled = false) {
  const rows = [];
  let row = new ActionRowBuilder();
  poll.options.forEach((opt, i) => {
    if (row.components.length === 5) { rows.push(row); row = new ActionRowBuilder(); }
    row.addComponents(new ButtonBuilder()
      .setCustomId(`poll_vote:${poll.id}:${i}`)
      .setLabel(truncate(opt, 76))
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled));
  });
  if (row.components.length) rows.push(row);
  return rows;
}

/** Aktualisiert die Umfrage-Nachricht (Embed + Buttons). */
export async function updatePollMessage(client, poll) {
  if (!poll.messageId) return;
  try {
    const channel = await client.channels.fetch(poll.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(poll.messageId).catch(() => null);
    if (!message) return;
    const counts = await getPollCounts(poll.guildId, poll.id, poll.options.length);
    await message.edit({ embeds: [buildPollEmbed(poll, counts)], components: buildPollComponents(poll, poll.status !== 'laufend') });
  } catch (err) {
    logger.warn(`[Weitblick] Umfrage #${poll.id} konnte nicht aktualisiert werden: ${err.message}`);
  }
}

/** Schließt eine Umfrage und zeigt das Ergebnis an. */
export async function closePoll(client, poll) {
  await updatePoll(poll.guildId, poll.id, { status: 'beendet' });
  const closed = { ...poll, status: 'beendet' };
  await updatePollMessage(client, closed);
  return closed;
}

/** Schließt alle abgelaufenen Umfragen (Scheduler-Job). */
export async function closeExpiredPolls(client) {
  for (const guildId of client.guilds.cache.keys()) {
    try {
      const rows = (await listPolls(guildId, { status: 'laufend' })).filter((p) => p.endsAt != null && Number(p.endsAt) <= nowSec());
      for (const poll of rows) {
        try {
          await closePoll(client, poll);
        } catch (err) {
          logger.error(`[Weitblick] Auto-Schließen Umfrage #${poll.id}: ${err.message}`);
        }
      }
    } catch (err) {
      logger.error(`[Weitblick] Auto-Close-Job Guild ${guildId}: ${err.message}`);
    }
  }
}

/* ------------------------------ Subcommands ------------------------------ */

async function handleCreate(interaction, client) {
  const guildId = interaction.guildId;
  const question = interaction.options.getString('frage', true).trim();
  const options = parseOptions(interaction.options.getString('optionen', true));
  const duration = interaction.options.getInteger('dauer_minuten') ?? DEFAULT_DURATION_MIN;
  const chosen = interaction.options.getChannel('kanal');

  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
    return reply(interaction, { embeds: [error(`Bitte gib zwischen ${MIN_OPTIONS} und ${MAX_OPTIONS} Optionen an (erkannt: ${options.length}).`)] });
  }

  const channelId = chosen?.id || await getConfig(guildId, MODULE, 'channel', null);
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, { embeds: [error('Kein gültiger Textkanal gefunden. Gib einen Kanal an oder lege einen Standardkanal fest.')] });
  }

  const createdAt = nowSec();
  const endsAt = createdAt + duration * 60;
  const poll = await createPoll(guildId, { channelId: channel.id, question, options, endsAt });

  let message;
  try {
    const counts = new Array(options.length).fill(0);
    message = await channel.send({ embeds: [buildPollEmbed(poll, counts)], components: buildPollComponents(poll) });
  } catch {
    await deletePoll(guildId, poll.id);
    return reply(interaction, { embeds: [error('Die Umfrage konnte nicht gesendet werden. Fehlen dem Bot Rechte im Kanal?')] });
  }

  await updatePoll(guildId, poll.id, { messageId: message.id });
  await increment(client, guildId, 'poll_created').catch(() => {});

  return reply(interaction, { embeds: [success(`Umfrage **#${poll.id}** wurde in <#${channel.id}> erstellt und endet ${ts(endsAt, 'R')}.`)] });
}

async function handleEnd(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, { embeds: [denyEmbed('Nur das Team kann Umfragen beenden.')] });
  }
  const id = interaction.options.getInteger('id', true);
  const poll = await getPoll(guildId, id);
  if (!poll) return reply(interaction, { embeds: [error(`Keine Umfrage mit ID **${id}** gefunden.`)] });
  if (poll.status !== 'laufend') return reply(interaction, { embeds: [warn('Diese Umfrage ist bereits beendet.')] });

  await closePoll(client, poll);
  return reply(interaction, { embeds: [success(`Umfrage **#${id}** wurde beendet und ausgewertet.`, 'Umfrage beendet')] });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Umfragen erstellen, abstimmen und auswerten');
    g.addSubcommand((s) => s.setName('erstellen').setDescription('Erstellt eine neue Umfrage.')
      .addStringOption((o) => o.setName('frage').setDescription('Die Frage der Umfrage.').setRequired(true).setMaxLength(256))
      .addStringOption((o) => o.setName('optionen').setDescription('Optionen, durch Kommas getrennt (2–10).').setRequired(true).setMaxLength(1000))
      .addIntegerOption((o) => o.setName('dauer_minuten').setDescription('Laufzeit in Minuten (Standard 1440 = 24 h).').setMinValue(1).setMaxValue(43200))
      .addChannelOption((o) => o.setName('kanal').setDescription('Zielkanal (sonst Standardkanal des Moduls).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)));
    g.addSubcommand((s) => s.setName('beenden').setDescription('Beendet eine Umfrage vorzeitig (Team).')
      .addIntegerOption((o) => o.setName('id').setDescription('ID der Umfrage.').setRequired(true).setMinValue(1)));
    return g;
  },

  async handle(interaction, client, sub) {
    switch (sub) {
      case 'erstellen': return handleCreate(interaction, client);
      case 'beenden': return handleEnd(interaction, client);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};

export { MODULE };
