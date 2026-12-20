// welcome.js — Gruppe "willkommen": Begrüßung, Rollen, Regeln und Logs.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ChannelType,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info, warn } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isOwner, hasAdminPermission } from '../../../utils/wbPermission.js';
import { getModule, set as setConfig, setMany } from '../../../services/wbConfig.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { truncate } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'willkommen';
const MODULE = 'welcome';

const RULES_ACCEPT_ID = 'wb_welcome_rules_accept';
const ROLE_SELECT_ID = 'wb_welcome_role_select';

const LABELS = {
  welcomeChannel: 'Willkommenskanal',
  rulesChannel: 'Regeln-Kanal',
  autoRole: 'Auto-Rolle',
  memberRole: 'Freischaltrolle',
  minAccountAgeDays: 'Mindest-Kontoalter (Tage)',
  dmEnabled: 'Willkommens-DM',
  requireRulesAcceptance: 'Regeln akzeptieren nötig',
};

/** Ephemere Bearbeitung der (bereits verzögerten) Antwort. */
function reply(interaction, embeds) {
  return InteractionHelper.safeEditReply(interaction, { embeds: Array.isArray(embeds) ? embeds : [embeds] });
}

/** Lädt einen Kanal robust über Cache oder Fetch. */
async function fetchChannel(guild, id) {
  if (!id || !guild) return null;
  const cached = guild.channels.cache.get(id);
  if (cached) return cached;
  try {
    return await guild.channels.fetch(id);
  } catch {
    return null;
  }
}

/** Baut das Embed für die Willkommens-DM. */
export function buildWelcomeDm(member, cfg) {
  const fields = [
    {
      name: '🚀 Erste Schritte',
      value: '1. Lies unsere Server-Regeln\n2. Wähle im Rollenmenü deine Interessen\n3. Stell deine Fragen im passenden Kanal',
    },
  ];
  if (cfg.rulesMessage) {
    fields.push({ name: '📜 Regeln', value: truncate(cfg.rulesMessage, 1000) });
  }
  if (cfg.requireRulesAcceptance) {
    fields.push({ name: '✅ Freischaltung', value: 'Bitte akzeptiere die Regeln im Regeln-Kanal, um alle Bereiche freizuschalten.' });
  }
  return embed({
    title: `Willkommen bei ${member.guild.name}!`,
    description: `Schön, dass du dabei bist, <@${member.id}>!`,
    color: WB_THEME.primary,
    thumbnail: member.guild.iconURL({ size: 256 }) || member.user.displayAvatarURL({ size: 256 }),
    fields,
    timestamp: true,
  });
}

function renderValue(guild, key, value) {
  switch (key) {
    case 'welcomeChannel':
    case 'rulesChannel':
      return value ? `<#${value}>` : '—';
    case 'autoRole':
    case 'memberRole':
      return value ? `<@&${value}>` : '—';
    case 'dmEnabled':
    case 'requireRulesAcceptance':
      return value ? 'Aktiv' : 'Inaktiv';
    default:
      return String(value);
  }
}

async function handleSetup(interaction, guildId) {
  const welcomeChannel = interaction.options.getChannel('willkommenskanal');
  const rulesChannel = interaction.options.getChannel('regeln_kanal');
  const autoRole = interaction.options.getRole('auto_rolle');
  const memberRole = interaction.options.getRole('freischaltrolle');
  const minAccountAgeDays = interaction.options.getInteger('min_kontoalter_tage');
  const dmEnabled = interaction.options.getBoolean('dm_aktiv');
  const requireRulesAcceptance = interaction.options.getBoolean('regeln_erforderlich');

  const entries = {};
  if (welcomeChannel) entries.welcomeChannel = welcomeChannel.id;
  if (rulesChannel) entries.rulesChannel = rulesChannel.id;
  if (autoRole) entries.autoRole = autoRole.id;
  if (memberRole) entries.memberRole = memberRole.id;
  if (minAccountAgeDays !== null) entries.minAccountAgeDays = minAccountAgeDays;
  if (dmEnabled !== null) entries.dmEnabled = dmEnabled;
  if (requireRulesAcceptance !== null) entries.requireRulesAcceptance = requireRulesAcceptance;

  if (!Object.keys(entries).length) {
    return reply(interaction, warn('Es wurden keine Werte zum Speichern übergeben.'));
  }

  await setMany(guildId, MODULE, entries);

  const fields = Object.entries(entries).map(([key, value]) => ({
    name: LABELS[key] || key,
    value: renderValue(interaction.guild, key, value),
    inline: true,
  }));

  logger.info('[Weitblick][willkommen] Konfiguration gespeichert.');
  return reply(interaction, embed({ title: '✅ Willkommen-Konfiguration gespeichert', fields, timestamp: true }));
}

