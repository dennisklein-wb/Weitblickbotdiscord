'use strict';

const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');
const { theme, levels } = require('../config/weitblick');
const configService = require('./configService');
const { createLogger } = require('./logger');

/** Erstellt und konfiguriert den Discord-Client inklusive geteilter Dienste. */
function createClient() {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel, Partials.Message, Partials.GuildMember, Partials.User, Partials.Reaction],
  });

  client.commands = new Collection();
  client.buttons = new Collection();
  client.selects = new Collection();
  client.modals = new Collection();
  client.modules = new Map();

  client.config = configService;
  client.theme = theme;
  client.levels = levels;
  client.logger = createLogger('core');

  /** Zentrales System-Log (persistiert + optional an Log-Channel). */
  client.systemLog = (level, module, message) => {
    if (client.db) {
      client.db
        .prepare('INSERT INTO system_log (guild_id, level, module, message, created_at) VALUES (?,?,?,?,?)')
        .run(null, level, module, String(message), Date.now())
        .catch(() => {
          /* Log darf niemals den Bot-Ablauf unterbrechen */
        });
    }
    const log = createLogger(module);
    (log[level] || log.info)(message);
  };

  return client;
}

module.exports = { createClient };
