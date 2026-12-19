'use strict';

/**
 * Modul: challenges (Section 6 – Challenges & Community Games)
 * Admin-/Host-verwaltete Challenges mit Buttons, Modals und automatischer Auswertung.
 */

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
  ChannelType,
  Events,
} = require('discord.js');
const { embed, theme } = require('../../utils/embeds');
const { pick, clamp, truncate, discordTimestamp, formatNumber } = require('../../utils/helpers');
const { isTeamMember } = require('../../core/permissions');
const xpService = require('../../services/xpService');
const analytics = require('../../services/analyticsService');
const { estimation, truefalse, terms } = require('../../config/quizDatabase');

const MODULE = 'challenges';
const TYPES = ['schaetzung', 'wahrfalsch', 'begriff', 'rechnung', 'spar', 'community'];

/** Parst das JSON-Datenfeld einer Challenge robust. */
function parseData(row) {
  try {
    return JSON.parse(row.data || '{}');
  } catch {
    return {};
  }
}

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
function buildData(type, description, auto) {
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
function buildChallengeEmbed(row, data) {
  let description = row.description || '';
  if (!description) {
    if (data.kind === 'estimation') description = `Schätze: **${data.prompt}**\nEinheit: **${data.unit}**`;
    else if (data.kind === 'truefalse') description = `Wahr oder falsch?\n\n**${data.statement}**`;
    else if (data.kind === 'math') description = `Löse: **${data.prompt}**`;
    else if (data.kind === 'term') description = `Welcher Begriff wird gesucht?\n\n_Definition:_ ${data.definition}`;
    else description = data.prompt || 'Nimm an der Challenge teil!';
  }
  return embed({
    title: `🎯 ${row.title}`,
    description,
    color: theme.primary,
    fields: [
      { name: 'Typ', value: `\`${row.type}\``, inline: true },
      { name: 'Endet', value: discordTimestamp(row.ends_at), inline: true },
    ],
    footer: 'Nimm teil und sammle XP – Auflösung am Ende der Challenge.',
  });
}

/** Baut die interaktiven Komponenten je Typ. */
function buildComponents(row, data) {
  if (data.kind === 'truefalse') {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`challenge_tf:${row.id}:1`).setLabel('Wahr').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`challenge_tf:${row.id}:0`).setLabel('Falsch').setStyle(ButtonStyle.Danger)
      ),
    ];
  }
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`challenge_entry:${row.id}`).setLabel('Teilnehmen').setStyle(ButtonStyle.Primary)
    ),
  ];
}

/** Erstellt und veröffentlicht eine Challenge. */
async function createChallenge(client, guild, channel, { type, title, description, durationHours = 24, auto = false }) {
  const data = buildData(type, description, auto);
  const now = Date.now();
  const endsAt = now + clamp(Number(durationHours) || 24, 1, 720) * 3600000;
  const finalTitle = truncate(title || defaultTitle(type), 100);

  const inserted = await client.db
    .prepare(
      `INSERT INTO challenges (guild_id, channel_id, type, title, description, data, starts_at, ends_at, status, created_at)
       VALUES (?,?,?,?,?,?,?,?, 'laufend', ?) RETURNING id`
    )
    .run(guild.id, channel.id, type, finalTitle, description || null, JSON.stringify(data), now, endsAt, now);
  const id = Number(inserted.lastInsertRowid);

  const row = await client.db.prepare('SELECT * FROM challenges WHERE id = ?').get(id);
  await channel.send({ embeds: [buildChallengeEmbed(row, data)], components: buildComponents(row, data) });
  return row;
}

/** Speichert einen Challenge-Eintrag (pro Nutzer nur der letzte). */
async function storeEntry(client, challengeId, userId, value, correct) {
  await client.db.prepare('DELETE FROM challenge_entries WHERE challenge_id = ? AND user_id = ?').run(challengeId, userId);
  await client.db
    .prepare('INSERT INTO challenge_entries (challenge_id, user_id, value, correct, created_at) VALUES (?,?,?,?,?)')
    .run(challengeId, userId, value, correct, Date.now());
}

