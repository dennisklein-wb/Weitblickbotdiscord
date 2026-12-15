// weitblick.js — Einstiegsbefehl für das gesamte Weitblick-System.

import {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from 'discord.js';
import { getColor } from '../../config/bot.js';
import { logger } from '../../utils/logger.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { replyUserError, ErrorTypes } from '../../utils/errorHandler.js';
import {
  getConfig, updateConfig, listEmployees, listAppointments, listEvents,
  createEvent, createAppointment, setEmployee, computeStats,
  getEmployeePerformance, addKnowledge, searchKnowledge, getInvites,
  getQuizLeaderboard,
} from '../../services/weitblickService.js';
import {
  WB_TICKET_CATEGORIES, WB_APPOINTMENT_STATUS, WB_EVENT_TEMPLATES,
  WB_INVITE_SOURCES, WB_DAILY_QUESTIONS, WB_SENSITIVE_WARNING,
} from '../../config/weitblick.js';

function buildTicketPanel() {
  const options = Object.values(WB_TICKET_CATEGORIES).map((c) =>
    new StringSelectMenuOptionBuilder().setLabel(c.label).setValue(c.id).setEmoji(c.emoji));
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('weitblick_ticket_open').setPlaceholder('Wie können wir dir helfen?').addOptions(options),
  );
}

