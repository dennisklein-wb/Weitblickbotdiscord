// events.js — Gruppe "event": Events & Webinare (Erstellen, Liste, Anmeldung,
// Warteliste, Anwesenheit, Nachbereitung).

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, warn, info } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { get as getConfig, isEnabled } from '../../../services/wbConfig.js';
import {
  createEvent, listEvents, getEvent, updateEvent,
  registerEventSignup, cancelEventSignup, markEventAttendance, listUpcomingEvents,
} from '../../../services/weitblickService.js';
import { addXp } from '../../../services/leveling/xpSystem.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { toUnix, discordTimestamp, truncate } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'event';
const MODULE = 'event';
const ATTEND_XP = 25;

function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

/** Discord-Zeitstempel aus Millisekunden. */
function ts(ms, style = 'F') {
  return discordTimestamp(ms, style);
}

/** Team-Prüfung anhand der CRM-Teamrollen. */
async function isTeam(interaction) {
  const teamRoles = await getConfig(interaction.guildId, 'crm', 'teamRoles', []);
  return isTeamMember(interaction.member, teamRoles);
}

/** Nächste fortlaufende Event-ID (als String). */
async function nextEventId(guildId) {
  const list = await listEvents(guildId);
  let max = 0;
  for (const e of list) {
    const n = Number(e.id);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return String(max + 1);
}

/** Anmeldezahlen eines Events. */
function countsOf(ev) {
  return {
    confirmed: Array.isArray(ev.participants) ? ev.participants.length : 0,
    waitlist: Array.isArray(ev.waitlist) ? ev.waitlist.length : 0,
  };
}

function statusLabel(status) {
  if (status === 'geplant') return 'geplant';
  if (status === 'abgesagt') return 'abgesagt';
  if (status === 'beendet') return 'beendet';
  return status || 'geplant';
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

/** Parst "YYYY-MM-DD HH:MM" als Europe/Berlin-Zeit inkl. Sommerzeit. */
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

/** Baut das Event-Embed. */
export function buildEventEmbed(ev, counts) {
  const capacity = ev.capacity > 0 ? `${counts.confirmed}/${ev.capacity}` : `${counts.confirmed} (unbegrenzt)`;
  const fields = [];
  if (ev.description) fields.push({ name: '📝 Beschreibung', value: truncate(ev.description, 1024) });
  if (ev.location) fields.push({ name: '📍 Ort / Link', value: truncate(ev.location, 1024) });
  fields.push({ name: '🗓️ Beginn', value: `${ts(ev.startsAt, 'F')} (${ts(ev.startsAt, 'R')})` });
  fields.push({ name: '👥 Anmeldungen', value: capacity, inline: true });
  fields.push({ name: '⏳ Warteliste', value: String(counts.waitlist), inline: true });
  fields.push({ name: '📌 Status', value: statusLabel(ev.status), inline: true });
  return embed({ title: `📅 ${truncate(ev.title, 200)}`, fields, color: WB_THEME.primary });
}

/** Baut die An-/Abmelde-Buttons. */
export function buildEventComponents(ev) {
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

/** Aktualisiert die Event-Nachricht, falls vorhanden. */
export async function updateEventMessage(client, ev) {
  if (!ev.messageId) return;
  try {
    const channel = await client.channels.fetch(ev.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(ev.messageId).catch(() => null);
    if (!message) return;
    await message.edit({ embeds: [buildEventEmbed(ev, countsOf(ev))], components: buildEventComponents(ev) });
  } catch (err) {
    logger.warn(`[Weitblick][event] Event #${ev.id} konnte nicht aktualisiert werden: ${err.message}`);
  }
}

async function handleCreate(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann Events erstellen.'));
  }

  const title = interaction.options.getString('titel').trim();
  const start = parseBerlinDateTime(interaction.options.getString('zeit'));
  const description = interaction.options.getString('beschreibung');
  const location = interaction.options.getString('ort');
  const capacity = interaction.options.getInteger('kapazitaet') ?? 0;
  const chosen = interaction.options.getChannel('kanal');

  if (!start) {
    return reply(interaction, error('Ungültiges Datum/Zeitformat. Bitte nutze `YYYY-MM-DD HH:MM` (Europe/Berlin), z. B. `2026-05-14 19:30`.'));
  }
  const startsAt = start.getTime();
  if (startsAt <= Date.now()) {
    return reply(interaction, error('Der Event-Zeitpunkt muss in der Zukunft liegen.'));
  }

  const channelId = chosen?.id || (await getConfig(guildId, MODULE, 'announceChannelId', null));
  const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, error('Kein gültiger Textkanal gefunden. Gib einen Kanal an oder lege einen Ankündigungskanal fest.'));
  }

  const id = await nextEventId(guildId);
  const ev = await createEvent(guildId, {
    id,
    guildId,
    channelId: channel.id,
    messageId: null,
    title,
    description: description || null,
    location: location || null,
    startsAt,
    capacity,
    status: 'geplant',
    participants: [],
    waitlist: [],
    attended: [],
  });

  let message;
  try {
    message = await channel.send({ embeds: [buildEventEmbed(ev, countsOf(ev))], components: buildEventComponents(ev) });
  } catch (err) {
    await updateEvent(guildId, id, { status: 'abgesagt' });
    return reply(interaction, error('Das Event konnte nicht gesendet werden. Fehlen dem Bot Rechte im Kanal?'));
  }

  await updateEvent(guildId, id, { messageId: message.id });
  return reply(
    interaction,
    success(`Event **#${id}** wurde in <#${channel.id}> angelegt – Beginn ${ts(startsAt, 'F')} (${ts(startsAt, 'R')}).`)
  );
}

async function handleList(interaction) {
  const rows = (await listUpcomingEvents(interaction.guildId)).slice(0, 15);
  if (!rows.length) return reply(interaction, info('Derzeit sind keine kommenden Events geplant.'));

  const fields = rows.map((ev) => {
    const counts = countsOf(ev);
    const cap = ev.capacity > 0 ? `${counts.confirmed}/${ev.capacity}` : `${counts.confirmed}`;
    let value = `${ts(ev.startsAt, 'F')} (${ts(ev.startsAt, 'R')})\n👥 ${cap} • ⏳ Warteliste: ${counts.waitlist}`;
    if (ev.location) value += `\n📍 ${truncate(ev.location, 80)}`;
    return { name: `#${ev.id} • ${truncate(ev.title, 80)}`, value };
  });

  return reply(interaction, embed({ title: '📅 Kommende Events', fields, color: WB_THEME.primary }));
}

async function handleSignup(interaction, client) {
  const id = interaction.options.getString('id').trim();
  const ev = await getEvent(interaction.guildId, id);
  if (!ev) return reply(interaction, error(`Kein Event mit ID **${id}** gefunden.`));
  if (ev.status !== 'geplant') return reply(interaction, warn('Für dieses Event ist keine Anmeldung mehr möglich.'));

  const res = await registerEventSignup(interaction.guildId, id, interaction.user.id);
  if (res.status === 'already') return reply(interaction, info('Du bist bereits für dieses Event angemeldet.'));
  const updated = res.event;
  await updateEventMessage(client, updated);

  if (res.status === 'waitlist') {
    return reply(interaction, warn('Das Event ist ausgebucht – du stehst jetzt auf der Warteliste und rückst bei Absagen nach.', '⏳ Warteliste'));
  }
  return reply(interaction, success(`Deine Anmeldung für **${truncate(ev.title, 200)}** ist eingetragen.`));
}

async function handleCancel(interaction, client) {
  const id = interaction.options.getString('id').trim();
  const ev = await getEvent(interaction.guildId, id);
  if (!ev) return reply(interaction, error(`Kein Event mit ID **${id}** gefunden.`));
  if (ev.status !== 'geplant') return reply(interaction, warn('Für dieses Event ist keine Abmeldung mehr möglich.'));

  const res = await cancelEventSignup(interaction.guildId, id, interaction.user.id);
  if (!res.changed) return reply(interaction, info('Du bist für dieses Event nicht angemeldet.'));
  await updateEventMessage(client, res.event);
  const extra = res.promoted ? ` <@${res.promoted}> rückt von der Warteliste nach.` : '';
  return reply(interaction, success(`Deine Anmeldung wurde storniert.${extra}`));
}

async function handleAttendance(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann Anwesenheit erfassen.'));
  }
  const id = interaction.options.getString('id').trim();
  const user = interaction.options.getUser('mitglied');
  const ev = await getEvent(guildId, id);
  if (!ev) return reply(interaction, error(`Kein Event mit ID **${id}** gefunden.`));

  const updated = await markEventAttendance(guildId, id, user.id);

  let xpText = '';
  try {
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (member) {
      const result = await addXp(client, interaction.guild, member, ATTEND_XP);
      if (result?.leveledUp) xpText = ` (+${ATTEND_XP} XP, neues Level ${result.level}!)`;
      else if (result) xpText = ` (+${ATTEND_XP} XP)`;
    }
  } catch (err) {
    logger.warn(`[Weitblick][event] XP-Belohnung fehlgeschlagen: ${err.message}`);
  }

  await updateEventMessage(client, updated);
  return reply(interaction, success(`<@${user.id}> wurde für **${truncate(ev.title, 200)}** als anwesend erfasst${xpText}.`, '✅ Anwesenheit erfasst'));
}