/** Ermittelt die Gewinner einer Challenge. */
function determineWinners(data, entries) {
  if (!entries.length) return [];
  if (data.kind === 'estimation' || data.kind === 'math') {
    let best = Infinity;
    let winners = [];
    for (const e of entries) {
      if (e.value === null || e.value === undefined) continue;
      const diff = Math.abs(e.value - data.answer);
      if (diff < best) {
        best = diff;
        winners = [e.user_id];
      } else if (diff === best) {
        winners.push(e.user_id);
      }
    }
    return [...new Set(winners)];
  }
  if (data.kind === 'spar') {
    let best = -Infinity;
    let winners = [];
    for (const e of entries) {
      if (e.value === null || e.value === undefined) continue;
      if (e.value > best) {
        best = e.value;
        winners = [e.user_id];
      } else if (e.value === best) {
        winners.push(e.user_id);
      }
    }
    return [...new Set(winners)];
  }
  if (data.kind === 'truefalse' || data.kind === 'term') {
    return [...new Set(entries.filter((e) => e.correct === 1).map((e) => e.user_id))];
  }
  return [];
}

/** Schließt eine Challenge ab, kürt Gewinner, verteilt XP und kündigt an. */
async function finalizeChallenge(client, row) {
  if (!row || row.status === 'beendet') return;
  const guildId = row.guild_id;
  await client.db.prepare("UPDATE challenges SET status = 'beendet' WHERE id = ?").run(row.id);

  const data = parseData(row);
  const entries = await client.db.prepare('SELECT * FROM challenge_entries WHERE challenge_id = ?').all(row.id);
  const winners = determineWinners(data, entries);

  // XP an Teilnehmer und Gewinner
  for (const e of entries) {
    await xpService.addXp(client, guildId, e.user_id, 5, 'challenge');
  }
  for (const winnerId of winners) {
    await xpService.addXp(client, guildId, winnerId, 25, 'challenge_winner');
  }
  try {
    await analytics.increment(client.db, guildId, 'challenge_played');
  } catch {
    /* optional */
  }

  const fields = [
    { name: 'Teilnehmer', value: `${entries.length}`, inline: true },
    { name: 'Gewinner', value: winners.length ? winners.map((id) => `<@${id}>`).join(', ') : 'keine gültigen Einsendungen', inline: false },
  ];
  if (data.kind === 'estimation' || data.kind === 'math') {
    fields.push({ name: 'Auflösung', value: `Richtwert: **${formatNumber(data.answer, 2)}** ${data.unit || ''}`.trim(), inline: false });
  } else if (data.kind === 'truefalse') {
    fields.push({ name: 'Auflösung', value: `Die Aussage war **${data.correct ? 'wahr' : 'falsch'}**.`, inline: false });
  } else if (data.kind === 'term') {
    fields.push({ name: 'Auflösung', value: `Gesuchter Begriff: **${data.term}**`, inline: false });
  }

  const announceEmbed = embed({
    title: `🏁 Challenge beendet: ${row.title}`,
    color: theme.accent,
    fields,
  });

  const announceId = client.config.get(guildId, MODULE, 'announceChannel', null) || row.channel_id;
  let channel = null;
  if (announceId) channel = await client.channels.fetch(announceId).catch(() => null);
  if (!channel) channel = await client.channels.fetch(row.channel_id).catch(() => null);
  if (channel && typeof channel.send === 'function') {
    await channel.send({ embeds: [announceEmbed] }).catch(() => {});
  }
}

/** Prüft und schließt abgelaufene Challenges. */
async function checkExpiredChallenges(client) {
  const rows = await client.db.prepare("SELECT * FROM challenges WHERE status = 'laufend' AND ends_at <= ?").all(Date.now());
  for (const row of rows) {
    try {
      await finalizeChallenge(client, row);
    } catch (err) {
      client.systemLog('error', MODULE, `Challenge-Abschluss fehlgeschlagen: ${err.message}`);
    }
  }
}

