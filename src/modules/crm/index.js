'use strict';

/**
 * Modul: crm (Abschnitt 12 – Internes CRM & Lead-Management)
 *
 * Internes Lead-Management ausschließlich für das Team. Alle Aktionen werden
 * im Audit-Log (lead_audit) protokolliert. Zugriff: Owner, Administrator oder
 * eine der konfigurierten Team-Rollen (crm.teamRoles).
 */

const {
  Events,
  MessageFlags,
  SlashCommandBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { isOwner, hasAdminPermission, isTeamMember, denyEmbed } = require('../../core/permissions');
const { embed, success, error, info, warn } = require('../../utils/embeds');
const { escapeMarkdown, truncate, discordTimestamp } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');
const { theme, leadStatuses } = require('../../config/weitblick');

const MODULE = 'crm';
const PAGE_SIZE = 15;
const PRIORITIES = ['niedrig', 'normal', 'hoch'];

/* -------------------------------------------------------------------------- */
/*                             Datenbank-Helfer                                */
/* -------------------------------------------------------------------------- */

/** Schreibt einen Audit-Eintrag. */
async function addAudit(db, guildId, leadId, actorId, action, detail) {
  await db
    .prepare(
      'INSERT INTO lead_audit (guild_id, lead_id, actor_id, action, detail, created_at) VALUES (?,?,?,?,?,?)'
    )
    .run(guildId, leadId, actorId, action, detail == null ? null : String(detail), Date.now());
}

/** Lädt einen Lead guild-gebunden. */
async function getLead(db, guildId, id) {
  return await db.prepare('SELECT * FROM leads WHERE id = ? AND guild_id = ?').get(id, guildId);
}

/** Aktueller Berater = letzter Zuweisungseintrag im Audit-Log. */
async function getBerater(db, leadId) {
  const row = await db
    .prepare("SELECT detail FROM lead_audit WHERE lead_id = ? AND action = 'berater_zuweisung' ORDER BY id DESC LIMIT 1")
    .get(leadId);
  return row ? row.detail : null;
}

/** Neueste Notizen eines Leads. */
async function getNotes(db, leadId, limit = 5) {
  return await db.prepare('SELECT * FROM lead_notes WHERE lead_id = ? ORDER BY id DESC LIMIT ?').all(leadId, limit);
}

/** Zugriffsprüfung: nur Team (Owner/Admin/Team-Rollen). */
function ensureTeam(client, interaction) {
  const teamRoles = client.config.get(interaction.guildId, MODULE, 'teamRoles', []) || [];
  return (
    isOwner(interaction.user.id) ||
    hasAdminPermission(interaction.member) ||
    isTeamMember(interaction.member, teamRoles)
  );
}

/** Baut das Detail-Embed eines Leads. */
async function buildLeadEmbed(client, lead, db) {
  const berater = await getBerater(db, lead.id);
  const notes = await getNotes(db, lead.id, 5);
  const notesText = notes.length
    ? notes
        .map((n) => `• ${discordTimestamp(n.created_at, 'd')} \`${n.author_id}\`: ${truncate(escapeMarkdown(n.content), 120)}`)
        .join('\n')
    : '— keine Notizen';

  return embed({
    title: `Lead #${lead.id}`,
    color: theme.primary,
    fields: [
      { name: 'Nutzer', value: `\`${lead.user_id}\``, inline: true },
      { name: 'Status', value: lead.status, inline: true },
      { name: 'Priorität', value: lead.priority, inline: true },
      { name: 'Thema', value: truncate(lead.topic || '—', 256), inline: true },
      { name: 'Kategorien', value: truncate(lead.categories || '—', 256), inline: true },
      { name: 'Quelle', value: lead.source || '—', inline: true },
      { name: 'Berater', value: berater ? `\`${berater}\`` : '— nicht zugewiesen', inline: true },
      { name: 'Follow-up', value: lead.follow_up_at ? discordTimestamp(lead.follow_up_at) : '—', inline: true },
      { name: 'Angelegt', value: lead.created_at ? discordTimestamp(lead.created_at) : '—', inline: true },
      { name: 'Aktualisiert', value: lead.updated_at ? discordTimestamp(lead.updated_at) : '—', inline: true },
      { name: 'Notizen (neueste)', value: truncate(notesText, 1024) },
    ],
  });
}

/** Interaktionskomponenten für einen Lead. */
function buildLeadComponents(lead) {
  const statusRow1 = new ActionRowBuilder();
  const statusRow2 = new ActionRowBuilder();
  leadStatuses.forEach((s, i) => {
    const btn = new ButtonBuilder()
      .setCustomId(`crm_lead_status:${lead.id}:${s}`)
      .setLabel(s)
      .setStyle(s === lead.status ? ButtonStyle.Success : ButtonStyle.Secondary);
    if (i < 5) statusRow1.addComponents(btn);
    else statusRow2.addComponents(btn);
  });

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`crm_lead_note:${lead.id}`).setLabel('Notiz hinzufügen').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`crm_lead_delete:${lead.id}`).setLabel('Löschen').setStyle(ButtonStyle.Danger)
  );

  const assignRow = new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder()
      .setCustomId(`crm_assign_select:${lead.id}`)
      .setPlaceholder('Berater zuweisen')
      .setMinValues(1)
      .setMaxValues(1)
  );

  return [statusRow1, statusRow2, actionRow, assignRow];
}

