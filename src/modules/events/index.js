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
const { toUnix, discordTimestamp, truncate } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');
const { addXp } = require('../../services/xpService');

const MODULE = 'events';
const TICK_MS = 60000;
const ATTEND_XP = 25;

/** In-Memory-Merker für bereits verschickte Erinnerungen (pro Bot-Lauf). */
const remindedEvents = new Set();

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

/** Ermittelt den Berliner UTC-Offset (Minuten) zu einem Zeitpunkt inkl. Sommerzeit. */
function berlinOffsetMinutes(date) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'Europe/Berlin',
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(date)
        .map((p) => [p.type, p.value])
    );
    const hour = Number(parts.hour) % 24;
    const asUTC = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
    return Math.round((asUTC - date.getTime()) / 60000);
  } catch {
    return 60; // Fallback: MEZ (UTC+1)
  }
}

/**
 * Parst "YYYY-MM-DD HH:MM" als Europe/Berlin-Zeit.
 * Robust inkl. Sommerzeit; ungültige Kalendertage werden abgelehnt.
 */
function parseBerlinDateTime(input) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/.exec(String(input || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const result = new Date(guess - berlinOffsetMinutes(new Date(guess)) * 60000);
  if (Number.isNaN(result.getTime())) return null;

  // Gegenprüfung: die angezeigte Berliner Zeit muss der Eingabe entsprechen.
  const check = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Berlin',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(result)
      .map((p) => [p.type, p.value])
  );
  if (
    Number(check.year) !== year ||
    Number(check.month) !== month ||
    Number(check.day) !== day ||
    Number(check.hour) % 24 !== hour ||
    Number(check.minute) !== minute
  ) {
    return null;
  }
  return result;
}

/** Statusbezeichnungen. */
function statusLabel(status) {
  switch (status) {
    case 'geplant':
      return 'geplant';
    case 'abgesagt':
      return 'abgesagt';
    case 'beendet':
      return 'beendet';
    default:
      return status;
  }
}

/** Anmeldezahlen eines Events. */
async function countsFor(db, eventId) {
  const counts = { angemeldet: 0, warteliste: 0, abgemeldet: 0, anwesend: 0 };
  const rows = await db.prepare('SELECT status, COUNT(*) AS c FROM event_signups WHERE event_id = ? GROUP BY status').all(eventId);
  for (const row of rows) counts[row.status] = row.c;
  return counts;
}

/** Bestätigte Teilnehmer-IDs (angemeldet + anwesend). */
async function confirmedIds(db, eventId) {
  const rows = await db
    .prepare("SELECT user_id FROM event_signups WHERE event_id = ? AND status IN ('angemeldet','anwesend')")
    .all(eventId);
  return rows.map((r) => r.user_id);
}

/** Baut das Event-Embed. */
function buildEventEmbed(ev, counts) {
  const confirmed = counts.angemeldet + counts.anwesend;
  const capacity = ev.capacity > 0 ? `${confirmed}/${ev.capacity}` : `${confirmed} (unbegrenzt)`;

  const fields = [];
  if (ev.description) fields.push({ name: '📝 Beschreibung', value: truncate(ev.description, 1024), inline: false });
  if (ev.location) fields.push({ name: '📍 Ort / Link', value: truncate(ev.location, 1024), inline: false });
  fields.push({ name: '🗓️ Beginn', value: `${ts(ev.starts_at, 'F')} (${ts(ev.starts_at, 'R')})`, inline: false });
  fields.push({ name: '👥 Anmeldungen', value: capacity, inline: true });
  fields.push({ name: '⏳ Warteliste', value: String(counts.warteliste), inline: true });
  fields.push({ name: '📌 Status', value: statusLabel(ev.status), inline: true });

  return embed({ title: `📅 ${truncate(ev.title, 200)}`, fields });
}

/** Baut die An-/Abmelde-Buttons. */
function buildEventComponents(ev) {
  const disabled = ev.status !== 'geplant';
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`event_register:${ev.id}`)
        .setLabel('✅ Anmelden')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`event_cancel:${ev.id}`)
        .setLabel('❌ Abmelden')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled)
    ),
  ];
}

