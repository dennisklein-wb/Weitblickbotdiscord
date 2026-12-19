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
const { embed, success, error, warn, info } = require('../../utils/embeds');
const { toUnix, discordTimestamp, truncate, shuffle } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');

const MODULE = 'giveaways';
const DEFAULT_DURATION_MIN = 1440;
const DEFAULT_WINNERS = 1;
const MAX_WINNERS = 10;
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

/** Anzahl der Teilnahmen eines Gewinnspiels. */
async function entryCount(db, giveawayId) {
  const row = await db.prepare('SELECT COUNT(*) AS c FROM giveaway_entries WHERE giveaway_id = ?').get(giveawayId);
  return row ? row.c : 0;
}

/** Zieht zufällige Gewinner (Gastgeber ausgeschlossen, keine Doppelnennungen). */
async function pickWinners(db, giveaway) {
  const rows = await db
    .prepare('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ? ORDER BY created_at ASC')
    .all(giveaway.id);
  const pool = [...new Set(rows.map((r) => r.user_id))].filter((id) => id !== giveaway.host_id);
  if (!pool.length) return [];
  const count = Math.max(1, Math.min(Number(giveaway.winners_count) || 1, pool.length));
  return shuffle(pool).slice(0, count);
}

/** Baut das Gewinnspiel-Embed. */
function buildGiveawayEmbed(giveaway, entries, winners = null) {
  const ended = giveaway.status === 'beendet';
  const fields = [
    { name: '👤 Gastgeber', value: giveaway.host_id ? `<@${giveaway.host_id}>` : 'Unbekannt', inline: true },
    { name: '🏆 Gewinner', value: String(giveaway.winners_count), inline: true },
    { name: '👥 Teilnehmende', value: String(entries), inline: true },
    { name: ended ? '📅 Beendet' : '⏳ Endet', value: ts(giveaway.ends_at, 'R'), inline: true },
  ];
  if (winners && winners.length) {
    fields.push({ name: '🥳 Gewinner gezogen', value: winners.map((id) => `<@${id}>`).join(', '), inline: false });
  }

  return embed({
    title: `🎉 Gewinnspiel #${giveaway.id}${ended ? ' – beendet' : ''}`,
    description:
      `**${truncate(giveaway.prize, 200)}**\n\nKlicke auf **🎉 Teilnehmen**, um mitzumachen.\n` +
      'Die Teilnahme ist unverbindlich – es ist **keine Beratungsanfrage** und **keine Marketing-Einwilligung** nötig.',
    fields,
    footer: 'WEITBLICK.Group • Teilnahme kostenlos und unverbindlich',
    thumbnail: undefined,
  });
}

/** Baut die Teilnahme-Buttons. */
function buildGiveawayComponents(giveaway) {
  const disabled = giveaway.status !== 'laufend';
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`giveaway_join:${giveaway.id}`)
        .setLabel('🎉 Teilnehmen')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`giveaway_leave:${giveaway.id}`)
        .setLabel('Teilnahme zurückziehen')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    ),
  ];
}

/** Aktualisiert die Gewinnspiel-Nachricht. */
async function updateGiveawayMessage(client, giveaway, winners = null) {
  if (!giveaway.message_id) return;
  try {
    const channel = await client.channels.fetch(giveaway.channel_id).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(giveaway.message_id).catch(() => null);
    if (!message) return;
    const entries = await entryCount(client.db, giveaway.id);
    await message.edit({
      embeds: [buildGiveawayEmbed(giveaway, entries, winners)],
      components: buildGiveawayComponents(giveaway),
    });
  } catch (err) {
    client.systemLog('warn', MODULE, `Gewinnspiel #${giveaway.id} konnte nicht aktualisiert werden: ${err.message}`);
  }
}

