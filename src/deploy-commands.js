'use strict';

const { REST, Routes } = require('discord.js');
const { createClient } = require('./core/client');
const { initDatabase } = require('./core/database');
const { loadModules } = require('./core/moduleLoader');
const { env, validateEnv } = require('./core/env');
const { createLogger } = require('./core/logger');

const log = createLogger('deploy');

async function deploy() {
  const missing = validateEnv();
  if (missing.length) {
    log.error(`Fehlende Umgebungsvariablen: ${missing.join(', ')}`);
    process.exit(1);
  }

  const client = createClient();
  client.db = initDatabase();
  loadModules(client);

  const commands = client.commands.map((c) => c.data.toJSON());
  log.info(`${commands.length} Slash-Commands werden registriert…`);

  const rest = new REST({ version: '10' }).setToken(env.token);

  try {
    if (env.guildId) {
      await rest.put(Routes.applicationGuildCommands(env.clientId, env.guildId), { body: commands });
      log.info(`Erfolgreich ${commands.length} Guild-Commands für ${env.guildId} registriert.`);
    } else {
      await rest.put(Routes.applicationCommands(env.clientId), { body: commands });
      log.info(`Erfolgreich ${commands.length} globale Commands registriert.`);
    }
  } catch (err) {
    log.error(`Registrierung fehlgeschlagen: ${err.message}`);
    process.exit(1);
  }
}

deploy();