/** Aktualisiert die Event-Nachricht. */
async function updateEventMessage(client, ev) {
  if (!ev.message_id) return;
  try {
    const channel = await client.channels.fetch(ev.channel_id).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(ev.message_id).catch(() => null);
    if (!message) return;
    const counts = await countsFor(client.db, ev.id);
    await message.edit({ embeds: [buildEventEmbed(ev, counts)], components: buildEventComponents(ev) });
  } catch (err) {
    client.systemLog('warn', MODULE, `Event #${ev.id} konnte nicht aktualisiert werden: ${err.message}`);
  }
}

/** Befördert den ersten Wartelisten-Nutzer nach. */
async function promoteFromWaitlist(client, ev) {
  const next = await client.db
    .prepare("SELECT user_id FROM event_signups WHERE event_id = ? AND status = 'warteliste' ORDER BY created_at ASC LIMIT 1")
    .get(ev.id);
  if (!next) return null;
  await client.db
    .prepare("UPDATE event_signups SET status = 'angemeldet' WHERE event_id = ? AND user_id = ?")
    .run(ev.id, next.user_id);
  return next.user_id;
}

/** Meldet einen Nutzer an (bzw. auf die Warteliste). */
async function registerUser(client, ev, userId) {
  const existing = await client.db.prepare('SELECT status FROM event_signups WHERE event_id = ? AND user_id = ?').get(ev.id, userId);
  if (existing && (existing.status === 'angemeldet' || existing.status === 'anwesend')) {
    return { status: 'bereits' };
  }

  const counts = await countsFor(client.db, ev.id);
  const confirmed = counts.angemeldet + counts.anwesend;
  const status = ev.capacity > 0 && confirmed >= ev.capacity ? 'warteliste' : 'angemeldet';

  await client.db
    .prepare(
      `INSERT INTO event_signups (event_id, user_id, status, created_at) VALUES (?,?,?,?)
       ON CONFLICT(event_id, user_id) DO UPDATE SET status = excluded.status, created_at = excluded.created_at`
    )
    .run(ev.id, userId, status, nowSec());
  return { status };
}

/** Meldet einen Nutzer ab und befördert ggf. die Warteliste. */
async function cancelUser(client, ev, userId) {
  const existing = await client.db.prepare('SELECT status FROM event_signups WHERE event_id = ? AND user_id = ?').get(ev.id, userId);
  if (!existing || existing.status === 'abgemeldet') return { changed: false };

  await client.db.prepare("UPDATE event_signups SET status = 'abgemeldet' WHERE event_id = ? AND user_id = ?").run(ev.id, userId);

  let promoted = null;
  if (existing.status === 'angemeldet' || existing.status === 'anwesend') {
    promoted = await promoteFromWaitlist(client, ev);
  }
  return { changed: true, promoted };
}

/** Gemeinsame Anmeldebehandlung (Button + Befehl). */
async function registerAndReply(client, interaction, ev) {
  if (ev.status !== 'geplant') return reply(interaction, { embeds: [warn('Für dieses Event ist keine Anmeldung mehr möglich.')] });

  const res = await registerUser(client, ev, interaction.user.id);
  if (res.status === 'bereits') return reply(interaction, { embeds: [info('Du bist bereits für dieses Event angemeldet.')] });

  await increment(client.db, ev.guild_id, 'event_signup');
  await updateEventMessage(client, ev);

  if (res.status === 'warteliste') {
    return reply(interaction, { embeds: [warn('Das Event ist ausgebucht – du stehst jetzt auf der Warteliste und rückst bei Absagen nach.', '⏳ Warteliste')] });
  }
  return reply(interaction, { embeds: [success(`Deine Anmeldung für **${truncate(ev.title, 200)}** ist eingetragen.`)] });
}

