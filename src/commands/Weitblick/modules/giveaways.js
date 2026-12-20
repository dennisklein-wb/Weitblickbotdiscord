// giveaways.js — Gruppe "gewinnspiel": Gewinnspiele (Start, Beenden, Neuauslosung).
// Teilnahme ist kostenlos und unverbindlich – keine Marketing-Einwilligung und
// keine Beratungsanfrage als Teilnahmebedingung.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, warn } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { get as getConfig, isEnabled } from '../../../services/wbConfig.js';
import {
  createGiveaway, listGiveaways, getGiveaway, updateGiveaway,
} from '../../../services/weitblickService.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { truncate, shuffle } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'gewinnspiel';
const MODULE = 'giveaways';
const DEFAULT_DURATION_MIN = 1440;
const MAX_WINNERS = 10;

function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

function ts(ms, style = 'F') {
  return `<t:${Math.floor(Number(ms) / 1000)}:${style}>`;
}

/** Team-Prüfung anhand der CRM-Teamrollen. */
async function isTeam(interaction) {
  const teamRoles = await getConfig(interaction.guildId, 'crm', 'teamRoles', []);
  return isTeamMember(interaction.member, teamRoles);
}

/** Nächste fortlaufende Gewinnspiel-ID (als String). */
async function nextGiveawayId(guildId) {
  const list = await listGiveaways(guildId);
  let max = 0;
  for (const g of list) {
    const n = Number(g.id);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return String(max + 1);
}

/** Zieht zufällige Gewinner (Gastgeber ausgeschlossen, keine Doppelnennungen). */
export function pickWinners(giveaway) {
  const pool = [...new Set(giveaway.participants || [])].filter((id) => id !== giveaway.hostId);
  if (!pool.length) return [];
  const count = Math.max(1, Math.min(Number(giveaway.winnerCount) || 1, pool.length));
  return shuffle(pool).slice(0, count);
}

export function buildGiveawayEmbed(giveaway, winners = null) {
  const ended = giveaway.status === 'beendet';
  const entries = (giveaway.participants || []).length;
  const fields = [
    { name: '👤 Gastgeber', value: giveaway.hostId ? `<@${giveaway.hostId}>` : 'Unbekannt', inline: true },
    { name: '🏆 Gewinner', value: String(giveaway.winnerCount), inline: true },
    { name: '👥 Teilnehmende', value: String(entries), inline: true },
    { name: ended ? '📅 Beendet' : '⏳ Endet', value: ts(giveaway.endsAt, 'R'), inline: true },
  ];
  if (winners && winners.length) {
    fields.push({ name: '🥳 Gewinner gezogen', value: winners.map((id) => `<@${id}>`).join(', ') });
  }
  return embed({
    title: `🎉 Gewinnspiel #${giveaway.id}${ended ? ' – beendet' : ''}`,
    description:
      `**${truncate(giveaway.prize, 200)}**\n\nKlicke auf **🎉 Teilnehmen**, um mitzumachen.\n` +
      'Die Teilnahme ist unverbindlich – es ist **keine Beratungsanfrage** und **keine Marketing-Einwilligung** nötig.',
    fields,
    color: ended ? WB_THEME.neutral : WB_THEME.primary,
  });
}

export function buildGiveawayComponents(giveaway) {
  const disabled = giveaway.status !== 'laufend';
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`wb_giveaway_join:${giveaway.id}`)
        .setLabel('🎉 Teilnehmen')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`wb_giveaway_leave:${giveaway.id}`)
        .setLabel('Teilnahme zurückziehen')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    ),
  ];
}

/** Aktualisiert die Gewinnspiel-Nachricht. */
export async function updateGiveawayMessage(client, giveaway, winners = null) {
  if (!giveaway.messageId) return;
  try {
    const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(giveaway.messageId).catch(() => null);
    if (!message) return;
    await message.edit({ embeds: [buildGiveawayEmbed(giveaway, winners)], components: buildGiveawayComponents(giveaway) });
  } catch (err) {
    logger.warn(`[Weitblick][gewinnspiel] #${giveaway.id} konnte nicht aktualisiert werden: ${err.message}`);
  }
}

