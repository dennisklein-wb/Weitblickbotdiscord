// social.js — Gruppe(n) für die Social-Community:
//   /weitblick social      → vorschlag | diskussion | dashboard
//   /weitblick geburtstag  → set | liste | entfernen
//   /weitblick rollen      → panel | add | entfernen
// Vertrag je Eintrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }
//
// Vorschläge, Geburtstage und Reaction-Roles werden im Key-Value-Speicher abgelegt.

import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info, warn } from '../../../utils/wbEmbeds.js';
import { truncate } from '../../../utils/wbHelpers.js';
import { hasAdminPermission, denyEmbed } from '../../../utils/wbPermission.js';
import { get as getConfig, getModule, set as setConfig, isEnabled } from '../../../services/wbConfig.js';
import {
  createSuggestion, updateSuggestion,
  setBirthday, removeBirthday, listBirthdays, getBirthdaysByDay, listSuggestions,
} from '../../../services/weitblickService.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { logger } from '../../../utils/logger.js';

const MODULE = 'social';
const STATUSES = ['offen', 'geplant', 'umgesetzt', 'abgelehnt'];
const STATUS_LABELS = { offen: 'Offen', geplant: 'Geplant', umgesetzt: 'Umgesetzt', abgelehnt: 'Abgelehnt' };
const STATUS_COLORS = { offen: WB_THEME.info, geplant: WB_THEME.warning, umgesetzt: WB_THEME.success, abgelehnt: WB_THEME.danger };

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

function isTeam(interaction) {
  return hasAdminPermission(interaction.member);
}

async function readRoles(guildId) {
  const roles = await getConfig(guildId, MODULE, 'reactionRoles', []);
  return Array.isArray(roles) ? roles : [];
}

/* ------------------------------- Embeds ---------------------------------- */

/** Baut das Embed eines Vorschlags. */
export function suggestionEmbed(suggestion) {
  return embed({
    title: `Vorschlag #${suggestion.id}`,
    description: truncate(suggestion.content, 3800),
    color: STATUS_COLORS[suggestion.status] || WB_THEME.primary,
    fields: [
      { name: 'Autor', value: `<@${suggestion.userId}>`, inline: true },
      { name: 'Status', value: STATUS_LABELS[suggestion.status] || suggestion.status, inline: true },
      { name: 'Stimmen', value: `Dafür: ${suggestion.upvotes} · Dagegen: ${suggestion.downvotes}`, inline: true },
    ],
  });
}

/** Baut die Buttons eines Vorschlags (Abstimmung + Status). */
export function suggestionComponents(id) {
  const voteRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`suggestion_vote:up:${id}`).setLabel('Dafür').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`suggestion_vote:down:${id}`).setLabel('Dagegen').setStyle(ButtonStyle.Danger),
  );
  const statusRow = new ActionRowBuilder().addComponents(
    ...STATUSES.map((s) => new ButtonBuilder()
      .setCustomId(`suggestion_status:${id}:${s}`)
      .setLabel(STATUS_LABELS[s])
      .setStyle(ButtonStyle.Secondary)),
  );
  return [voteRow, statusRow];
}

/* --------------------------- Vorschlag-Subcommand ------------------------ */

async function handleVorschlag(interaction) {
  const guildId = interaction.guildId;
  if (!(await isEnabled(guildId, MODULE))) {
    return reply(interaction, { embeds: [warn('Das Modul **social** ist derzeit deaktiviert.')] });
  }
  const content = interaction.options.getString('text', true);
  const channelId = await getConfig(guildId, MODULE, 'suggestionChannel', null);
  if (!channelId) {
    return reply(interaction, { embeds: [error('Es ist kein Vorschlagskanal konfiguriert. Bitte an das Team wenden.')] });
  }
  const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    return reply(interaction, { embeds: [error('Der Vorschlagskanal ist ungültig.')] });
  }

  const suggestion = await createSuggestion(guildId, { userId: interaction.user.id, content });
  const msg = await channel.send({ embeds: [suggestionEmbed(suggestion)], components: suggestionComponents(suggestion.id) });
  await updateSuggestion(guildId, suggestion.id, { messageId: msg.id });

  return reply(interaction, { embeds: [success(`Dein Vorschlag wurde eingereicht: ${msg.url}`, 'Vorschlag erstellt')] });
}

