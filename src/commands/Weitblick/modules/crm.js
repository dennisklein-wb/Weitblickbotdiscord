// crm.js — Gruppe "lead": internes CRM & Lead-Management (nur Team).
//
// Alle Aktionen werden im Audit-Log protokolliert. Zugriff: Owner, Administrator
// oder eine der konfigurierten Team-Rollen (crm.teamRoles).
// Vertrag: { group, build(groupBuilder), handle(interaction, client, sub, guildConfig) }

import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, UserSelectMenuBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { embed, success, error, info } from '../../../utils/wbEmbeds.js';
import { escapeMarkdown, truncate, discordTimestamp } from '../../../utils/wbHelpers.js';
import { denyEmbed, isTeamMember } from '../../../utils/wbPermission.js';
import { increment } from '../../../services/wbAnalytics.js';
import { get as getConfig, isEnabled } from '../../../services/wbConfig.js';
import {
  listLeads, getLead, createLead, updateLead, deleteLead,
  addLeadNote, listLeadNotes, addLeadAudit, getLeadAdvisor, listLeadAudit,
  listDueFollowUps, getAlert, updateAlert, listAlerts, deleteAlert,
} from '../../../services/weitblickService.js';
import { WB_THEME, WB_LEAD_STATUSES } from '../../../config/weitblick.js';
import { logger } from '../../../utils/logger.js';

const group = 'lead';
const MODULE = 'crm';
const PAGE_SIZE = 15;
const PRIORITIES = ['niedrig', 'normal', 'hoch'];
const leadStatuses = WB_LEAD_STATUSES;

function reply(interaction, payload) {
  return InteractionHelper.safeEditReply(interaction, payload);
}

/** Zugriffsprüfung: nur Team (Owner/Admin/Team-Rollen). */
async function ensureTeam(interaction) {
  const teamRoles = (await getConfig(interaction.guildId, MODULE, 'teamRoles', [])) || [];
  return isTeamMember(interaction.member, teamRoles);
}

/** Baut das Detail-Embed eines Leads. */
export async function buildLeadEmbed(guildId, lead) {
  const berater = await getLeadAdvisor(guildId, lead.id);
  const notes = await listLeadNotes(guildId, lead.id, 5);
  const notesText = notes.length
    ? notes
        .map((n) => `• ${discordTimestamp(Date.parse(n.createdAt) || Date.now(), 'd')} \`${n.authorId}\`: ${truncate(escapeMarkdown(n.content), 120)}`)
        .join('\n')
    : '— keine Notizen';

  return embed({
    title: `Lead #${lead.id}`,
    color: WB_THEME.primary,
    fields: [
      { name: 'Nutzer', value: `\`${lead.userId}\``, inline: true },
      { name: 'Status', value: lead.status, inline: true },
      { name: 'Priorität', value: lead.priority, inline: true },
      { name: 'Thema', value: truncate(lead.topic || '—', 256), inline: true },
      { name: 'Kategorien', value: truncate(lead.categories || '—', 256), inline: true },
      { name: 'Quelle', value: lead.source || '—', inline: true },
      { name: 'Berater', value: berater ? `\`${berater}\`` : '— nicht zugewiesen', inline: true },
      { name: 'Follow-up', value: lead.followUpAt ? discordTimestamp(lead.followUpAt) : '—', inline: true },
      { name: 'Angelegt', value: lead.createdAt ? discordTimestamp(Date.parse(lead.createdAt) || Date.now()) : '—', inline: true },
      { name: 'Aktualisiert', value: lead.updatedAt ? discordTimestamp(Date.parse(lead.updatedAt) || Date.now()) : '—', inline: true },
      { name: 'Notizen (neueste)', value: truncate(notesText, 1024) },
    ],
  });
}

