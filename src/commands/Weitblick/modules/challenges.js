// challenges.js — Gruppe "challenges": Team-verwaltete Challenges & Community-Games.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }
//
// Typen: schaetzung | wahrfalsch | begriff | rechnung | spar | community.
// Teilnahmen laufen über Buttons (challenge_tf) bzw. Modal (challenge_entry) und
// werden im Key-Value-Speicher persistiert. Abgelaufene Challenges wertet der
// Scheduler (weitblickScheduler.js) automatisch aus.

import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder,
  TextInputBuilder, TextInputStyle, ChannelType, MessageFlags,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, warn } from '../../../utils/wbEmbeds.js';
import { pick, clamp, truncate, discordTimestamp, formatNumber } from '../../../utils/wbHelpers.js';
import { isTeamMember } from '../../../utils/wbPermission.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig, isEnabled } from '../../../services/wbConfig.js';
import {
  createChallenge as createChallengeRecord,
  listChallenges,
  getChallenge,
  updateChallenge,
  storeChallengeEntry,
  listChallengeEntries,
} from '../../../services/weitblickService.js';
import { estimation, truefalse, terms } from '../../../config/wbQuizDatabase.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { logger } from '../../../utils/logger.js';

const group = 'challenges';
const MODULE = 'challenges';
const TYPES = ['schaetzung', 'wahrfalsch', 'begriff', 'rechnung', 'spar', 'community'];

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

/* -------------------------------- Aufbau --------------------------------- */

/** Standardtitel je Typ. */
function defaultTitle(type) {
  return (
    {
      schaetzung: 'Schätz-Challenge',
      wahrfalsch: 'Wahr oder Falsch',
      begriff: 'Begriff-Challenge',
      rechnung: 'Rechen-Challenge',
      spar: 'Spar-Challenge',
      community: 'Community-Challenge',
    }[type] || 'Challenge'
  );
}

/** Baut das typabhängige Datenobjekt. */
export function buildData(type, description, auto) {
  if (type === 'schaetzung') {
    const e = pick(estimation);
    return { kind: 'estimation', prompt: e.question, answer: e.answer, unit: e.unit, tolerancePct: e.tolerancePct, auto: !!auto };
  }
  if (type === 'wahrfalsch') {
    const t = pick(truefalse);
    return { kind: 'truefalse', statement: t.statement, correct: t.correct, explanation: t.explanation, auto: !!auto };
  }
  if (type === 'rechnung') {
    const a = 10 + Math.floor(Math.random() * 90);
    const b = 10 + Math.floor(Math.random() * 90);
    const useMultiply = Math.random() < 0.5;
    const answer = useMultiply ? a * b : a + b;
    return { kind: 'math', prompt: `${a} ${useMultiply ? '×' : '+'} ${b} = ?`, answer, tolerancePct: 1, auto: !!auto };
  }
  if (type === 'begriff') {
    const t = pick(terms);
    return { kind: 'term', definition: t.definition, term: t.term, auto: !!auto };
  }
  if (type === 'spar') {
    return { kind: 'spar', prompt: description || 'Wie viel möchtest du bis zum Ende der Challenge sparen (in Euro)?', auto: !!auto };
  }
  return { kind: 'community', prompt: description || 'Nimm an der Community-Challenge teil und teile deinen Beitrag!', auto: !!auto };
}

/** Baut das Challenge-Embed für den Kanal. */
function buildChallengeEmbed(challenge, data) {
  let description = challenge.description || '';
  if (!description) {
    if (data.kind === 'estimation') description = `Schätze: **${data.prompt}**\nEinheit: **${data.unit}**`;
    else if (data.kind === 'truefalse') description = `Wahr oder falsch?\n\n**${data.statement}**`;
    else if (data.kind === 'math') description = `Löse: **${data.prompt}**`;
    else if (data.kind === 'term') description = `Welcher Begriff wird gesucht?\n\n_Definition:_ ${data.definition}`;
    else description = data.prompt || 'Nimm an der Challenge teil!';
  }
  return embed({
    title: challenge.title,
    description,
    color: WB_THEME.primary,
    fields: [
      { name: 'Typ', value: `\`${challenge.type}\``, inline: true },
      { name: 'Endet', value: discordTimestamp(challenge.endsAt), inline: true },
      { name: 'Teilnahme', value: 'Nimm teil und sammle XP – Auflösung am Ende der Challenge.' },
    ],
  });
}