/** Beendet ein Gewinnspiel, zieht Gewinner und benachrichtigt sie. */
async function closeGiveaway(client, giveaway, { announce = true } = {}) {
  await client.db.prepare("UPDATE giveaways SET status = 'beendet' WHERE id = ?").run(giveaway.id);
  const winners = await pickWinners(client.db, giveaway);
  const closed = { ...giveaway, status: 'beendet' };
  await updateGiveawayMessage(client, closed, winners);

  if (announce) {
    const channel = await client.channels.fetch(giveaway.channel_id).catch(() => null);
    const guildName = client.guilds.cache.get(giveaway.guild_id)?.name || 'dem Server';
    if (channel && channel.isTextBased()) {
      if (winners.length) {
        const mentions = winners.map((id) => `<@${id}>`).join(', ');
        await channel
          .send({ content: `🎉 **Gewinnspiel #${giveaway.id} beendet!** Gewinner von **${truncate(giveaway.prize, 200)}**: ${mentions}` })
          .catch(() => {});
        for (const id of winners) {
          try {
            const user = await client.users.fetch(id);
            await user.send({
              embeds: [success(`Herzlichen Glückwunsch! Du hast beim Gewinnspiel **${truncate(giveaway.prize, 200)}** auf **${guildName}** gewonnen. 🎉`)],
            });
          } catch {
            /* DM nicht möglich (DMs geschlossen oder Nutzer nicht auffindbar) */
          }
        }
      } else {
        await channel
          .send({ content: `🎲 **Gewinnspiel #${giveaway.id} beendet** – es gab keine gültigen Teilnahmen, daher leider kein Gewinner.` })
          .catch(() => {});
      }
    }
  }
  return { winners };
}

/** Beendet alle abgelaufenen Gewinnspiele (Scheduler-Job). */
async function closeExpiredGiveaways(client) {
  try {
    const rows = await client.db
      .prepare("SELECT * FROM giveaways WHERE status = 'laufend' AND ends_at <= ?")
      .all(nowSec());
    for (const giveaway of rows) {
      try {
        await closeGiveaway(client, giveaway);
      } catch (err) {
        client.systemLog('error', MODULE, `Automatisches Beenden von Gewinnspiel #${giveaway.id} fehlgeschlagen: ${err.message}`);
      }
    }
  } catch (err) {
    client.systemLog('error', MODULE, `Auto-Close-Job fehlgeschlagen: ${err.message}`);
  }
}

/** Unterbefehl: /gewinnspiel start (Team) */
async function handleStart(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann Gewinnspiele starten.')] });
  }

  const prize = interaction.options.getString('preis').trim();
  const duration = interaction.options.getInteger('dauer_minuten') ?? DEFAULT_DURATION_MIN;
  const winnersCount = interaction.options.getInteger('gewinner') ?? DEFAULT_WINNERS;
  const chosen = interaction.options.getChannel('kanal');

  if (winnersCount < 1 || winnersCount > MAX_WINNERS) {
    return reply(interaction, { embeds: [error(`Bitte gib zwischen 1 und ${MAX_WINNERS} Gewinner an.`)] });
  }

  const channelId = chosen?.id || client.config.get(guildId, MODULE, 'channel', null);
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, { embeds: [error('Kein gültiger Textkanal gefunden. Gib einen Kanal an oder lege einen Standardkanal fest.')] });
  }

  const createdAt = nowSec();
  const endsAt = createdAt + duration * 60;
  const info = await client.db
    .prepare(
      'INSERT INTO giveaways (guild_id, channel_id, prize, host_id, message_id, winners_count, ends_at, status, created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id'
    )
    .run(guildId, channel.id, prize, interaction.user.id, null, winnersCount, endsAt, 'laufend', createdAt);

  const giveaway = {
    id: Number(info.lastInsertRowid),
    guild_id: guildId,
    channel_id: channel.id,
    prize,
    host_id: interaction.user.id,
    message_id: null,
    winners_count: winnersCount,
    ends_at: endsAt,
    status: 'laufend',
    created_at: createdAt,
  };

  let message;
  try {
    message = await channel.send({ embeds: [buildGiveawayEmbed(giveaway, 0)], components: buildGiveawayComponents(giveaway) });
  } catch (err) {
    await client.db.prepare('DELETE FROM giveaways WHERE id = ?').run(giveaway.id);
    return reply(interaction, { embeds: [error('Das Gewinnspiel konnte nicht gesendet werden. Fehlen dem Bot Rechte im Kanal?')] });
  }

  await client.db.prepare('UPDATE giveaways SET message_id = ? WHERE id = ?').run(message.id, giveaway.id);
  await increment(client.db, guildId, 'giveaway_created');

  return reply(interaction, {
    embeds: [success(`Gewinnspiel **#${giveaway.id}** läuft in <#${channel.id}> bis ${ts(endsAt, 'R')}.`)],
  });
}

