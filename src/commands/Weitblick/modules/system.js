// system.js — Gruppe "system": Ersteinrichtung, Panels, Tickets, Mitarbeiter,
// Termine, Herkunft, Rangliste und Systemstatus.
//
// Modul-Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder, ChannelType,
  PermissionFlagsBits,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info, warn } from '../../../utils/wbEmbeds.js';
import { hasAdminPermission, denyEmbed } from '../../../utils/wbPermission.js';
import {
  getConfig, updateConfig, listMembers, listTickets, listAppointments,
  listEvents, getInvites, computeStats, getQuizLeaderboard, searchKnowledge,
  setEmployee, listEmployees, updateAppointment,
} from '../../../services/weitblickService.js';
import {
  WB_MODULES, WB_TICKET_CATEGORIES, WB_LANGUAGES, WB_APPOINTMENT_STATUS,
} from '../../../config/weitblick.js';

const group = 'system';

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

/** Übersicht der portierten Module und ihres Aktivierungsstatus. */
async function handleStatus(interaction) {
  const cfg = await getConfig(interaction.guildId);
  const lines = Object.entries(WB_MODULES).map(([key, meta]) => {
    const section = cfg[key];
    const on = key === 'admin' || key === 'welcome' || key === 'voice'
      ? cfg.enabled !== false
      : !(section && section.enabled === false);
    return `${on ? '•' : '×'} **${meta.label}**`;
  });
  return reply(interaction, {
    embeds: [embed({
      title: 'Weitblick-Systemstatus',
      description: cfg.enabled ? 'Das Weitblick-System ist **aktiviert**.' : 'Das Weitblick-System ist **deaktiviert** (`/weitblick system setup enabled:true`).',
      fields: [{ name: 'Module', value: lines.join('\n') }],
    })],
  });
}

/** Statistiken über Mitglieder, Tickets, Termine, Events und Herkunft. */
async function handleStats(interaction) {
  const stats = await computeStats(interaction.guild);
  const langs = Object.entries(stats.languages).map(([k, v]) => `${k}: ${v}`).join(' · ');
  const inviteLines = Object.entries(stats.invites).length
    ? Object.entries(stats.invites).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'Keine Daten.';
  return reply(interaction, {
    embeds: [embed({
      title: 'Weitblick-Statistik',
      fields: [
        { name: 'Mitglieder', value: `Server: ${stats.totalMembers}\nErfasst: ${stats.trackedMembers}`, inline: true },
        { name: 'Tickets', value: `Offen: ${stats.openTickets}\nGesamt: ${stats.totalTickets}`, inline: true },
        { name: 'Termine', value: `Gesamt: ${stats.appointments}\nAbgeschlossen: ${stats.completedAppointments}`, inline: true },
        { name: 'Sprachen', value: langs || 'Keine Daten.' },
        { name: 'Events', value: `Anzahl: ${stats.events}\nAnmeldungen: ${stats.eventParticipants}`, inline: true },
        { name: 'Herkunft (Invites)', value: inviteLines },
      ],
    })],
  });
}

/** Quiz-Rangliste. */
async function handleLeaderboard(interaction) {
  const limit = interaction.options.getInteger('anzahl') ?? 10;
  const board = await getQuizLeaderboard(interaction.guildId, limit);
  if (!board.length) {
    return reply(interaction, { embeds: [info('Es liegen noch keine Quiz-Ergebnisse vor.')] });
  }
  const lines = board.map((r, i) => {
    const rate = r.total ? Math.round((r.correct / r.total) * 100) : 0;
    return `**${i + 1}.** <@${r.userId}> — ${r.points} Punkte (${r.correct}/${r.total}, ${rate} %)`;
  });
  return reply(interaction, { embeds: [embed({ title: 'Quiz-Rangliste', description: lines.join('\n') })] });
}

