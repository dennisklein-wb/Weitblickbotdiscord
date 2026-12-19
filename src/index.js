'use strict';

const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');
const { createClient } = require('./core/client');
const { initDatabase } = require('./core/database');
const { loadModules } = require('./core/moduleLoader');
const { Scheduler } = require('./core/scheduler');
const { validateEnv, env } = require('./core/env');
const { createLogger } = require('./core/logger');

const log = createLogger('main');

/**
 * Registriert die Slash-Commands beim Discord-API.
 * Guild-Commands (sofort verfügbar), wenn GUILD_ID gesetzt ist, sonst global.
 * Fehler brechen den Start nicht ab – der Bot läuft weiter.
 */
async function registerCommands(commands) {
  const body = commands.map((c) => c.data.toJSON());
  const rest = new REST({ version: '10' }).setToken(env.token);
  try {
    if (env.guildId) {
      await rest.put(Routes.applicationGuildCommands(env.clientId, env.guildId), { body });
      log.info(`${body.length} Guild-Commands für ${env.guildId} registriert.`);
    } else {
      await rest.put(Routes.applicationCommands(env.clientId), { body });
      log.info(`${body.length} globale Commands registriert.`);
    }
  } catch (err) {
    log.error(`Command-Registrierung fehlgeschlagen: ${err.message}`);
  }
}

function loadCentralEvents(client) {
  const dir = path.join(__dirname, 'events');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const event = require(path.join(dir, file));
    if (!event?.name) continue;
    const runner = (...args) => {
      try {
        const result = event.execute(client, ...args);
        if (result && typeof result.catch === 'function') {
          result.catch((err) => log.error(`Fehler im Event ${event.name}: ${err.stack || err.message}`));
        }
      } catch (err) {
        log.error(`Fehler im Event ${event.name}: ${err.stack || err.message}`);
      }
    };
    if (event.once) client.once(event.name, runner);
    else client.on(event.name, runner);
  }
}

async function main() {
  const missing = validateEnv();
  if (missing.length) {
    log.error(`Fehlende Umgebungsvariablen: ${missing.join(', ')}. Bitte .env prüfen.`);
    process.exit(1);
  }

  const client = createClient();
  client.db = await initDatabase();
  client.scheduler = new Scheduler(env.timezone);

  loadModules(client);
  loadCentralEvents(client);

  if (client.commands.size) await registerCommands(client.commands);

  process.on('unhandledRejection', (reason) => {
    log.error(`Unhandled Rejection: ${reason instanceof Error ? reason.stack : reason}`);
  });
  process.on('uncaughtException', (err) => {
    log.error(`Uncaught Exception: ${err.stack || err.message}`);
  });

  await client.login(env.token);
  client.scheduler.start(client);
}

main().catch((err) => {
  log.error(`Start fehlgeschlagen: ${err.stack || err.message}`);
  process.exit(1);
});
