'use strict';

/**
 * Modul "voice" – Sprachkanal-Manager.
 * Join-to-Create, temporäre Räume mit Besitzerrechten sowie ein
 * Control-Panel (Buttons/Modals/Selects) zur Verwaltung.
 */

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  UserSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionFlagsBits,
  MessageFlags,
  Events,
} = require('discord.js');

const { hasAdminPermission, denyEmbed } = require('../../core/permissions');
const { embed, success, error, warn } = require('../../utils/embeds');
const { truncate } = require('../../utils/helpers');

const MODULE = 'voice';
const CTRL_PREFIX = 'voice_ctrl';
const MODAL_PREFIX = 'voice_modal';
const INVITE_SELECT = 'voice_invite_select';
const KICK_SELECT = 'voice_kick_select';
const TRANSFER_SELECT = 'voice_transfer_select';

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

/** Liest den temp_voice-Eintrag zu einem Kanal. */
async function getTempVoice(client, channelId) {
  return await client.db.prepare('SELECT * FROM temp_voice WHERE channel_id = ?').get(channelId);
}

/** Autorisierung: Besitzer oder Admin. Sendet bei Ablehnung eine Ephemeral-Nachricht. */
async function authorize(client, interaction, row) {
  if (interaction.user.id === row.owner_id) return true;
  if (hasAdminPermission(interaction.member)) return true;
  await interaction
    .reply({
      embeds: [denyEmbed(client, 'Nur der Besitzer des Raums oder ein Admin kann diesen Raum steuern.')],
      flags: MessageFlags.Ephemeral,
    })
    .catch(() => {});
  return false;
}

/** Baut das Control-Panel (Embed + Buttons + User-Selects). */
function buildControlPanel(client, channelId, ownerId) {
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
    color: client.theme.primary,
  });

  return { embeds: [panel], components: [row1, row2, row3, row4, row5] };
}

/** Postet das Control-Panel: zuerst im Sprachkanal, sonst im Fallback-Panelkanal. */
async function postControlPanel(client, guild, channel, ownerId, cfg) {
  const panel = buildControlPanel(client, channel.id, ownerId);

  try {
    await channel.send({ content: `<@${ownerId}>`, ...panel });
    return;
  } catch {
    /* Sprachkanal ohne Text-Chat – Fallback versuchen */
  }

  if (cfg.panelChannel) {
    const fallback = await fetchChannel(guild, cfg.panelChannel);
    if (fallback && fallback.isTextBased?.()) {
      try {
        await fallback.send({
          content: `<@${ownerId}> – dein temporärer Sprachraum **${truncate(channel.name, 100)}**:`,
          ...panel,
        });
        return;
      } catch {
        /* ignorieren */
      }
    }
  }

  client.logger?.warn?.(`voice: Control-Panel für Sprachkanal ${channel.id} konnte nicht gesendet werden.`);
}

/** Erstellt einen temporären Sprachkanal und verschiebt das Mitglied. */
async function createTempChannel(client, guild, member, cfg) {
  try {
    const template = cfg.roomNameTemplate || '🔊 {user}s Raum';
    const name = truncate(template.replace(/\{user\}/g, member.displayName), 100);
    const limit = Math.max(0, Math.min(99, Number(cfg.defaultLimit) || 0));

    const channel = await guild.channels.create({
      name,
      type: ChannelType.GuildVoice,
      parent: cfg.category || undefined,
      userLimit: limit,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect],
        },
        {
          id: member.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.MoveMembers,
          ],
        },
      ],
      reason: `Temporärer Sprachkanal für ${member.user?.tag || member.id}`,
    });

    await client.db
      .prepare(
        'INSERT INTO temp_voice (channel_id, guild_id, owner_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (channel_id) DO UPDATE SET guild_id = excluded.guild_id, owner_id = excluded.owner_id, created_at = excluded.created_at'
      )
      .run(channel.id, guild.id, member.id, Date.now());

    // Mitglied sofort in den neuen Kanal verschieben
    try {
      await member.voice.setChannel(channel, 'Eigener temporärer Raum');
    } catch {
      /* Verschieben ggf. fehlgeschlagen – Mitglied kann manuell wechseln */
    }

    await postControlPanel(client, guild, channel, member.id, cfg);
  } catch (err) {
    client.logger?.error?.(`voice.createTempChannel: ${err.stack || err.message}`);
  }
}

