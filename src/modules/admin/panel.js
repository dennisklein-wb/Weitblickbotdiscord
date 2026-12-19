'use strict';

/**
 * Interaktives Admin-Panel des Moduls "admin".
 * Stellt einen Panel-Builder sowie die zugehörigen Button- und
 * Select-Menü-Handler bereit (Team-only, Präfix-Matching über customId).
 */

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { embed, error, theme } = require('../../utils/embeds');
const { chunk } = require('../../utils/helpers');
const { isOwner, hasAdminPermission, denyEmbed } = require('../../core/permissions');
const { modules } = require('../../config/weitblick');
const { listModules, moduleLabel, keysOf, formatValue, formatDuration } = require('./shared');

/** Maximale Anzahl an Toggle-Buttons (Platz für die Aktualisieren-Zeile lassen). */
const MAX_BUTTONS = 20;

/** Admin-/Owner-Kontrolle für Panel-Interaktionen. */
function isAllowed(interaction) {
  if (isOwner(interaction.user?.id)) return true;
  if (hasAdminPermission(interaction.member)) return true;
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  return false;
}

/** Baut das interaktive Admin-Panel (Embed + Select + Buttons). */
function buildPanel(client, guildId) {
  const mods = listModules();
  const active = mods.filter((key) => client.config.isEnabled(guildId, key)).length;
  const lines = mods.map((key) => {
    const on = client.config.isEnabled(guildId, key);
    return `${on ? '✅' : '⛔'} **${moduleLabel(key)}** \`${key}\``;
  });

  const fields = [
    { name: 'Status', value: `${active}/${mods.length} Module aktiv`, inline: true },
    { name: 'Registrierte Befehle', value: String(client.commands.size), inline: true },
    { name: 'Uptime', value: formatDuration(client.uptime || 0), inline: true },
  ];
  const groups = chunk(lines, 8);
  groups.forEach((group, index) => {
    fields.push({
      name: groups.length > 1 ? `Module (${index + 1}/${groups.length})` : 'Module',
      value: group.join('\n'),
    });
  });

  let description = 'Module verwalten und den Systemstatus prüfen. Wähle ein Modul für Details oder schalte es per Knopfdruck um.';
  if (mods.length > MAX_BUTTONS) {
    description += `\n\nℹ️ Es werden nur die ersten ${MAX_BUTTONS} Module als Buttons angezeigt. Nutze \`/weitblick-admin modul\` für weitere.`;
  }

  const panelEmbed = embed({
    title: '🛡️ Zentrales Admin-Panel',
    description,
    fields,
    timestamp: true,
  });

  const components = [];

  const select = new StringSelectMenuBuilder()
    .setCustomId('admin_panel_select')
    .setPlaceholder('🔍 Modul auswählen… (Details anzeigen)')
    .addOptions(
      mods.slice(0, 25).map((key) => ({
        label: moduleLabel(key).slice(0, 100),
        value: key,
        description: `Status: ${client.config.isEnabled(guildId, key) ? 'aktiv' : 'inaktiv'}`.slice(0, 100),
      }))
    );
  components.push(new ActionRowBuilder().addComponents(select));

  const shown = mods.slice(0, MAX_BUTTONS);
  for (let i = 0; i < shown.length; i += 5) {
    const row = new ActionRowBuilder();
    for (const key of shown.slice(i, i + 5)) {
      const on = client.config.isEnabled(guildId, key);
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`admin_toggle:${key}`)
          .setLabel(`${on ? '✅' : '⛔'} ${moduleLabel(key)}`.slice(0, 80))
          .setStyle(on ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
    }
    components.push(row);
  }

  components.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('admin_refresh').setLabel('🔄 Aktualisieren').setStyle(ButtonStyle.Primary)
    )
  );

  return { embeds: [panelEmbed], components };
}

/** Baut ein Detail-Embed mit allen Werten eines Moduls. */
function buildModuleDetail(client, guildId, module) {
  const config = client.config.getModule(guildId, module);
  const on = client.config.isEnabled(guildId, module);
  const fields = keysOf(module).map((key) => ({
    name: key,
    value: formatValue(config[key]),
    inline: true,
  }));
  return embed({
    title: `📦 ${moduleLabel(module)}`,
    description: `${modules[module]?.description || 'Keine Beschreibung.'}\nStatus: ${on ? '✅ aktiv' : '⛔ inaktiv'}`,
    fields: fields.slice(0, 25),
    timestamp: true,
  });
}

const buttons = [
  {
    // Präfix-Matching: 'admin_toggle:<modul>' schaltet das jeweilige Modul um.
    customId: 'admin_toggle:',
    async execute(client, interaction) {
      try {
        if (!isAllowed(interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const module = interaction.customId.split(':')[1];
        if (!module || !listModules().includes(module)) {
          return interaction.reply({ embeds: [error('Unbekanntes Modul.')], flags: MessageFlags.Ephemeral });
        }
        const next = !client.config.isEnabled(interaction.guildId, module);
        await client.config.set(interaction.guildId, module, 'enabled', next);
        client.systemLog('info', 'admin', `Modul "${module}" ${next ? 'aktiviert' : 'deaktiviert'} (durch ${interaction.user.id}).`);
        return interaction.update(buildPanel(client, interaction.guildId));
      } catch (err) {
        client.systemLog('error', 'admin', `Panel-Toggle: ${err.stack || err.message}`);
        return replyError(client, interaction, err);
      }
    },
  },
  {
    customId: 'admin_refresh',
    async execute(client, interaction) {
      try {
        if (!isAllowed(interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        return interaction.update(buildPanel(client, interaction.guildId));
      } catch (err) {
        client.systemLog('error', 'admin', `Panel-Refresh: ${err.stack || err.message}`);
        return replyError(client, interaction, err);
      }
    },
  },
];

const selects = [
  {
    customId: 'admin_panel_select',
    async execute(client, interaction) {
      try {
        if (!isAllowed(interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const module = interaction.values?.[0];
        if (!module || !listModules().includes(module)) {
          return interaction.reply({ embeds: [error('Unbekanntes Modul.')], flags: MessageFlags.Ephemeral });
        }
        return interaction.reply({
          embeds: [buildModuleDetail(client, interaction.guildId, module)],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        client.systemLog('error', 'admin', `Panel-Select: ${err.stack || err.message}`);
        return replyError(client, interaction, err);
      }
    },
  },
];

/** Einheitliche Fehlerantwort für Interaktionen (ephemer). */
function replyError(client, interaction, err) {
  const payload = { embeds: [error(`Aktion fehlgeschlagen: ${err.message}`)], flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
  return interaction.reply(payload).catch(() => {});
}

module.exports = {
  buildPanel,
  buildModuleDetail,
  buttons,
  selects,
};