/* --------------------------- Geburtstag-Subcommands ---------------------- */

async function handleBirthdaySet(interaction) {
  const day = interaction.options.getInteger('tag', true);
  const month = interaction.options.getInteger('monat', true);
  const year = interaction.options.getInteger('jahr');
  await setBirthday(interaction.guildId, interaction.user.id, { day, month, year });
  const jahrText = year ? ` ${year}` : '';
  return reply(interaction, { embeds: [success(`Dein Geburtstag wurde auf **${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${jahrText}** gespeichert.`)] });
}

async function handleBirthdayList(interaction) {
  const rows = await listBirthdays(interaction.guildId);
  if (!rows.length) return reply(interaction, { embeds: [info('Es sind noch keine Geburtstage eingetragen.')] });
  const lines = rows.map((r) => {
    const jahr = r.year ? `.${r.year}` : '';
    return `**${String(r.day).padStart(2, '0')}.${String(r.month).padStart(2, '0')}${jahr}** — <@${r.userId}>`;
  });
  return reply(interaction, { embeds: [embed({ title: 'Geburtstage', description: truncate(lines.join('\n'), 4000), color: WB_THEME.accent })] });
}

async function handleBirthdayRemove(interaction) {
  const removed = await removeBirthday(interaction.guildId, interaction.user.id);
  return reply(interaction, { embeds: [removed ? success('Dein Geburtstag wurde entfernt.') : info('Es war kein Geburtstag eingetragen.')] });
}

/* ------------------------------ Rollen-Subcommands ----------------------- */

async function handleRoleAdd(interaction) {
  const guildId = interaction.guildId;
  const role = interaction.options.getRole('rolle', true);
  const label = interaction.options.getString('label', true);
  const roles = await readRoles(guildId);
  if (role.id === interaction.guildId) return reply(interaction, { embeds: [error('Die @everyone-Rolle kann nicht verwendet werden.')] });
  if (roles.some((r) => r.id === role.id)) return reply(interaction, { embeds: [info('Diese Rolle ist bereits in der Auswahl.')] });
  if (roles.length >= 25) return reply(interaction, { embeds: [error('Maximal 25 Rollen möglich.')] });
  roles.push({ id: role.id, label });
  await setConfig(guildId, MODULE, 'reactionRoles', roles);
  return reply(interaction, { embeds: [success(`Rolle <@&${role.id}> als **${label}** hinzugefügt.`)] });
}

async function handleRoleRemove(interaction) {
  const guildId = interaction.guildId;
  const role = interaction.options.getRole('rolle', true);
  const roles = await readRoles(guildId);
  await setConfig(guildId, MODULE, 'reactionRoles', roles.filter((r) => r.id !== role.id));
  return reply(interaction, { embeds: [success(`Rolle <@&${role.id}> aus der Auswahl entfernt.`)] });
}

async function handleRolePanel(interaction) {
  const roles = await readRoles(interaction.guildId);
  if (!roles.length) {
    return reply(interaction, { embeds: [error('Es sind noch keine Rollen konfiguriert. Nutze `/weitblick rollen add`.')] });
  }
  const menu = new StringSelectMenuBuilder()
    .setCustomId('social_role_select')
    .setPlaceholder('Wähle deine Rollen …')
    .setMinValues(0)
    .setMaxValues(roles.length)
    .addOptions(roles.slice(0, 25).map((r) => ({ label: truncate(r.label, 100), value: r.id })));
  const panelEmbed = embed({
    title: 'Rollen-Auswahl',
    description: 'Wähle die Rollen, die du erhalten möchtest.\nErneutes Auswählen/Auslassen entfernt die Rolle wieder.',
    color: WB_THEME.primary,
  });
  return reply(interaction, { embeds: [panelEmbed], components: [new ActionRowBuilder().addComponents(menu)] });
}