/** Interaktionskomponenten für einen Lead. */
export function buildLeadComponents(lead) {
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

/** Select-Menüs für die Lead-Liste (Details anzeigen / Status ändern). */
export function buildListComponents(rows) {
  const options = rows
    .slice(0, 25)
    .map((l) => ({ label: `#${l.id} ${l.status}`.slice(0, 100), description: truncate(l.topic || l.userId, 90), value: String(l.id) }));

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

/** Gefilterte, sortierte Lead-Abfrage mit Paginierung (in-memory). */
function queryLeads(leads, { status, priority, topic, search, page }) {
  let filtered = leads;
  if (status) filtered = filtered.filter((l) => l.status === status);
  if (priority) filtered = filtered.filter((l) => l.priority === priority);
  if (topic) {
    const t = topic.toLowerCase();
    filtered = filtered.filter((l) => (l.topic || '').toLowerCase().includes(t));
  }
  if (search) {
    const s = search.toLowerCase();
    filtered = filtered.filter(
      (l) => (l.topic || '').toLowerCase().includes(s)
        || (l.categories || '').toLowerCase().includes(s)
        || String(l.userId).includes(s)
    );
  }
  const rank = { hoch: 0, normal: 1, niedrig: 2 };
  const time = (v) => (v ? Date.parse(v) || 0 : 0);
  filtered = [...filtered].sort(
    (a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1) || time(b.updatedAt) - time(a.updatedAt)
  );
  const total = filtered.length;
  const offset = (page - 1) * PAGE_SIZE;
  const rows = filtered.slice(offset, offset + PAGE_SIZE);
  return { total, rows };
}

/** Parst "YYYY-MM-DD" zu einem Zeitstempel (09:00 Uhr lokal). */
function parseDate(str) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str).trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const ts = new Date(y, m - 1, d, 9, 0, 0, 0).getTime();
  return Number.isNaN(ts) ? null : ts;
}

function priorityChoices() {
  return PRIORITIES.map((p) => ({ name: p, value: p }));
}

/* ------------------------------ Subcommands ------------------------------ */

async function cmdHinzufuegen(interaction) {
  const guildId = interaction.guildId;
  const member = interaction.options.getUser('mitglied', true);
  const topic = interaction.options.getString('thema');
  const categories = interaction.options.getString('kategorie');
  const priority = interaction.options.getString('prioritaet') || 'normal';

  const lead = await createLead(guildId, {
    userId: member.id, addedBy: interaction.user.id, topic: topic || null,
    categories: categories || null, priority, source: 'manuell',
  });
  await addLeadAudit(guildId, { leadId: lead.id, actorId: interaction.user.id, action: 'lead_created', detail: 'Quelle: manuell' });
  await increment(interaction.client, guildId, 'lead_created').catch(() => {});

  return reply(interaction, { embeds: [success(`Lead **#${lead.id}** für \`${member.id}\` wurde angelegt.`)] });
}

async function cmdListe(interaction) {
  const guildId = interaction.guildId;
  const status = interaction.options.getString('status');
  const priority = interaction.options.getString('prioritaet');
  const topic = interaction.options.getString('thema');
  const search = interaction.options.getString('suche');
  const page = Math.max(1, interaction.options.getInteger('seite') || 1);

  const { total, rows } = queryLeads(await listLeads(guildId), { status, priority, topic, search, page });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (!rows.length) {
    return reply(interaction, { embeds: [info(`Keine Leads gefunden (Seite ${page}/${pages}).`)] });
  }

  const lines = rows.map(
    (l) => `**#${l.id}** \`${l.userId}\` — ${l.status} • ${l.priority} • ${truncate(escapeMarkdown(l.topic || '—'), 40)}`
  );

  const e = embed({
    title: 'Lead-Übersicht',
    color: WB_THEME.primary,
    description: lines.join('\n'),
    fields: [{ name: 'Treffer', value: `${total} (Seite ${page}/${pages})`, inline: true }],
  });

  return reply(interaction, { embeds: [e], components: buildListComponents(rows) });
}

async function cmdInfo(interaction) {
  const guildId = interaction.guildId;
  const lead = await getLead(guildId, interaction.options.getString('id', true));
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });
  return reply(interaction, { embeds: [await buildLeadEmbed(guildId, lead)], components: buildLeadComponents(lead) });
}

async function cmdStatus(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const status = interaction.options.getString('status', true);
  const lead = await getLead(guildId, id);
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });
  if (!leadStatuses.includes(status)) return reply(interaction, { embeds: [error('Ungültiger Status.')] });

  const old = lead.status;
  await updateLead(guildId, id, { status });
  await addLeadAudit(guildId, { leadId: id, actorId: interaction.user.id, action: 'status_change', detail: `${old} -> ${status}` });
  await increment(interaction.client, guildId, 'lead_status_change').catch(() => {});

  return reply(interaction, { embeds: [success(`Status von Lead **#${id}** geändert: ${old} → ${status}`)] });
}