/** Gemeinsame Abmeldebehandlung (Button + Befehl). */
async function cancelAndReply(client, interaction, ev) {
  if (ev.status !== 'geplant') return reply(interaction, { embeds: [warn('Für dieses Event ist keine Abmeldung mehr möglich.')] });

  const res = await cancelUser(client, ev, interaction.user.id);
  if (!res.changed) return reply(interaction, { embeds: [info('Du bist für dieses Event nicht angemeldet.')] });

  await updateEventMessage(client, ev);
  const extra = res.promoted ? ` <@${res.promoted}> rückt von der Warteliste nach.` : '';
  return reply(interaction, { embeds: [success(`Deine Anmeldung wurde storniert.${extra}`)] });
}

/** Unterbefehl: /event erstellen (Team) */
async function handleCreate(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann Events erstellen.')] });
  }

  const title = interaction.options.getString('titel').trim();
  const start = parseBerlinDateTime(interaction.options.getString('zeit'));
  const description = interaction.options.getString('beschreibung');
  const location = interaction.options.getString('ort');
  const capacity = interaction.options.getInteger('kapazitaet') ?? 0;
  const chosen = interaction.options.getChannel('kanal');

  if (!start) {
    return reply(interaction, {
      embeds: [error('Ungültiges Datum/Zeitformat. Bitte nutze `YYYY-MM-DD HH:MM` (Europe/Berlin), z. B. `2026-05-14 19:30`.')],
    });
  }
  const startsAt = toUnix(start);
  if (startsAt <= nowSec()) {
    return reply(interaction, { embeds: [error('Der Event-Zeitpunkt muss in der Zukunft liegen.')] });
  }

  const channelId = chosen?.id || client.config.get(guildId, MODULE, 'announceChannel', null);
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, { embeds: [error('Kein gültiger Textkanal gefunden. Gib einen Kanal an oder lege einen Ankündigungskanal fest.')] });
  }

  const createdAt = nowSec();
  const info = await client.db
    .prepare(
      'INSERT INTO events (guild_id, channel_id, title, description, location, starts_at, capacity, message_id, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id'
    )
    .run(guildId, channel.id, title, description || null, location || null, startsAt, capacity, null, 'geplant', createdAt);

  const ev = {
    id: Number(info.lastInsertRowid),
    guild_id: guildId,
    channel_id: channel.id,
    title,
    description: description || null,
    location: location || null,
    starts_at: startsAt,
    capacity,
    message_id: null,
    status: 'geplant',
    created_at: createdAt,
  };

  let message;
  try {
    message = await channel.send({ embeds: [buildEventEmbed(ev, await countsFor(client.db, ev.id))], components: buildEventComponents(ev) });
  } catch (err) {
    await client.db.prepare('DELETE FROM events WHERE id = ?').run(ev.id);
    return reply(interaction, { embeds: [error('Das Event konnte nicht gesendet werden. Fehlen dem Bot Rechte im Kanal?')] });
  }

  await client.db.prepare('UPDATE events SET message_id = ? WHERE id = ?').run(message.id, ev.id);
  await increment(client.db, guildId, 'event_created');

  return reply(interaction, {
    embeds: [success(`Event **#${ev.id}** wurde in <#${channel.id}> angelegt – Beginn ${ts(startsAt, 'F')} (${ts(startsAt, 'R')}).`)],
  });
}

/** Unterbefehl: /event liste */
async function handleList(client, interaction) {
  const guildId = interaction.guildId;
  const rows = await client.db
    .prepare("SELECT * FROM events WHERE guild_id = ? AND status = 'geplant' AND starts_at >= ? ORDER BY starts_at ASC LIMIT 15")
    .all(guildId, nowSec());

  if (!rows.length) return reply(interaction, { embeds: [info('Derzeit sind keine kommenden Events geplant.')] });

  const fields = await Promise.all(rows.map(async (ev) => {
    const counts = await countsFor(client.db, ev.id);
    const confirmed = counts.angemeldet + counts.anwesend;
    const cap = ev.capacity > 0 ? `${confirmed}/${ev.capacity}` : `${confirmed}`;
    let value = `${ts(ev.starts_at, 'F')} (${ts(ev.starts_at, 'R')})\n👥 ${cap} • ⏳ Warteliste: ${counts.warteliste}`;
    if (ev.location) value += `\n📍 ${truncate(ev.location, 80)}`;
    return { name: `#${ev.id} • ${truncate(ev.title, 80)}`, value };
  }));

  return reply(interaction, { embeds: [embed({ title: '📅 Kommende Events', fields })] });
}

