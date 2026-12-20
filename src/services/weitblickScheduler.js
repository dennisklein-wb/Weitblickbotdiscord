// weitblickScheduler.js — Cron-Aufgaben: tägliche Finanzfrage und Terminerinnerungen.

import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { getColor } from '../config/bot.js';
import { logger } from '../utils/logger.js';
import { getConfig, getDueReminders, updateAppointment, setQuizState, listEvents, listUpcomingEvents, updateEvent } from './weitblickService.js';
import { checkExpiredChallenges, autoWeeklyChallenge } from '../commands/Weitblick/modules/challenges.js';
import { runSocialBirthdays } from '../commands/Weitblick/modules/social.js';
import { closeExpiredPolls } from '../commands/Weitblick/modules/polls.js';
import { runWeeklyReports } from '../commands/Weitblick/modules/analytics.js';
import { notifyDueFollowUps, runRetention } from '../commands/Weitblick/modules/crm.js';
import { updateEventMessage } from '../commands/Weitblick/modules/events.js';
import { closeExpiredGiveaways } from '../commands/Weitblick/modules/giveaways.js';
import { WB_DAILY_QUESTIONS } from '../config/weitblick.js';

export async function runAppointmentReminders(client) {
  for (const [guildId] of client.guilds.cache) {
    try {
      for (const { appointment, type } of await getDueReminders(guildId)) {
        const user = await client.users.fetch(appointment.clientId).catch(() => null);
        if (user) {
          const label = type === 'h24' ? 'morgen' : 'in 2 Stunden';
          const ts = appointment.scheduledAt ? ` (<t:${Math.floor(new Date(appointment.scheduledAt).getTime() / 1000)}:f>)` : '';
          await user.send({
            embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Terminerinnerung')
              .setDescription(`Erinnerung: Dein Termin ist ${label}${ts}.${appointment.zoomLink ? `\nZoom: ${appointment.zoomLink}` : ''}`)],
          }).catch(() => {});
        }
        await updateAppointment(guildId, appointment.id, { remindersSent: { ...(appointment.remindersSent || {}), [type]: true } });
      }
    } catch (e) {
      logger.error(`[Weitblick] Reminder-Fehler Guild ${guildId}: ${e.message}`);
    }
  }
}

export async function runDailyQuiz(client) {
  for (const [guildId, guild] of client.guilds.cache) {
    try {
      const cfg = await getConfig(guildId);
      const channel = cfg.events.announcementChannelId ? guild.channels.cache.get(cfg.events.announcementChannelId) : null;
      if (!cfg.enabled || !channel) continue;
      const q = WB_DAILY_QUESTIONS[Math.floor(Math.random() * WB_DAILY_QUESTIONS.length)];
      const row = new ActionRowBuilder().addComponents(
        ...q.options.map((opt, i) => new ButtonBuilder().setCustomId(`weitblick_quiz:${q.id}:${i}`).setLabel(opt).setStyle(ButtonStyle.Secondary)),
      );
      await channel.send({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('Finanzfrage des Tages').setDescription(q.question)], components: [row] });
      await setQuizState(guildId, { lastRun: new Date().toISOString(), questionId: q.id });
    } catch (e) {
      logger.error(`[Weitblick] Quiz-Cron Guild ${guildId}: ${e.message}`);
    }
  }
}

/** Schließt abgelaufene Challenges ab (Cron: jede Minute). */
export async function runChallengeChecks(client) {
  await checkExpiredChallenges(client);
}

/** Erstellt bei Bedarf eine wöchentliche Community-/Spar-Challenge (Cron: täglich 09:00). */
export async function runWeeklyChallenge(client) {
  await autoWeeklyChallenge(client);
}

/** Sendet Geburtstagsglückwünsche gemäß Social-Modul (Cron: täglich 09:00). */
export async function runBirthdayGreetings(client) {
  await runSocialBirthdays(client);
}

/** Schließt abgelaufene Umfragen (Cron: jede Minute). */
export async function runPollAutoClose(client) {
  await closeExpiredPolls(client);
}

/** Prüft stündlich, ob der wöchentliche Report fällig ist (Cron: stündlich). */
export async function runReportChecks(client) {
  await runWeeklyReports(client);
}

/** Benachrichtigt das Team über fällige Follow-ups (Cron: täglich 08:00). */
export async function runCrmFollowUps(client) {
  await notifyDueFollowUps(client);
}

/** Löscht alte, abgeschlossene Leads und verworfene AI-Alerts (Cron: täglich 03:30). */
export async function runCrmRetention(client) {
  await runRetention(client);
}

/** Beendet abgelaufene Weitblick-Gewinnspiele und zieht die Gewinner (Cron: jede Minute). */
export async function runGiveawayAutoClose(client) {
  await closeExpiredGiveaways(client);
}

/** Verschickt fällige Event-Erinnerungen an die angemeldeten Mitglieder (Cron: jede Minute). */
export async function runEventReminders(client) {
  const now = Date.now();
  for (const [guildId] of client.guilds.cache) {
    try {
      const cfg = await getConfig(guildId);
      const minutes = Number(cfg?.events?.reminderMinutes ?? 30);
      if (minutes <= 0) continue;

      for (const ev of await listUpcomingEvents(guildId, now)) {
        if (ev.reminderSent) continue;
        const start = Number(ev.startsAt);
        const remindAt = start - minutes * 60000;
        if (now < remindAt || now >= start) continue;

        await updateEvent(guildId, ev.id, { reminderSent: true });
        const channel = await client.channels.fetch(ev.channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) continue;

        const unix = Math.floor(start / 1000);
        const mentions = (ev.participants || []).map((u) => `<@${u}>`).join(', ');
        const text =
          `**${ev.title}** beginnt <t:${unix}:R> (<t:${unix}:F>).` +
          (ev.location ? `\n📍 ${ev.location}` : '') +
          (mentions ? `\n\nAngemeldet: ${mentions}` : '');
        await channel
          .send({ embeds: [new EmbedBuilder().setColor(getColor('info')).setTitle('🔔 Erinnerung').setDescription(text)] })
          .catch(() => {});
      }
    } catch (e) {
      logger.error(`[Weitblick] Event-Erinnerung Guild ${guildId}: ${e.message}`);
    }
  }
}

/** Schließt Events ab, deren Startzeitpunkt erreicht ist (Cron: jede Minute). */
export async function runEventFinish(client) {
  const now = Date.now();
  for (const [guildId] of client.guilds.cache) {
    try {
      for (const ev of await listEvents(guildId)) {
        if (ev.status !== 'geplant' || Number(ev.startsAt) > now) continue;
        try {
          const updated = await updateEvent(guildId, ev.id, { status: 'beendet' });
          await updateEventMessage(client, updated);

          const channel = await client.channels.fetch(ev.channelId).catch(() => null);
          if (channel && channel.isTextBased()) {
            await channel
              .send({
                embeds: [
                  new EmbedBuilder()
                    .setColor(getColor('info'))
                    .setTitle('📢 Event hat begonnen')
                    .setDescription(
                      `Der Startzeitpunkt von **${ev.title}** ist erreicht. Das Event hat begonnen. Vielen Dank an alle Teilnehmenden!`
                    ),
                ],
              })
              .catch(() => {});
          }
        } catch (err) {
          logger.error(`[Weitblick] Abschluss von Event #${ev.id} fehlgeschlagen: ${err.message}`);
        }
      }
    } catch (e) {
      logger.error(`[Weitblick] Event-Abschluss Guild ${guildId}: ${e.message}`);
    }
  }
}