/** Erstellt bei Bedarf eine wöchentliche Community-/Spar-Challenge. */
async function autoWeeklyChallenge(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!client.config.isEnabled(guild.id, MODULE)) continue;
      if (client.config.get(guild.id, MODULE, 'autoWeekly', false) !== true) continue;

      const channelId =
        client.config.get(guild.id, MODULE, 'channel', null) || client.config.get(guild.id, MODULE, 'announceChannel', null);
      if (!channelId) continue;

      const last = await client.db
        .prepare("SELECT created_at FROM challenges WHERE guild_id = ? AND data LIKE ? ORDER BY created_at DESC LIMIT 1")
        .get(guild.id, '%"auto":true%');
      if (last && Date.now() - last.created_at < 6 * 86400000) continue;

      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel || typeof channel.send !== 'function') continue;

      const type = Math.random() < 0.5 ? 'community' : 'spar';
      await createChallenge(client, guild, channel, { type, title: null, description: null, durationHours: 24 * 7, auto: true });
    } catch (err) {
      client.systemLog('error', MODULE, `Auto-Challenge fehlgeschlagen: ${err.message}`);
    }
  }
}

/** Prüft Team-/Host-Berechtigung. */
function isHost(client, interaction) {
  const teamRoles = client.config.get(interaction.guildId, 'crm', 'teamRoles', []);
  return isTeamMember(interaction.member, teamRoles);
}