/** Unterbefehl: /event anmelden */
async function handleSignupCommand(client, interaction) {
  const id = interaction.options.getInteger('id');
  const ev = await client.db.prepare('SELECT * FROM events WHERE id = ? AND guild_id = ?').get(id, interaction.guildId);
  if (!ev) return reply(interaction, { embeds: [error(`Kein Event mit ID **${id}** gefunden.`)] });
  return registerAndReply(client, interaction, ev);
}

/** Unterbefehl: /event abmelden */
async function handleCancelCommand(client, interaction) {
  const id = interaction.options.getInteger('id');
  const ev = await client.db.prepare('SELECT * FROM events WHERE id = ? AND guild_id = ?').get(id, interaction.guildId);
  if (!ev) return reply(interaction, { embeds: [error(`Kein Event mit ID **${id}** gefunden.`)] });
  return cancelAndReply(client, interaction, ev);
}

/** Unterbefehl: /event anwesend (Team) */
async function handleAttendance(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann Anwesenheit erfassen.')] });
  }
  const id = interaction.options.getInteger('id');
  const user = interaction.options.getUser('mitglied');
  const ev = await client.db.prepare('SELECT * FROM events WHERE id = ? AND guild_id = ?').get(id, guildId);
  if (!ev) return reply(interaction, { embeds: [error(`Kein Event mit ID **${id}** gefunden.`)] });

  await client.db
    .prepare(
      `INSERT INTO event_signups (event_id, user_id, status, created_at) VALUES (?,?,?,?)
       ON CONFLICT(event_id, user_id) DO UPDATE SET status = 'anwesend'`
    )
    .run(ev.id, user.id, 'anwesend', nowSec());

  let xpText = '';
  try {
    const result = await addXp(client, guildId, user.id, ATTEND_XP, 'event_attendance');
    xpText = result.leveledUp ? ` (+${ATTEND_XP} XP, neues Level ${result.newLevel}!)` : ` (+${ATTEND_XP} XP)`;
  } catch (err) {
    client.systemLog('warn', MODULE, `XP-Belohnung fehlgeschlagen: ${err.message}`);
  }

  await updateEventMessage(client, ev);
  return reply(interaction, {
    embeds: [success(`<@${user.id}> wurde für **${truncate(ev.title, 200)}** als anwesend erfasst${xpText}.`, '✅ Anwesenheit erfasst')],
  });
}

/** Unterbefehl: /event nachbereitung (Team) */
async function handleFollowUp(client, interaction) {
  const guildId = interaction.guildId;
  if (!isTeam(client, interaction.member, guildId)) {
    return reply(interaction, { embeds: [denyEmbed(client, 'Nur das Team kann eine Nachbereitung veröffentlichen.')] });
  }
  const id = interaction.options.getInteger('id');
  const text = interaction.options.getString('text').trim();
  const ev = await client.db.prepare('SELECT * FROM events WHERE id = ? AND guild_id = ?').get(id, guildId);
  if (!ev) return reply(interaction, { embeds: [error(`Kein Event mit ID **${id}** gefunden.`)] });

  const channel = await client.channels.fetch(ev.channel_id).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, { embeds: [error('Der Event-Kanal ist nicht mehr verfügbar.')] });
  }

  await channel
    .send({ embeds: [info(truncate(text, 3900), `📎 Nachbereitung: ${truncate(ev.title, 200)}`)] })
    .catch(() => {});

  return reply(interaction, { embeds: [success(`Nachbereitung zu **${truncate(ev.title, 200)}** wurde im Event-Kanal veröffentlicht.`)] });
}