/** Baut die interaktiven Komponenten je Typ. */
function buildComponents(challenge, data) {
  if (data.kind === 'truefalse') {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`challenge_tf:${challenge.id}:1`).setLabel('Wahr').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`challenge_tf:${challenge.id}:0`).setLabel('Falsch').setStyle(ButtonStyle.Danger),
      ),
    ];
  }
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`challenge_entry:${challenge.id}`).setLabel('Teilnehmen').setStyle(ButtonStyle.Primary),
    ),
  ];
}

/** Erstellt und veröffentlicht eine Challenge. */
export async function createChallenge(client, guild, channel, { type, title, description, durationHours = 24, auto = false }) {
  const data = buildData(type, description, auto);
  const now = Date.now();
  const endsAt = now + clamp(Number(durationHours) || 24, 1, 720) * 3600000;
  const finalTitle = truncate(title || defaultTitle(type), 100);

  const challenge = await createChallengeRecord(guild.id, {
    channelId: channel.id,
    type,
    title: finalTitle,
    description: description || null,
    data,
    startsAt: now,
    endsAt,
    status: 'laufend',
  });

  await channel.send({ embeds: [buildChallengeEmbed(challenge, data)], components: buildComponents(challenge, data) });
  return challenge;
}

/** Ermittelt die Gewinner einer Challenge. */
export function determineWinners(data, entries) {
  if (!entries.length) return [];
  if (data.kind === 'estimation' || data.kind === 'math') {
    let best = Infinity;
    let winners = [];
    for (const e of entries) {
      if (e.value === null || e.value === undefined) continue;
      const diff = Math.abs(e.value - data.answer);
      if (diff < best) { best = diff; winners = [e.userId]; }
      else if (diff === best) winners.push(e.userId);
    }
    return [...new Set(winners)];
  }
  if (data.kind === 'spar') {
    let best = -Infinity;
    let winners = [];
    for (const e of entries) {
      if (e.value === null || e.value === undefined) continue;
      if (e.value > best) { best = e.value; winners = [e.userId]; }
      else if (e.value === best) winners.push(e.userId);
    }
    return [...new Set(winners)];
  }
  if (data.kind === 'truefalse' || data.kind === 'term') {
    return [...new Set(entries.filter((e) => e.correct === 1).map((e) => e.userId))];
  }
  return [];
}

/** Vergibt XP über das zentrale Leveling-System (optional). */
async function awardXp(client, guildId, userId, amount) {
  try {
    const { addXp } = await import('../../../services/leveling/xpSystem.js');
    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) return;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) await addXp(client, guild, member, amount);
  } catch { /* XP-Vergabe optional */ }
}