/** Beendet ein Gewinnspiel, zieht Gewinner und benachrichtigt sie. */
export async function closeGiveaway(client, giveaway, { announce = true } = {}) {
  const winners = pickWinners(giveaway);
  const closed = await updateGiveaway(giveaway.guildId, giveaway.id, { status: 'beendet', winners });
  await updateGiveawayMessage(client, closed, winners);

  if (announce) {
    const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
    const guildName = client.guilds.cache.get(giveaway.guildId)?.name || 'dem Server';
    if (channel && channel.isTextBased()) {
      if (winners.length) {
        const mentions = winners.map((id) => `<@${id}>`).join(', ');
        await channel.send({ content: `🎉 **Gewinnspiel #${giveaway.id} beendet!** Gewinner von **${truncate(giveaway.prize, 200)}**: ${mentions}` }).catch(() => {});
        for (const id of winners) {
          try {
            const user = await client.users.fetch(id);
            await user.send({ embeds: [success(`Herzlichen Glückwunsch! Du hast beim Gewinnspiel **${truncate(giveaway.prize, 200)}** auf **${guildName}** gewonnen. 🎉`)] });
          } catch {
            /* DM nicht möglich */
          }
        }
      } else {
        await channel.send({ content: `🎲 **Gewinnspiel #${giveaway.id} beendet** – es gab keine gültigen Teilnahmen, daher leider kein Gewinner.` }).catch(() => {});
      }
    }
  }
  return { winners };
}

/** Beendet alle abgelaufenen Gewinnspiele (Scheduler-Job). */
export async function closeExpiredGiveaways(client) {
  const now = Date.now();
  for (const [guildId] of client.guilds.cache) {
    try {
      for (const g of await listGiveaways(guildId)) {
        if (g.status !== 'laufend' || Number(g.endsAt) > now) continue;
        try {
          await closeGiveaway(client, g);
        } catch (err) {
          logger.error(`[Weitblick][gewinnspiel] Auto-Beenden #${g.id} fehlgeschlagen: ${err.message}`);
        }
      }
    } catch (e) {
      logger.error(`[Weitblick][gewinnspiel] Auto-Close Guild ${guildId}: ${e.message}`);
    }
  }
}

async function handleStart(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann Gewinnspiele starten.'));
  }

  const prize = interaction.options.getString('preis').trim();
  const duration = interaction.options.getInteger('dauer_minuten') ?? DEFAULT_DURATION_MIN;
  const winnersCount = interaction.options.getInteger('gewinner') ?? 1;
  const chosen = interaction.options.getChannel('kanal');

  if (winnersCount < 1 || winnersCount > MAX_WINNERS) {
    return reply(interaction, error(`Bitte gib zwischen 1 und ${MAX_WINNERS} Gewinner an.`));
  }

  const channelId = chosen?.id || (await getConfig(guildId, MODULE, 'channel', null));
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, error('Kein gültiger Textkanal gefunden. Gib einen Kanal an oder lege einen Standardkanal fest.'));
  }

  const endsAt = Date.now() + duration * 60000;
  const id = await nextGiveawayId(guildId);
  const giveaway = await createGiveaway(guildId, {
    id,
    guildId,
    channelId: channel.id,
    prize,
    hostId: interaction.user.id,
    winnerCount: winnersCount,
    endsAt,
    status: 'laufend',
    participants: [],
    winners: [],
  });

  let message;
  try {
    message = await channel.send({ embeds: [buildGiveawayEmbed(giveaway)], components: buildGiveawayComponents(giveaway) });
  } catch (err) {
    await updateGiveaway(guildId, id, { status: 'beendet' });
    return reply(interaction, error('Das Gewinnspiel konnte nicht gesendet werden. Fehlen dem Bot Rechte im Kanal?'));
  }

  await updateGiveaway(guildId, id, { messageId: message.id });
  return reply(interaction, success(`Gewinnspiel **#${id}** läuft in <#${channel.id}> bis ${ts(endsAt, 'R')}.`));
}