/** Button-Handler: Anmelden (customId 'event_register:<id>'). */
async function handleRegister(client, interaction) {
  const id = Number(interaction.customId.split(':')[1]);
  const ev = await client.db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!ev || (interaction.guildId && ev.guild_id !== interaction.guildId)) {
    return reply(interaction, { embeds: [error('Dieses Event existiert nicht mehr.')] });
  }
  return registerAndReply(client, interaction, ev);
}

/** Button-Handler: Abmelden (customId 'event_cancel:<id>'). */
async function handleCancel(client, interaction) {
  const id = Number(interaction.customId.split(':')[1]);
  const ev = await client.db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!ev || (interaction.guildId && ev.guild_id !== interaction.guildId)) {
    return reply(interaction, { embeds: [error('Dieses Event existiert nicht mehr.')] });
  }
  return cancelAndReply(client, interaction, ev);
}

/** Scheduler-Job: fällige Erinnerungen verschicken (einmalig je Event und Bot-Lauf). */
async function runReminders(client) {
  const now = nowSec();
  const rows = await client.db.prepare("SELECT * FROM events WHERE status = 'geplant' AND starts_at > ?").all(now - 60);
  for (const ev of rows) {
    if (remindedEvents.has(ev.id)) continue;
    const minutes = Number(client.config.get(ev.guild_id, MODULE, 'reminderMinutes', 30)) || 0;
    if (minutes <= 0) continue;
    const remindAt = ev.starts_at - minutes * 60;
    if (now < remindAt || now >= ev.starts_at) continue;

    remindedEvents.add(ev.id);
    try {
      const channel = await client.channels.fetch(ev.channel_id).catch(() => null);
      if (!channel || !channel.isTextBased()) continue;
      const ids = await confirmedIds(client.db, ev.id);
      const mentions = ids.length ? ids.map((user) => `<@${user}>`).join(', ') : '';
      const text =
        `**${truncate(ev.title, 200)}** beginnt ${ts(ev.starts_at, 'R')} (${ts(ev.starts_at, 'F')}).` +
        (ev.location ? `\n📍 ${truncate(ev.location, 200)}` : '') +
        (mentions ? `\n\nAngemeldet: ${mentions}` : '');
      await channel.send({ embeds: [info(text, '🔔 Erinnerung')] }).catch(() => {});
    } catch (err) {
      client.systemLog('warn', MODULE, `Erinnerung zu Event #${ev.id} fehlgeschlagen: ${err.message}`);
    }
  }
}

/** Scheduler-Job: abgelaufene Events abschließen. */
async function runFinish(client) {
  const rows = await client.db.prepare("SELECT * FROM events WHERE status = 'geplant' AND starts_at <= ?").all(nowSec());
  for (const ev of rows) {
    try {
      await client.db.prepare("UPDATE events SET status = 'beendet' WHERE id = ?").run(ev.id);
      const ended = { ...ev, status: 'beendet' };
      await updateEventMessage(client, ended);

      const channel = await client.channels.fetch(ev.channel_id).catch(() => null);
      if (channel && channel.isTextBased()) {
        await channel
          .send({
            embeds: [
              info(
                `Der Startzeitpunkt von **${truncate(ev.title, 200)}** ist erreicht. Das Event hat begonnen. Vielen Dank an alle Teilnehmenden!`,
                '📢 Event hat begonnen'
              ),
            ],
          })
          .catch(() => {});
      }
    } catch (err) {
      client.systemLog('error', MODULE, `Abschluss von Event #${ev.id} fehlgeschlagen: ${err.message}`);
    }
  }
}

