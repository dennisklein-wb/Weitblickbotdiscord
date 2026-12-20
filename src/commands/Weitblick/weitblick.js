// weitblick.js — Einstiegspunkt für das gesamte Weitblick-System.
// Alle Features sind unter EINEM Befehl in Subcommand-Gruppen gebündelt,
// damit das globale 100-Command-Limit von Discord nicht gesprengt wird.
//
// Modul-Dateien liegen in ./modules/*.js und exportieren entweder ein Objekt
//   { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }
// oder ein Array solcher Objekte. Neue Dateien werden automatisch als Gruppe registriert.

import { readdir } from 'fs/promises';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { SlashCommandBuilder } from 'discord.js';
import { logger } from '../../utils/logger.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const modulesDir = join(__dirname, 'modules');

const builder = new SlashCommandBuilder()
  .setName('weitblick')
  .setDescription('Weitblick-System: Community, Finanzbildung, Quiz, CRM und Admin');

const handlers = new Map();

try {
  const files = (await readdir(modulesDir)).filter((f) => f.endsWith('.js')).sort();
  for (const file of files) {
    try {
      const mod = await import(pathToFileURL(join(modulesDir, file)).href);
      const entries = Array.isArray(mod.default) ? mod.default : [mod.default];
      for (const entry of entries) {
        if (!entry?.group || typeof entry.build !== 'function' || typeof entry.handle !== 'function') {
          logger.warn(`[Weitblick] Modul ${file} übersprungen (ungültige Struktur).`);
          continue;
        }
        builder.addSubcommandGroup((g) => entry.build(g));
        handlers.set(entry.group, entry);
      }
    } catch (err) {
      logger.error(`[Weitblick] Modul ${file} konnte nicht geladen werden:`, err);
    }
  }
} catch (err) {
  logger.error('[Weitblick] Modulverzeichnis konnte nicht gelesen werden:', err);
}

export default {
  data: builder,

  async execute(interaction, guildConfig, client) {
    const deferred = await InteractionHelper.safeDefer(interaction);
    if (!deferred) return;

    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(false);
    const handler = group ? handlers.get(group) : null;

    if (!handler) {
      return InteractionHelper.safeEditReply(interaction, { content: 'Unbekannte Weitblick-Gruppe.' });
    }

    try {
      await handler.handle(interaction, client, sub, guildConfig);
    } catch (err) {
      logger.error(`[Weitblick] /weitblick ${group} ${sub} fehlgeschlagen:`, err);
      await InteractionHelper.safeEditReply(interaction, { content: 'Es ist ein Fehler aufgetreten.' }).catch(() => {});
    }
  },

  async autocomplete(interaction, client) {
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(false);
    const handler = group ? handlers.get(group) : null;
    if (!handler?.autocomplete) {
      try {
        return await interaction.respond([]);
      } catch {
        return undefined;
      }
    }
    try {
      await handler.autocomplete(interaction, client, sub);
    } catch (err) {
      logger.error(`[Weitblick] Autocomplete ${group} ${sub} fehlgeschlagen:`, err);
      await interaction.respond([]).catch(() => {});
    }
  },
};
