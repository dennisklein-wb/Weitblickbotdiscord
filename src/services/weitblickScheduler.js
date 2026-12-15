// weitblickScheduler.js — Cron-Aufgaben: tägliche Finanzfrage und Terminerinnerungen.

import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { getColor } from '../config/bot.js';
import { logger } from '../utils/logger.js';
import { getConfig, getDueReminders, updateAppointment, setQuizState } from './weitblickService.js';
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
