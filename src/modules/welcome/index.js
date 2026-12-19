'use strict';

/**
 * Modul "welcome" – Willkommen & Mitgliederverwaltung.
 * Begrüßung (öffentlich + DM), Auto-Rolle, Join/Leave-Logs, Anti-Bot-Hinweis,
 * Regeln-Panel (Freischaltrolle) und Selbstrollen-Menü.
 */

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ChannelType,
  MessageFlags,
  Events,
} = require('discord.js');

const { hasAdminPermission, denyEmbed } = require('../../core/permissions');
const { embed, success, error, info, warn } = require('../../utils/embeds');
const { truncate } = require('../../utils/helpers');

const MODULE = 'welcome';
const RULES_ACCEPT_ID = 'welcome_rules_accept';
const ROLE_SELECT_ID = 'welcome_role_select';

const LABELS = {
  welcomeChannel: 'Willkommenskanal',
  rulesChannel: 'Regeln-Kanal',
  autoRole: 'Auto-Rolle',
  memberRole: 'Freischaltrolle',
  minAccountAgeDays: 'Mindest-Kontoalter (Tage)',
  dmEnabled: 'Willkommens-DM',
  requireRulesAcceptance: 'Regeln akzeptieren nötig',
};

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

/** Formatiert das Kontoalter in Tagen/Stunden. */
function formatAccountAge(createdTimestamp) {
  const ms = Date.now() - createdTimestamp;
  const days = Math.floor(ms / 86400000);
  if (days >= 1) return `${days} Tag${days === 1 ? '' : 'e'}`;
  const hours = Math.max(1, Math.floor(ms / 3600000));
  return `${hours} Stunde${hours === 1 ? '' : 'n'}`;
}

/** Baut das Embed für die Willkommens-DM. */
function buildWelcomeDm(client, member, cfg) {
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
    title: `Willkommen bei ${member.guild.name}! 🎉`,
    description: `Schön, dass du dabei bist, <@${member.id}>!`,
    color: client.theme.primary,
    thumbnail: member.guild.iconURL({ size: 256 }) || member.user.displayAvatarURL({ size: 256 }),
    fields,
    timestamp: true,
  });
}

