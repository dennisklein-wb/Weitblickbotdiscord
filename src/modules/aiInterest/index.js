'use strict';

/**
 * Modul: aiInterest (Abschnitt 11 – AI-Interesse-Erkennung)
 *
 * Transparente Erkennung FREI GEÄUSSERTEN Interesses in ausschließlich explizit
 * freigegebenen, öffentlichen Kanälen. Es werden NUR Hinweise zur MENSCHLICHEN
 * PRÜFUNG erzeugt:
 *   - keine Überwachung privater DMs
 *   - keine automatische Kontaktaufnahme
 *   - keine heimliche Profilbildung/Kundeneinstufung
 *   - Opt-out jederzeit möglich
 */

const {
  Events,
  MessageFlags,
  SlashCommandBuilder,
  ChannelType,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
} = require('discord.js');
const { hasAdminPermission, isTeamMember, denyEmbed } = require('../../core/permissions');
const { embed, success, error, info } = require('../../utils/embeds');
const { escapeMarkdown, truncate, discordTimestamp } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');
const { theme } = require('../../config/weitblick');

const MODULE = 'aiInterest';
const MAX_LIST = 5;
const SNIPPET_MAX = 200;
const ALERT_STATUSES = ['neu', 'geprueft', 'verworfen', 'lead'];

const TRANSPARENZ_HINWEIS =
  '**Hinweis zur menschlichen Prüfung** – keine automatische Kontaktaufnahme, keine Kundeneinstufung.';

/** Anzeigenamen der Kategorien. */
const CATEGORY_LABELS = {
  altersvorsorge: 'Altersvorsorge',
  vermoegensaufbau: 'Vermögensaufbau',
  versicherung: 'Versicherung',
  immobilien: 'Immobilien',
  finanzplanung: 'Finanzplanung',
};

/**
 * Keyword-/Phrasen-Mapping je Kategorie.
 * Wörter sind in normalisierter Form hinterlegt (klein, Umlaute aufgelöst).
 * "strong" = eindeutige, spezifische Treffer; "weak" = allgemeinere Begriffe.
 */
const CATEGORY_KEYWORDS = {
  altersvorsorge: {
    strong: ['altersvorsorge', 'riester', 'betriebliche altersvorsorge', 'bav', 'ruhestand'],
    weak: ['rente', 'vorsorge', 'ruhegehalt', 'pension'],
  },
  vermoegensaufbau: {
    strong: ['vermoegensaufbau', 'etf', 'zinseszins', 'sparplan', 'aktien'],
    weak: ['investieren', 'anlegen', 'rendite', 'depot'],
  },
  versicherung: {
    strong: ['berufsunfaehigkeit', 'hausrat', 'hausratversicherung', 'unfallversicherung'],
    weak: ['versicherung', 'haftpflicht', 'bu'],
  },
  immobilien: {
    strong: ['haus kaufen', 'wohnung kaufen', 'immobilie', 'finanzierung', 'baufinanzierung'],
    weak: ['miete', 'hypothek', 'grundstueck'],
  },
  finanzplanung: {
    strong: ['finanzplanung', 'finanzielle freiheit', 'budget'],
    weak: ['sparen', 'finanzplan', 'notgroschen', 'kredit'],
  },
};

/** Normalisiert Text und Keywords (Kleinschreibung, Umlaute aufgelöst). */
function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

/** Erzeugt einen Trefferregex (Wortgrenze am Anfang; "bu" exakt). */
function makeRegex(keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (keyword === 'bu') return new RegExp(`\\b${escaped}\\b`);
  return new RegExp(`\\b${escaped}`);
}

/** Erkennt Frageformulierungen (erhöht die Gewichtung). */
function isQuestionLike(normText) {
  if (normText.includes('?')) return true;
  return /\b(wie|was|wann|welche|welcher|welches|wieso|weshalb|warum|lohnt sich|sollte ich|kann man|kann ich|macht sinn)\b/.test(
    normText
  );
}