const command = {
  data: new SlashCommandBuilder()
    .setName('challenge')
    .setDescription('Challenges verwalten (Team) und anzeigen.')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Erstellt eine neue Challenge.')
        .addStringOption((opt) =>
          opt
            .setName('type')
            .setDescription('Typ der Challenge.')
            .setRequired(true)
            .addChoices(...TYPES.map((t) => ({ name: t, value: t })))
        )
        .addStringOption((opt) => opt.setName('titel').setDescription('Titel der Challenge.').setRequired(true))
        .addStringOption((opt) => opt.setName('beschreibung').setDescription('Optionale Beschreibung.'))
        .addIntegerOption((opt) => opt.setName('dauer_stunden').setDescription('Dauer in Stunden (Standard 24).').setMinValue(1).setMaxValue(720))
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Zielkanal (Standard: konfigurierter Kanal).').addChannelTypes(ChannelType.GuildText)
        )
    )
    .addSubcommand((sub) => sub.setName('liste').setDescription('Listet aktive und geplante Challenges.'))
    .addSubcommand((sub) =>
      sub
        .setName('beenden')
        .setDescription('Beendet eine Challenge vorzeitig und kürt Gewinner.')
        .addIntegerOption((opt) => opt.setName('id').setDescription('ID der Challenge.').setRequired(true))
    ),
  async execute(client, interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    try {
      if (sub === 'create') {
        if (!isHost(client, interaction)) {
          return interaction.reply({
            embeds: [embed({ title: '⛔ Kein Zugriff', description: 'Nur das Team kann Challenges erstellen.', color: theme.danger, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        const type = interaction.options.getString('type', true);
        const title = interaction.options.getString('titel', true);
        const description = interaction.options.getString('beschreibung');
        const durationHours = interaction.options.getInteger('dauer_stunden') ?? 24;
        const channelOpt = interaction.options.getChannel('channel');
        const channelId = channelOpt?.id || client.config.get(guildId, MODULE, 'channel', null);

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        if (!channelId) {
          return interaction.editReply({
            embeds: [embed({ title: '⚠️ Hinweis', description: 'Kein Kanal konfiguriert. Bitte `channel` angeben oder den Modul-Kanal setzen.', color: theme.warning, footer: null })],
          });
        }
        const channel = await client.channels.fetch(channelId).catch(() => null);
        if (!channel || typeof channel.send !== 'function') {
          return interaction.editReply({
            embeds: [embed({ title: '⚠️ Fehler', description: 'Der Zielkanal ist nicht verfügbar.', color: theme.danger, footer: null })],
          });
        }

        const row = await createChallenge(client, interaction.guild, channel, { type, title, description, durationHours, auto: false });
        return interaction.editReply({
          embeds: [
            embed({
              title: '✅ Challenge erstellt',
              description: `**${row.title}** (\`${row.type}\`) wurde in <#${channel.id}> veröffentlicht.`,
              color: theme.success,
              fields: [
                { name: 'ID', value: `${row.id}`, inline: true },
                { name: 'Endet', value: discordTimestamp(row.ends_at), inline: true },
              ],
            }),
          ],
        });
      }

      if (sub === 'liste') {
        const rows = await client.db
          .prepare("SELECT * FROM challenges WHERE guild_id = ? AND status IN ('laufend','geplant') ORDER BY ends_at ASC LIMIT 20")
          .all(guildId);
        const lines = rows.length
          ? rows.map((r) => `\`#${r.id}\` **${r.title}** (\`${r.type}\`) – endet ${discordTimestamp(r.ends_at, 'R')}`)
          : ['Keine aktiven Challenges.'];
        return interaction.reply({
          embeds: [embed({ title: '🎯 Challenges', description: lines.join('\n'), color: theme.primary })],
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'beenden') {
        if (!isHost(client, interaction)) {
          return interaction.reply({
            embeds: [embed({ title: '⛔ Kein Zugriff', description: 'Nur das Team kann Challenges beenden.', color: theme.danger, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        const id = interaction.options.getInteger('id', true);
        const row = await client.db.prepare('SELECT * FROM challenges WHERE id = ?').get(id);
        if (!row || row.guild_id !== guildId) {
          return interaction.reply({
            embeds: [embed({ title: '⚠️ Hinweis', description: 'Challenge nicht gefunden.', color: theme.warning, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        if (row.status === 'beendet') {
          return interaction.reply({
            embeds: [embed({ title: '⚠️ Hinweis', description: 'Diese Challenge ist bereits beendet.', color: theme.warning, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await finalizeChallenge(client, row);
        return interaction.editReply({
          embeds: [embed({ title: '🏁 Challenge beendet', description: `**${row.title}** wurde abgeschlossen und ausgewertet.`, color: theme.success })],
        });
      }
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler im /challenge-Befehl: ${err.message}`);
      const payload = { embeds: [embed({ title: '⚠️ Fehler', description: 'Es ist ein Fehler aufgetreten.', color: theme.danger, footer: null })], flags: MessageFlags.Ephemeral };
      if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
      return interaction.reply(payload).catch(() => {});
    }
  },
};

/** Button: Teilnahme öffnet ein Eingabe-Modal. */
const entryButton = {
  customId: 'challenge_entry',
  async execute(client, interaction) {
    const id = Number(interaction.customId.split(':')[1]);
    try {
      const row = await client.db.prepare('SELECT * FROM challenges WHERE id = ?').get(id);
      if (!row || row.status !== 'laufend' || row.ends_at <= Date.now()) {
        return interaction.reply({
          embeds: [embed({ title: '⚠️ Hinweis', description: 'Diese Challenge ist nicht mehr aktiv.', color: theme.warning, footer: null })],
          flags: MessageFlags.Ephemeral,
        });
      }
      const data = parseData(row);
      const modal = new ModalBuilder().setCustomId(`challenge_entry:${id}`).setTitle('Challenge-Teilnahme');

      if (data.kind === 'estimation') {
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('wert').setLabel(`Deine Schätzung (${data.unit})`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(30)
          )
        );
      } else if (data.kind === 'math') {
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('wert').setLabel('Dein Ergebnis').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(30)
          )
        );
      } else if (data.kind === 'term') {
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('wert').setLabel('Welcher Begriff ist gesucht?').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60)
          )
        );
      } else {
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('beitrag').setLabel('Dein Beitrag').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(300)
          )
        );
      }
      return interaction.showModal(modal);
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler beim Öffnen des Challenge-Modals: ${err.message}`);
    }
  },
};

/** Modal: Teilnahme-Eintrag speichern. */
const entryModal = {
  customId: 'challenge_entry',
  async execute(client, interaction) {
    const id = Number(interaction.customId.split(':')[1]);
    try {
      const row = await client.db.prepare('SELECT * FROM challenges WHERE id = ?').get(id);
      if (!row || row.status !== 'laufend' || row.ends_at <= Date.now()) {
        return interaction.reply({
          embeds: [embed({ title: '⚠️ Hinweis', description: 'Diese Challenge ist nicht mehr aktiv.', color: theme.warning, footer: null })],
          flags: MessageFlags.Ephemeral,
        });
      }
      const data = parseData(row);
      let value = null;
      let correct = null;
      let note = 'Dein Beitrag wurde gespeichert. Viel Erfolg!';

      if (data.kind === 'estimation' || data.kind === 'math') {
        const raw = String(interaction.fields.getTextInputValue('wert') || '').replace(',', '.').trim();
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          return interaction.reply({
            embeds: [embed({ title: '⚠️ Ungültige Eingabe', description: 'Bitte gib eine Zahl ein (z. B. `12,5`).', color: theme.warning, footer: null })],
            flags: MessageFlags.Ephemeral,
          });
        }
        value = num;
        correct = Math.abs(num - data.answer) <= Math.abs(data.answer) * (data.tolerancePct / 100) ? 1 : 0;
        note = 'Deine Schätzung wurde gespeichert – die Auflösung folgt am Ende.';
      } else if (data.kind === 'term') {
        const answer = String(interaction.fields.getTextInputValue('wert') || '').trim().toLowerCase();
        correct = answer === String(data.term).toLowerCase() ? 1 : 0;
        note = 'Deine Antwort wurde gespeichert.';
      } else {
        const text = String(interaction.fields.getTextInputValue('beitrag') || '').trim();
        const num = Number(text.replace(',', '.'));
        value = Number.isFinite(num) ? num : null;
        note = 'Dein Beitrag wurde gespeichert. Danke fürs Mitmachen!';
      }

      await storeEntry(client, id, interaction.user.id, value, correct);
      return interaction.reply({
        embeds: [embed({ title: '✅ Teilnahme registriert', description: note, color: theme.success, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler bei Challenge-Teilnahme: ${err.message}`);
      interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Teilnahme konnte nicht gespeichert werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }
  },
};

/** Button: Wahr-oder-Falsch-Antwort. */
const trueFalseButton = {
  customId: 'challenge_tf',
  async execute(client, interaction) {
    const parts = interaction.customId.split(':');
    const id = Number(parts[1]);
    const value = Number(parts[2]);
    try {
      const row = await client.db.prepare('SELECT * FROM challenges WHERE id = ?').get(id);
      if (!row || row.status !== 'laufend' || row.ends_at <= Date.now()) {
        return interaction.reply({
          embeds: [embed({ title: '⚠️ Hinweis', description: 'Diese Challenge ist nicht mehr aktiv.', color: theme.warning, footer: null })],
          flags: MessageFlags.Ephemeral,
        });
      }
      const data = parseData(row);
      const correct = value === (data.correct ? 1 : 0) ? 1 : 0;
      await storeEntry(client, id, interaction.user.id, value, correct);
      return interaction.reply({
        embeds: [embed({ title: '✅ Antwort gespeichert', description: 'Danke für deine Teilnahme – die Auflösung folgt am Ende.', color: theme.success, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler bei Wahr/Falsch-Antwort: ${err.message}`);
      interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Antwort konnte nicht gespeichert werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }
  },
};

const readyEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    try {
      client.scheduler.unregister('challenges_check');
      client.scheduler.register('challenges_check', {
        type: 'interval',
        everyMs: 60000,
        handler: (c) => checkExpiredChallenges(c),
      });
      client.scheduler.unregister('challenges_auto');
      client.scheduler.register('challenges_auto', {
        type: 'daily',
        times: ['09:00'],
        handler: (c) => autoWeeklyChallenge(c),
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Scheduler-Registrierung fehlgeschlagen: ${err.message}`);
    }
  },
};

module.exports = {
  name: 'challenges',
  commands: [command],
  buttons: [entryButton, trueFalseButton],
  selects: [],
  modals: [entryModal],
  events: [readyEvent],
};