/** Vergibt eine Rolle still (Fehler werden protokolliert, nicht geworfen). */
async function assignRole(member, roleId, client, scope) {
  try {
    const role = member.guild.roles.cache.get(roleId);
    if (!role) {
      client.logger?.warn?.(`${scope}: Rolle ${roleId} nicht gefunden.`);
      return;
    }
    if (!member.roles.cache.has(roleId)) await member.roles.add(role, 'Automatische Rollenvergabe');
  } catch (err) {
    client.logger?.warn?.(`${scope}: Rolle ${roleId} konnte nicht vergeben werden: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

async function onMemberAdd(client, member) {
  try {
    const guild = member.guild;
    if (!guild) return;
    if (!client.config.isEnabled(guild.id, MODULE)) return;

    const cfg = client.config.getModule(guild.id, MODULE);

    // Rejoin erkennen: gab es bereits einen join/rejoin dieses Nutzers?
    const prior = await client.db
      .prepare("SELECT 1 FROM member_events WHERE guild_id = ? AND user_id = ? AND type IN ('join','rejoin') LIMIT 1")
      .get(guild.id, member.id);
    const isRejoin = !!prior;

    // Ereignis protokollieren
    await client.db
      .prepare('INSERT INTO member_events (guild_id, user_id, type, created_at) VALUES (?, ?, ?, ?)')
      .run(guild.id, member.id, isRejoin ? 'rejoin' : 'join', Date.now());

    // Auto-Rolle vergeben
    if (cfg.autoRole) await assignRole(member, cfg.autoRole, client, 'welcome.guildMemberAdd');

    // Öffentliche Willkommensnachricht
    if (cfg.welcomeChannel) {
      const channel = await fetchChannel(guild, cfg.welcomeChannel);
      if (channel && channel.isTextBased?.()) {
        const template = cfg.publicMessage || 'Willkommen {user} auf {server}! 🎉';
        const text = template
          .replace(/\{user\}/g, `<@${member.id}>`)
          .replace(/\{server\}/g, guild.name);
        const welcomeEmbed = embed({
          title: isRejoin ? '👋 Willkommen zurück!' : '🎉 Willkommen!',
          description: text,
          color: client.theme.primary,
          thumbnail: member.user.displayAvatarURL({ size: 128 }),
          timestamp: true,
        });
        await channel.send({ content: `<@${member.id}>`, embeds: [welcomeEmbed] }).catch(() => {});
      }
    }

    // Willkommens-DM
    if (cfg.dmEnabled) {
      try {
        await member.send({ embeds: [buildWelcomeDm(client, member, cfg)] });
      } catch {
        // DMs geschlossen – optionalen Hinweis im Join-Log posten
        if (cfg.joinLogChannel) {
          const logChannel = await fetchChannel(guild, cfg.joinLogChannel);
          if (logChannel && logChannel.isTextBased?.()) {
            await logChannel
              .send({ embeds: [info(`Die Willkommens-DM an <@${member.id}> konnte nicht zugestellt werden (DMs geschlossen).`, 'ℹ️ DM-Hinweis')] })
              .catch(() => {});
          }
        }
      }
    }

    // Anti-Bot / Kontoalter-Prüfung (kein automatischer Kick)
    const minAge = Number(cfg.minAccountAgeDays) || 0;
    if (minAge > 0) {
      const ageDays = (Date.now() - member.user.createdTimestamp) / 86400000;
      if (ageDays < minAge) {
        if (cfg.joinLogChannel) {
          const logChannel = await fetchChannel(guild, cfg.joinLogChannel);
          if (logChannel && logChannel.isTextBased?.()) {
            await logChannel
              .send({
                embeds: [
                  warn(
                    `Neues Mitglied **${member.user.tag}** (<@${member.id}>) hat ein Kontoalter von nur **${formatAccountAge(
                      member.user.createdTimestamp
                    )}** (Minimum: ${minAge} Tage). Bitte manuell prüfen – es erfolgt kein automatischer Kick.`,
                    '⚠️ Sicherheitshinweis'
                  ),
                ],
              })
              .catch(() => {});
          }
        }
      }
    }
  } catch (err) {
    client.logger?.error?.(`welcome.guildMemberAdd: ${err.stack || err.message}`);
  }
}

async function onMemberRemove(client, member) {
  try {
    const guild = member.guild;
    if (!guild) return;
    if (!client.config.isEnabled(guild.id, MODULE)) return;

    await client.db
      .prepare('INSERT INTO member_events (guild_id, user_id, type, created_at) VALUES (?, ?, ?, ?)')
      .run(guild.id, member.id, 'leave', Date.now());

    const cfg = client.config.getModule(guild.id, MODULE);
    if (!cfg.leaveLogChannel) return;

    const channel = await fetchChannel(guild, cfg.leaveLogChannel);
    if (!channel || !channel.isTextBased?.()) return;

    await channel
      .send({
        embeds: [
          embed({
            title: '👋 Mitglied verlassen',
            description: `**${member.user?.tag || member.displayName || 'Unbekannt'}** (<@${member.id}>) hat den Server verlassen.`,
            color: client.theme.neutral,
            thumbnail: member.user?.displayAvatarURL?.({ size: 128 }) || undefined,
            timestamp: true,
          }),
        ],
      })
      .catch(() => {});
  } catch (err) {
    client.logger?.error?.(`welcome.guildMemberRemove: ${err.stack || err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Interaktionen: Regeln akzeptieren & Selbstrollen
// ---------------------------------------------------------------------------

async function onRulesAccept(client, interaction) {
  try {
    const cfg = client.config.getModule(interaction.guildId, MODULE);
    const member = interaction.member;

    if (!cfg.memberRole) {
      return interaction.reply({
        embeds: [info('Es ist derzeit keine Freischaltrolle konfiguriert. Bitte wende dich an das Team.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (member.roles.cache.has(cfg.memberRole)) {
      return interaction.reply({
        embeds: [info('Du hast die Regeln bereits akzeptiert. ✅', 'Bereits akzeptiert')],
        flags: MessageFlags.Ephemeral,
      });
    }

    await member.roles.add(cfg.memberRole, 'Regeln akzeptiert');
    return interaction.reply({
      embeds: [success('Danke! Du hast die Regeln akzeptiert und erhältst Zugriff. ✅', '📜 Regeln akzeptiert')],
      flags: MessageFlags.Ephemeral,
    });
  } catch (err) {
    client.logger?.error?.(`welcome.rulesAccept: ${err.stack || err.message}`);
    return interaction
      .reply({
        embeds: [error('Die Rolle konnte nicht vergeben werden. Bitte wende dich an das Team.')],
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
  }
}

async function onRoleSelect(client, interaction) {
  try {
    const cfg = client.config.getModule(interaction.guildId, MODULE);
    const member = interaction.member;
    const allRoles = [...new Set([...(cfg.interestRoles || []), ...(cfg.notifyRoles || [])])].filter(Boolean);
    const selected = new Set(interaction.values);
    const added = [];
    const removed = [];

    for (const roleId of allRoles) {
      const has = member.roles.cache.has(roleId);
      if (selected.has(roleId) && !has) {
        try {
          await member.roles.add(roleId);
          added.push(roleId);
        } catch {
          /* Rolle nicht zuweisbar (Hierarchie/Rechte) -> überspringen */
        }
      } else if (!selected.has(roleId) && has) {
        try {
          await member.roles.remove(roleId);
          removed.push(roleId);
        } catch {
          /* überspringen */
        }
      }
    }

    const names = (ids) => ids.map((id) => interaction.guild.roles.cache.get(id)?.name || id).join(', ');
    const parts = [];
    if (added.length) parts.push(`✅ Hinzugefügt: ${names(added)}`);
    if (removed.length) parts.push(`➖ Entfernt: ${names(removed)}`);
    const description = parts.length ? parts.join('\n') : 'Es wurden keine Änderungen vorgenommen.';

    return interaction.reply({
      embeds: [success(description, '🎭 Rollen aktualisiert')],
      flags: MessageFlags.Ephemeral,
    });
  } catch (err) {
    client.logger?.error?.(`welcome.roleSelect: ${err.stack || err.message}`);
    return interaction
      .reply({ embeds: [error('Die Rollen konnten nicht aktualisiert werden.')], flags: MessageFlags.Ephemeral })
      .catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Command: /willkommen
// ---------------------------------------------------------------------------

const data = new SlashCommandBuilder()
  .setName('willkommen')
  .setDescription('Willkommens- und Mitgliederverwaltung')
  .addSubcommand((sc) =>
    sc
      .setName('setup')
      .setDescription('Konfiguration der Willkommens-Funktionen setzen')
      .addChannelOption((o) =>
        o
          .setName('welcome_channel')
          .setDescription('Kanal für öffentliche Willkommensnachrichten')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true)
      )
      .addChannelOption((o) =>
        o
          .setName('rules_channel')
          .setDescription('Kanal für das Regeln-Panel')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
      .addRoleOption((o) => o.setName('auto_role').setDescription('Rolle, die bei Beitritt automatisch vergeben wird'))
      .addRoleOption((o) => o.setName('member_role').setDescription('Freischaltrolle (nach Regeln akzeptieren)'))
      .addIntegerOption((o) =>
        o
          .setName('min_account_age_days')
          .setDescription('Mindest-Kontoalter in Tagen (0 = aus, kein Auto-Kick)')
          .setMinValue(0)
          .setMaxValue(365)
      )
      .addBooleanOption((o) => o.setName('dm_enabled').setDescription('Willkommens-DM an neue Mitglieder senden'))
      .addBooleanOption((o) => o.setName('require_rules_acceptance').setDescription('Mitglieder müssen die Regeln akzeptieren'))
  )
  .addSubcommand((sc) => sc.setName('dashboard').setDescription('Aktuelle Willkommens-Konfiguration anzeigen'))
  .addSubcommand((sc) => sc.setName('test').setDescription('Test-Willkommens-DM an dich senden'))
  .addSubcommand((sc) => sc.setName('rollen-panel').setDescription('Selbstrollen-Menü in diesem Kanal posten'))
  .addSubcommand((sc) =>
    sc
      .setName('regeln-panel')
      .setDescription('Regeln-Panel mit Akzeptanz-Button posten')
      .addStringOption((o) => o.setName('text').setDescription('Regeltext (überschreibt die gespeicherte Nachricht)'))
  );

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

async function handleSetup(client, interaction) {
  const guildId = interaction.guildId;
  const welcomeChannel = interaction.options.getChannel('welcome_channel');
  const rulesChannel = interaction.options.getChannel('rules_channel');
  const autoRole = interaction.options.getRole('auto_role');
  const memberRole = interaction.options.getRole('member_role');
  const minAccountAgeDays = interaction.options.getInteger('min_account_age_days');
  const dmEnabled = interaction.options.getBoolean('dm_enabled');
  const requireRulesAcceptance = interaction.options.getBoolean('require_rules_acceptance');

  const entries = {};
  if (welcomeChannel) entries.welcomeChannel = welcomeChannel.id;
  if (rulesChannel) entries.rulesChannel = rulesChannel.id;
  if (autoRole) entries.autoRole = autoRole.id;
  if (memberRole) entries.memberRole = memberRole.id;
  if (minAccountAgeDays !== null) entries.minAccountAgeDays = minAccountAgeDays;
  if (dmEnabled !== null) entries.dmEnabled = dmEnabled;
  if (requireRulesAcceptance !== null) entries.requireRulesAcceptance = requireRulesAcceptance;

  if (!Object.keys(entries).length) {
    return interaction.reply({ embeds: [warn('Es wurden keine Werte zum Speichern übergeben.')], flags: MessageFlags.Ephemeral });
  }

  await client.config.setMany(guildId, MODULE, entries);

  const fields = Object.entries(entries).map(([key, value]) => ({
    name: LABELS[key] || key,
    value: renderValue(interaction.guild, key, value),
    inline: true,
  }));

  return interaction.reply({
    embeds: [embed({ title: '✅ Willkommen-Konfiguration gespeichert', color: client.theme.success, fields, timestamp: true })],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleDashboard(client, interaction) {
  const cfg = client.config.getModule(interaction.guildId, MODULE);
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

  return interaction.reply({
    embeds: [embed({ title: '⚙️ Willkommen-Konfiguration', color: client.theme.primary, fields, timestamp: true })],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleTest(client, interaction) {
  const cfg = client.config.getModule(interaction.guildId, MODULE);
  try {
    await interaction.user.send({ embeds: [buildWelcomeDm(client, interaction.member, cfg)] });
    return interaction.reply({
      embeds: [success('Testnachricht wurde dir per DM gesendet. ✅')],
      flags: MessageFlags.Ephemeral,
    });
  } catch {
    return interaction.reply({
      embeds: [error('Die DM konnte nicht gesendet werden. Bitte prüfe deine Privatsphäre-Einstellungen.')],
      flags: MessageFlags.Ephemeral,
    });
  }
}

async function handleRolePanel(client, interaction) {
  const cfg = client.config.getModule(interaction.guildId, MODULE);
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
    return interaction.reply({
      embeds: [warn('Es sind keine gültigen Interessen- oder Benachrichtigungsrollen konfiguriert. Lege sie zuerst in der Konfiguration fest.')],
      flags: MessageFlags.Ephemeral,
    });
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
    color: client.theme.primary,
  });

  await interaction.channel.send({ embeds: [panel], components: [row] });
  return interaction.reply({ embeds: [success('Das Rollenmenü wurde gepostet. ✅')], flags: MessageFlags.Ephemeral });
}

async function handleRulesPanel(client, interaction) {
  const provided = interaction.options.getString('text');
  const cfg = client.config.getModule(interaction.guildId, MODULE);
  const text = (provided && provided.trim()) || cfg.rulesMessage || 'Bitte beachte unsere Community-Regeln und sei respektvoll.';

  if (provided && provided.trim()) {
    await client.config.set(interaction.guildId, MODULE, 'rulesMessage', provided.trim());
  }

  let target = await fetchChannel(interaction.guild, cfg.rulesChannel);
  if (!target || !target.isTextBased?.()) target = interaction.channel;

  const panel = embed({ title: '📜 Server-Regeln', description: text, color: client.theme.primary, timestamp: true });
  const button = new ButtonBuilder()
    .setCustomId(RULES_ACCEPT_ID)
    .setLabel('Regeln akzeptieren')
    .setEmoji('✅')
    .setStyle(ButtonStyle.Success);
  const row = new ActionRowBuilder().addComponents(button);

  await target.send({ embeds: [panel], components: [row] });
  return interaction.reply({
    embeds: [success(`Das Regeln-Panel wurde in ${target} gepostet. ✅`)],
    flags: MessageFlags.Ephemeral,
  });
}

async function execute(client, interaction) {
  try {
    if (!hasAdminPermission(interaction.member)) {
      return interaction.reply({
        embeds: [denyEmbed(client, 'Nur Administratoren können die Willkommens-Konfiguration verwalten.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const sub = interaction.options.getSubcommand();
    switch (sub) {
      case 'setup':
        return handleSetup(client, interaction);
      case 'dashboard':
        return handleDashboard(client, interaction);
      case 'test':
        return handleTest(client, interaction);
      case 'rollen-panel':
        return handleRolePanel(client, interaction);
      case 'regeln-panel':
        return handleRulesPanel(client, interaction);
      default:
        return interaction.reply({ embeds: [error('Unbekanntes Unterkommando.')], flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    client.logger?.error?.(`welcome.command: ${err.stack || err.message}`);
    const payload = { embeds: [error('Es ist ein Fehler aufgetreten. Bitte versuche es erneut.')], flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
}

module.exports = {
  name: MODULE,
  commands: [{ data, execute }],
  buttons: [{ customId: RULES_ACCEPT_ID, execute: onRulesAccept }],
  selects: [{ customId: ROLE_SELECT_ID, execute: onRoleSelect }],
  modals: [],
  events: [
    { name: Events.GuildMemberAdd, execute: onMemberAdd },
    { name: Events.GuildMemberRemove, execute: onMemberRemove },
  ],
};