/** Zentrale Ersteinrichtung (nur Admin). */
async function handleSetup(interaction) {
  if (!hasAdminPermission(interaction.member)) {
    return reply(interaction, { embeds: [denyEmbed()] });
  }
  const updates = {};
  const enabled = interaction.options.getBoolean('enabled');
  if (enabled !== null) updates.enabled = enabled;

  const onboarding = {};
  const onboardingChannel = interaction.options.getChannel('onboarding_kanal');
  if (onboardingChannel) onboarding.channelId = onboardingChannel.id;
  const rulesChannel = interaction.options.getChannel('regeln_kanal');
  if (rulesChannel) onboarding.rulesChannelId = rulesChannel.id;

  const tickets = {};
  const ticketCategory = interaction.options.getChannel('ticket_kategorie');
  if (ticketCategory) tickets.categoryId = ticketCategory.id;
  const staffRole = interaction.options.getRole('team_rolle');
  if (staffRole) tickets.staffRoleId = staffRole.id;

  const voice = {};
  const voiceHub = interaction.options.getChannel('voice_hub');
  if (voiceHub) voice.hubChannelId = voiceHub.id;
  const voiceCategory = interaction.options.getChannel('voice_kategorie');
  if (voiceCategory) voice.categoryId = voiceCategory.id;
  if (Object.keys(voice).length) voice.enabled = true;

  const aiChannel = interaction.options.getChannel('ai_kanal');
  const ai = aiChannel ? { enabled: true, channelId: aiChannel.id } : null;

  if (!Object.keys(updates).length && !Object.keys(onboarding).length
    && !Object.keys(tickets).length && !Object.keys(voice).length && !ai) {
    return reply(interaction, { embeds: [warn('Es wurden keine Werte zum Speichern übergeben.')] });
  }

  await updateConfig(interaction.guildId, {
    ...updates,
    ...(Object.keys(onboarding).length ? { onboarding } : {}),
    ...(Object.keys(tickets).length ? { tickets } : {}),
    ...(Object.keys(voice).length ? { voice } : {}),
    ...(ai ? { ai: { ...(await getConfig(interaction.guildId)).ai, ...ai } } : {}),
  });

  const fields = [];
  if (enabled !== null) fields.push({ name: 'Aktiviert', value: enabled ? 'Ja' : 'Nein', inline: true });
  if (onboardingChannel) fields.push({ name: 'Onboarding-Kanal', value: `<#${onboardingChannel.id}>`, inline: true });
  if (rulesChannel) fields.push({ name: 'Regeln-Kanal', value: `<#${rulesChannel.id}>`, inline: true });
  if (ticketCategory) fields.push({ name: 'Ticket-Kategorie', value: `${ticketCategory}`, inline: true });
  if (staffRole) fields.push({ name: 'Team-Rolle', value: `${staffRole}`, inline: true });
  if (voiceHub) fields.push({ name: 'Voice-Hub', value: `<#${voiceHub.id}>`, inline: true });
  if (voiceCategory) fields.push({ name: 'Voice-Kategorie', value: `${voiceCategory}`, inline: true });
  if (aiChannel) fields.push({ name: 'AI-Kanal', value: `<#${aiChannel.id}>`, inline: true });

  return reply(interaction, { embeds: [embed({ title: 'Ersteinrichtung gespeichert', color: 0x2ecc71, fields })] });
}

/** Postet das Onboarding-Panel (Sprachwahl + Herkunft) in einen Kanal. */
async function handleOnboardingPanel(interaction) {
  if (!hasAdminPermission(interaction.member)) {
    return reply(interaction, { embeds: [denyEmbed()] });
  }
  const target = interaction.options.getChannel('kanal') || interaction.channel;

  const langMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('weitblick_onboard_lang').setPlaceholder('Sprache wählen…')
      .addOptions(Object.values(WB_LANGUAGES).map((l) => new StringSelectMenuOptionBuilder().setLabel(l.label).setValue(l.id).setEmoji(l.emoji))),
  );
  const originRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('weitblick_origin').setLabel('Herkunft angeben').setStyle(ButtonStyle.Secondary),
  );

  await target.send({
    embeds: [embed({ title: 'Willkommen bei Weitblick', description: 'Bitte wähle deine Sprache und gib optional an, wie du uns gefunden hast.' })],
    components: [langMenu, originRow],
  }).catch(() => {});
  return reply(interaction, { embeds: [success(`Onboarding-Panel in <#${target.id}> gepostet.`)] });
}

/** Postet das Ticket-Panel (Kategorieauswahl) in einen Kanal. */
async function handleTicketPanel(interaction) {
  if (!hasAdminPermission(interaction.member)) {
    return reply(interaction, { embeds: [denyEmbed()] });
  }
  const target = interaction.options.getChannel('kanal') || interaction.channel;
  const select = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('weitblick_ticket_open').setPlaceholder('Beratungsthema wählen…')
      .addOptions(Object.values(WB_TICKET_CATEGORIES).map((c) => new StringSelectMenuOptionBuilder().setLabel(c.label).setValue(c.id).setEmoji(c.emoji))),
  );
  await target.send({
    embeds: [embed({ title: 'Beratung anfragen', description: 'Wähle ein Thema, um ein vertrauliches Ticket zu öffnen. Bitte teile keine sensiblen Unterlagen.' })],
    components: [select],
  }).catch(() => {});
  return reply(interaction, { embeds: [success(`Ticket-Panel in <#${target.id}> gepostet.`)] });
}