/** Gefilterte, sortierte Lead-Abfrage mit Paginierung. */
async function queryLeads(db, guildId, { status, priority, topic, search, page }) {
  const where = ['guild_id = ?'];
  const params = [guildId];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (priority) {
    where.push('priority = ?');
    params.push(priority);
  }
  if (topic) {
    where.push('topic LIKE ?');
    params.push(`%${topic}%`);
  }
  if (search) {
    where.push('(topic LIKE ? OR categories LIKE ? OR user_id LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const whereSql = where.join(' AND ');
  const total = (await db.prepare(`SELECT COUNT(*) AS c FROM leads WHERE ${whereSql}`).get(...params)).c;
  const offset = (page - 1) * PAGE_SIZE;
  const rows = await db
    .prepare(
      `SELECT * FROM leads WHERE ${whereSql}
       ORDER BY CASE priority WHEN 'hoch' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, updated_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, PAGE_SIZE, offset);
  return { total, rows };
}

/** Select-Menüs für die Lead-Liste (Details anzeigen / Status ändern). */
function buildListComponents(rows) {
  const options = rows
    .slice(0, 25)
    .map((l) => ({ label: `#${l.id} ${l.status}`.slice(0, 100), description: truncate(l.topic || l.user_id, 90), value: String(l.id) }));

  const viewSelect = new StringSelectMenuBuilder()
    .setCustomId('crm_lead_view')
    .setPlaceholder('Lead-Details anzeigen')
    .addOptions(options);

  const statusSelect = new StringSelectMenuBuilder()
    .setCustomId('crm_lead_status')
    .setPlaceholder('Lead für Statusänderung wählen')
    .addOptions(options);

  return [new ActionRowBuilder().addComponents(viewSelect), new ActionRowBuilder().addComponents(statusSelect)];
}

/* -------------------------------------------------------------------------- */
/*                                  Command                                    */
/* -------------------------------------------------------------------------- */

function priorityChoices() {
  return PRIORITIES.map((p) => ({ name: p, value: p }));
}

const data = new SlashCommandBuilder()
  .setName('lead')
  .setDescription('Internes Lead-Management (nur Team)')
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName('hinzufuegen')
      .setDescription('Neuen Lead manuell anlegen')
      .addUserOption((o) => o.setName('mitglied').setDescription('Betroffenes Mitglied').setRequired(true))
      .addStringOption((o) => o.setName('thema').setDescription('Thema des Leads'))
      .addStringOption((o) => o.setName('kategorie').setDescription('Kategorie(n) des Leads'))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Priorität').addChoices(...priorityChoices()))
  )
  .addSubcommand((sub) =>
    sub
      .setName('liste')
      .setDescription('Gefilterte Lead-Übersicht')
      .addStringOption((o) =>
        o.setName('status').setDescription('Nach Status filtern').addChoices(...leadStatuses.map((s) => ({ name: s, value: s })))
      )
      .addStringOption((o) => o.setName('prioritaet').setDescription('Nach Priorität filtern').addChoices(...priorityChoices()))
      .addStringOption((o) => o.setName('thema').setDescription('Nach Thema (Teilstring) filtern'))
      .addStringOption((o) => o.setName('suche').setDescription('Freitextsuche (Thema/Kategorie/Nutzer-ID)'))
      .addIntegerOption((o) => o.setName('seite').setDescription('Seitennummer').setMinValue(1))
  )
  .addSubcommand((sub) =>
    sub
      .setName('info')
      .setDescription('Details eines Leads anzeigen')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
  )
  .addSubcommand((sub) =>
    sub
      .setName('status')
      .setDescription('Status eines Leads ändern')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
      .addStringOption((o) =>
        o.setName('status').setDescription('Neuer Status').setRequired(true).addChoices(...leadStatuses.map((s) => ({ name: s, value: s })))
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('prioritaet')
      .setDescription('Priorität eines Leads ändern')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Neue Priorität').setRequired(true).addChoices(...priorityChoices()))
  )
  .addSubcommand((sub) =>
    sub
      .setName('berater')
      .setDescription('Berater zuweisen')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
      .addUserOption((o) => o.setName('mitglied').setDescription('Berater (Mitglied)').setRequired(true))
  )
  .addSubcommand((sub) =>
    sub
      .setName('notiz')
      .setDescription('Notiz zu einem Lead hinzufügen')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
      .addStringOption((o) => o.setName('text').setDescription('Notiztext').setRequired(true))
  )
  .addSubcommand((sub) =>
    sub
      .setName('followup')
      .setDescription('Follow-up-Datum setzen (YYYY-MM-DD)')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
      .addStringOption((o) => o.setName('datum').setDescription('Datum im Format YYYY-MM-DD').setRequired(true))
  )
  .addSubcommand((sub) =>
    sub
      .setName('entfernen')
      .setDescription('Lead löschen')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID').setRequired(true))
  )
  .addSubcommand((sub) => sub.setName('faellig').setDescription('Fällige und überfällige Follow-ups anzeigen'))
  .addSubcommand((sub) =>
    sub
      .setName('audit')
      .setDescription('Audit-Log anzeigen')
      .addStringOption((o) => o.setName('id').setDescription('Nur Einträge eines Leads'))
  )
  .addSubcommand((sub) =>
    sub
      .setName('aus-alert')
      .setDescription('Aus einem AI-Hinweis einen Lead erzeugen')
      .addIntegerOption((o) => o.setName('alertid').setDescription('ID des AI-Hinweises').setRequired(true))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Priorität').addChoices(...priorityChoices()))
  )
  .addSubcommand((sub) => sub.setName('pipeline').setDescription('Übersicht der Leads nach Status'));

async function execute(client, interaction) {
  try {
    if (!ensureTeam(client, interaction)) {
      return interaction.reply({
        embeds: [denyEmbed(client, 'Lead-Management ist ausschließlich dem Team vorbehalten.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const sub = interaction.options.getSubcommand();
    switch (sub) {
      case 'hinzufuegen':
        return await cmdHinzufuegen(client, interaction);
      case 'liste':
        return await cmdListe(client, interaction);
      case 'info':
        return await cmdInfo(client, interaction);
      case 'status':
        return await cmdStatus(client, interaction);
      case 'prioritaet':
        return await cmdPrioritaet(client, interaction);
      case 'berater':
        return await cmdBerater(client, interaction);
      case 'notiz':
        return await cmdNotiz(client, interaction);
      case 'followup':
        return await cmdFollowup(client, interaction);
      case 'entfernen':
        return await cmdEntfernen(client, interaction);
      case 'faellig':
        return await cmdFaellig(client, interaction);
      case 'audit':
        return await cmdAudit(client, interaction);
      case 'aus-alert':
        return await cmdAusAlert(client, interaction);
      case 'pipeline':
        return await cmdPipeline(client, interaction);
      default:
        return interaction.reply({ embeds: [error('Unbekannter Unterbefehl.')], flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    client.logger.error(`Fehler in /lead: ${err.stack || err.message}`);
    const payload = { embeds: [error('Bei der Verarbeitung ist ein Fehler aufgetreten.')], flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) return interaction.followUp(payload).catch(() => {});
    return interaction.reply(payload).catch(() => {});
  }
}

async function cmdHinzufuegen(client, interaction) {
  const guildId = interaction.guildId;
  const member = interaction.options.getUser('mitglied', true);
  const topic = interaction.options.getString('thema');
  const categories = interaction.options.getString('kategorie');
  const priority = interaction.options.getString('prioritaet') || 'normal';
  const now = Date.now();

  const res = await client.db
    .prepare(
      `INSERT INTO leads (guild_id, user_id, added_by, topic, categories, status, priority, source, follow_up_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`
    )
    .run(guildId, member.id, interaction.user.id, topic || null, categories || null, 'neu', priority, 'manuell', null, now, now);

  const leadId = res.lastInsertRowid;
  await addAudit(client.db, guildId, leadId, interaction.user.id, 'lead_created', 'Quelle: manuell');
  await increment(client.db, guildId, 'lead_created');

  return interaction.reply({
    embeds: [success(`Lead **#${leadId}** für \`${member.id}\` wurde angelegt.`)],
    flags: MessageFlags.Ephemeral,
  });
}

async function cmdListe(client, interaction) {
  const guildId = interaction.guildId;
  const status = interaction.options.getString('status');
  const priority = interaction.options.getString('prioritaet');
  const topic = interaction.options.getString('thema');
  const search = interaction.options.getString('suche');
  const page = Math.max(1, interaction.options.getInteger('seite') || 1);

  const { total, rows } = await queryLeads(client.db, guildId, { status, priority, topic, search, page });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (!rows.length) {
    return interaction.reply({ embeds: [info(`Keine Leads gefunden (Seite ${page}/${pages}).`)], flags: MessageFlags.Ephemeral });
  }

  const lines = rows.map(
    (l) => `**#${l.id}** \`${l.user_id}\` — ${l.status} • ${l.priority} • ${truncate(escapeMarkdown(l.topic || '—'), 40)}`
  );

  const e = embed({
    title: 'Lead-Übersicht',
    color: theme.primary,
    description: lines.join('\n'),
    fields: [{ name: 'Treffer', value: `${total} (Seite ${page}/${pages})`, inline: true }],
  });

  return interaction.reply({ embeds: [e], components: buildListComponents(rows), flags: MessageFlags.Ephemeral });
}

async function cmdInfo(client, interaction) {
  const lead = await getLead(client.db, interaction.guildId, interaction.options.getString('id', true));
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
  return interaction.reply({
    embeds: [await buildLeadEmbed(client, lead, client.db)],
    components: buildLeadComponents(lead),
    flags: MessageFlags.Ephemeral,
  });
}

async function cmdStatus(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const status = interaction.options.getString('status', true);
  const lead = await getLead(client.db, guildId, id);
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
  if (!leadStatuses.includes(status)) {
    return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
  }

  const old = lead.status;
  await client.db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ? AND guild_id = ?').run(status, Date.now(), id, guildId);
  await addAudit(client.db, guildId, id, interaction.user.id, 'status_change', `${old} -> ${status}`);
  await increment(client.db, guildId, 'lead_status_change');

  return interaction.reply({ embeds: [success(`Status von Lead **#${id}** geändert: ${old} → ${status}`)], flags: MessageFlags.Ephemeral });
}

async function cmdPrioritaet(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const priority = interaction.options.getString('prioritaet', true);
  const lead = await getLead(client.db, guildId, id);
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

  await client.db.prepare('UPDATE leads SET priority = ?, updated_at = ? WHERE id = ? AND guild_id = ?').run(priority, Date.now(), id, guildId);
  await addAudit(client.db, guildId, id, interaction.user.id, 'priority_change', `${lead.priority} -> ${priority}`);

  return interaction.reply({ embeds: [success(`Priorität von Lead **#${id}** geändert: ${lead.priority} → ${priority}`)], flags: MessageFlags.Ephemeral });
}

async function cmdBerater(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const berater = interaction.options.getUser('mitglied', true);
  const lead = await getLead(client.db, guildId, id);
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

  await addAudit(client.db, guildId, id, interaction.user.id, 'berater_zuweisung', berater.id);
  await client.db.prepare('UPDATE leads SET updated_at = ? WHERE id = ? AND guild_id = ?').run(Date.now(), id, guildId);

  return interaction.reply({ embeds: [success(`Lead **#${id}** wurde \`${berater.id}\` als Berater zugewiesen.`)], flags: MessageFlags.Ephemeral });
}

async function cmdNotiz(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const text = interaction.options.getString('text', true);
  const lead = await getLead(client.db, guildId, id);
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

  await client.db.prepare('INSERT INTO lead_notes (lead_id, author_id, content, created_at) VALUES (?,?,?,?)').run(id, interaction.user.id, text, Date.now());
  await addAudit(client.db, guildId, id, interaction.user.id, 'notiz', truncate(text, 200));
  await client.db.prepare('UPDATE leads SET updated_at = ? WHERE id = ? AND guild_id = ?').run(Date.now(), id, guildId);

  return interaction.reply({ embeds: [success(`Notiz zu Lead **#${id}** hinzugefügt.`)], flags: MessageFlags.Ephemeral });
}

async function cmdFollowup(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const datum = interaction.options.getString('datum', true);
  const lead = await getLead(client.db, guildId, id);
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datum.trim());
  if (!match) {
    return interaction.reply({ embeds: [error('Ungültiges Datum. Bitte Format `YYYY-MM-DD` verwenden.')], flags: MessageFlags.Ephemeral });
  }
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ts = new Date(y, m - 1, d, 9, 0, 0, 0).getTime();
  if (m < 1 || m > 12 || d < 1 || d > 31 || Number.isNaN(ts)) {
    return interaction.reply({ embeds: [error('Ungültiges Datum.')], flags: MessageFlags.Ephemeral });
  }

  await client.db.prepare('UPDATE leads SET follow_up_at = ?, updated_at = ? WHERE id = ? AND guild_id = ?').run(ts, Date.now(), id, guildId);
  await addAudit(client.db, guildId, id, interaction.user.id, 'followup', datum);

  return interaction.reply({ embeds: [success(`Follow-up für Lead **#${id}** gesetzt: ${discordTimestamp(ts, 'D')}`)], flags: MessageFlags.Ephemeral });
}

async function cmdEntfernen(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const lead = await getLead(client.db, guildId, id);
  if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

  await addAudit(client.db, guildId, id, interaction.user.id, 'delete', `Nutzer ${lead.user_id}`);
  await client.db.prepare('DELETE FROM leads WHERE id = ? AND guild_id = ?').run(id, guildId);

  return interaction.reply({ embeds: [success(`Lead **#${id}** wurde entfernt (Notizen kaskadiert gelöscht).`)], flags: MessageFlags.Ephemeral });
}

async function cmdFaellig(client, interaction) {
  const guildId = interaction.guildId;
  const rows = await client.db
    .prepare('SELECT * FROM leads WHERE guild_id = ? AND follow_up_at IS NOT NULL AND follow_up_at <= ? ORDER BY follow_up_at ASC')
    .all(guildId, Date.now());

  if (!rows.length) {
    return interaction.reply({ embeds: [info('Keine fälligen oder überfälligen Follow-ups.')], flags: MessageFlags.Ephemeral });
  }

  const lines = rows.slice(0, 25).map(
    (l) => `• **#${l.id}** \`${l.user_id}\` — ${l.status} • ${l.priority} • ${discordTimestamp(l.follow_up_at, 'R')}`
  );

  return interaction.reply({
    embeds: [embed({ title: 'Fällige Follow-ups', color: theme.warning, description: lines.join('\n') })],
    flags: MessageFlags.Ephemeral,
  });
}

async function cmdAudit(client, interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id');
  const rows = id
    ? await client.db.prepare('SELECT * FROM lead_audit WHERE guild_id = ? AND lead_id = ? ORDER BY id DESC LIMIT 25').all(guildId, id)
    : await client.db.prepare('SELECT * FROM lead_audit WHERE guild_id = ? ORDER BY id DESC LIMIT 25').all(guildId);

  if (!rows.length) {
    return interaction.reply({ embeds: [info('Keine Audit-Einträge gefunden.')], flags: MessageFlags.Ephemeral });
  }

  const lines = rows.map(
    (a) =>
      `• ${discordTimestamp(a.created_at, 'd')} — **${a.action}**${a.lead_id ? ` (#${a.lead_id})` : ''}${
        a.actor_id ? ` von \`${a.actor_id}\`` : ''
      }${a.detail ? `: ${truncate(escapeMarkdown(a.detail), 120)}` : ''}`
  );

  return interaction.reply({
    embeds: [embed({ title: id ? `Audit-Log – Lead #${id}` : 'Audit-Log (neueste)', color: theme.info, description: lines.join('\n') })],
    flags: MessageFlags.Ephemeral,
  });
}

async function cmdAusAlert(client, interaction) {
  const guildId = interaction.guildId;
  const alertId = interaction.options.getInteger('alertid', true);
  const priority = interaction.options.getString('prioritaet') || 'normal';

  const alert = await client.db.prepare('SELECT * FROM ai_alerts WHERE id = ? AND guild_id = ?').get(alertId, guildId);
  if (!alert) {
    return interaction.reply({ embeds: [error('AI-Hinweis nicht gefunden.')], flags: MessageFlags.Ephemeral });
  }

  const now = Date.now();
  const res = await client.db
    .prepare(
      `INSERT INTO leads (guild_id, user_id, added_by, topic, categories, status, priority, source, follow_up_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`
    )
    .run(guildId, alert.user_id, interaction.user.id, alert.category || null, alert.category || null, 'neu', priority, 'ai', null, now, now);

  const leadId = res.lastInsertRowid;
  await client.db.prepare('UPDATE ai_alerts SET status = ? WHERE id = ? AND guild_id = ?').run('lead', alertId, guildId);
  await addAudit(client.db, guildId, leadId, interaction.user.id, 'aus_alert', `Alert #${alertId}`);
  await increment(client.db, guildId, 'lead_created');

  return interaction.reply({
    embeds: [success(`Lead **#${leadId}** aus AI-Hinweis #${alertId} erstellt (Quelle: ai).`)],
    flags: MessageFlags.Ephemeral,
  });
}

async function cmdPipeline(client, interaction) {
  const guildId = interaction.guildId;
  const rows = await client.db.prepare('SELECT status, COUNT(*) AS c FROM leads WHERE guild_id = ? GROUP BY status').all(guildId);
  const counts = Object.fromEntries(rows.map((r) => [r.status, r.c]));
  const total = rows.reduce((acc, r) => acc + r.c, 0);

  const fields = leadStatuses.map((s) => ({ name: s, value: String(counts[s] || 0), inline: true }));
  fields.push({ name: 'Gesamt', value: String(total), inline: true });

  return interaction.reply({
    embeds: [embed({ title: 'Lead-Pipeline', color: theme.primary, fields })],
    flags: MessageFlags.Ephemeral,
  });
}

/* -------------------------------------------------------------------------- */
/*                                  Buttons                                    */
/* -------------------------------------------------------------------------- */

const buttons = [
  {
    // Statusänderung direkt: crm_lead_status:<id>:<status>
    customId: 'crm_lead_status',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id, status] = interaction.customId.split(':');
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
        if (!leadStatuses.includes(status)) {
          return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
        }

        const old = lead.status;
        await client.db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ? AND guild_id = ?').run(status, Date.now(), id, interaction.guildId);
        await addAudit(client.db, interaction.guildId, id, interaction.user.id, 'status_change', `${old} -> ${status}`);
        await increment(client.db, interaction.guildId, 'lead_status_change');

        return interaction.update({
          embeds: [await buildLeadEmbed(client, await getLead(client.db, interaction.guildId, id), client.db)],
          components: buildLeadComponents(await getLead(client.db, interaction.guildId, id)),
        });
      } catch (err) {
        client.logger.error(`Fehler in crm (Status-Button): ${err.stack || err.message}`);
        return interaction.reply({ embeds: [error('Aktion fehlgeschlagen.')], flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    },
  },
  {
    // Details anzeigen: crm_lead_view:<id>
    customId: 'crm_lead_view',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id] = interaction.customId.split(':');
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
        return interaction.reply({
          embeds: [await buildLeadEmbed(client, lead, client.db)],
          components: buildLeadComponents(lead),
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        client.logger.error(`Fehler in crm (View-Button): ${err.stack || err.message}`);
      }
    },
  },
  {
    // Löschen: crm_lead_delete:<id>
    customId: 'crm_lead_delete',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id] = interaction.customId.split(':');
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

        await addAudit(client.db, interaction.guildId, id, interaction.user.id, 'delete', `Nutzer ${lead.user_id}`);
        await client.db.prepare('DELETE FROM leads WHERE id = ? AND guild_id = ?').run(id, interaction.guildId);

        return interaction.update({ embeds: [success(`Lead **#${id}** wurde entfernt.`)], components: [] });
      } catch (err) {
        client.logger.error(`Fehler in crm (Delete-Button): ${err.stack || err.message}`);
      }
    },
  },
  {
    // Notiz-Modal öffnen: crm_lead_note:<id>
    customId: 'crm_lead_note',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id] = interaction.customId.split(':');
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

        const modal = new ModalBuilder().setCustomId(`crm_note:${id}`).setTitle(`Notiz zu Lead #${id}`);
        const input = new TextInputBuilder()
          .setCustomId('text')
          .setLabel('Notiz')
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(1500)
          .setRequired(true);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      } catch (err) {
        client.logger.error(`Fehler in crm (Notiz-Button): ${err.stack || err.message}`);
      }
    },
  },
];

/* -------------------------------------------------------------------------- */
/*                                  Selects                                    */
/* -------------------------------------------------------------------------- */

const selects = [
  {
    // Details über die Liste: crm_lead_view (value = Lead-ID)
    customId: 'crm_lead_view',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const lead = await getLead(client.db, interaction.guildId, interaction.values[0]);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
        return interaction.reply({
          embeds: [await buildLeadEmbed(client, lead, client.db)],
          components: buildLeadComponents(lead),
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        client.logger.error(`Fehler in crm (View-Select): ${err.stack || err.message}`);
      }
    },
  },
  {
    // Statusänderung Schritt 1: crm_lead_status (value = Lead-ID)
    customId: 'crm_lead_status',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const id = interaction.values[0];
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

        const statusSelect = new StringSelectMenuBuilder()
          .setCustomId(`crm_lead_setstatus:${id}`)
          .setPlaceholder('Neuen Status wählen')
          .addOptions(leadStatuses.map((s) => ({ label: s, value: s })));

        return interaction.reply({
          embeds: [info(`Lead **#${id}** (aktuell: ${lead.status}) – bitte neuen Status wählen.`)],
          components: [new ActionRowBuilder().addComponents(statusSelect)],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        client.logger.error(`Fehler in crm (Status-Select): ${err.stack || err.message}`);
      }
    },
  },
  {
    // Statusänderung Schritt 2: crm_lead_setstatus:<id> (value = Status)
    customId: 'crm_lead_setstatus',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id] = interaction.customId.split(':');
        const status = interaction.values[0];
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });
        if (!leadStatuses.includes(status)) {
          return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
        }

        const old = lead.status;
        await client.db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ? AND guild_id = ?').run(status, Date.now(), id, interaction.guildId);
        await addAudit(client.db, interaction.guildId, id, interaction.user.id, 'status_change', `${old} -> ${status}`);
        await increment(client.db, interaction.guildId, 'lead_status_change');

        return interaction.update({ embeds: [success(`Status von Lead **#${id}** geändert: ${old} → ${status}`)], components: [] });
      } catch (err) {
        client.logger.error(`Fehler in crm (SetStatus-Select): ${err.stack || err.message}`);
      }
    },
  },
  {
    // Berater zuweisen: crm_assign_select:<id> (value = User-ID)
    customId: 'crm_assign_select',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id] = interaction.customId.split(':');
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

        const berater = interaction.values[0];
        await addAudit(client.db, interaction.guildId, id, interaction.user.id, 'berater_zuweisung', berater);
        await client.db.prepare('UPDATE leads SET updated_at = ? WHERE id = ? AND guild_id = ?').run(Date.now(), id, interaction.guildId);

        return interaction.reply({ embeds: [success(`Lead **#${id}** wurde \`${berater}\` als Berater zugewiesen.`)], flags: MessageFlags.Ephemeral });
      } catch (err) {
        client.logger.error(`Fehler in crm (Assign-Select): ${err.stack || err.message}`);
      }
    },
  },
];

