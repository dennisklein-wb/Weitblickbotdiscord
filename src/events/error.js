'use strict';

const { Events } = require('discord.js');
const { createLogger } = require('../core/logger');

const log = createLogger('error');

module.exports = {
  name: Events.Error,
  execute(client, error) {
    log.error(`Client-Fehler: ${error.stack || error.message}`);
    if (client?.systemLog) client.systemLog('error', 'client', error.message);
  },
};