/** Bewertet einen Text und liefert den besten Kategorientreffer oder null. */
function detectInterest(text, allowedCategories, sensitivity) {
  const norm = normalize(text);
  const question = isQuestionLike(norm);
  let best = null;

  for (const category of allowedCategories) {
    const def = CATEGORY_KEYWORDS[category];
    if (!def) continue;

    const strongHits = def.strong.filter((kw) => makeRegex(kw).test(norm));
    const weakHits = def.weak.filter((kw) => makeRegex(kw).test(norm));
    const anyHit = strongHits.length > 0 || weakHits.length > 0;

    let qualifies = false;
    if (sensitivity <= 1) {
      // streng: mind. 2 starke Treffer ODER konkrete Frage mit starkem Treffer
      qualifies = strongHits.length >= 2 || (question && strongHits.length >= 1);
    } else if (sensitivity === 2) {
      // ausgewogen: 1 starker ODER 2 schwache ODER Frage mit schwachem Treffer
      qualifies = strongHits.length >= 1 || weakHits.length >= 2 || (question && weakHits.length >= 1);
    } else {
      // sensibel: bereits 1 Treffer (stark oder schwach)
      qualifies = anyHit;
    }

    if (!qualifies) continue;

    const score = strongHits.length * 2 + weakHits.length + (question && anyHit ? 1 : 0);
    if (!best || score > best.score) {
      best = { category, score, strongHits, weakHits, question };
    }
  }
  return best;
}

/** Baut das Alert-Embed für den Alert-Kanal. */
function buildAlertEmbed(message, best) {
  const reason = `Erkannte Begriffe: ${[...best.strongHits, ...best.weakHits].join(', ')}; Muster: ${
    best.question ? 'Frage/Interesse' : 'Interesse'
  }`;
  const snippet = truncate(escapeMarkdown(message.content), SNIPPET_MAX);
  return embed({
    title: '🔎 Mögliches Interesse erkannt',
    color: theme.primary,
    description: TRANSPARENZ_HINWEIS,
    fields: [
      { name: 'Mitglied', value: `${escapeMarkdown(message.author.tag)} (\`${message.author.id}\`)`, inline: true },
      { name: 'Quellkanal', value: `<#${message.channelId}>`, inline: true },
      { name: 'Kategorie', value: CATEGORY_LABELS[best.category] || best.category, inline: true },
      { name: 'Zeitpunkt', value: discordTimestamp(Date.now()), inline: true },
      { name: 'Grund', value: truncate(reason, 1024) },
      { name: 'Snippet', value: `> ${snippet || '—'}` },
    ],
  });
}

/** Prüft Team-Zugriff für das Modul (aiInterest-Rollen optional). */
function isModuleTeam(client, member, guildId) {
  const teamRoles = client.config.get(guildId, MODULE, 'teamRoles', []) || [];
  return isTeamMember(member, teamRoles) || hasAdminPermission(member);
}

/* -------------------------------------------------------------------------- */
/*                                 Commands                                    */
/* -------------------------------------------------------------------------- */