/** Mitarbeiterverwaltung (nur Admin). */
async function handleEmployee(interaction) {
  if (!hasAdminPermission(interaction.member)) {
    return reply(interaction, { embeds: [denyEmbed()] });
  }
  const action = interaction.options.getString('aktion');
  const user = interaction.options.getUser('mitglied');

  if (action === 'liste') {
    const employees = await listEmployees(interaction.guildId, false);
    if (!employees.length) return reply(interaction, { embeds: [info('Es sind keine Mitarbeiter erfasst.')] });
    const lines = employees.map((e) => `• <@${e.userId}> — ${e.active === false ? 'inaktiv' : 'aktiv'}`);
    return reply(interaction, { embeds: [embed({ title: 'Mitarbeiter', description: lines.join('\n') })] });
  }
  if (!user) return reply(interaction, { embeds: [error('Bitte ein Mitglied angeben.')] });
  if (action === 'hinzufuegen') {
    await setEmployee(interaction.guildId, user.id, { active: true });
    return reply(interaction, { embeds: [success(`${user} wurde als Mitarbeiter erfasst.`)] });
  }
  if (action === 'entfernen') {
    await setEmployee(interaction.guildId, user.id, { active: false });
    return reply(interaction, { embeds: [success(`${user} wurde als Mitarbeiter deaktiviert.`)] });
  }
  return reply(interaction, { embeds: [warn('Unbekannte Aktion.')] });
}

/** Terminverwaltung: auflisten und Status setzen (nur Admin). */
async function handleAppointment(interaction) {
  if (!hasAdminPermission(interaction.member)) {
    return reply(interaction, { embeds: [denyEmbed()] });
  }
  const action = interaction.options.getString('aktion');
  if (action === 'liste') {
    const appts = await listAppointments(interaction.guildId);
    if (!appts.length) return reply(interaction, { embeds: [info('Es sind keine Termine erfasst.')] });
    const lines = appts.slice(0, 20).map((a) => {
      const when = a.scheduledAt ? `<t:${Math.floor(new Date(a.scheduledAt).getTime() / 1000)}:f>` : '—';
      return `• \`${a.id}\` — <@${a.clientId}> · ${a.status} · ${when}`;
    });
    return reply(interaction, { embeds: [embed({ title: 'Termine', description: lines.join('\n') })] });
  }
  const id = interaction.options.getString('id');
  const status = interaction.options.getString('status');
  const appt = await updateAppointment(interaction.guildId, id, { status });
  if (!appt) return reply(interaction, { embeds: [error(`Kein Termin mit ID \`${id}\` gefunden.`)] });
  return reply(interaction, { embeds: [success(`Termin \`${id}\` ist jetzt **${status}**.`)] });
}

/** Herkunfts-/Invite-Statistik. */
async function handleInviteStats(interaction) {
  const invites = await getInvites(interaction.guildId);
  const lines = Object.entries(invites.counts).length
    ? Object.entries(invites.counts).map(([k, v]) => `• ${k}: ${v}`).join('\n')
    : 'Keine Daten.';
  return reply(interaction, { embeds: [embed({ title: 'Herkunft der Mitglieder', description: lines })] });
}