export default {
  data: new SlashCommandBuilder()
    .setName('weitblick')
    .setDescription('Weitblick Community Assistant')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('setup').setDescription('Weitblick-System konfigurieren')
      .addChannelOption((o) => o.setName('onboarding').setDescription('Onboarding-Kanal').addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('rules').setDescription('Regeln-Kanal').addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('ticket_category').setDescription('Ticket-Kategorie').addChannelTypes(ChannelType.GuildCategory))
      .addRoleOption((o) => o.setName('staff_role').setDescription('Mitarbeiter-Rolle'))
      .addChannelOption((o) => o.setName('event_channel').setDescription('Event-Ankündigungskanal').addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('voice_hub').setDescription('Voice-Hub-Kanal').addChannelTypes(ChannelType.GuildVoice))
      .addChannelOption((o) => o.setName('log_channel').setDescription('Moderations-Log').addChannelTypes(ChannelType.GuildText))
      .addChannelOption((o) => o.setName('ai_channel').setDescription('KI-Assistent-Kanal').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('panel').setDescription('Onboarding-Panel posten')
      .addChannelOption((o) => o.setName('channel').setDescription('Zielkanal').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('panel-ticket').setDescription('Beratungs-Ticket-Panel posten')
      .addChannelOption((o) => o.setName('channel').setDescription('Zielkanal').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('employee').setDescription('Mitarbeiter verwalten')
      .addStringOption((o) => o.setName('action').setDescription('Aktion').setRequired(true)
        .addChoices({ name: 'hinzufügen', value: 'add' }, { name: 'entfernen', value: 'remove' }, { name: 'liste', value: 'list' }))
      .addUserOption((o) => o.setName('user').setDescription('Nutzer')))
    .addSubcommand((s) => s.setName('appointment').setDescription('Termine verwalten')
      .addStringOption((o) => o.setName('action').setDescription('Aktion').setRequired(true)
        .addChoices({ name: 'erstellen', value: 'create' }, { name: 'liste', value: 'list' }))
      .addUserOption((o) => o.setName('client').setDescription('Interessent'))
      .addStringOption((o) => o.setName('when').setDescription('Zeitpunkt (YYYY-MM-DD HH:MM)'))
      .addUserOption((o) => o.setName('employee').setDescription('Berater'))
      .addStringOption((o) => o.setName('zoom').setDescription('Zoom-Link')))
    .addSubcommand((s) => s.setName('event').setDescription('Events verwalten')
      .addStringOption((o) => o.setName('action').setDescription('Aktion').setRequired(true)
        .addChoices(...Object.values(WB_EVENT_TEMPLATES).map((e) => ({ name: e.label, value: e.id })), { name: 'liste', value: 'list' }))
      .addChannelOption((o) => o.setName('channel').setDescription('Ankündigungskanal').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('quiz').setDescription('Finanzfrage / Quiz starten')
      .addChannelOption((o) => o.setName('channel').setDescription('Zielkanal').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('leaderboard').setDescription('Wissens-Rangliste anzeigen'))
    .addSubcommand((s) => s.setName('invite').setDescription('Einladungsquellen & Herkunft')
      .addStringOption((o) => o.setName('action').setDescription('Aktion').setRequired(true)
        .addChoices({ name: 'quellen', value: 'sources' }, { name: 'statistik', value: 'stats' })))
    .addSubcommand((s) => s.setName('ai').setDescription('KI-Assistent')
      .addStringOption((o) => o.setName('action').setDescription('Aktion').setRequired(true)
        .addChoices({ name: 'fragen', value: 'ask' }, { name: 'wissen hinzufügen', value: 'add' }))
      .addStringOption((o) => o.setName('key').setDescription('Begriff (bei "wissen hinzufügen")'))
      .addStringOption((o) => o.setName('content').setDescription('Inhalt / Frage')))
    .addSubcommand((s) => s.setName('stats').setDescription('Weitblick-Statistiken'))
    .addSubcommand((s) => s.setName('status').setDescription('Aktuelle Konfiguration anzeigen')),

  async execute(interaction) {
    const deferred = await InteractionHelper.safeDefer(interaction);
    if (!deferred) return;
    const { options, guild, channel } = interaction;
    const sub = options.getSubcommand();
    const cfg = await getConfig(guild.id);

    try {
      switch (sub) {
        case 'setup': {
          const onboarding = options.getChannel('onboarding');
          const rules = options.getChannel('rules');
          const ticketCategory = options.getChannel('ticket_category');
          const staffRole = options.getRole('staff_role');
          const eventChannel = options.getChannel('event_channel');
          const voiceHub = options.getChannel('voice_hub');
          const logChannel = options.getChannel('log_channel');
          const aiChannel = options.getChannel('ai_channel');
          const updated = await updateConfig(guild.id, {
            enabled: true,
            onboarding: { enabled: !!onboarding, channelId: onboarding?.id ?? cfg.onboarding.channelId, rulesChannelId: rules?.id ?? cfg.onboarding.rulesChannelId },
            tickets: { enabled: true, categoryId: ticketCategory?.id ?? cfg.tickets.categoryId, staffRoleId: staffRole?.id ?? cfg.tickets.staffRoleId, logChannelId: logChannel?.id ?? cfg.tickets.logChannelId },
            events: { enabled: true, announcementChannelId: eventChannel?.id ?? cfg.events.announcementChannelId },
            voice: { enabled: !!voiceHub, hubChannelId: voiceHub?.id ?? cfg.voice.hubChannelId },
            security: { enabled: !!logChannel, logChannelId: logChannel?.id ?? cfg.security.logChannelId },
            ai: { enabled: !!aiChannel, channelId: aiChannel?.id ?? cfg.ai.channelId },
          });
          const embed = new EmbedBuilder().setColor(getColor('success')).setTitle('Weitblick konfiguriert')
            .addFields(
              { name: 'Onboarding', value: updated.onboarding.channelId ? `<#${updated.onboarding.channelId}>` : 'Nicht gesetzt', inline: true },
              { name: 'Regeln', value: updated.onboarding.rulesChannelId ? `<#${updated.onboarding.rulesChannelId}>` : 'Nicht gesetzt', inline: true },
              { name: 'Tickets', value: updated.tickets.categoryId ? `<#${updated.tickets.categoryId}>` : 'Nicht gesetzt', inline: true },
              { name: 'Mitarbeiter', value: updated.tickets.staffRoleId ? `<@&${updated.tickets.staffRoleId}>` : 'Nicht gesetzt', inline: true },
              { name: 'Events', value: updated.events.announcementChannelId ? `<#${updated.events.announcementChannelId}>` : 'Nicht gesetzt', inline: true },
              { name: 'Voice-Hub', value: updated.voice.hubChannelId ? `<#${updated.voice.hubChannelId}>` : 'Nicht gesetzt', inline: true },
              { name: 'KI-Kanal', value: updated.ai.channelId ? `<#${updated.ai.channelId}>` : 'Nicht gesetzt', inline: true },
            );
          return interaction.editReply({ embeds: [embed] });
        }

        case 'panel': {
          const target = options.getChannel('channel');
          const menu = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder().setCustomId('weitblick_onboard_lang').setPlaceholder('Sprache wählen...')
              .addOptions(
                new StringSelectMenuOptionBuilder().setLabel('Deutsch').setValue('de').setEmoji('🇩🇪'),
                new StringSelectMenuOptionBuilder().setLabel('English').setValue('en').setEmoji('🇬🇧'),
                new StringSelectMenuOptionBuilder().setLabel('Deutsch & English').setValue('both').setEmoji('🌍'),
              ),
          );
          const embed = new EmbedBuilder().setColor(getColor('primary'))
            .setTitle('Willkommen bei Weitblick')
            .setDescription('Wähle deine Sprache, um die Einrichtung zu starten.');
          const msg = await target.send({ embeds: [embed], components: [menu] });
          await updateConfig(guild.id, { onboarding: { enabled: true, channelId: target.id, messageId: msg.id } });
          return interaction.editReply({ content: `Onboarding-Panel in <#${target.id}> gepostet.` });
        }

        case 'panel-ticket': {
          const target = options.getChannel('channel');
          const embed = new EmbedBuilder().setColor(getColor('primary')).setTitle('Wie können wir dir helfen?')
            .setDescription(`Wähle ein Thema. Ein privates Ticket wird erstellt.\n\n${WB_SENSITIVE_WARNING}`);
          await target.send({ embeds: [embed], components: [buildTicketPanel()] });
          return interaction.editReply({ content: `Ticket-Panel in <#${target.id}> gepostet.` });
        }

        case 'employee': {
          const action = options.getString('action');
          const user = options.getUser('user');
          if (action === 'list') {
            const employees = await listEmployees(guild.id, false);
            return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Mitarbeiter')
              .setDescription(employees.length ? employees.map((e) => `<@${e.userId}> – ${e.active === false ? 'inaktiv' : 'aktiv'}`).join('\n') : 'Keine Mitarbeiter.')] });
          }
          if (!user) return replyUserError(interaction, { type: ErrorTypes.VALIDATION, message: 'Bitte gib einen Nutzer an.' });
          await setEmployee(guild.id, user.id, { active: action === 'add' });
          return interaction.editReply({ content: `<@${user.id}> wurde ${action === 'add' ? 'als Mitarbeiter hinzugefügt' : 'entfernt'}.` });
        }

        case 'appointment': {
          const action = options.getString('action');
          if (action === 'list') {
            const items = await listAppointments(guild.id);
            return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Termine')
              .setDescription(items.length ? items.map((a) => `**${a.id}** – ${a.status}${a.scheduledAt ? ` <t:${Math.floor(new Date(a.scheduledAt).getTime() / 1000)}:f>` : ''}`).join('\n') : 'Keine Termine.')] });
          }
          const clientUser = options.getUser('client');
          const when = options.getString('when');
          const employee = options.getUser('employee');
          const zoom = options.getString('zoom');
          if (!clientUser || !when) return replyUserError(interaction, { type: ErrorTypes.VALIDATION, message: 'Bitte Nutzer und Zeitpunkt angeben.' });
          const parsed = new Date(when.replace(' ', 'T'));
          const appt = await createAppointment(guild.id, {
            clientId: clientUser.id,
            employeeId: employee?.id ?? null,
            scheduledAt: Number.isNaN(parsed.getTime()) ? null : parsed.toISOString(),
            zoomLink: zoom ?? null,
            status: WB_APPOINTMENT_STATUS.SCHEDULED,
          });
          return interaction.editReply({ content: `Termin **${appt.id}** erstellt für <@${clientUser.id}>.` });
        }

        case 'event': {
          const action = options.getString('action');
          if (action === 'list') {
            const events = await listEvents(guild.id);
            return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Events')
              .setDescription(events.length ? events.map((e) => `**${e.label}** – ${e.participants?.length || 0} Teilnehmer`).join('\n') : 'Keine Events.')] });
          }
          const template = WB_EVENT_TEMPLATES.find((e) => e.id === action);
          const target = options.getChannel('channel') || (cfg.events.announcementChannelId ? guild.channels.cache.get(cfg.events.announcementChannelId) : channel);
          const event = await createEvent(guild.id, { templateId: template.id, label: template.label, emoji: template.emoji, channelId: target.id });
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`weitblick_event_join:${event.id}`).setLabel('Teilnehmen').setEmoji('✅').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`weitblick_event_leave:${event.id}`).setLabel('Austragen').setEmoji('🚫').setStyle(ButtonStyle.Secondary),
          );
          await target.send({ embeds: [new EmbedBuilder().setColor(getColor('primary')).setTitle(`${template.emoji} ${template.label}`).setDescription(`Rhythmus: ${template.rhythm}`)], components: [row] });
          return interaction.editReply({ content: `Event **${template.label}** erstellt.` });
        }

        case 'quiz': {
          const target = options.getChannel('channel');
          const q = WB_DAILY_QUESTIONS[Math.floor(Math.random() * WB_DAILY_QUESTIONS.length)];
          const row = new ActionRowBuilder().addComponents(
            ...q.options.map((opt, i) => new ButtonBuilder().setCustomId(`weitblick_quiz:${q.id}:${i}`).setLabel(opt).setStyle(ButtonStyle.Secondary)),
          );
          await target.send({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Finanzfrage des Tages').setDescription(q.question)], components: [row] });
          return interaction.editReply({ content: `Quiz gestartet in <#${target.id}>.` });
        }

        case 'leaderboard': {
          const board = await getQuizLeaderboard(guild.id, 10);
          return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Wissens-Rangliste')
            .setDescription(board.length ? board.map((r, i) => `${i + 1}. <@${r.userId}> – ${r.points} Punkte (${r.correct}/${r.total})`).join('\n') : 'Noch keine Ergebnisse.')] });
        }

        case 'invite': {
          const action = options.getString('action');
          if (action === 'sources') {
            return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Einladungsquellen')
              .setDescription(Object.entries(WB_INVITE_SOURCES).map(([k, v]) => `\`${k}\` – ${v}`).join('\n'))] });
          }
          const invites = await getInvites(guild.id);
          return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Herkunftsstatistik')
            .setDescription(Object.keys(invites.counts).length ? Object.entries(invites.counts).map(([k, v]) => `${k}: ${v}`).join('\n') : 'Keine Daten.')] });
        }

        case 'ai': {
          const action = options.getString('action');
          if (action === 'add') {
            const key = options.getString('key');
            const content = options.getString('content');
            if (!key || !content) return replyUserError(interaction, { type: ErrorTypes.VALIDATION, message: 'Bitte Begriff und Inhalt angeben.' });
            await addKnowledge(guild.id, { key, title: key, content });
            return interaction.editReply({ content: `Wissenseintrag **${key}** gespeichert.` });
          }
          const question = options.getString('content');
          if (!question) return replyUserError(interaction, { type: ErrorTypes.VALIDATION, message: 'Bitte eine Frage angeben.' });
          const hits = await searchKnowledge(guild.id, question, 3);
          return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('KI-Assistent')
            .setDescription(hits.length ? hits.map((h) => `**${h.title || h.key}**\n${h.content}`).join('\n\n') : 'Keine passenden Einträge gefunden. Bei konkreten Beratungsfragen wende dich an einen Mitarbeiter.')] });
        }

        case 'stats': {
          const stats = await computeStats(guild);
          const perf = await getEmployeePerformance(guild.id);
          return interaction.editReply({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Weitblick Statistiken')
            .addFields(
              { name: 'Mitglieder', value: `${stats.totalMembers} (erfasst: ${stats.trackedMembers})`, inline: true },
              { name: 'Sprachen', value: `🇩🇪 ${stats.languages.de} | 🇬🇧 ${stats.languages.en} | 🌍 ${stats.languages.both}`, inline: true },
              { name: 'Projekte', value: `🌅 ${stats.projects.weitblick} | 🌍 ${stats.projects.expats}`, inline: true },
              { name: 'Tickets', value: `${stats.totalTickets} (offen: ${stats.openTickets})`, inline: true },
              { name: 'Termine', value: `${stats.appointments} (abgeschlossen: ${stats.completedAppointments})`, inline: true },
              { name: 'Events', value: `${stats.events} (Anmeldungen: ${stats.eventParticipants})`, inline: true },
              { name: 'Mitarbeiterleistung', value: perf.length ? perf.map((p) => `<@${p.employeeId}>: ${p.closed}/${p.assigned} Tickets, ${p.completed} Termine`).join('\n') : 'Keine Daten', inline: false },
            )] });
        }

        case 'status': {
          const embed = new EmbedBuilder().setColor(cfg.enabled ? getColor('success') : getColor('warning')).setTitle('Weitblick Status')
            .setDescription(cfg.enabled ? 'System aktiv.' : 'Nicht aktiviert. Nutze /weitblick setup.')
            .addFields(
              { name: 'Onboarding', value: cfg.onboarding.channelId ? `<#${cfg.onboarding.channelId}>` : 'Nicht gesetzt', inline: true },
              { name: 'Tickets', value: cfg.tickets.enabled ? `<#${cfg.tickets.categoryId}>` : 'Aus', inline: true },
              { name: 'Voice-Hub', value: cfg.voice.hubChannelId ? `<#${cfg.voice.hubChannelId}>` : 'Nicht gesetzt', inline: true },
              { name: 'KI', value: cfg.ai.enabled ? `<#${cfg.ai.channelId}>` : 'Aus', inline: true },
            );
          return interaction.editReply({ embeds: [embed] });
        }

        default:
          return interaction.editReply({ content: 'Unbekannter Unterbefehl.' });
      }
    } catch (error) {
      logger.error(`[Weitblick] /weitblick ${sub} fehlgeschlagen:`, error);
      return interaction.editReply({ content: 'Es ist ein Fehler aufgetreten.' }).catch(() => {});
    }
  },
};