const data = new SlashCommandBuilder()
  .setName('interesse')
  .setDescription('Transparente AI-Interesse-Erkennung – Verwaltung und Transparenz')
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName('setup')
      .setDescription('Kanalüberwachung, Alert-Kanal, Kategorien und Sensitivität konfigurieren (Team)')
      .addChannelOption((o) =>
        o
          .setName('monitoredchannel')
          .setDescription('Zusätzlicher öffentlicher Kanal, der auf Interesse geprüft wird')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
      .addChannelOption((o) =>
        o
          .setName('alertchannel')
          .setDescription('Kanal für Hinweise zur menschlichen Prüfung')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      )
      .addStringOption((o) => {
        o.setName('kategorie').setDescription('Kategorie zur Beobachtung hinzufügen');
        for (const [value, label] of Object.entries(CATEGORY_LABELS)) o.addChoices({ name: label, value });
        return o;
      })
      .addIntegerOption((o) =>
        o
          .setName('sensitivitaet')
          .setDescription('1 = streng, 2 = ausgewogen, 3 = sensibel')
          .addChoices(
            { name: '1 – streng', value: 1 },
            { name: '2 – ausgewogen', value: 2 },
            { name: '3 – sensibel', value: 3 }
          )
      )
  )
  .addSubcommand((sub) => sub.setName('info').setDescription('Transparenz- und Persönlichkeitsschutz-Erklärung'))
  .addSubcommand((sub) =>
    sub
      .setName('liste')
      .setDescription('Erkannte Hinweise anzeigen und markieren (Team)')
      .addStringOption((o) =>
        o
          .setName('status')
          .setDescription('Nur Hinweise mit diesem Status anzeigen')
          .addChoices(
            { name: 'neu', value: 'neu' },
            { name: 'geprüft', value: 'geprueft' },
            { name: 'verworfen', value: 'verworfen' },
            { name: 'lead', value: 'lead' }
          )
      )
  )
  .addSubcommand((sub) => sub.setName('optout').setDescription('Eigene Nachrichten von der Erkennung ausnehmen'))
  .addSubcommand((sub) => sub.setName('optin').setDescription('Eigene Nachrichten wieder in die Erkennung aufnehmen'));