async function handleFollowUp(interaction, client) {
  const guildId = interaction.guildId;
  if (!(await isTeam(interaction))) {
    return reply(interaction, denyEmbed('Nur das Team kann eine Nachbereitung veröffentlichen.'));
  }
  const id = interaction.options.getString('id').trim();
  const text = interaction.options.getString('text').trim();
  const ev = await getEvent(guildId, id);
  if (!ev) return reply(interaction, error(`Kein Event mit ID **${id}** gefunden.`));

  const channel = await client.channels.fetch(ev.channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, error('Der Event-Kanal ist nicht mehr verfügbar.'));
  }

  await channel.send({ embeds: [info(truncate(text, 3900), `📎 Nachbereitung: ${truncate(ev.title, 200)}`)] }).catch(() => {});
  return reply(interaction, success(`Nachbereitung zu **${truncate(ev.title, 200)}** wurde im Event-Kanal veröffentlicht.`));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Events und Webinare verwalten');
    g.addSubcommand((s) =>
      s
        .setName('erstellen')
        .setDescription('Erstellt ein neues Event (Team)')
        .addStringOption((o) => o.setName('titel').setDescription('Titel des Events').setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName('zeit').setDescription('Beginn im Format YYYY-MM-DD HH:MM (Europe/Berlin)').setRequired(true))
        .addStringOption((o) => o.setName('beschreibung').setDescription('Kurze Beschreibung').setMaxLength(1024))
        .addStringOption((o) => o.setName('ort').setDescription('Ort oder Link zum Event').setMaxLength(500))
        .addIntegerOption((o) => o.setName('kapazitaet').setDescription('Maximale Teilnehmerzahl (0 = unbegrenzt)').setMinValue(0).setMaxValue(10000))
        .addChannelOption((o) =>
          o.setName('kanal').setDescription('Ankündigungskanal (sonst Standardkanal des Moduls)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    );
    g.addSubcommand((s) => s.setName('liste').setDescription('Zeigt kommende Events'));
    g.addSubcommand((s) =>
      s.setName('anmelden').setDescription('Meldet dich für ein Event an').addStringOption((o) => o.setName('id').setDescription('ID des Events').setRequired(true))
    );
    g.addSubcommand((s) =>
      s.setName('abmelden').setDescription('Meldet dich von einem Event ab').addStringOption((o) => o.setName('id').setDescription('ID des Events').setRequired(true))
    );
    g.addSubcommand((s) =>
      s
        .setName('anwesend')
        .setDescription('Erfasst die Anwesenheit eines Mitglieds (Team)')
        .addStringOption((o) => o.setName('id').setDescription('ID des Events').setRequired(true))
        .addUserOption((o) => o.setName('mitglied').setDescription('Anwesendes Mitglied').setRequired(true))
    );
    g.addSubcommand((s) =>
      s
        .setName('nachbereitung')
        .setDescription('Veröffentlicht eine Nachbereitung zum Event (Team)')
        .addStringOption((o) => o.setName('id').setDescription('ID des Events').setRequired(true))
        .addStringOption((o) => o.setName('text').setDescription('Follow-up-Informationen').setRequired(true).setMaxLength(4000))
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
        case 'erstellen':
          return await handleCreate(interaction, client);
        case 'liste':
          return await handleList(interaction);
        case 'anmelden':
          return await handleSignup(interaction, client);
        case 'abmelden':
          return await handleCancel(interaction, client);
        case 'anwesend':
          return await handleAttendance(interaction, client);
        case 'nachbereitung':
          return await handleFollowUp(interaction, client);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][event] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.'));
    }
  },
};

export { MODULE };
