'use strict';

const { Events, MessageFlags } = require('discord.js');
const { createLogger } = require('../core/logger');

const log = createLogger('interactions');

/** Findet einen Handler exakt oder über Präfix (customId kann mit ":"-Suffix wirken). */
function resolveHandler(collection, customId) {
  if (collection.has(customId)) return collection.get(customId);
  for (const [key, handler] of collection) {
    if (customId.startsWith(key)) return handler;
  }
  return null;
}

function safeReply(interaction, payload) {
  const data = typeof payload === 'string' ? { content: payload, flags: MessageFlags.Ephemeral } : { flags: MessageFlags.Ephemeral, ...payload };
  if (interaction.deferred || interaction.replied) return interaction.followUp(data).catch(() => {});
  return interaction.reply(data).catch(() => {});
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(client, interaction) {
    try {
      if (interaction.isChatInputCommand() || interaction.isAutocomplete()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) return;

        if (interaction.guildId && command.module && !client.config.isEnabled(interaction.guildId, command.module)) {
          if (interaction.isAutocomplete()) return interaction.respond([]).catch(() => {});
          return safeReply(interaction, { embeds: [{ color: client.theme.warning, description: `Das Modul **${command.module}** ist derzeit deaktiviert.` }] });
        }

        if (interaction.isAutocomplete()) {
          if (typeof command.autocomplete === 'function') await command.autocomplete(client, interaction);
          return;
        }

        if (typeof command.execute !== 'function') return;
        await command.execute(client, interaction);
        return;
      }

      if (interaction.isButton()) {
        const handler = resolveHandler(client.buttons, interaction.customId);
        if (!handler) return;
        if (interaction.guildId && handler.module && !client.config.isEnabled(interaction.guildId, handler.module)) {
          return safeReply(interaction, { embeds: [{ color: client.theme.warning, description: `Dieses Modul ist derzeit deaktiviert.` }] });
        }
        return handler.execute(client, interaction);
      }

      if (interaction.isAnySelectMenu()) {
        const handler = resolveHandler(client.selects, interaction.customId);
        if (!handler) return;
        if (interaction.guildId && handler.module && !client.config.isEnabled(interaction.guildId, handler.module)) {
          return safeReply(interaction, { embeds: [{ color: client.theme.warning, description: `Dieses Modul ist derzeit deaktiviert.` }] });
        }
        return handler.execute(client, interaction);
      }

      if (interaction.isModalSubmit()) {
        const handler = resolveHandler(client.modals, interaction.customId);
        if (!handler) return;
        if (interaction.guildId && handler.module && !client.config.isEnabled(interaction.guildId, handler.module)) {
          return safeReply(interaction, { embeds: [{ color: client.theme.warning, description: `Dieses Modul ist derzeit deaktiviert.` }] });
        }
        return handler.execute(client, interaction);
      }
    } catch (err) {
      log.error(`Fehler bei Interaktion "${interaction?.customId || interaction?.commandName}": ${err.stack || err.message}`);
      safeReply(interaction, { embeds: [{ color: client.theme.danger, title: '⚠️ Fehler', description: 'Bei der Verarbeitung ist ein Fehler aufgetreten. Bitte versuche es erneut.' }] });
    }
  },
};
