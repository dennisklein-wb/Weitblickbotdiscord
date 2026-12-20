// aiInterest.js — Gruppe "interesse": transparente AI-Interesse-Erkennung in
// ausschließlich explizit freigegebenen, öffentlichen Kanälen.
//
// Es werden NUR Hinweise zur MENSCHLICHEN PRÜFUNG erzeugt. Es findet keine
// Überwachung privater DMs, keine automatische Kontaktaufnahme und keine
// heimliche Profilbildung statt. Ein Opt-out ist jederzeit möglich.
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info } from '../../../utils/wbEmbeds.js';
import { escapeMarkdown, truncate, discordTimestamp } from '../../../utils/wbHelpers.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig, set as setConfig } from '../../../services/wbConfig.js';
import { createAlert, listAlerts } from '../../../services/weitblickService.js';
import { WB_THEME } from '../../../config/weitblick.js';

const group = 'interesse';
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

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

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
export function buildAlertEmbed(message, best) {
  const reason = `Erkannte Begriffe: ${[...best.strongHits, ...best.weakHits].join(', ')}; Muster: ${
    best.question ? 'Frage/Interesse' : 'Interesse'
  }`;
  const snippet = truncate(escapeMarkdown(message.content), SNIPPET_MAX);
  return embed({
    title: 'Mögliches Interesse erkannt',
    color: WB_THEME.primary,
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

/** Team-Prüfung anhand der zentralen Team-Rollen (crm.teamRoles). */
async function isModuleTeam(interaction) {
  const roles = (await getConfig(interaction.guildId, 'crm', 'teamRoles', [])) || [];
  return isTeamMember(interaction.member, roles);
}

/* ------------------------------ Subcommands ------------------------------ */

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
    '• Ein **Opt-out** ist jederzeit über `/weitblick interesse optout` möglich.',
    '',
    'Die Erkennung nutzt ein transparentes Keyword-/Phrasen-Mapping und trifft keine',
    'eigenständigen Entscheidungen über Personen.',
  ].join('\n');
  return reply(interaction, { embeds: [info(description, 'AI-Interesse-Erkennung – Transparenz')] });
}

async function handleOpt(interaction, optOut) {
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const list = (await getConfig(guildId, MODULE, 'optedOutUsers', [])) || [];
  const set = new Set(list);

  if (optOut) {
    set.add(userId);
  } else {
    set.delete(userId);
  }
  await setConfig(guildId, MODULE, 'optedOutUsers', [...set]);

  const description = optOut
    ? 'Du wurdest von der Interesse-Erkennung ausgenommen. Deine Nachrichten werden nicht mehr ausgewertet.'
    : 'Du nimmst wieder an der Interesse-Erkennung teil. Du kannst jederzeit mit `/weitblick interesse optout` widersprechen.';
  return reply(interaction, { embeds: [success(description, optOut ? 'Opt-out aktiv' : 'Opt-in aktiv')] });
}

async function handleSetup(interaction) {
  const guildId = interaction.guildId;
  const monitored = interaction.options.getChannel('monitoredchannel');
  const alert = interaction.options.getChannel('alertchannel');
  const kategorie = interaction.options.getString('kategorie');
  const sensitivitaet = interaction.options.getInteger('sensitivitaet');

  const changes = [];

  if (monitored) {
    const list = (await getConfig(guildId, MODULE, 'monitoredChannels', [])) || [];
    if (!list.includes(monitored.id)) {
      await setConfig(guildId, MODULE, 'monitoredChannels', [...list, monitored.id]);
      changes.push(`Überwachter Kanal ergänzt: <#${monitored.id}>`);
    } else {
      changes.push(`Kanal <#${monitored.id}> war bereits überwacht.`);
    }
  }

  if (alert) {
    await setConfig(guildId, MODULE, 'alertChannel', alert.id);
    changes.push(`Alert-Kanal gesetzt: <#${alert.id}>`);
  }

  if (kategorie) {
    const cats = (await getConfig(guildId, MODULE, 'categories', [])) || [];
    if (!cats.includes(kategorie)) {
      await setConfig(guildId, MODULE, 'categories', [...cats, kategorie]);
      changes.push(`Kategorie ergänzt: ${CATEGORY_LABELS[kategorie] || kategorie}`);
    } else {
      changes.push(`Kategorie war bereits aktiv: ${CATEGORY_LABELS[kategorie] || kategorie}`);
    }
  }

  if (sensitivitaet != null) {
    await setConfig(guildId, MODULE, 'sensitivity', sensitivitaet);
    changes.push(`Sensitivität gesetzt: ${sensitivitaet}`);
  }

  if (!changes.length) {
    return reply(interaction, {
      embeds: [info('Keine Änderungen übergeben. Nutze die Optionen `monitoredchannel`, `alertchannel`, `kategorie` oder `sensitivitaet`.')],
    });
  }

  await setConfig(guildId, MODULE, 'enabled', true);
  return reply(interaction, {
    embeds: [success(changes.map((c) => `• ${c}`).join('\n'), 'Konfiguration aktualisiert')],
  });
}

async function handleListe(interaction) {
  const guildId = interaction.guildId;
  const status = interaction.options.getString('status');

  const rows = await listAlerts(guildId, { status: status || null, limit: MAX_LIST });
  if (!rows.length) {
    return reply(interaction, { embeds: [info('Keine Hinweise gefunden.')] });
  }

  const fields = rows.map((r) => ({
    name: `#${r.id} • ${CATEGORY_LABELS[r.category] || r.category || 'Unbekannt'} • ${r.status}`,
    value: [
      `Mitglied: \`${r.userId}\` • Kanal: <#${r.channelId}>`,
      `Zeit: ${discordTimestamp(r.createdAt || Date.now())}`,
      `Grund: ${truncate(r.reason || '—', 300)}`,
      `Snippet: ${truncate(r.snippet || '—', 300)}`,
    ].join('\n'),
  }));

  const e = embed({
    title: 'AI-Interesse – Hinweise',
    color: WB_THEME.primary,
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

  return reply(interaction, { embeds: [e], components });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Transparente AI-Interesse-Erkennung – Verwaltung und Transparenz');
    g.addSubcommand((s) => {
      s.setName('setup').setDescription('Kanalüberwachung, Alert-Kanal, Kategorien und Sensitivität konfigurieren (Team).');
      s.addChannelOption((o) => o.setName('monitoredchannel').setDescription('Zusätzlicher öffentlicher Kanal, der auf Interesse geprüft wird.')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));
      s.addChannelOption((o) => o.setName('alertchannel').setDescription('Kanal für Hinweise zur menschlichen Prüfung.')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));
      s.addStringOption((o) => {
        o.setName('kategorie').setDescription('Kategorie zur Beobachtung hinzufügen.');
        for (const [value, label] of Object.entries(CATEGORY_LABELS)) o.addChoices({ name: label, value });
        return o;
      });
      s.addIntegerOption((o) => o.setName('sensitivitaet').setDescription('1 = streng, 2 = ausgewogen, 3 = sensibel.')
        .addChoices({ name: '1 – streng', value: 1 }, { name: '2 – ausgewogen', value: 2 }, { name: '3 – sensibel', value: 3 }));
      return s;
    });
    g.addSubcommand((s) => s.setName('info').setDescription('Transparenz- und Persönlichkeitsschutz-Erklärung.'));
    g.addSubcommand((s) => s.setName('liste').setDescription('Erkannte Hinweise anzeigen und markieren (Team).')
      .addStringOption((o) => o.setName('status').setDescription('Nur Hinweise mit diesem Status anzeigen.')
        .addChoices(
          { name: 'neu', value: 'neu' },
          { name: 'geprüft', value: 'geprueft' },
          { name: 'verworfen', value: 'verworfen' },
          { name: 'lead', value: 'lead' }
        )));
    g.addSubcommand((s) => s.setName('optout').setDescription('Eigene Nachrichten von der Erkennung ausnehmen.'));
    g.addSubcommand((s) => s.setName('optin').setDescription('Eigene Nachrichten wieder in die Erkennung aufnehmen.'));
    return g;
  },

  async handle(interaction, client, sub) {
    // Öffentliche/self-Subcommands
    if (sub === 'info') return handleInfo(interaction);
    if (sub === 'optout') return handleOpt(interaction, true);
    if (sub === 'optin') return handleOpt(interaction, false);

    // Ab hier Team erforderlich
    if (!(await isModuleTeam(interaction))) {
      return reply(interaction, { embeds: [denyEmbed('Diese Aktion ist dem Team vorbehalten.')] });
    }

    if (sub === 'setup') return handleSetup(interaction);
    if (sub === 'liste') return handleListe(interaction);
    return reply(interaction, { embeds: [error('Unbekanntes Unterkommando.')] });
  },
};

