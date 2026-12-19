'use strict';

const fs = require('fs');
const path = require('path');
const { createClient } = require('./core/client');
const { initDatabase } = require('./core/database');
const { loadModules } = require('./core/moduleLoader');
const { Scheduler } = require('./core/scheduler');
const { validateEnv, env } = require('./core/env');
const { createLogger } = require('./core/logger');

const log = createLogger('main');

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
