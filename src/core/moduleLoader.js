'use strict';

const fs = require('fs');
const path = require('path');
const { createLogger } = require('./logger');

const log = createLogger('loader');

/**
 * Lädt alle Module aus src/modules/<name>/index.js.
 * Jedes Modul exportiert: { name, commands?, buttons?, selects?, modals?, events? }.
 * Handler werden mit ihrem Modulnamen versehen, damit der Enabled-Status geprüft werden kann.
 */
function loadModules(client) {
  const modulesDir = path.join(__dirname, '..', 'modules');
  if (!fs.existsSync(modulesDir)) {
    log.warn('Kein modules-Verzeichnis gefunden.');
    return;
  }

  const entries = fs.readdirSync(modulesDir, { withFileTypes: true }).filter((e) => e.isDirectory());

  for (const entry of entries) {
    const indexPath = path.join(modulesDir, entry.name, 'index.js');
    if (!fs.existsSync(indexPath)) continue;

    let mod;
    try {
      mod = require(indexPath);
    } catch (err) {
      log.error(`Modul "${entry.name}" konnte nicht geladen werden: ${err.message}`);
      continue;
    }

    const name = mod.name || entry.name;
    client.modules.set(name, mod);

    for (const cmd of mod.commands || []) {
      if (!cmd?.data?.name) continue;
      cmd.module = name;
      client.commands.set(cmd.data.name, cmd);
    }
    for (const btn of mod.buttons || []) {
      if (!btn?.customId) continue;
      btn.module = name;
      client.buttons.set(btn.customId, btn);
    }
    for (const sel of mod.selects || []) {
      if (!sel?.customId) continue;
      sel.module = name;
      client.selects.set(sel.customId, sel);
    }
    for (const modal of mod.modals || []) {
      if (!modal?.customId) continue;
      modal.module = name;
      client.modals.set(modal.customId, modal);
    }
    for (const evt of mod.events || []) {
      if (!evt?.name || typeof evt.execute !== 'function') continue;
      const runner = (...args) => {
        try {
          const result = evt.execute(client, ...args);
          if (result && typeof result.catch === 'function') {
            result.catch((err) => log.error(`Fehler im Event ${evt.name} (${name}): ${err.stack || err.message}`));
          }
        } catch (err) {
          log.error(`Fehler im Event ${evt.name} (${name}): ${err.stack || err.message}`);
        }
      };
      if (evt.once) client.once(evt.name, runner);
      else client.on(evt.name, runner);
    }

    log.debug(`Modul "${name}" geladen (${(mod.commands || []).length} Befehle, ${(mod.events || []).length} Events).`);
  }

  log.info(`${client.modules.size} Module registriert.`);
}

module.exports = { loadModules };