/** Schließt eine Challenge ab, kürt Gewinner, verteilt XP und kündigt an. */
export async function finalizeChallenge(client, challenge) {
  if (!challenge || challenge.status === 'beendet') return;
  const guildId = challenge.guildId;
  await updateChallenge(guildId, challenge.id, { status: 'beendet' });

  const data = challenge.data || {};
  const entries = await listChallengeEntries(guildId, challenge.id);
  const winners = determineWinners(data, entries);

  for (const e of entries) await awardXp(client, guildId, e.userId, 5);
  for (const winnerId of winners) await awardXp(client, guildId, winnerId, 25);
  try { await increment(client, guildId, 'challenge_played'); } catch { /* optional */ }

  const fields = [
    { name: 'Teilnehmer', value: `${entries.length}`, inline: true },
    { name: 'Gewinner', value: winners.length ? winners.map((id) => `<@${id}>`).join(', ') : 'keine gültigen Einsendungen' },
  ];
  if (data.kind === 'estimation' || data.kind === 'math') {
    fields.push({ name: 'Auflösung', value: `Richtwert: **${formatNumber(data.answer, 2)}** ${data.unit || ''}`.trim() });
  } else if (data.kind === 'truefalse') {
    fields.push({ name: 'Auflösung', value: `Die Aussage war **${data.correct ? 'wahr' : 'falsch'}**.` });
  } else if (data.kind === 'term') {
    fields.push({ name: 'Auflösung', value: `Gesuchter Begriff: **${data.term}**` });
  }

  const announceEmbed = embed({ title: `Challenge beendet: ${challenge.title}`, color: WB_THEME.accent, fields });

  const announceId = await getConfig(guildId, MODULE, 'announceChannel', null) || challenge.channelId;
  let channel = announceId ? await client.channels.fetch(announceId).catch(() => null) : null;
  if (!channel) channel = await client.channels.fetch(challenge.channelId).catch(() => null);
  if (channel && typeof channel.send === 'function') {
    await channel.send({ embeds: [announceEmbed] }).catch(() => {});
  }
}

/** Prüft und schließt abgelaufene Challenges (Scheduler-Aufgabe). */
export async function checkExpiredChallenges(client) {
  for (const guildId of client.guilds.cache.keys()) {
    try {
      const rows = (await listChallenges(guildId, { status: 'laufend' })).filter((c) => Number(c.endsAt) <= Date.now());
      for (const challenge of rows) {
        try {
          await finalizeChallenge(client, challenge);
        } catch (err) {
          logger.error(`[Weitblick] Challenge-Abschluss fehlgeschlagen (Guild ${guildId}): ${err.message}`);
        }
      }
    } catch (err) {
      logger.error(`[Weitblick] Challenge-Prüfung fehlgeschlagen (Guild ${guildId}): ${err.message}`);
    }
  }
}

/** Erstellt bei Bedarf eine wöchentliche Community-/Spar-Challenge (Scheduler-Aufgabe). */
export async function autoWeeklyChallenge(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!(await isEnabled(guild.id, MODULE))) continue;
      if ((await getConfig(guild.id, MODULE, 'autoWeekly', false)) !== true) continue;

      const channelId = (await getConfig(guild.id, MODULE, 'channel', null))
        || (await getConfig(guild.id, MODULE, 'announceChannel', null));
      if (!channelId) continue;

      const existing = await listChallenges(guild.id);
      const lastAuto = existing.filter((c) => c.data?.auto).sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0];
      const lastAutoAt = lastAuto ? new Date(lastAuto.createdAt).getTime() : 0;
      if (lastAutoAt && Date.now() - lastAutoAt < 6 * 86400000) continue;

      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel || typeof channel.send !== 'function') continue;

      const type = Math.random() < 0.5 ? 'community' : 'spar';
      await createChallenge(client, guild, channel, { type, title: null, description: null, durationHours: 24 * 7, auto: true });
    } catch (err) {
      logger.error(`[Weitblick] Auto-Challenge fehlgeschlagen (Guild ${guild.id}): ${err.message}`);
    }
  }
}

/* ------------------------------ Berechtigung ----------------------------- */

async function isHost(interaction) {
  const teamRoles = await getConfig(interaction.guildId, 'crm', 'teamRoles', []);
  return isTeamMember(interaction.member, teamRoles);
}

/* ------------------------------ Subcommands ------------------------------ */