/* ------------------------------ Social-Dashboard ------------------------- */

async function handleDashboard(interaction) {
  if (!isTeam(interaction)) return reply(interaction, { embeds: [denyEmbed()] });
  const guildId = interaction.guildId;
  const cfg = await getModule(guildId, MODULE);
  const ch = (id) => (id ? `<#${id}>` : '_nicht gesetzt_');
  const roles = Array.isArray(cfg.reactionRoles) ? cfg.reactionRoles : [];
  const suggestionCount = (await listSuggestions(guildId)).length;
  const birthdayCount = (await listBirthdays(guildId)).length;

  return reply(interaction, {
    embeds: [embed({
      title: 'Social-Community – Dashboard',
      color: WB_THEME.primary,
      fields: [
        { name: 'Status', value: cfg.enabled === false ? 'deaktiviert' : 'aktiv', inline: true },
        { name: 'Vorschlagskanal', value: ch(cfg.suggestionChannel), inline: true },
        { name: 'Geburtstagskanal', value: ch(cfg.birthdayChannel), inline: true },
        { name: 'Meme-Kanal', value: ch(cfg.memeChannel), inline: true },
        { name: 'Media-Kanal', value: ch(cfg.mediaChannel), inline: true },
        { name: 'Reaction-Rollen', value: `${roles.length} konfiguriert`, inline: true },
        { name: 'Vorschläge', value: `${suggestionCount}`, inline: true },
        { name: 'Geburtstage', value: `${birthdayCount}`, inline: true },
      ],
    })],
  });
}

/* -------------------------------- Diskussion ----------------------------- */

async function handleDiskussion(interaction) {
  const thema = interaction.options.getString('thema', true);
  const channel = interaction.channel;
  if (!channel || typeof channel.threads?.create !== 'function') {
    return reply(interaction, { embeds: [error('In diesem Kanal können keine Threads erstellt werden.')] });
  }

  let thread;
  try {
    thread = await channel.threads.create({ name: truncate(thema, 90), autoArchiveDuration: 1440, reason: `Diskussion von ${interaction.user.tag}` });
  } catch {
    return reply(interaction, { embeds: [error('Der Thread konnte nicht erstellt werden (fehlende Rechte?).')] });
  }

  await thread.send({
    content: `**Diskussion:** ${thema}\n\nStarten wir den Austausch! Gestartet von <@${interaction.user.id}>.`,
    embeds: [embed({ title: 'Offene Diskussion', description: 'Bitte bleibt sachlich, respektvoll und beim Thema.', color: WB_THEME.primary })],
  }).catch(() => {});

  return reply(interaction, { embeds: [success(`Diskussion erstellt: <#${thread.id}>`)] });
}

/* ------------------------------ Hintergrundjob --------------------------- */

/** Ermittelt aktuelles Datum (Tag/Monat) in der Server-Zeitzone. */
function currentDayMonth() {
  const parts = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }).formatToParts(new Date());
  return { day: Number(parts.find((p) => p.type === 'day').value), month: Number(parts.find((p) => p.type === 'month').value) };
}

/** Täglicher Geburtstags-Job (Glückwünsche). */
export async function runSocialBirthdays(client) {
  const { day, month } = currentDayMonth();
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!(await isEnabled(guild.id, MODULE))) continue;
      const channelId = await getConfig(guild.id, MODULE, 'birthdayChannel', null);
      if (!channelId) continue;

      const rows = await getBirthdaysByDay(guild.id, day, month);
      if (!rows.length) continue;

      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel || !channel.isTextBased()) continue;

      const mentions = rows.map((r) => `<@${r.userId}>`).join(', ');
      const e = embed({
        title: 'Herzlichen Glückwunsch!',
        description: `Heute gratulieren wir: ${mentions}\n\nWir wünschen dir alles Gute für dein neues Lebensjahr!`,
        color: WB_THEME.accent,
      });
      await channel.send({ content: mentions, embeds: [e] }).catch(() => {});
    } catch (err) {
      logger.error(`[Weitblick] Geburtstags-Cron Guild ${guild.id}: ${err.message}`);
    }
  }
}