/** Wissensbasierte Antwort (ohne individuelle Finanzberatung). */
async function handleAsk(interaction) {
  const frage = interaction.options.getString('frage');
  const results = await searchKnowledge(interaction.guildId, frage, 3);
  if (!results.length) {
    return reply(interaction, {
      embeds: [info(`Zu „${frage}“ liegt kein Eintrag vor. Ein Teammitglied hilft dir gern weiter.\n\nDies ist allgemeine Finanzbildung und keine persönliche Anlageempfehlung.`)],
    });
  }
  const fields = results.map((r) => ({ name: r.title || r.key, value: r.content || '—' }));
  return reply(interaction, {
    embeds: [embed({
      title: `Wissensdatenbank: ${frage}`,
      description: 'Allgemeine Finanzbildung, keine persönliche Anlageempfehlung.',
      fields,
    })],
  });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('System, Panels, Tickets, Mitarbeiter, Termine und Statistiken');

    g.addSubcommand((s) => s.setName('status').setDescription('Systemstatus und aktive Module anzeigen'));
    g.addSubcommand((s) => s.setName('stats').setDescription('Statistiken des Weitblick-Systems anzeigen'));
    g.addSubcommand((s) => s.setName('leaderboard').setDescription('Quiz-Rangliste anzeigen')
      .addIntegerOption((o) => o.setName('anzahl').setDescription('Anzahl der Plätze (1–25)').setMinValue(1).setMaxValue(25)));
    g.addSubcommand((s) => s.setName('invite-stats').setDescription('Herkunftsstatistik der Mitglieder anzeigen'));

    g.addSubcommand((s) => s.setName('setup').setDescription('Ersteinrichtung (Administrator)')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Weitblick-System aktivieren/deaktivieren'))
      .addChannelOption((o) => o.setName('onboarding_kanal').setDescription('Onboarding-Kanal').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addChannelOption((o) => o.setName('regeln_kanal').setDescription('Regeln-Kanal').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addChannelOption((o) => o.setName('ticket_kategorie').setDescription('Kategorie für Tickets').addChannelTypes(ChannelType.GuildCategory))
      .addRoleOption((o) => o.setName('team_rolle').setDescription('Team-Rolle für Tickets'))
      .addChannelOption((o) => o.setName('voice_hub').setDescription('Hub-Kanal für temporäre Voice-Räume').addChannelTypes(ChannelType.GuildVoice))
      .addChannelOption((o) => o.setName('voice_kategorie').setDescription('Kategorie für temporäre Voice-Räume').addChannelTypes(ChannelType.GuildCategory))
      .addChannelOption((o) => o.setName('ai_kanal').setDescription('Kanal für den AI-Assistenten').addChannelTypes(ChannelType.GuildText)));

    g.addSubcommand((s) => s.setName('onboarding-panel').setDescription('Onboarding-Panel posten (Administrator)')
      .addChannelOption((o) => o.setName('kanal').setDescription('Zielkanal').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)));
    g.addSubcommand((s) => s.setName('ticket-panel').setDescription('Ticket-Panel posten (Administrator)')
      .addChannelOption((o) => o.setName('kanal').setDescription('Zielkanal').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)));

    g.addSubcommand((s) => s.setName('employee').setDescription('Mitarbeiter verwalten (Administrator)')
      .addStringOption((o) => o.setName('aktion').setDescription('Aktion').setRequired(true)
        .addChoices({ name: 'hinzufügen', value: 'hinzufuegen' }, { name: 'entfernen', value: 'entfernen' }, { name: 'liste', value: 'liste' }))
      .addUserOption((o) => o.setName('mitglied').setDescription('Betroffenes Mitglied')));

    g.addSubcommand((s) => s.setName('appointment').setDescription('Termine verwalten (Administrator)')
      .addStringOption((o) => o.setName('aktion').setDescription('Aktion').setRequired(true)
        .addChoices({ name: 'liste', value: 'liste' }, { name: 'status', value: 'status' }))
      .addStringOption((o) => o.setName('id').setDescription('Termin-ID (bei Aktion „status“)'))
      .addStringOption((o) => o.setName('status').setDescription('Neuer Status').addChoices(
        ...Object.values(WB_APPOINTMENT_STATUS).map((v) => ({ name: v, value: v })),
      )));

    g.addSubcommand((s) => s.setName('ask').setDescription('Wissensdatenbank zu einer Finanzfrage befragen')
      .addStringOption((o) => o.setName('frage').setDescription('Deine Frage').setRequired(true).setMaxLength(500)));

    return g;
  },

  async handle(interaction, client, sub) {
    switch (sub) {
      case 'status': return handleStatus(interaction);
      case 'stats': return handleStats(interaction);
      case 'leaderboard': return handleLeaderboard(interaction);
      case 'invite-stats': return handleInviteStats(interaction);
      case 'setup': return handleSetup(interaction);
      case 'onboarding-panel': return handleOnboardingPanel(interaction);
      case 'ticket-panel': return handleTicketPanel(interaction);
      case 'employee': return handleEmployee(interaction);
      case 'appointment': return handleAppointment(interaction);
      case 'ask': return handleAsk(interaction);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};