module.exports = {
  name: MODULE,
  commands: [
    {
      data: new SlashCommandBuilder()
        .setName('event')
        .setDescription('Erstellt und verwaltet Events und Webinare.')
        .addSubcommand((sub) =>
          sub
            .setName('erstellen')
            .setDescription('Erstellt ein neues Event (Team).')
            .addStringOption((o) => o.setName('titel').setDescription('Titel des Events.').setRequired(true).setMaxLength(200))
            .addStringOption((o) =>
              o.setName('zeit').setDescription('Beginn im Format YYYY-MM-DD HH:MM (Europe/Berlin).').setRequired(true)
            )
            .addStringOption((o) => o.setName('beschreibung').setDescription('Kurze Beschreibung.').setMaxLength(1024))
            .addStringOption((o) => o.setName('ort').setDescription('Ort oder Link zum Event.').setMaxLength(500))
            .addIntegerOption((o) =>
              o.setName('kapazitaet').setDescription('Maximale Teilnehmerzahl (0 = unbegrenzt).').setMinValue(0).setMaxValue(10000)
            )
            .addChannelOption((o) =>
              o.setName('kanal').setDescription('Ankündigungskanal (sonst Standardkanal des Moduls).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            )
        )
        .addSubcommand((sub) => sub.setName('liste').setDescription('Zeigt kommende Events.'))
        .addSubcommand((sub) =>
          sub
            .setName('anmelden')
            .setDescription('Meldet dich für ein Event an.')
            .addIntegerOption((o) => o.setName('id').setDescription('ID des Events.').setRequired(true).setMinValue(1))
        )
        .addSubcommand((sub) =>
          sub
            .setName('abmelden')
            .setDescription('Meldet dich von einem Event ab.')
            .addIntegerOption((o) => o.setName('id').setDescription('ID des Events.').setRequired(true).setMinValue(1))
        )
        .addSubcommand((sub) =>
          sub
            .setName('anwesend')
            .setDescription('Erfasst die Anwesenheit eines Mitglieds (Team).')
            .addIntegerOption((o) => o.setName('id').setDescription('ID des Events.').setRequired(true).setMinValue(1))
            .addUserOption((o) => o.setName('mitglied').setDescription('Anwesendes Mitglied.').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('nachbereitung')
            .setDescription('Veröffentlicht eine Nachbereitung zum Event (Team).')
            .addIntegerOption((o) => o.setName('id').setDescription('ID des Events.').setRequired(true).setMinValue(1))
            .addStringOption((o) => o.setName('text').setDescription('Follow-up-Informationen.').setRequired(true).setMaxLength(4000))
        ),
      async execute(client, interaction) {
        try {
          const sub = interaction.options.getSubcommand();
          if (sub === 'erstellen') return await handleCreate(client, interaction);
          if (sub === 'liste') return await handleList(client, interaction);
          if (sub === 'anmelden') return await handleSignupCommand(client, interaction);
          if (sub === 'abmelden') return await handleCancelCommand(client, interaction);
          if (sub === 'anwesend') return await handleAttendance(client, interaction);
          if (sub === 'nachbereitung') return await handleFollowUp(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Befehl /event fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.')] });
        }
      },
    },
  ],
  buttons: [
    {
      customId: 'event_register',
      async execute(client, interaction) {
        try {
          await handleRegister(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Event-Anmeldung fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Deine Anmeldung konnte nicht verarbeitet werden.')] });
        }
      },
    },
    {
      customId: 'event_cancel',
      async execute(client, interaction) {
        try {
          await handleCancel(client, interaction);
        } catch (err) {
          client.systemLog('error', MODULE, `Event-Abmeldung fehlgeschlagen: ${err.stack || err.message}`);
          await reply(interaction, { embeds: [error('Deine Abmeldung konnte nicht verarbeitet werden.')] });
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
          client.scheduler.register('events:reminders', {
            type: 'interval',
            everyMs: TICK_MS,
            handler: (c) => runReminders(c),
          });
          client.scheduler.register('events:finish', {
            type: 'interval',
            everyMs: TICK_MS,
            handler: (c) => runFinish(c),
          });
          client.systemLog('info', MODULE, 'Event-Modul initialisiert (Erinnerungen & Abschluss alle 60 s).');
        } catch (err) {
          client.systemLog('error', MODULE, `Initialisierung fehlgeschlagen: ${err.message}`);
        }
      },
    },
  ],
};
