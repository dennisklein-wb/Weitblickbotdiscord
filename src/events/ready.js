'use strict';

const { Events, ActivityType } = require('discord.js');
const { createLogger } = require('../core/logger');

const log = createLogger('ready');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    log.info(`Eingeloggt als ${client.user.tag} (${client.user.id}).`);

    client.user.setPresence({
      activities: [{ name: 'WEITBLICK.Group • /weitblick-admin', type: ActivityType.Watching }],
      status: 'online',
    });

    // Konfiguration aller bekannten Guilds aus der DB in den Cache laden
    for (const guild of client.guilds.cache.values()) {
      try {
        await client.config.ensureGuildDefaults(guild.id);
      } catch (err) {
        log.warn(`Konfiguration für Guild ${guild.id} fehlgeschlagen: ${err.message}`);
      }
    }

    client.systemLog('info', 'ready', `Bot gestartet als ${client.user.tag}`);
  },
};