/* -------------------------------------------------------------------------- */
/*                                   Modals                                    */
/* -------------------------------------------------------------------------- */

const modals = [
  {
    // Notiz-Modal: crm_note:<id>
    customId: 'crm_note',
    async execute(client, interaction) {
      try {
        if (!ensureTeam(client, interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, id] = interaction.customId.split(':');
        const lead = await getLead(client.db, interaction.guildId, id);
        if (!lead) return interaction.reply({ embeds: [error('Lead nicht gefunden.')], flags: MessageFlags.Ephemeral });

        const text = interaction.fields.getTextInputValue('text');
        await client.db.prepare('INSERT INTO lead_notes (lead_id, author_id, content, created_at) VALUES (?,?,?,?)').run(id, interaction.user.id, text, Date.now());
        await addAudit(client.db, interaction.guildId, id, interaction.user.id, 'notiz', truncate(text, 200));
        await client.db.prepare('UPDATE leads SET updated_at = ? WHERE id = ? AND guild_id = ?').run(Date.now(), id, interaction.guildId);

        return interaction.reply({ embeds: [success(`Notiz zu Lead **#${id}** hinzugefügt.`)], flags: MessageFlags.Ephemeral });
      } catch (err) {
        client.logger.error(`Fehler in crm (Notiz-Modal): ${err.stack || err.message}`);
      }
    },
  },
];

/* -------------------------------------------------------------------------- */
/*                                   Events                                    */
/* -------------------------------------------------------------------------- */

/** Benachrichtigt das Team über fällige Follow-ups. */
async function notifyDueFollowUps(client) {
  const now = Date.now();
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!client.config.isEnabled(guild.id, MODULE)) continue;

      const rows = await client.db
        .prepare('SELECT * FROM leads WHERE guild_id = ? AND follow_up_at IS NOT NULL AND follow_up_at <= ? ORDER BY follow_up_at ASC')
        .all(guild.id, now);
      if (!rows.length) continue;

      const teamRoles = client.config.get(guild.id, MODULE, 'teamRoles', []) || [];
      const mention = teamRoles.length ? `${teamRoles.map((r) => `<@&${r}>`).join(' ')} ` : '';
      const lines = rows
        .slice(0, 25)
        .map((l) => `• **#${l.id}** \`${l.user_id}\` — ${l.status} • ${l.priority} • ${discordTimestamp(l.follow_up_at, 'R')}`);

      const reportChannelId = client.config.get(guild.id, MODULE, 'category', null);
      if (reportChannelId) {
        const channel = await client.channels.fetch(reportChannelId).catch(() => null);
        if (channel?.isTextBased()) {
          await channel
            .send({
              content: mention || undefined,
              embeds: [embed({ title: '⚠️ Fällige Lead-Follow-ups', color: theme.warning, description: lines.join('\n') })],
            })
            .catch(() => {});
        }
      } else {
        client.logger.info(`CRM: ${rows.length} fällige Follow-ups (kein Berichtskanal konfiguriert).`);
      }
    } catch (err) {
      client.logger.error(`Fehler im CRM-Follow-up-Job: ${err.stack || err.message}`);
    }
  }
}