/* ----------------------- Nachrichten-Scan (Event) ----------------------- */

/**
 * Prüft eine Nachricht auf frei geäußertes Interesse und legt bei Bedarf einen
 * Hinweis zur menschlichen Prüfung an (nur freigegebene Kanäle, Opt-out beachtet).
 */
export async function scanMessage(client, message) {
  const guildId = message.guildId;
  if (!guildId || !message.channel) return; // DMs und Systemnachrichten ignorieren
  if (message.author?.bot) return;
  if (!message.content || !message.content.trim()) return;

  // Nur explizit freigegebene öffentliche Kanäle
  const monitored = (await getConfig(guildId, MODULE, 'monitoredChannels', [])) || [];
  if (!monitored.includes(message.channelId)) return;

  // Opt-out respektieren
  const optedOut = (await getConfig(guildId, MODULE, 'optedOutUsers', [])) || [];
  if (optedOut.includes(message.author.id)) return;

  const categories = (await getConfig(guildId, MODULE, 'categories', [])) || [];
  const sensitivity = (await getConfig(guildId, MODULE, 'sensitivity', 2)) || 2;

  const best = detectInterest(message.content, categories, sensitivity);
  if (!best) return;

  const reason = `Erkannte Begriffe: ${[...best.strongHits, ...best.weakHits].join(', ')}; Muster: ${
    best.question ? 'Frage/Interesse' : 'Interesse'
  }`;
  const snippet = truncate(escapeMarkdown(message.content), SNIPPET_MAX);

  await createAlert(guildId, {
    userId: message.author.id,
    channelId: message.channelId,
    messageId: message.id,
    category: best.category,
    reason,
    snippet,
    status: 'neu',
  });

  await increment(client, guildId, 'ai_alert').catch(() => {});

  const alertChannelId = await getConfig(guildId, MODULE, 'alertChannel', null);
  if (alertChannelId) {
    const channel = await client.channels.fetch(alertChannelId).catch(() => null);
    if (channel?.isTextBased()) {
      await channel.send({ embeds: [buildAlertEmbed(message, best)] }).catch(() => {});
    }
  }
}

export { MODULE, ALERT_STATUSES, CATEGORY_LABELS };