/** Löscht einen leeren temporären Kanal und entfernt den DB-Eintrag. */
async function cleanupTempChannel(client, guild, channelId) {
  try {
    const row = await getTempVoice(client, channelId);
    if (!row) return;

    const channel = await fetchChannel(guild, channelId);
    if (channel && channel.members.size === 0) {
      await client.db.prepare('DELETE FROM temp_voice WHERE channel_id = ?').run(channelId);
      await channel.delete('Temporärer Sprachkanal ist leer').catch(() => {});
    } else if (!channel) {
      // Kanal existiert nicht mehr -> Eintrag bereinigen
      await client.db.prepare('DELETE FROM temp_voice WHERE channel_id = ?').run(channelId);
    }
  } catch (err) {
    client.logger?.error?.(`voice.cleanupTempChannel: ${err.stack || err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Event: voiceStateUpdate
// ---------------------------------------------------------------------------

async function onVoiceStateUpdate(client, oldState, newState) {
  try {
    const guild = newState.guild || oldState.guild;
    if (!guild) return;
    if (!client.config.isEnabled(guild.id, MODULE)) return;

    const cfg = client.config.getModule(guild.id, MODULE);
    if (!cfg.hubChannel) return;

    const member = newState.member || oldState.member;

    // Join in den Hub -> neuen Raum erstellen
    if (newState.channelId && newState.channelId === cfg.hubChannel && oldState.channelId !== cfg.hubChannel && member) {
      await createTempChannel(client, guild, member, cfg);
    }

    // Verlassen eines temporären Kanals -> ggf. aufräumen
    if (oldState.channelId && oldState.channelId !== cfg.hubChannel) {
      await cleanupTempChannel(client, guild, oldState.channelId);
    }
  } catch (err) {
    client.logger?.error?.(`voice.voiceStateUpdate: ${err.stack || err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Button: Control-Panel
// ---------------------------------------------------------------------------

async function onControlButton(client, interaction) {
  try {
    const [, action, channelId] = interaction.customId.split(':');
    const row = await getTempVoice(client, channelId);
    if (!row) {
      return interaction.reply({
        embeds: [error('Dieser Sprachkanal ist nicht (mehr) als temporärer Raum registriert.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!(await authorize(client, interaction, row))) return;

    const channel = await fetchChannel(interaction.guild, channelId);
    if (!channel) {
      return interaction.reply({ embeds: [error('Der Sprachkanal wurde nicht gefunden.')], flags: MessageFlags.Ephemeral });
    }

    const everyone = interaction.guild.roles.everyone;

    switch (action) {
      case 'rename': {
        const input = new TextInputBuilder()
          .setCustomId('name')
          .setLabel('Neuer Kanalname')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(100)
          .setValue(truncate(channel.name, 100))
          .setRequired(true);
        const modal = new ModalBuilder()
          .setCustomId(`${MODAL_PREFIX}:rename:${channelId}`)
          .setTitle('Kanal umbenennen')
          .addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }
      case 'limit': {
        const input = new TextInputBuilder()
          .setCustomId('limit')
          .setLabel('Nutzerlimit (0–99)')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(2)
          .setValue(String(channel.userLimit || 0))
          .setRequired(true);
        const modal = new ModalBuilder()
          .setCustomId(`${MODAL_PREFIX}:limit:${channelId}`)
          .setTitle('Nutzerlimit festlegen')
          .addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }
      case 'lock': {
        await channel.permissionOverwrites.edit(everyone, { Connect: false }, { reason: 'Raum gesperrt' });
        return interaction.reply({ embeds: [success('Der Raum ist jetzt gesperrt. 🔒')], flags: MessageFlags.Ephemeral });
      }
      case 'unlock': {
        await channel.permissionOverwrites.edit(everyone, { Connect: true }, { reason: 'Raum entsperrt' });
        return interaction.reply({ embeds: [success('Der Raum ist jetzt entsperrt. 🔓')], flags: MessageFlags.Ephemeral });
      }
      case 'private': {
        await channel.permissionOverwrites.edit(everyone, { Connect: false }, { reason: 'Raum privat' });
        await channel.permissionOverwrites.edit(
          row.owner_id,
          { ViewChannel: true, Connect: true, Speak: true },
          { reason: 'Besitzerrechte' }
        );
        return interaction.reply({ embeds: [success('Der Raum ist jetzt privat. 🙈')], flags: MessageFlags.Ephemeral });
      }
      case 'public': {
        await channel.permissionOverwrites.edit(everyone, { Connect: true }, { reason: 'Raum öffentlich' });
        return interaction.reply({ embeds: [success('Der Raum ist jetzt öffentlich. 🌍')], flags: MessageFlags.Ephemeral });
      }
      case 'delete': {
        await interaction.reply({ embeds: [success('Der Sprachraum wird gelöscht. 🗑️')], flags: MessageFlags.Ephemeral });
        await client.db.prepare('DELETE FROM temp_voice WHERE channel_id = ?').run(channelId);
        await channel.delete('Raum durch Besitzer gelöscht').catch(() => {});
        return;
      }
      default:
        return interaction.reply({ embeds: [error('Unbekannte Aktion.')], flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    return errorReply(client, interaction, err, 'voice.button');
  }
}

// ---------------------------------------------------------------------------
// Modal: Umbenennen / Limit
// ---------------------------------------------------------------------------

async function onControlModal(client, interaction) {
  try {
    const [, action, channelId] = interaction.customId.split(':');
    const row = await getTempVoice(client, channelId);
    if (!row) {
      return interaction.reply({
        embeds: [error('Dieser Sprachkanal ist nicht (mehr) als temporärer Raum registriert.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!(await authorize(client, interaction, row))) return;

    const channel = await fetchChannel(interaction.guild, channelId);
    if (!channel) {
      return interaction.reply({ embeds: [error('Der Sprachkanal wurde nicht gefunden.')], flags: MessageFlags.Ephemeral });
    }

    if (action === 'rename') {
      const name = (interaction.fields.getTextInputValue('name') || '').trim();
      if (!name) {
        return interaction.reply({ embeds: [warn('Bitte gib einen gültigen Namen ein.')], flags: MessageFlags.Ephemeral });
      }
      await channel.setName(truncate(name, 100), 'Kanal umbenannt').catch(() => {});
      return interaction.reply({
        embeds: [success(`Der Raum heißt jetzt **${truncate(name, 100)}**.`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'limit') {
      const raw = (interaction.fields.getTextInputValue('limit') || '').trim();
      const limit = Number.parseInt(raw, 10);
      if (Number.isNaN(limit) || limit < 0 || limit > 99) {
        return interaction.reply({
          embeds: [warn('Ungültiges Limit. Bitte gib eine Zahl zwischen 0 und 99 an.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      await channel.setUserLimit(limit, 'Limit geändert').catch(() => {});
      return interaction.reply({
        embeds: [success(limit === 0 ? 'Das Limit wurde entfernt (unbegrenzt).' : `Das Limit wurde auf **${limit}** gesetzt.`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    return interaction.reply({ embeds: [error('Unbekannte Aktion.')], flags: MessageFlags.Ephemeral });
  } catch (err) {
    return errorReply(client, interaction, err, 'voice.modal');
  }
}

// ---------------------------------------------------------------------------
// User-Selects: einladen / entfernen / übergeben
// ---------------------------------------------------------------------------

async function onControlSelect(client, interaction) {
  try {
    const [base, channelId] = interaction.customId.split(':');
    const row = await getTempVoice(client, channelId);
    if (!row) {
      return interaction.reply({
        embeds: [error('Dieser Sprachkanal ist nicht (mehr) als temporärer Raum registriert.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!(await authorize(client, interaction, row))) return;

    const channel = await fetchChannel(interaction.guild, channelId);
    if (!channel) {
      return interaction.reply({ embeds: [error('Der Sprachkanal wurde nicht gefunden.')], flags: MessageFlags.Ephemeral });
    }

    const targetId = interaction.values[0];

    if (base === INVITE_SELECT) {
      await channel.permissionOverwrites
        .edit(targetId, { ViewChannel: true, Connect: true }, { reason: 'Nutzer eingeladen' })
        .catch(() => {});
      return interaction.reply({
        embeds: [success(`<@${targetId}> darf dem Raum nun beitreten. ✅`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (base === KICK_SELECT) {
      const target = await interaction.guild.members.fetch(targetId).catch(() => null);
      if (target && target.voice && target.voice.channelId === channelId) {
        await target.voice.disconnect('Aus dem Raum entfernt').catch(() => {});
      }
      return interaction.reply({
        embeds: [success(`<@${targetId}> wurde aus dem Raum entfernt. 👢`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (base === TRANSFER_SELECT) {
      // Besitzwechsel nur durch aktuellen Besitzer/Admin (durch authorize bereits geprüft)
      await client.db.prepare('UPDATE temp_voice SET owner_id = ? WHERE channel_id = ?').run(targetId, channelId);

      await channel.permissionOverwrites
        .edit(
          targetId,
          { ManageChannels: true, ViewChannel: true, Connect: true, Speak: true, MoveMembers: true },
          { reason: 'Besitz übertragen' }
        )
        .catch(() => {});

      // Panel mit neuem Besitzer erneut posten
      await channel
        .send({ content: `<@${targetId}> ist jetzt Besitzer dieses Raums.`, ...buildControlPanel(client, channelId, targetId) })
        .catch(() => {});

      return interaction.reply({
        embeds: [success(`Die Besitzrechte wurden an <@${targetId}> übertragen. 👑`)],
        flags: MessageFlags.Ephemeral,
      });
    }

    return interaction.reply({ embeds: [error('Unbekannte Auswahl.')], flags: MessageFlags.Ephemeral });
  } catch (err) {
    return errorReply(client, interaction, err, 'voice.select');
  }
}

/** Einheitliche Fehlerantwort für Interaktionen. */
async function errorReply(client, interaction, err, scope) {
  client.logger?.error?.(`${scope}: ${err.stack || err.message}`);
  const payload = { embeds: [error('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')], flags: MessageFlags.Ephemeral };
  try {
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
    else await interaction.reply(payload);
  } catch {
    /* ignorieren */
  }
}

// ---------------------------------------------------------------------------
// Command: /sprachraum
// ---------------------------------------------------------------------------

const data = new SlashCommandBuilder()
  .setName('sprachraum')
  .setDescription('Sprachkanal-Manager (Join-to-Create) konfigurieren')
  .addSubcommand((sc) =>
    sc
      .setName('setup')
      .setDescription('Voice-Konfiguration setzen')
      .addChannelOption((o) =>
        o
          .setName('hub_channel')
          .setDescription('Join-to-Create-Kanal, in dem temporäre Räume entstehen')
          .addChannelTypes(ChannelType.GuildVoice)
          .setRequired(true)
      )
      .addChannelOption((o) =>
        o.setName('category').setDescription('Kategorie für neue Räume').addChannelTypes(ChannelType.GuildCategory)
      )
      .addChannelOption((o) =>
        o
          .setName('panel_channel')
          .setDescription('Fallback-Textkanal für das Control-Panel')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
      .addIntegerOption((o) =>
        o
          .setName('default_limit')
          .setDescription('Standard-Nutzerlimit (0 = unbegrenzt)')
          .setMinValue(0)
          .setMaxValue(99)
      )
      .addStringOption((o) =>
        o.setName('name_template').setDescription('Namensvorlage für neue Räume, z. B. "{user}s Raum"')
      )
  )
  .addSubcommand((sc) => sc.setName('status').setDescription('Aktuelle Voice-Konfiguration anzeigen'));

async function handleSetup(client, interaction) {
  const hubChannel = interaction.options.getChannel('hub_channel');
  const category = interaction.options.getChannel('category');
  const panelChannel = interaction.options.getChannel('panel_channel');
  const defaultLimit = interaction.options.getInteger('default_limit');
  const nameTemplate = interaction.options.getString('name_template');

  const entries = {};
  if (hubChannel) {
    entries.hubChannel = hubChannel.id;
    // Vermeiden, dass der Hub selbst als Kategorie gesetzt wird
    if (category && category.id === hubChannel.id) {
      return interaction.reply({
        embeds: [warn('Der Hub-Kanal und die Kategorie dürfen nicht identisch sein.')],
        flags: MessageFlags.Ephemeral,
      });
    }
  }
  if (category) entries.category = category.id;
  if (panelChannel) entries.panelChannel = panelChannel.id;
  if (defaultLimit !== null) entries.defaultLimit = defaultLimit;
  if (nameTemplate) entries.roomNameTemplate = nameTemplate;

  await client.config.setMany(interaction.guildId, MODULE, entries);

  const labels = {
    hubChannel: 'Hub-Kanal',
    category: 'Kategorie',
    panelChannel: 'Fallback-Panelkanal',
    defaultLimit: 'Standard-Limit',
    roomNameTemplate: 'Namensvorlage',
  };
  const fields = Object.entries(entries).map(([key, value]) => ({
    name: labels[key] || key,
    value:
      key === 'hubChannel' || key === 'category' || key === 'panelChannel'
        ? `<#${value}>`
        : String(value),
    inline: true,
  }));

  return interaction.reply({
    embeds: [embed({ title: '✅ Voice-Konfiguration gespeichert', color: client.theme.success, fields, timestamp: true })],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleStatus(client, interaction) {
  const cfg = client.config.getModule(interaction.guildId, MODULE);
  const ch = (id) => (id ? `<#${id}>` : '—');
  const row = await client.db
    .prepare('SELECT COUNT(*) AS n FROM temp_voice WHERE guild_id = ?')
    .get(interaction.guildId);

  const fields = [
    { name: 'Hub-Kanal', value: ch(cfg.hubChannel), inline: true },
    { name: 'Kategorie', value: ch(cfg.category), inline: true },
    { name: 'Fallback-Panelkanal', value: ch(cfg.panelChannel), inline: true },
    { name: 'Standard-Limit', value: `${Number(cfg.defaultLimit) || 0}`, inline: true },
    { name: 'Namensvorlage', value: truncate(cfg.roomNameTemplate || '—', 100), inline: true },
    { name: 'Aktive temporäre Räume', value: String(row?.n || 0), inline: true },
  ];

  return interaction.reply({
    embeds: [embed({ title: '⚙️ Voice-Konfiguration', color: client.theme.primary, fields, timestamp: true })],
    flags: MessageFlags.Ephemeral,
  });
}

async function execute(client, interaction) {
  try {
    if (!hasAdminPermission(interaction.member)) {
      return interaction.reply({
        embeds: [denyEmbed(client, 'Nur Administratoren können die Voice-Konfiguration verwalten.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const sub = interaction.options.getSubcommand();
    if (sub === 'setup') return handleSetup(client, interaction);
    if (sub === 'status') return handleStatus(client, interaction);
    return interaction.reply({ embeds: [error('Unbekanntes Unterkommando.')], flags: MessageFlags.Ephemeral });
  } catch (err) {
    client.logger?.error?.(`voice.command: ${err.stack || err.message}`);
    const payload = { embeds: [error('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')], flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
}

module.exports = {
  name: MODULE,
  commands: [{ data, execute }],
  buttons: [{ customId: CTRL_PREFIX, execute: onControlButton }],
  selects: [
    { customId: INVITE_SELECT, execute: onControlSelect },
    { customId: KICK_SELECT, execute: onControlSelect },
    { customId: TRANSFER_SELECT, execute: onControlSelect },
  ],
  modals: [{ customId: MODAL_PREFIX, execute: onControlModal }],
  events: [{ name: Events.VoiceStateUpdate, execute: onVoiceStateUpdate }],
};