async function cmdPrioritaet(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const priority = interaction.options.getString('prioritaet', true);
  const lead = await getLead(guildId, id);
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });

  await updateLead(guildId, id, { priority });
  await addLeadAudit(guildId, { leadId: id, actorId: interaction.user.id, action: 'priority_change', detail: `${lead.priority} -> ${priority}` });

  return reply(interaction, { embeds: [success(`Priorität von Lead **#${id}** geändert: ${lead.priority} → ${priority}`)] });
}

async function cmdBerater(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const berater = interaction.options.getUser('mitglied', true);
  const lead = await getLead(guildId, id);
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });

  await addLeadAudit(guildId, { leadId: id, actorId: interaction.user.id, action: 'berater_zuweisung', detail: berater.id });
  await updateLead(guildId, id, {});

  return reply(interaction, { embeds: [success(`Lead **#${id}** wurde \`${berater.id}\` als Berater zugewiesen.`)] });
}

async function cmdNotiz(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const text = interaction.options.getString('text', true);
  const lead = await getLead(guildId, id);
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });

  await addLeadNote(guildId, id, interaction.user.id, text);
  await addLeadAudit(guildId, { leadId: id, actorId: interaction.user.id, action: 'notiz', detail: truncate(text, 200) });
  await updateLead(guildId, id, {});

  return reply(interaction, { embeds: [success(`Notiz zu Lead **#${id}** hinzugefügt.`)] });
}

async function cmdFollowup(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const datum = interaction.options.getString('datum', true);
  const lead = await getLead(guildId, id);
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });

  const ts = parseDate(datum);
  if (ts == null) return reply(interaction, { embeds: [error('Ungültiges Datum. Bitte Format `YYYY-MM-DD` verwenden.')] });

  await updateLead(guildId, id, { followUpAt: ts });
  await addLeadAudit(guildId, { leadId: id, actorId: interaction.user.id, action: 'followup', detail: datum });

  return reply(interaction, { embeds: [success(`Follow-up für Lead **#${id}** gesetzt: ${discordTimestamp(ts, 'D')}`)] });
}

async function cmdEntfernen(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id', true);
  const lead = await getLead(guildId, id);
  if (!lead) return reply(interaction, { embeds: [error('Lead nicht gefunden.')] });

  await addLeadAudit(guildId, { leadId: id, actorId: interaction.user.id, action: 'delete', detail: `Nutzer ${lead.userId}` });
  await deleteLead(guildId, id);

  return reply(interaction, { embeds: [success(`Lead **#${id}** wurde entfernt (Notizen kaskadiert gelöscht).`)] });
}

async function cmdFaellig(interaction) {
  const guildId = interaction.guildId;
  const rows = await listDueFollowUps(guildId, Date.now());
  if (!rows.length) return reply(interaction, { embeds: [info('Keine fälligen oder überfälligen Follow-ups.')] });

  const lines = rows.slice(0, 25).map(
    (l) => `• **#${l.id}** \`${l.userId}\` — ${l.status} • ${l.priority} • ${discordTimestamp(l.followUpAt, 'R')}`
  );

  return reply(interaction, { embeds: [embed({ title: 'Fällige Follow-ups', color: WB_THEME.warning, description: lines.join('\n') })] });
}