/* ------------------------------ Gruppen ---------------------------------- */

const socialEntry = {
  group: 'social',
  build(g) {
    g.setName('social').setDescription('Social-Community: Vorschläge, Diskussionen, Dashboard');
    g.addSubcommand((s) => s.setName('vorschlag').setDescription('Reiche einen Vorschlag für die Community ein')
      .addStringOption((o) => o.setName('text').setDescription('Dein Vorschlag').setRequired(true).setMaxLength(1000)));
    g.addSubcommand((s) => s.setName('diskussion').setDescription('Startet eine Diskussion in einem neuen Thread')
      .addStringOption((o) => o.setName('thema').setDescription('Das Thema der Diskussion').setRequired(true).setMaxLength(200)));
    g.addSubcommand((s) => s.setName('dashboard').setDescription('Konfiguration & Kanäle anzeigen (Team)'));
    return g;
  },
  async handle(interaction, client, sub) {
    switch (sub) {
      case 'vorschlag': return handleVorschlag(interaction);
      case 'diskussion': return handleDiskussion(interaction);
      case 'dashboard': return handleDashboard(interaction);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};

const birthdayEntry = {
  group: 'geburtstag',
  build(g) {
    g.setName('geburtstag').setDescription('Geburtstage verwalten');
    g.addSubcommand((s) => s.setName('set').setDescription('Deinen Geburtstag eintragen')
      .addIntegerOption((o) => o.setName('tag').setDescription('Tag (1–31)').setRequired(true).setMinValue(1).setMaxValue(31))
      .addIntegerOption((o) => o.setName('monat').setDescription('Monat (1–12)').setRequired(true).setMinValue(1).setMaxValue(12))
      .addIntegerOption((o) => o.setName('jahr').setDescription('Geburtsjahr (optional)').setRequired(false).setMinValue(1900).setMaxValue(2020)));
    g.addSubcommand((s) => s.setName('liste').setDescription('Alle eingetragenen Geburtstage anzeigen'));
    g.addSubcommand((s) => s.setName('entfernen').setDescription('Deinen Geburtstag entfernen'));
    return g;
  },
  async handle(interaction, client, sub) {
    switch (sub) {
      case 'set': return handleBirthdaySet(interaction);
      case 'liste': return handleBirthdayList(interaction);
      case 'entfernen': return handleBirthdayRemove(interaction);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};

const roleEntry = {
  group: 'rollen',
  build(g) {
    g.setName('rollen').setDescription('Selbst zuweisbare Rollen verwalten (Team)');
    g.addSubcommand((s) => s.setName('panel').setDescription('Rollen-Auswahl posten'));
    g.addSubcommand((s) => s.setName('add').setDescription('Eine Rolle zur Auswahl hinzufügen')
      .addRoleOption((o) => o.setName('rolle').setDescription('Die Rolle').setRequired(true))
      .addStringOption((o) => o.setName('label').setDescription('Anzeigename').setRequired(true).setMaxLength(80)));
    g.addSubcommand((s) => s.setName('entfernen').setDescription('Eine Rolle aus der Auswahl entfernen')
      .addRoleOption((o) => o.setName('rolle').setDescription('Die Rolle').setRequired(true)));
    return g;
  },
  async handle(interaction, client, sub) {
    if (!isTeam(interaction)) return reply(interaction, { embeds: [denyEmbed()] });
    switch (sub) {
      case 'panel': return handleRolePanel(interaction);
      case 'add': return handleRoleAdd(interaction);
      case 'entfernen': return handleRoleRemove(interaction);
      default: return reply(interaction, { embeds: [warn('Unbekanntes Unterkommando.')] });
    }
  },
};

export default [socialEntry, birthdayEntry, roleEntry];

export { MODULE, STATUSES, STATUS_LABELS, STATUS_COLORS, isTeam };
