// voice.js — Gruppe "sprachraum": Join-to-Create, temporäre Räume mit
// Besitzerrechten und ein Control-Panel (Buttons/Modals/Selects).
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  UserSelectMenuBuilder,
  ChannelType,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, error, warn } from '../../../utils/wbEmbeds.js';
import { denyEmbed, isOwner, hasAdminPermission } from '../../../utils/wbPermission.js';
import { getModule, setMany } from '../../../services/wbConfig.js';
import { countTempVoice } from '../../../services/weitblickService.js';
import { WB_THEME } from '../../../config/weitblick.js';
import { truncate } from '../../../utils/wbHelpers.js';
import { logger } from '../../../utils/logger.js';

const group = 'sprachraum';
const MODULE = 'voice';

const CTRL_PREFIX = 'wb_voice_ctrl';
const MODAL_PREFIX = 'wb_voice_modal';
const INVITE_SELECT = 'wb_voice_invite';
const KICK_SELECT = 'wb_voice_kick';
const TRANSFER_SELECT = 'wb_voice_transfer';

const LABELS = {
  hubChannelId: 'Hub-Kanal',
  categoryId: 'Kategorie',
  panelChannelId: 'Fallback-Panelkanal',
  defaultLimit: 'Standard-Limit',
  roomNameTemplate: 'Namensvorlage',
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

/**
 * Baut das Control-Panel (Embed + Buttons + User-Selects) für einen Sprachraum.
 * Wird auch vom voiceStateUpdate-Event genutzt.
 */
export function buildControlPanel(channelId, ownerId) {
  const btn = (action, label, style, emoji) =>
    new ButtonBuilder()
      .setCustomId(`${CTRL_PREFIX}:${action}:${channelId}`)
      .setLabel(label)
      .setStyle(style)
      .setEmoji(emoji);

  const row1 = new ActionRowBuilder().addComponents(
    btn('rename', 'Umbenennen', ButtonStyle.Secondary, '✏️'),
    btn('limit', 'Limit', ButtonStyle.Secondary, '👥'),
    btn('lock', 'Sperren', ButtonStyle.Danger, '🔒'),
    btn('unlock', 'Entsperren', ButtonStyle.Success, '🔓'),
    btn('private', 'Privat', ButtonStyle.Danger, '🙈')
  );
  const row2 = new ActionRowBuilder().addComponents(
    btn('public', 'Öffentlich', ButtonStyle.Success, '🌍'),
    btn('delete', 'Löschen', ButtonStyle.Danger, '🗑️')
  );

  const select = (customId, placeholder) =>
    new UserSelectMenuBuilder()
      .setCustomId(`${customId}:${channelId}`)
      .setPlaceholder(placeholder)
      .setMinValues(1)
      .setMaxValues(1);

  const row3 = new ActionRowBuilder().addComponents(select(INVITE_SELECT, 'Nutzer einladen'));
  const row4 = new ActionRowBuilder().addComponents(select(KICK_SELECT, 'Nutzer entfernen'));
  const row5 = new ActionRowBuilder().addComponents(select(TRANSFER_SELECT, 'Besitz übertragen'));

  const panel = embed({
    title: '🎛️ Sprachraum-Steuerung',
    description: `**Besitzer:** <@${ownerId}>\n\nNutze die Buttons und Menüs, um deinen Raum zu verwalten.`,
    color: WB_THEME.primary,
  });

  return { embeds: [panel], components: [row1, row2, row3, row4, row5] };
}

/** Postet das Control-Panel: zuerst im Sprachkanal, sonst im Fallback-Panelkanal. */
export async function postControlPanel(guild, channel, ownerId, cfg) {
  const panel = buildControlPanel(channel.id, ownerId);

  try {
    await channel.send({ content: `<@${ownerId}>`, ...panel });
    return true;
  } catch {
    /* Sprachkanal ohne Text-Chat – Fallback versuchen */
  }

  if (cfg.panelChannelId) {
    const fallback = await fetchChannel(guild, cfg.panelChannelId);
    if (fallback && fallback.isTextBased?.()) {
      try {
        await fallback.send({
          content: `<@${ownerId}> – dein temporärer Sprachraum **${truncate(channel.name, 100)}**:`,
          ...panel,
        });
        return true;
      } catch {
        /* ignorieren */
      }
    }
  }

  logger.warn(`[Weitblick][sprachraum] Control-Panel für Sprachkanal ${channel.id} konnte nicht gesendet werden.`);
  return false;
}

function renderValue(guild, key, value) {
  switch (key) {
    case 'hubChannelId':
    case 'categoryId':
    case 'panelChannelId':
      return value ? `<#${value}>` : '—';
    default:
      return String(value);
  }
}

async function handleSetup(interaction, guildId) {
  const hubChannel = interaction.options.getChannel('hub_kanal');
  const category = interaction.options.getChannel('kategorie');
  const panelChannel = interaction.options.getChannel('panel_kanal');
  const defaultLimit = interaction.options.getInteger('standard_limit');
  const nameTemplate = interaction.options.getString('namen_vorlage');

  const entries = {};
  if (hubChannel) {
    if (category && category.id === hubChannel.id) {
      return reply(interaction, warn('Der Hub-Kanal und die Kategorie dürfen nicht identisch sein.'));
    }
    entries.hubChannelId = hubChannel.id;
  }
  if (category) entries.categoryId = category.id;
  if (panelChannel) entries.panelChannelId = panelChannel.id;
  if (defaultLimit !== null) entries.defaultLimit = defaultLimit;
  if (nameTemplate) entries.roomNameTemplate = nameTemplate;

  if (!Object.keys(entries).length) {
    return reply(interaction, warn('Es wurden keine Werte zum Speichern übergeben.'));
  }

  await setMany(guildId, MODULE, { ...entries, enabled: true });

  const fields = Object.entries(entries).map(([key, value]) => ({
    name: LABELS[key] || key,
    value: renderValue(interaction.guild, key, value),
    inline: true,
  }));

  logger.info('[Weitblick][sprachraum] Konfiguration gespeichert.');
  return reply(interaction, embed({ title: '✅ Sprachraum-Konfiguration gespeichert', fields, timestamp: true }));
}

async function handleStatus(interaction, guildId) {
  const cfg = await getModule(guildId, MODULE);
  const ch = (id) => (id ? `<#${id}>` : '—');
  const active = await countTempVoice(guildId);

  const fields = [
    { name: 'Hub-Kanal', value: ch(cfg.hubChannelId), inline: true },
    { name: 'Kategorie', value: ch(cfg.categoryId), inline: true },
    { name: 'Fallback-Panelkanal', value: ch(cfg.panelChannelId), inline: true },
    { name: 'Standard-Limit', value: `${Number(cfg.defaultLimit) || 0}`, inline: true },
    { name: 'Namensvorlage', value: truncate(cfg.roomNameTemplate || '—', 100), inline: true },
    { name: 'Aktive temporäre Räume', value: String(active), inline: true },
  ];

  return reply(interaction, embed({ title: '⚙️ Sprachraum-Konfiguration', fields, timestamp: true }));
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Sprachkanal-Manager (Join-to-Create) konfigurieren');
    g.addSubcommand((sc) =>
      sc
        .setName('setup')
        .setDescription('Sprachraum-Konfiguration setzen')
        .addChannelOption((o) =>
          o
            .setName('hub_kanal')
            .setDescription('Join-to-Create-Kanal, in dem temporäre Räume entstehen')
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(true)
        )
        .addChannelOption((o) =>
          o.setName('kategorie').setDescription('Kategorie für neue Räume').addChannelTypes(ChannelType.GuildCategory)
        )
        .addChannelOption((o) =>
          o
            .setName('panel_kanal')
            .setDescription('Fallback-Textkanal für das Control-Panel')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
        .addIntegerOption((o) =>
          o
            .setName('standard_limit')
            .setDescription('Standard-Nutzerlimit (0 = unbegrenzt)')
            .setMinValue(0)
            .setMaxValue(99)
        )
        .addStringOption((o) =>
          o.setName('namen_vorlage').setDescription('Namensvorlage für neue Räume, z. B. "{user}s Raum"')
        )
    );
    g.addSubcommand((sc) => sc.setName('status').setDescription('Aktuelle Sprachraum-Konfiguration anzeigen'));
    return g;
  },

  async handle(interaction, client, sub) {
    if (!isOwner(interaction.user?.id) && !hasAdminPermission(interaction.member)) {
      return reply(interaction, denyEmbed('Nur Administratoren können die Sprachraum-Konfiguration verwalten.'));
    }
    const guildId = interaction.guildId;

    try {
      switch (sub) {
        case 'setup':
          return await handleSetup(interaction, guildId);
        case 'status':
          return await handleStatus(interaction, guildId);
        default:
          return reply(interaction, warn('Unbekanntes Unterkommando.'));
      }
    } catch (err) {
      logger.error(`[Weitblick][sprachraum] ${sub}: ${err.stack || err.message}`);
      return reply(interaction, error('Beim Verarbeiten ist ein Fehler aufgetreten. Bitte versuche es erneut.'));
    }
  },
};

export { MODULE, CTRL_PREFIX, MODAL_PREFIX, INVITE_SELECT, KICK_SELECT, TRANSFER_SELECT };