async function handleEnd(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann Gewinnspiele beenden.'));
  }
  const id = interaction.options.getString('id').trim();
  const giveaway = await getGiveaway(guildId, id);
  if (!giveaway) return reply(interaction, error(`Kein Gewinnspiel mit ID **${id}** gefunden.`));
  if (giveaway.status !== 'laufend') return reply(interaction, warn('Dieses Gewinnspiel ist bereits beendet.'));

  const { winners } = await closeGiveaway(client, giveaway);
  const text = winners.length
    ? `Gewinnspiel **#${id}** beendet. Gewinner: ${winners.map((u) => `<@${u}>`).join(', ')}`
    : `Gewinnspiel **#${id}** beendet – keine gültigen Teilnahmen.`;
  return reply(interaction, success(text, '✅ Gewinnspiel beendet'));
}

async function handleReroll(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann Gewinner neu auslosen.'));
  }
  const id = interaction.options.getString('id').trim();
  const giveaway = await getGiveaway(guildId, id);
  if (!giveaway) return reply(interaction, error(`Kein Gewinnspiel mit ID **${id}** gefunden.`));

  const winners = pickWinners(giveaway);
  if (!winners.length) return reply(interaction, warn('Es gibt keine gültigen Teilnahmen für eine Neuauslosung.'));

  const updated = await updateGiveaway(guildId, id, { winners });
  await updateGiveawayMessage(client, updated, winners);
  const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
  if (channel && channel.isTextBased()) {
    await channel.send({ content: `🎲 **Neuauslosung Gewinnspiel #${id}** (${truncate(giveaway.prize, 200)}): ${winners.map((u) => `<@${u}>`).join(', ')}` }).catch(() => {});
  }
  return reply(interaction, success(`Neue Gewinner: ${winners.map((u) => `<@${u}>`).join(', ')}`));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Gewinnspiele starten und verwalten');
    g.addSubcommand((s) =>
      s
        .setName('start')
        .setDescription('Startet ein neues Gewinnspiel (Team)')
        .addStringOption((o) => o.setName('preis').setDescription('Der zu gewinnende Preis').setRequired(true).setMaxLength(200))
        .addIntegerOption((o) => o.setName('dauer_minuten').setDescription('Laufzeit in Minuten (Standard 1440 = 24 h)').setMinValue(1).setMaxValue(43200))
        .addIntegerOption((o) => o.setName('gewinner').setDescription(`Anzahl der Gewinner (1–${MAX_WINNERS}, Standard 1)`).setMinValue(1).setMaxValue(MAX_WINNERS))
        .addChannelOption((o) =>
          o.setName('kanal').setDescription('Zielkanal (sonst Standardkanal des Moduls)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    );
    g.addSubcommand((s) =>
      s.setName('beenden').setDescription('Beendet ein Gewinnspiel vorzeitig und zieht die Gewinner (Team)').addStringOption((o) => o.setName('id').setDescription('ID des Gewinnspiels').setRequired(true))
    );
    g.addSubcommand((s) =>
      s.setName('reroll').setDescription('Lost neue Gewinner für ein Gewinnspiel (Team)').addStringOption((o) => o.setName('id').setDescription('ID des Gewinnspiels').setRequired(true))
    );
    return g;
  },

  async handle(interaction, client, sub, guildConfig) {
    const guildId = interaction.guildId;
    if (!(await isEnabled(guildId, MODULE))) {
      guildConfig; // Modul deaktiviert → Konfiguration über /weitblick admin
    }
    try {
      switch (sub) {
        case 'start':
          return await handleStart(interaction, client);
        case 'beenden':
          return await handleEnd(interaction, client);
        case 'reroll':
          return await handleReroll(interaction, client);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][gewinnspiel] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.'));
    }
  },
};

export { MODULE };
