'use strict';

/**
 * Modul: xp (Section 5 – XP, Levels & Rankings)
 * Vergibt XP für Nachrichten, pflegt Level und stellt Profil- und Ranglisten-Befehle bereit.
 */

const { SlashCommandBuilder, MessageFlags, Events } = require('discord.js');
const { embed, theme, progressBar } = require('../../utils/embeds');
const { formatNumber } = require('../../utils/helpers');
const xpService = require('../../services/xpService');

const MODULE = 'xp';

/** Levelname zu einem XP-Wert. */
function levelName(xp) {
  return xpService.levelFromXp(xp).name;
}

/** Baut das Profil-Embed für ein Mitglied. */
async function profileEmbed(client, guildId, user, member) {
  const info = xpService.levelFromXp(member.xp);
  const position = (
    await client.db
      .prepare('SELECT COUNT(*) + 1 AS pos FROM members WHERE guild_id = ? AND xp > ?')
      .get(guildId, member.xp)
  ).pos;
  const quiz = await client.db
    .prepare('SELECT participated, correct, streak, best_streak FROM quiz_stats WHERE guild_id = ? AND user_id = ?')
    .get(guildId, user.id);
  const participated = quiz?.participated || 0;
  const correct = quiz?.correct || 0;
  const accuracy = participated ? Math.round((correct / participated) * 100) : 0;

  return embed({
    title: `📊 Profil – ${user.username}`,
    color: theme.primary,
    thumbnail: user.displayAvatarURL?.({ size: 128 }),
    fields: [
      { name: 'Level', value: `**${info.level}** – ${info.name}`, inline: true },
      { name: 'Gesamt-XP', value: `${formatNumber(member.xp, 0)}`, inline: true },
      { name: 'Rang', value: `#${position}`, inline: true },
      {
        name: 'Fortschritt',
        value:
          info.nextLevelXp === null
            ? 'Höchstes Level erreicht 🏅'
            : `${progressBar(info.progress, info.progressTotal)} (noch ${formatNumber(info.xpToNext, 0)} XP)`,
        inline: false,
      },
      { name: 'Nachrichten', value: `${formatNumber(member.messages, 0)}`, inline: true },
      { name: 'Quiz-Teilnahmen', value: `${participated}`, inline: true },
      { name: 'Quiz korrekt', value: `${correct} (${accuracy} %)`, inline: true },
      { name: 'Beste Serie', value: `${quiz?.best_streak || 0}`, inline: true },
    ],
    footer: 'Community-Achievements, keine fachliche Qualifikation.',
  });
}

