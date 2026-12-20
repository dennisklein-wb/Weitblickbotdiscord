// xp.js — Gruppe "xp": XP, Level & Rankings.
// Baut auf dem Leveling-System von TitanBot auf (Message-XP läuft bereits über
// src/events/messageCreate.js). Hier werden nur die Weitblick-Ansichten
// (Level, Profil inkl. Quiz-Statistik, Rangliste) bereitgestellt.

import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, error, warn, progressBar } from '../../../utils/wbEmbeds.js';
import { isEnabled } from '../../../services/wbConfig.js';
import { getQuizStats } from '../../../services/weitblickService.js';
import { getUserLevelData, getXpForLevel, getLeaderboard, getLevelingConfig } from '../../../services/leveling/leveling.js';
import { WB_LEVELS, WB_THEME } from '../../../config/weitblick.js';
import { formatNumber } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'xp';
const MODULE = 'xp';
const PAGE_SIZE = 10;
const MEDALS = ['🥇', '🥈', '🥉'];

function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

/** Liefert den Titelnamen zu einem Gesamt-XP-Wert. */
function levelTitle(totalXp) {
  let current = WB_LEVELS[0];
  for (const lv of WB_LEVELS) {
    if (totalXp >= lv.xp) current = lv;
    else break;
  }
  return current.name;
}

/** Zielt die im Befehl angefragte Person an (Standard: Ausführende:r). */
function targetUser(interaction) {
  return interaction.options.getUser('mitglied') || interaction.user;
}

async function handleLevel(interaction, client, guildId) {
  const user = targetUser(interaction);
  const data = await getUserLevelData(client, guildId, user.id);
  const xpNeeded = getXpForLevel((data.level || 0) + 1);
  return reply(
    interaction,
    embed({
      title: `🎯 Level – ${user.username}`,
      color: WB_THEME.accent,
      fields: [
        { name: 'Level', value: `**${data.level}** – ${levelTitle(data.totalXp)}`, inline: true },
        { name: 'XP', value: formatNumber(data.xp, 0), inline: true },
        { name: 'Gesamt-XP', value: formatNumber(data.totalXp, 0), inline: true },
        {
          name: 'Fortschritt',
          value: `${progressBar(data.xp, xpNeeded)} (noch ${formatNumber(Math.max(0, xpNeeded - data.xp), 0)} XP)`,
        },
      ],
    })
  );
}

async function handleProfil(interaction, client, guildId) {
  const user = targetUser(interaction);
  const data = await getUserLevelData(client, guildId, user.id);
  const board = await getLeaderboard(client, guildId, 100);
  const idx = board.findIndex((e) => e.userId === user.id);
  const rank = idx >= 0 ? `#${idx + 1}` : 'über 100';
  const quiz = await getQuizStats(guildId, user.id);
  const participated = quiz?.total || 0;
  const correct = quiz?.correct || 0;
  const accuracy = quiz?.accuracy || 0;
  const xpNeeded = getXpForLevel((data.level || 0) + 1);

  return reply(
    interaction,
    embed({
      title: `📊 Profil – ${user.username}`,
      color: WB_THEME.primary,
      thumbnail: user.displayAvatarURL?.({ size: 128 }),
      fields: [
        { name: 'Level', value: `**${data.level}** – ${levelTitle(data.totalXp)}`, inline: true },
        { name: 'Gesamt-XP', value: formatNumber(data.totalXp, 0), inline: true },
        { name: 'Rang', value: rank, inline: true },
        {
          name: 'Fortschritt',
          value: `${progressBar(data.xp, xpNeeded)} (noch ${formatNumber(Math.max(0, xpNeeded - data.xp), 0)} XP)`,
        },
        { name: 'Quiz-Teilnahmen', value: `${participated}`, inline: true },
        { name: 'Quiz korrekt', value: `${correct} (${accuracy} %)`, inline: true },
        { name: 'Beste Serie', value: `${quiz?.bestStreak || 0}`, inline: true },
      ],
    })
  );
}

async function handleRangliste(interaction, client, guildId) {
  const requested = Math.max(1, interaction.options.getInteger('seite') || 1);
  const board = await getLeaderboard(client, guildId, 100);
  if (!board.length) {
    return reply(interaction, warn('Noch keine XP-Einträge vorhanden.'));
  }
  const pages = Math.max(1, Math.ceil(board.length / PAGE_SIZE));
  const safePage = Math.min(requested, pages);
  const start = (safePage - 1) * PAGE_SIZE;
  const lines = board.slice(start, start + PAGE_SIZE).map((r, i) => {
    const rank = start + i + 1;
    const badge = MEDALS[rank - 1] || `\`${rank}.\``;
    return `${badge} <@${r.userId}> — **${formatNumber(r.totalXp, 0)} XP** • Level ${r.level}`;
  });

  return reply(
    interaction,
    embed({
      title: `🏅 XP-Rangliste – Seite ${safePage}/${pages}`,
      description: lines.join('\n'),
      color: WB_THEME.accent,
    })
  );
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('XP, Level und Ranglisten');
    g.addSubcommand((s) =>
      s
        .setName('level')
        .setDescription('Zeigt Level und XP eines Mitglieds')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied (Standard: du selbst)'))
    );
    g.addSubcommand((s) =>
      s
        .setName('profil')
        .setDescription('Zeigt das vollständige Profil eines Mitglieds')
        .addUserOption((o) => o.setName('mitglied').setDescription('Mitglied (Standard: du selbst)'))
    );
    g.addSubcommand((s) =>
      s
        .setName('rangliste')
        .setDescription('Zeigt die XP-Rangliste')
        .addIntegerOption((o) => o.setName('seite').setDescription('Seite (Standard: 1)').setMinValue(1))
    );
    return g;
  },

  async handle(interaction, client, sub, guildConfig) {
    const guildId = interaction.guildId;
    if (!(await isEnabled(guildId, MODULE))) {
      guildConfig; // Modul deaktiviert → Konfiguration über /weitblick admin
    }
    try {
      const leveling = await getLevelingConfig(client, guildId);
      if (!leveling?.enabled) {
        return reply(interaction, warn('Das Level-System ist auf diesem Server deaktiviert.'));
      }
      switch (sub) {
        case 'level':
          return await handleLevel(interaction, client, guildId);
        case 'profil':
          return await handleProfil(interaction, client, guildId);
        case 'rangliste':
          return await handleRangliste(interaction, client, guildId);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][xp] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error(`Aktion fehlgeschlagen: ${err.message}`));
    }
  },
};

export { MODULE };