/** Unterbefehl: /gewinnspiel beenden (Team) */
async function handleEnd(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann Gewinnspiele beenden.')] });
  }
  const id = interaction.options.getInteger('id');
  const giveaway = await client.db.prepare('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?').get(id, guildId);
  if (!giveaway) return reply(interaction, { embeds: [error(`Kein Gewinnspiel mit ID **${id}** gefunden.`)] });
  if (giveaway.status !== 'laufend') return reply(interaction, { embeds: [warn('Dieses Gewinnspiel ist bereits beendet.')] });

  const { winners } = await closeGiveaway(client, giveaway);
  const text = winners.length
    ? `Gewinnspiel **#${id}** beendet. Gewinner: ${winners.map((u) => `<@${u}>`).join(', ')}`
    : `Gewinnspiel **#${id}** beendet – keine gültigen Teilnahmen.`;
  return reply(interaction, { embeds: [success(text, '✅ Gewinnspiel beendet')] });
}

/** Unterbefehl: /gewinnspiel reroll (Team) */
async function handleReroll(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann Gewinner neu auslosen.')] });
  }
  const id = interaction.options.getInteger('id');
  const giveaway = await client.db.prepare('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?').get(id, guildId);
  if (!giveaway) return reply(interaction, { embeds: [error(`Kein Gewinnspiel mit ID **${id}** gefunden.`)] });

  const winners = await pickWinners(client.db, giveaway);
  if (!winners.length) return reply(interaction, { embeds: [warn('Es gibt keine gültigen Teilnahmen für eine Neuauslosung.')] });

  await updateGiveawayMessage(client, giveaway, winners);
  const channel = await client.channels.fetch(giveaway.channel_id).catch(() => null);
  if (channel && channel.isTextBased()) {
    await channel
      .send({
        content: `🎲 **Neuauslosung Gewinnspiel #${id}** (${truncate(giveaway.prize, 200)}): ${winners.map((u) => `<@${u}>`).join(', ')}`,
      })
      .catch(() => {});
  }
  return reply(interaction, { embeds: [success(`Neue Gewinner: ${winners.map((u) => `<@${u}>`).join(', ')}`)] });
}

/** Button-Handler: Teilnahme (customId 'giveaway_join:<id>'). */
async function handleJoin(client, interaction) {
  const id = Number(interaction.customId.split(':')[1]);
  const giveaway = await client.db.prepare('SELECT * FROM giveaways WHERE id = ?').get(id);
  if (!giveaway || (interaction.guildId && giveaway.guild_id !== interaction.guildId)) {
    return reply(interaction, { embeds: [error('Dieses Gewinnspiel existiert nicht mehr.')] });
  }
  if (giveaway.status !== 'laufend') {
    return reply(interaction, { embeds: [warn('Dieses Gewinnspiel ist bereits beendet.')] });
  }
  if (nowSec() >= giveaway.ends_at) {
    await closeGiveaway(client, giveaway);
    return reply(interaction, { embeds: [warn('Dieses Gewinnspiel ist soeben abgelaufen.')] });
  }

  const existing = await client.db
    .prepare('SELECT 1 FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?')
    .get(id, interaction.user.id);
  if (existing) {
    return reply(interaction, { embeds: [info('Du nimmst bereits an diesem Gewinnspiel teil.')] });
  }

  await client.db.prepare('INSERT INTO giveaway_entries (giveaway_id, user_id, created_at) VALUES (?,?,?) ON CONFLICT (giveaway_id, user_id) DO NOTHING').run(id, interaction.user.id, nowSec());
  await increment(client.db, interaction.guildId, 'giveaway_entry');
  await updateGiveawayMessage(client, giveaway);
  return reply(interaction, { embeds: [success('Deine Teilnahme wurde registriert. Viel Glück! 🍀', '🎉 Teilnahme bestätigt')] });
}