const levelCommand = {
  data: new SlashCommandBuilder()
    .setName('level')
    .setDescription('Zeigt Level und XP eines Mitglieds.')
    .addUserOption((opt) => opt.setName('mitglied').setDescription('Mitglied (Standard: du selbst).')),
  async execute(client, interaction) {
    const guildId = interaction.guildId;
    const user = interaction.options.getUser('mitglied') || interaction.user;
    try {
      const member = await xpService.getMember(client.db, guildId, user.id);
      const info = xpService.levelFromXp(member.xp);
      return interaction.reply({
        embeds: [
          embed({
            title: `🎯 Level – ${user.username}`,
            color: theme.accent,
            fields: [
              { name: 'Level', value: `**${info.level}** – ${info.name}`, inline: true },
              { name: 'XP', value: `${formatNumber(member.xp, 0)}`, inline: true },
              {
                name: 'Fortschritt',
                value:
                  info.nextLevelXp === null
                    ? 'Höchstes Level erreicht 🏅'
                    : progressBar(info.progress, info.progressTotal),
                inline: false,
              },
            ],
            footer: 'Community-Achievements, keine fachliche Qualifikation.',
          }),
        ],
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler in /level: ${err.message}`);
      return interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Level konnte nicht geladen werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

const profileCommand = {
  data: new SlashCommandBuilder()
    .setName('profil')
    .setDescription('Zeigt das vollständige Profil eines Mitglieds.')
    .addUserOption((opt) => opt.setName('mitglied').setDescription('Mitglied (Standard: du selbst).')),
  async execute(client, interaction) {
    const guildId = interaction.guildId;
    const user = interaction.options.getUser('mitglied') || interaction.user;
    try {
      const member = await xpService.getMember(client.db, guildId, user.id);
      return interaction.reply({ embeds: [await profileEmbed(client, guildId, user, member)] });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler in /profil: ${err.message}`);
      return interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Profil konnte nicht geladen werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

const rankCommand = {
  data: new SlashCommandBuilder()
    .setName('rangliste')
    .setDescription('Zeigt die XP-Rangliste.')
    .addIntegerOption((opt) => opt.setName('seite').setDescription('Seite (Standard: 1).').setMinValue(1)),
  async execute(client, interaction) {
    const guildId = interaction.guildId;
    try {
      const page = Math.max(1, interaction.options.getInteger('seite') || 1);
      const pageSize = 10;
      const total = (await client.db.prepare('SELECT COUNT(*) AS c FROM members WHERE guild_id = ?').get(guildId)).c;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, pages);
      const rows = await client.db
        .prepare('SELECT user_id, xp, level FROM members WHERE guild_id = ? ORDER BY xp DESC LIMIT ? OFFSET ?')
        .all(guildId, pageSize, (safePage - 1) * pageSize);

      const medals = ['🥇', '🥈', '🥉'];
      const startRank = (safePage - 1) * pageSize;
      const lines = rows.length
        ? rows.map((r, i) => {
            const rank = startRank + i + 1;
            const badge = medals[rank - 1] || `\`${rank}.\``;
            return `${badge} <@${r.user_id}> — **${formatNumber(r.xp, 0)} XP** • Level ${r.level} (${levelName(r.xp)})`;
          })
        : ['Noch keine Einträge.'];

      return interaction.reply({
        embeds: [
          embed({
            title: `🏅 XP-Rangliste – Seite ${safePage}/${pages}`,
            description: lines.join('\n'),
            color: theme.accent,
            footer: 'Community-Achievements, keine fachliche Qualifikation.',
          }),
        ],
      });
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler in /rangliste: ${err.message}`);
      return interaction.reply({
        embeds: [embed({ title: '⚠️ Fehler', description: 'Rangliste konnte nicht geladen werden.', color: theme.danger, footer: null })],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

const messageEvent = {
  name: Events.MessageCreate,
  async execute(client, message) {
    try {
      if (!message || message.author?.bot) return;
      if (!message.guild) return;
      const guildId = message.guild.id;
      if (!client.config.isEnabled(guildId, MODULE)) return;

      const userId = message.author.id;
      const member = await xpService.getMember(client.db, guildId, userId);
      const now = Date.now();

      await client.db.prepare('UPDATE members SET messages = messages + 1 WHERE guild_id = ? AND user_id = ?').run(guildId, userId);

      const cooldown = (Number(client.config.get(guildId, MODULE, 'messageCooldownSeconds', 60)) || 0) * 1000;
      if (cooldown > 0 && now - member.last_message_xp < cooldown) return;

      await client.db.prepare('UPDATE members SET last_message_xp = ? WHERE guild_id = ? AND user_id = ?').run(now, guildId, userId);

      const xpPer = Number(client.config.get(guildId, MODULE, 'xpPerMessage', 2)) || 0;
      if (xpPer <= 0) return;

      const result = await xpService.addXp(client, guildId, userId, xpPer, 'message');
      if (result.leveledUp) {
        try {
          await message.channel.send({
            content: `🎉 Glückwunsch ${message.author}! Du bist jetzt **Level ${result.newLevel} – ${result.levelName}**.`,
          });
        } catch {
          /* Nachricht optional */
        }
      }
    } catch (err) {
      client.systemLog('error', MODULE, `Fehler bei XP-Vergabe: ${err.message}`);
    }
  },
};

module.exports = {
  name: 'xp',
  commands: [levelCommand, profileCommand, rankCommand],
  buttons: [],
  selects: [],
  modals: [],
  events: [messageEvent],
};