async function handleDashboard(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  const ch = (id) => (id ? `<#${id}>` : '—');
  const role = (id) => (id ? `<@&${id}>` : '—');
  const roles = (arr) => (Array.isArray(arr) && arr.length ? arr.map((id) => `<@&${id}>`).join(', ') : '—');
  const flag = (b) => (b ? '✅ Aktiv' : '❌ Inaktiv');

  const fields = [
    { name: 'Willkommenskanal', value: ch(cfg.welcomeChannel), inline: true },
    { name: 'Regeln-Kanal', value: ch(cfg.rulesChannel), inline: true },
    { name: 'Join-Log', value: ch(cfg.joinLogChannel), inline: true },
    { name: 'Leave-Log', value: ch(cfg.leaveLogChannel), inline: true },
    { name: 'Auto-Rolle', value: role(cfg.autoRole), inline: true },
    { name: 'Freischaltrolle', value: role(cfg.memberRole), inline: true },
    { name: 'Interessenrollen', value: roles(cfg.interestRoles) },
    { name: 'Benachrichtigungsrollen', value: roles(cfg.notifyRoles) },
    { name: 'Regeln akzeptieren nötig', value: flag(cfg.requireRulesAcceptance), inline: true },
    { name: 'Willkommens-DM', value: flag(cfg.dmEnabled), inline: true },
    { name: 'Min. Kontoalter', value: `${Number(cfg.minAccountAgeDays) || 0} Tage`, inline: true },
    { name: 'Öffentliche Nachricht', value: truncate(cfg.publicMessage || '—', 300) },
  ];

  return reply(interaction, embed({ title: '⚙️ Willkommen-Konfiguration', fields, timestamp: true }));
}

async function handleTest(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  try {
    await interaction.user.send({ embeds: [buildWelcomeDm(interaction.member, cfg)] });
    return reply(interaction, success('Testnachricht wurde dir per DM gesendet. ✅'));
  } catch {
    return reply(interaction, error('Die DM konnte nicht gesendet werden. Bitte prüfe deine Privatsphäre-Einstellungen.'));
  }
}