/** Löscht alte, abgeschlossene Leads und verworfene AI-Alerts (Aufbewahrung). */
async function runRetention(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!client.config.isEnabled(guild.id, MODULE)) continue;

      const days = Number(client.config.get(guild.id, MODULE, 'retentionDays', 365)) || 365;
      const cutoff = Date.now() - days * 86400000;

      const stale = await client.db
        .prepare("SELECT * FROM leads WHERE guild_id = ? AND status = 'kein_weiteres_interesse' AND updated_at < ?")
        .all(guild.id, cutoff);
      for (const l of stale) {
        await addAudit(client.db, guild.id, l.id, null, 'retention_delete', `Nutzer ${l.user_id}, älter als ${days} Tage`);
        await client.db.prepare('DELETE FROM leads WHERE id = ? AND guild_id = ?').run(l.id, guild.id);
      }

      const staleAlerts = (await client.db
        .prepare("SELECT COUNT(*) AS c FROM ai_alerts WHERE guild_id = ? AND status = 'verworfen' AND created_at < ?")
        .get(guild.id, cutoff)).c;
      await client.db
        .prepare("DELETE FROM ai_alerts WHERE guild_id = ? AND status = 'verworfen' AND created_at < ?")
        .run(guild.id, cutoff);

      if (stale.length || staleAlerts) {
        client.systemLog('info', MODULE, `Retention: ${stale.length} Leads und ${staleAlerts} Alerts gelöscht (Guild ${guild.id}).`);
      }
    } catch (err) {
      client.logger.error(`Fehler im CRM-Retention-Job: ${err.stack || err.message}`);
    }
  }
}

const clientReady = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    client.scheduler.register('crm_followups_daily', {
      type: 'daily',
      times: ['08:00'],
      handler: (c) => notifyDueFollowUps(c),
    });
    client.scheduler.register('crm_retention_daily', {
      type: 'daily',
      times: ['03:30'],
      handler: (c) => runRetention(c),
    });
  },
};

module.exports = {
  name: MODULE,
  commands: [{ data, execute }],
  buttons,
  selects,
  modals,
  events: [clientReady],
};