async function cmdAudit(interaction) {
  const guildId = interaction.guildId;
  const id = interaction.options.getString('id');
  const rows = await listLeadAudit(guildId, { leadId: id || null, limit: 25 });
  if (!rows.length) return reply(interaction, { embeds: [info('Keine Audit-Einträge gefunden.')] });

  const lines = rows.map(
    (a) =>
      `• ${discordTimestamp(Date.parse(a.createdAt) || Date.now(), 'd')} — **${a.action}**${a.leadId ? ` (#${a.leadId})` : ''}${
        a.actorId ? ` von \`${a.actorId}\`` : ''
      }${a.detail ? `: ${truncate(escapeMarkdown(a.detail), 120)}` : ''}`
  );

  return reply(interaction, { embeds: [embed({ title: id ? `Audit-Log – Lead #${id}` : 'Audit-Log (neueste)', color: WB_THEME.info, description: lines.join('\n') })] });
}

async function cmdAusAlert(interaction) {
  const guildId = interaction.guildId;
  const alertId = interaction.options.getInteger('alertid', true);
  const priority = interaction.options.getString('prioritaet') || 'normal';

  const alert = await getAlert(guildId, alertId);
  if (!alert) return reply(interaction, { embeds: [error('AI-Hinweis nicht gefunden.')] });

  const lead = await createLead(guildId, {
    userId: alert.userId, addedBy: interaction.user.id, topic: alert.category || null,
    categories: alert.category || null, priority, source: 'ai',
  });
  await updateAlert(guildId, alertId, { status: 'lead' });
  await addLeadAudit(guildId, { leadId: lead.id, actorId: interaction.user.id, action: 'aus_alert', detail: `Alert #${alertId}` });
  await increment(interaction.client, guildId, 'lead_created').catch(() => {});

  return reply(interaction, { embeds: [success(`Lead **#${lead.id}** aus AI-Hinweis #${alertId} erstellt (Quelle: ai).`)] });
}

async function cmdPipeline(interaction) {
  const guildId = interaction.guildId;
  const counts = {};
  for (const l of await listLeads(guildId)) counts[l.status] = (counts[l.status] || 0) + 1;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const fields = leadStatuses.map((s) => ({ name: s, value: String(counts[s] || 0), inline: true }));
  fields.push({ name: 'Gesamt', value: String(total), inline: true });

  return reply(interaction, { embeds: [embed({ title: 'Lead-Pipeline', color: WB_THEME.primary, fields })] });
}

export default {
  group,
  build(g) {
    g.setName(group).setDescription('Internes Lead-Management (nur Team)');
    g.addSubcommand((s) => s.setName('hinzufuegen').setDescription('Neuen Lead manuell anlegen.')
      .addUserOption((o) => o.setName('mitglied').setDescription('Betroffenes Mitglied.').setRequired(true))
      .addStringOption((o) => o.setName('thema').setDescription('Thema des Leads.'))
      .addStringOption((o) => o.setName('kategorie').setDescription('Kategorie(n) des Leads.'))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Priorität.').addChoices(...priorityChoices())));
    g.addSubcommand((s) => s.setName('liste').setDescription('Gefilterte Lead-Übersicht.')
      .addStringOption((o) => o.setName('status').setDescription('Nach Status filtern.').addChoices(...leadStatuses.map((v) => ({ name: v, value: v }))))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Nach Priorität filtern.').addChoices(...priorityChoices()))
      .addStringOption((o) => o.setName('thema').setDescription('Nach Thema (Teilstring) filtern.'))
      .addStringOption((o) => o.setName('suche').setDescription('Freitextsuche (Thema/Kategorie/Nutzer-ID).'))
      .addIntegerOption((o) => o.setName('seite').setDescription('Seitennummer.').setMinValue(1)));
    g.addSubcommand((s) => s.setName('info').setDescription('Details eines Leads anzeigen.')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true)));
    g.addSubcommand((s) => s.setName('status').setDescription('Status eines Leads ändern.')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true))
      .addStringOption((o) => o.setName('status').setDescription('Neuer Status.').setRequired(true).addChoices(...leadStatuses.map((v) => ({ name: v, value: v })))));
    g.addSubcommand((s) => s.setName('prioritaet').setDescription('Priorität eines Leads ändern.')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Neue Priorität.').setRequired(true).addChoices(...priorityChoices())));
    g.addSubcommand((s) => s.setName('berater').setDescription('Berater zuweisen.')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true))
      .addUserOption((o) => o.setName('mitglied').setDescription('Berater (Mitglied).').setRequired(true)));
    g.addSubcommand((s) => s.setName('notiz').setDescription('Notiz zu einem Lead hinzufügen.')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true))
      .addStringOption((o) => o.setName('text').setDescription('Notiztext.').setRequired(true)));
    g.addSubcommand((s) => s.setName('followup').setDescription('Follow-up-Datum setzen (YYYY-MM-DD).')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true))
      .addStringOption((o) => o.setName('datum').setDescription('Datum im Format YYYY-MM-DD.').setRequired(true)));
    g.addSubcommand((s) => s.setName('entfernen').setDescription('Lead löschen.')
      .addStringOption((o) => o.setName('id').setDescription('Lead-ID.').setRequired(true)));
    g.addSubcommand((s) => s.setName('faellig').setDescription('Fällige und überfällige Follow-ups anzeigen.'));
    g.addSubcommand((s) => s.setName('audit').setDescription('Audit-Log anzeigen.')
      .addStringOption((o) => o.setName('id').setDescription('Nur Einträge eines Leads.')));
    g.addSubcommand((s) => s.setName('aus-alert').setDescription('Aus einem AI-Hinweis einen Lead erzeugen.')
      .addIntegerOption((o) => o.setName('alertid').setDescription('ID des AI-Hinweises.').setRequired(true))
      .addStringOption((o) => o.setName('prioritaet').setDescription('Priorität.').addChoices(...priorityChoices())));
    g.addSubcommand((s) => s.setName('pipeline').setDescription('Übersicht der Leads nach Status.'));
    return g;
  },

  async handle(interaction, client, sub) {
    if (!(await ensureTeam(interaction))) {
      return reply(interaction, { embeds: [denyEmbed('Lead-Management ist ausschließlich dem Team vorbehalten.')] });
    }

    switch (sub) {
      case 'hinzufuegen': return cmdHinzufuegen(interaction);
      case 'liste': return cmdListe(interaction);
      case 'info': return cmdInfo(interaction);
      case 'status': return cmdStatus(interaction);
      case 'prioritaet': return cmdPrioritaet(interaction);
      case 'berater': return cmdBerater(interaction);
      case 'notiz': return cmdNotiz(interaction);
      case 'followup': return cmdFollowup(interaction);
      case 'entfernen': return cmdEntfernen(interaction);
      case 'faellig': return cmdFaellig(interaction);
      case 'audit': return cmdAudit(interaction);
      case 'aus-alert': return cmdAusAlert(interaction);
      case 'pipeline': return cmdPipeline(interaction);
      default: return reply(interaction, { embeds: [error('Unbekannter Unterbefehl.')] });
    }
  },
};