async function handleRolePanel(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  const ids = [...new Set([...(cfg.interestRoles || []), ...(cfg.notifyRoles || [])])].filter(Boolean).slice(0, 25);

  const options = [];
  for (const id of ids) {
    const role = interaction.guild.roles.cache.get(id);
    if (!role) continue;
    options.push(
      new StringSelectMenuOptionBuilder()
        .setLabel(truncate(role.name, 100))
        .setValue(role.id)
        .setDescription(truncate(role.name, 100))
    );
  }

  if (!options.length) {
    return reply(interaction, warn('Es sind keine gültigen Interessen- oder Benachrichtigungsrollen konfiguriert. Lege sie zuerst in der Konfiguration fest.'));
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(ROLE_SELECT_ID)
    .setPlaceholder('Rollen auswählen …')
    .setMinValues(0)
    .setMaxValues(options.length)
    .addOptions(options);
  const row = new ActionRowBuilder().addComponents(menu);

  const panel = embed({
    title: '🎭 Selbstrollen',
    description:
      'Wähle deine Interessen und Benachrichtigungen aus dem Menü. Du kannst mehrere Optionen wählen – die Rollen werden sofort zugewiesen bzw. entfernt.',
  });

  await interaction.channel.send({ embeds: [panel], components: [row] });
  return reply(interaction, success('Das Rollenmenü wurde gepostet. ✅'));
}

async function handleRulesPanel(interaction, guildId) {
  const provided = interaction.options.getString('text');
  const cfg = await getModule(guildId, MODULE);
  const text = (provided && provided.trim()) || cfg.rulesMessage || 'Bitte beachte unsere Community-Regeln und sei respektvoll.';

  if (provided && provided.trim()) {
    await setConfig(guildId, MODULE, 'rulesMessage', provided.trim());
  }

  let target = await fetchChannel(interaction.guild, cfg.rulesChannel);
  if (!target || !target.isTextBased?.()) target = interaction.channel;

  const panel = embed({ title: '📜 Server-Regeln', description: text, timestamp: true });
  const button = new ButtonBuilder()
    .setCustomId(RULES_ACCEPT_ID)
    .setLabel('Regeln akzeptieren')
    .setEmoji('✅')
    .setStyle(ButtonStyle.Success);
  const row = new ActionRowBuilder().addComponents(button);

  await target.send({ embeds: [panel], components: [row] });
  return reply(interaction, success(`Das Regeln-Panel wurde in ${target} gepostet. ✅`));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Willkommens- und Mitgliederverwaltung');
    g.addSubcommand((sc) =>
      sc
        .setName('setup')
        .setDescription('Konfiguration der Willkommens-Funktionen setzen')
        .addChannelOption((o) =>
          o
            .setName('willkommenskanal')
            .setDescription('Kanal für öffentliche Willkommensnachrichten')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
        .addChannelOption((o) =>
          o
            .setName('regeln_kanal')
            .setDescription('Kanal für das Regeln-Panel')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
        .addRoleOption((o) => o.setName('auto_rolle').setDescription('Rolle, die bei Beitritt automatisch vergeben wird'))
        .addRoleOption((o) => o.setName('freischaltrolle').setDescription('Freischaltrolle (nach Regeln akzeptieren)'))
        .addIntegerOption((o) =>
          o
            .setName('min_kontoalter_tage')
            .setDescription('Mindest-Kontoalter in Tagen (0 = aus, kein Auto-Kick)')
            .setMinValue(0)
            .setMaxValue(365)
        )
        .addBooleanOption((o) => o.setName('dm_aktiv').setDescription('Willkommens-DM an neue Mitglieder senden'))
        .addBooleanOption((o) => o.setName('regeln_erforderlich').setDescription('Mitglieder müssen die Regeln akzeptieren'))
    );
    g.addSubcommand((sc) => sc.setName('dashboard').setDescription('Aktuelle Willkommens-Konfiguration anzeigen'));
    g.addSubcommand((sc) => sc.setName('test').setDescription('Test-Willkommens-DM an dich senden'));
    g.addSubcommand((sc) => sc.setName('rollen-panel').setDescription('Selbstrollen-Menü in diesem Kanal posten'));
    g.addSubcommand((sc) =>
      sc
        .setName('regeln-panel')
        .setDescription('Regeln-Panel mit Akzeptanz-Button posten')
        .addStringOption((o) => o.setName('text').setDescription('Regeltext (überschreibt die gespeicherte Nachricht)').setMaxLength(4000))
    );
    return g;
  },

  async handle(interaction, client, sub) {
    if (!isOwner(interaction.user?.id) && !hasAdminPermission(interaction.member)) {
      return reply(interaction, denyEmbed('Nur Administratoren können die Willkommens-Konfiguration verwalten.'));
    }
    const guildId = interaction.guildId;

    try {
      switch (sub) {
        case 'setup':
          return await handleSetup(interaction, guildId);
        case 'dashboard':
          return await handleDashboard(interaction, guildId);
        case 'test':
          return await handleTest(interaction, guildId);
        case 'rollen-panel':
          return await handleRolePanel(interaction, guildId);
        case 'regeln-panel':
          return await handleRulesPanel(interaction, guildId);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][willkommen] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.'));
    }
  },
};

export { MODULE, RULES_ACCEPT_ID, ROLE_SELECT_ID };