async function execute(client, interaction) {
  try {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    // Öffentliche/self-Subcommands
    if (sub === 'info') return handleInfo(interaction);
    if (sub === 'optout') return await handleOpt(client, interaction, true);
    if (sub === 'optin') return await handleOpt(client, interaction, false);

    // Ab hier Team erforderlich
    if (!isModuleTeam(client, interaction.member, guildId)) {
      return interaction.reply({ embeds: [denyEmbed(client, 'Diese Aktion ist dem Team vorbehalten.')], flags: MessageFlags.Ephemeral });
    }

    if (sub === 'setup') return await handleSetup(client, interaction);
    if (sub === 'liste') return await handleListe(client, interaction);
  } catch (err) {
    client.logger.error(`Fehler in /interesse: ${err.stack || err.message}`);
    const payload = { embeds: [error('Bei der Verarbeitung ist ein Fehler aufgetreten.')], flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
    return interaction.reply(payload).catch(() => {});
  }
}

function handleInfo(interaction) {
  const description = [
    'Die Interesse-Erkennung dient ausschließlich dazu, frei geäußertes Interesse an Finanzthemen',
    'für eine **menschliche Prüfung** sichtbar zu machen.',
    '',
    '**Grundsätze:**',
    '• Es werden **nur explizit freigegebene, öffentliche Kanäle** geprüft.',
    '• **Private DMs werden niemals überwacht.**',
    '• Es erfolgt **keine automatische Kontaktaufnahme**.',
    '• Es findet **keine heimliche Profilbildung** oder automatische Kundeneinstufung statt.',
    '• Hinweise sind nur für das Team sichtbar und werden manuell bewertet.',
    '• Ein **Opt-out** ist jederzeit über `/interesse optout` möglich.',
    '',
    'Die Erkennung nutzt ein transparentes Keyword-/Phrasen-Mapping und trifft keine',
    'eigenständigen Entscheidungen über Personen.',
  ].join('\n');
  return interaction.reply({ embeds: [info(description, 'AI-Interesse-Erkennung – Transparenz')], flags: MessageFlags.Ephemeral });
}

async function handleOpt(client, interaction, optOut) {
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const list = client.config.get(guildId, MODULE, 'optedOutUsers', []) || [];
  const set = new Set(list);

  if (optOut) {
    set.add(userId);
  } else {
    set.delete(userId);
  }
  await client.config.set(guildId, MODULE, 'optedOutUsers', [...set]);

  const description = optOut
    ? 'Du wurdest von der Interesse-Erkennung ausgenommen. Deine Nachrichten werden nicht mehr ausgewertet.'
    : 'Du nimmst wieder an der Interesse-Erkennung teil. Du kannst jederzeit mit `/interesse optout` widersprechen.';
  return interaction.reply({ embeds: [success(description, optOut ? 'Opt-out aktiv' : 'Opt-in aktiv')], flags: MessageFlags.Ephemeral });
}

async function handleSetup(client, interaction) {
  const guildId = interaction.guildId;
  const monitored = interaction.options.getChannel('monitoredchannel');
  const alert = interaction.options.getChannel('alertchannel');
  const kategorie = interaction.options.getString('kategorie');
  const sensitivitaet = interaction.options.getInteger('sensitivitaet');

  const changes = [];

  if (monitored) {
    const list = client.config.get(guildId, MODULE, 'monitoredChannels', []) || [];
    if (!list.includes(monitored.id)) {
      await client.config.set(guildId, MODULE, 'monitoredChannels', [...list, monitored.id]);
      changes.push(`Überwachter Kanal ergänzt: <#${monitored.id}>`);
    } else {
      changes.push(`Kanal <#${monitored.id}> war bereits überwacht.`);
    }
  }

  if (alert) {
    await client.config.set(guildId, MODULE, 'alertChannel', alert.id);
    changes.push(`Alert-Kanal gesetzt: <#${alert.id}>`);
  }

  if (kategorie) {
    const cats = client.config.get(guildId, MODULE, 'categories', []) || [];
    if (!cats.includes(kategorie)) {
      await client.config.set(guildId, MODULE, 'categories', [...cats, kategorie]);
      changes.push(`Kategorie ergänzt: ${CATEGORY_LABELS[kategorie] || kategorie}`);
    } else {
      changes.push(`Kategorie war bereits aktiv: ${CATEGORY_LABELS[kategorie] || kategorie}`);
    }
  }

  if (sensitivitaet != null) {
    await client.config.set(guildId, MODULE, 'sensitivity', sensitivitaet);
    changes.push(`Sensitivität gesetzt: ${sensitivitaet}`);
  }

  if (!changes.length) {
    return interaction.reply({
      embeds: [info('Keine Änderungen übergeben. Nutze die Optionen `monitoredchannel`, `alertchannel`, `kategorie` oder `sensitivitaet`.')],
      flags: MessageFlags.Ephemeral,
    });
  }

  await client.config.set(guildId, MODULE, 'enabled', true);
  return interaction.reply({
    embeds: [success(changes.map((c) => `• ${c}`).join('\n'), 'Konfiguration aktualisiert')],
    flags: MessageFlags.Ephemeral,
  });
}

async function handleListe(client, interaction) {
  const guildId = interaction.guildId;
  const status = interaction.options.getString('status');

  const rows = status
    ? await client.db.prepare('SELECT * FROM ai_alerts WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT ?').all(guildId, status, MAX_LIST)
    : await client.db.prepare('SELECT * FROM ai_alerts WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(guildId, MAX_LIST);

  if (!rows.length) {
    return interaction.reply({ embeds: [info('Keine Hinweise gefunden.')], flags: MessageFlags.Ephemeral });
  }

  const fields = rows.map((r) => ({
    name: `#${r.id} • ${CATEGORY_LABELS[r.category] || r.category || 'Unbekannt'} • ${r.status}`,
    value: [
      `Mitglied: \`${r.user_id}\` • Kanal: <#${r.channel_id}>`,
      `Zeit: ${discordTimestamp(r.created_at || Date.now())}`,
      `Grund: ${truncate(r.reason || '—', 300)}`,
      `Snippet: ${truncate(r.snippet || '—', 300)}`,
    ].join('\n'),
  }));

  const e = embed({
    title: 'AI-Interesse – Hinweise',
    color: theme.primary,
    description: TRANSPARENZ_HINWEIS,
    fields,
  });

  const components = [];
  for (const r of rows) {
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ai_alert_mark:${r.id}:geprueft`).setLabel('Geprüft').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`ai_alert_mark:${r.id}:verworfen`).setLabel('Verworfen').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`ai_alert_mark:${r.id}:lead`).setLabel('Als Lead').setStyle(ButtonStyle.Primary)
      )
    );
  }

  return interaction.reply({ embeds: [e], components, flags: MessageFlags.Ephemeral });
}

/* -------------------------------------------------------------------------- */
/*                                  Buttons                                    */
/* -------------------------------------------------------------------------- */

const buttonMark = {
  customId: 'ai_alert_mark',
  async execute(client, interaction) {
    try {
      if (!isModuleTeam(client, interaction.member, interaction.guildId)) {
        return interaction.reply({ embeds: [denyEmbed(client, 'Diese Aktion ist dem Team vorbehalten.')], flags: MessageFlags.Ephemeral });
      }

      const [, alertId, status] = interaction.customId.split(':');
      if (!alertId || !ALERT_STATUSES.includes(status)) {
        return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
      }

      const alert = await client.db.prepare('SELECT * FROM ai_alerts WHERE id = ? AND guild_id = ?').get(alertId, interaction.guildId);
      if (!alert) {
        return interaction.reply({ embeds: [error('Hinweis nicht gefunden.')], flags: MessageFlags.Ephemeral });
      }

      await client.db.prepare('UPDATE ai_alerts SET status = ? WHERE id = ? AND guild_id = ?').run(status, alertId, interaction.guildId);
      client.systemLog('info', MODULE, `Alert #${alertId} auf "${status}" gesetzt von ${interaction.user.id}`);

      return interaction.reply({
        embeds: [success(`Hinweis **#${alertId}** wurde als **${status}** markiert.`)],
        flags: MessageFlags.Ephemeral,
      });
    } catch (err) {
      client.logger.error(`Fehler beim Markieren eines Alerts: ${err.stack || err.message}`);
      return interaction.reply({ embeds: [error('Beim Markieren ist ein Fehler aufgetreten.')], flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  },
};

/* -------------------------------------------------------------------------- */
/*                               Message-Event                                 */
/* -------------------------------------------------------------------------- */

const messageCreate = {
  name: Events.MessageCreate,
  async execute(client, message) {
    try {
      const guildId = message.guildId;
      if (!client.config.isEnabled(guildId, MODULE)) return;
      if (message.author?.bot) return;
      if (!guildId || !message.channel) return; // DMs und Systemnachrichten ignorieren
      if (!message.content || !message.content.trim()) return;

      // Nur explizit freigegebene öffentliche Kanäle
      const monitored = client.config.get(guildId, MODULE, 'monitoredChannels', []) || [];
      if (!monitored.includes(message.channelId)) return;

      // Opt-out respektieren
      const optedOut = client.config.get(guildId, MODULE, 'optedOutUsers', []) || [];
      if (optedOut.includes(message.author.id)) return;

      const categories = client.config.get(guildId, MODULE, 'categories', []) || [];
      const sensitivity = client.config.get(guildId, MODULE, 'sensitivity', 2) || 2;

      const best = detectInterest(message.content, categories, sensitivity);
      if (!best) return;

      const reason = `Erkannte Begriffe: ${[...best.strongHits, ...best.weakHits].join(', ')}; Muster: ${
        best.question ? 'Frage/Interesse' : 'Interesse'
      }`;
      const snippet = truncate(escapeMarkdown(message.content), SNIPPET_MAX);

      await client.db
        .prepare(
          `INSERT INTO ai_alerts (guild_id, user_id, channel_id, message_id, category, reason, snippet, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?)`
        )
        .run(guildId, message.author.id, message.channelId, message.id, best.category, reason, snippet, 'neu', Date.now());

      await increment(client.db, guildId, 'ai_alert');

      const alertChannelId = client.config.get(guildId, MODULE, 'alertChannel', null);
      if (alertChannelId) {
        const channel = await client.channels.fetch(alertChannelId).catch(() => null);
        if (channel?.isTextBased()) {
          await channel.send({ embeds: [buildAlertEmbed(message, best)] }).catch(() => {});
        }
      }
    } catch (err) {
      client.logger.error(`Fehler in aiInterest.messageCreate: ${err.stack || err.message}`);
    }
  },
};

module.exports = {
  name: MODULE,
  commands: [{ data, execute }],
  buttons: [buttonMark],
  selects: [],
  modals: [],
  events: [messageCreate],
};