export { MODULE, leadStatuses };

/* ------------------------- Hintergrund-Aufgaben ------------------------- */

/** Benachrichtigt das Team über fällige Follow-ups (Scheduler-Job, täglich). */
export async function notifyDueFollowUps(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!(await isEnabled(guild.id, MODULE))) continue;
      const rows = await listDueFollowUps(guild.id, Date.now());
      if (!rows.length) continue;

      const teamRoles = (await getConfig(guild.id, MODULE, 'teamRoles', [])) || [];
      const mention = teamRoles.length ? `${teamRoles.map((r) => `<@&${r}>`).join(' ')} ` : '';
      const lines = rows
        .slice(0, 25)
        .map((l) => `• **#${l.id}** \`${l.userId}\` — ${l.status} • ${l.priority} • ${discordTimestamp(l.followUpAt, 'R')}`);

      const reportChannelId = await getConfig(guild.id, MODULE, 'category', null);
      if (reportChannelId) {
        const channel = await client.channels.fetch(reportChannelId).catch(() => null);
        if (channel?.isTextBased()) {
          await channel
            .send({ content: mention || undefined, embeds: [embed({ title: 'Fällige Lead-Follow-ups', color: WB_THEME.warning, description: lines.join('\n') })] })
            .catch(() => {});
        }
      } else {
        logger.info(`[Weitblick] CRM: ${rows.length} fällige Follow-ups (kein Berichtskanal konfiguriert).`);
      }
    } catch (err) {
      logger.error(`[Weitblick] CRM-Follow-up-Job Guild ${guild.id}: ${err.message}`);
    }
  }
}

/** Löscht alte, abgeschlossene Leads und verworfene AI-Alerts (Aufbewahrung, täglich). */
export async function runRetention(client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!(await isEnabled(guild.id, MODULE))) continue;

      const days = Number(await getConfig(guild.id, MODULE, 'retentionDays', 365)) || 365;
      const cutoff = Date.now() - days * 86400000;

      const stale = (await listLeads(guild.id)).filter(
        (l) => l.status === 'kein_weiteres_interesse' && (Date.parse(l.updatedAt) || 0) < cutoff
      );
      for (const l of stale) {
        await addLeadAudit(guild.id, { leadId: l.id, actorId: null, action: 'retention_delete', detail: `Nutzer ${l.userId}, älter als ${days} Tage` });
        await deleteLead(guild.id, l.id);
      }

      const staleAlerts = (await listAlerts(guild.id, { limit: Infinity })).filter(
        (a) => a.status === 'verworfen' && (Date.parse(a.createdAt) || 0) < cutoff
      );
      for (const a of staleAlerts) await deleteAlert(guild.id, a.id);

      if (stale.length || staleAlerts.length) {
        logger.info(`[Weitblick] Retention: ${stale.length} Leads und ${staleAlerts.length} Alerts gelöscht (Guild ${guild.id}).`);
      }
    } catch (err) {
      logger.error(`[Weitblick] CRM-Retention-Job Guild ${guild.id}: ${err.message}`);
    }
  }
}