async function handleCreate(interaction, client) {
  if (!(await isHost(interaction))) {
    return reply(interaction, { embeds: [warn('Nur das Team kann Challenges erstellen.')] });
  }
  const type = interaction.options.getString('typ', true);
  const title = interaction.options.getString('titel', true);
  const description = interaction.options.getString('beschreibung');
  const durationHours = interaction.options.getInteger('dauer_stunden') ?? 24;
  const channelOpt = interaction.options.getChannel('kanal');
  const channelId = channelOpt?.id || await getConfig(interaction.guildId, MODULE, 'channel', null);

  if (!channelId) {
    return reply(interaction, { embeds: [warn('Kein Kanal konfiguriert. Bitte `kanal` angeben oder den Modul-Kanal setzen.')] });
  }
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || typeof channel.send !== 'function') {
    return reply(interaction, { embeds: [warn('Der Zielkanal ist nicht verfügbar.')] });
  }

  const challenge = await createChallenge(client, interaction.guild, channel, { type, title, description, durationHours, auto: false });
  return reply(interaction, {
    embeds: [embed({
      title: 'Challenge erstellt',
      description: `**${challenge.title}** (\`${challenge.type}\`) wurde in <#${channel.id}> veröffentlicht.`,
      color: WB_THEME.success,
      fields: [
        { name: 'ID', value: `${challenge.id}`, inline: true },
        { name: 'Endet', value: discordTimestamp(challenge.endsAt), inline: true },
      ],
    })],
  });
}

async function handleList(interaction) {
  const rows = (await listChallenges(interaction.guildId))
    .filter((c) => c.status === 'laufend' || c.status === 'geplant')
    .sort((a, b) => Number(a.endsAt) - Number(b.endsAt))
    .slice(0, 20);
  const lines = rows.length
    ? rows.map((r) => `\`#${r.id}\` **${r.title}** (\`${r.type}\`) – endet ${discordTimestamp(r.endsAt, 'R')}`)
    : ['Keine aktiven Challenges.'];
  return reply(interaction, { embeds: [embed({ title: 'Challenges', description: lines.join('\n'), color: WB_THEME.primary })] });
}

async function handleFinish(interaction, client) {
  if (!(await isHost(interaction))) {
    return reply(interaction, { embeds: [warn('Nur das Team kann Challenges beenden.')] });
  }
  const id = interaction.options.getInteger('id', true);
  const challenge = await getChallenge(interaction.guildId, id);
  if (!challenge) return reply(interaction, { embeds: [warn('Challenge nicht gefunden.')] });
  if (challenge.status === 'beendet') return reply(interaction, { embeds: [warn('Diese Challenge ist bereits beendet.')] });

  await finalizeChallenge(client, challenge);
  return reply(interaction, { embeds: [success(`**${challenge.title}** wurde abgeschlossen und ausgewertet.`, 'Challenge beendet')] });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Challenges & Community-Games (Team) und Übersicht');

    g.addSubcommand((s) => s.setName('create').setDescription('Erstellt eine neue Challenge (Team).')
      .addStringOption((o) => o.setName('typ').setDescription('Typ der Challenge.').setRequired(true)
        .addChoices(...TYPES.map((t) => ({ name: defaultTitle(t), value: t }))))
      .addStringOption((o) => o.setName('titel').setDescription('Titel der Challenge.').setRequired(true))
      .addStringOption((o) => o.setName('beschreibung').setDescription('Optionale Beschreibung.'))
      .addIntegerOption((o) => o.setName('dauer_stunden').setDescription('Dauer in Stunden (Standard 24).').setMinValue(1).setMaxValue(720))
      .addChannelOption((o) => o.setName('kanal').setDescription('Zielkanal (Standard: konfigurierter Kanal).').addChannelTypes(ChannelType.GuildText)));

    g.addSubcommand((s) => s.setName('liste').setDescription('Listet aktive und geplante Challenges.'));

    g.addSubcommand((s) => s.setName('beenden').setDescription('Beendet eine Challenge vorzeitig und kürt Gewinner (Team).')
      .addIntegerOption((o) => o.setName('id').setDescription('ID der Challenge.').setRequired(true)));

    return g;
  },

  async handle(interaction, client, sub) {
    switch (sub) {
      case 'create': return handleCreate(interaction, client);
      case 'liste': return handleList(interaction);
      case 'beenden': return handleFinish(interaction, client);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};

export { buildChallengeEmbed, buildComponents, MODULE, TYPES };