/** Button-Handler: Teilnahme zurückziehen (customId 'giveaway_leave:<id>'). */
async function handleLeave(client, interaction) {
  const id = Number(interaction.customId.split(':')[1]);
  const giveaway = await client.db.prepare('SELECT * FROM giveaways WHERE id = ?').get(id);
  if (!giveaway || (interaction.guildId && giveaway.guild_id !== interaction.guildId)) {
    return reply(interaction, { embeds: [error('Dieses Gewinnspiel existiert nicht mehr.')] });
  }
  if (giveaway.status !== 'laufend') {
    return reply(interaction, { embeds: [warn('Dieses Gewinnspiel ist bereits beendet.')] });
  }

  const res = await client.db.prepare('DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?').run(id, interaction.user.id);
  if (!res.changes) {
    return reply(interaction, { embeds: [info('Du nimmst (noch) nicht an diesem Gewinnspiel teil.')] });
  }
  await updateGiveawayMessage(client, giveaway);
  return reply(interaction, { embeds: [success('Deine Teilnahme wurde zurückgezogen.')] });
}

module.exports = {
  name: MODULE,
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('gewinnspiel')
        .setDescription('Erstellt und verwaltet Gewinnspiele.')
        .addSubcommand((sub) =>
          sub
            .setName('start')
            .setDescription('Startet ein neues Gewinnspiel (Team).')
            .addStringOption((o) => o.setName('preis').setDescription('Der zu gewinnende Preis.').setRequired(true).setMaxLength(200))
            .addIntegerOption((o) =>
              o.setName('dauer_minuten').setDescription('Laufzeit in Minuten (Standard 1440 = 24 h).').setMinValue(1).setMaxValue(43200)
            )
            .addIntegerOption((o) =>
              o.setName('gewinner').setDescription('Anzahl der Gewinner (1–10, Standard 1).').setMinValue(1).setMaxValue(MAX_WINNERS)
            )
            .addChannelOption((o) =>
              o.setName('kanal').setDescription('Zielkanal (sonst Standardkanal des Moduls).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('beenden')
            .setDescription('Beendet ein Gewinnspiel vorzeitig und zieht die Gewinner (Team).')
            .addIntegerOption((o) => o.setName('id').setDescription('ID des Gewinnspiels.').setRequired(true).setMinValue(1))
        )
        .addSubcommand((sub) =>
          sub
            .setName('reroll')
            .setDescription('Lost neue Gewinner für ein Gewinnspiel (Team).')
            .addIntegerOption((o) => o.setName('id').setDescription('ID des Gewinnspiels.').setRequired(true).setMinValue(1))
        ),
      async execute(client, interaction) {
        try {
          const sub = interaction.options.getSubcommand();
          if (sub === 'start') return await handleStart(client, interaction);
          if (sub === 'beenden') return await handleEnd(client, interaction);
          if (sub === 'reroll') return await handleReroll(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Befehl /gewinnspiel fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.')] });
        }
      },
    },
  ],
  buttons: [
    {
      customId: 'giveaway_join',
      async execute(client, interaction) {
        try {
          await handleJoin(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Teilnahme fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Deine Teilnahme konnte nicht verarbeitet werden.')] });
        }
      },
    },
    {
      customId: 'giveaway_leave',
      async execute(client, interaction) {
        try {
          await handleLeave(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Zurückziehen fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Deine Teilnahme konnte nicht zurückgezogen werden.')] });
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
          client.scheduler.register('giveaways:auto-close', {
            type: 'interval',
            everyMs: CLOSE_INTERVAL_MS,
            handler: (c) => closeExpiredGiveaways(c),
          });
          client.systemLog('info', MODULE, 'Gewinnspiel-Modul initialisiert (Auto-Close alle 60 s).');
        } catch (err) {
          client.systemLog('error', MODULE, `Initialisierung fehlgeschlagen: ${err.message}`);
        }
      },
    },
  ],
};
