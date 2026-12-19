'use strict';

const {
  SlashCommandBuilder,
  MessageFlags,
  Events,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} = require('discord.js');

const { hasAdminPermission, denyEmbed } = require('../../core/permissions');
const { embed, success, error, info, theme } = require('../../utils/embeds');
const { truncate } = require('../../utils/helpers');

const MODULE = 'social';

const STATUSES = ['offen', 'geplant', 'umgesetzt', 'abgelehnt'];
const STATUS_LABELS = {
  offen: '🟦 Offen',
  geplant: '🟨 Geplant',
  umgesetzt: '🟩 Umgesetzt',
  abgelehnt: '🟥 Abgelehnt',
};
const STATUS_COLORS = {
  offen: theme.info,
  geplant: theme.warning,
  umgesetzt: theme.success,
  abgelehnt: theme.danger,
};

/* -------------------------------------------------------------------------- */
/* Hilfsfunktionen                                                             */
/* -------------------------------------------------------------------------- */

function isTeam(interaction) {
  return hasAdminPermission(interaction.member);
}

/** Liest einen Vorschlag anhand seiner ID. */
async function getSuggestion(db, id) {
  return (await db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id)) || null;
}

/** Zählt die Stimmen neu und aktualisiert die Vorschlagszeile. */
async function recountVotes(db, id) {
  const up = (await db.prepare('SELECT COUNT(*) AS c FROM suggestion_votes WHERE suggestion_id = ? AND value = 1').get(id)).c;
  const down = (await db.prepare('SELECT COUNT(*) AS c FROM suggestion_votes WHERE suggestion_id = ? AND value = -1').get(id)).c;
  await db.prepare('UPDATE suggestions SET upvotes = ?, downvotes = ? WHERE id = ?').run(up, down, id);
  return { up, down };
}

/** Baut das Embed eines Vorschlags. */
function suggestionEmbed(row) {
  return embed({
    title: `💡 Vorschlag #${row.id}`,
    description: truncate(row.content, 3800),
    color: STATUS_COLORS[row.status] || theme.primary,
    fields: [
      { name: 'Autor', value: `<@${row.user_id}>`, inline: true },
      { name: 'Status', value: STATUS_LABELS[row.status] || row.status, inline: true },
      { name: 'Stimmen', value: `👍 ${row.upvotes}  ·  👎 ${row.downvotes}`, inline: true },
    ],
    footer: 'Stimme mit 👍/👎 ab • Statusänderungen nur durch das Team',
  });
}

/** Baut die Buttons eines Vorschlags (Abstimmung + Status). */
function suggestionComponents(id) {
  const voteRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`suggestion_vote:up:${id}`).setLabel('👍 Dafür').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`suggestion_vote:down:${id}`).setLabel('👎 Dagegen').setStyle(ButtonStyle.Danger)
  );
  const statusRow = new ActionRowBuilder().addComponents(
    ...STATUSES.map((s) =>
      new ButtonBuilder()
        .setCustomId(`suggestion_status:${id}:${s}`)
        .setLabel(STATUS_LABELS[s].replace(/^[^ ]+ /, ''))
        .setStyle(ButtonStyle.Secondary)
    )
  );
  return [voteRow, statusRow];
}

/** Sendet dem Autor eine DM (Fehler werden ignoriert). */
async function notifyAuthor(client, userId, embedBuilder) {
  try {
    const user = await client.users.fetch(userId);
    await user.send({ embeds: [embedBuilder] });
  } catch {
    /* DMs können deaktiviert sein – darf den Ablauf nicht stören */
  }
}

/** Ermittelt aktuelles Datum (Tag/Monat) in der Scheduler-Zeitzone. */
function currentDayMonth(client) {
  const tz = client.scheduler?.timezone || 'Europe/Berlin';
  const parts = new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit' }).formatToParts(new Date());
  const day = Number(parts.find((p) => p.type === 'day').value);
  const month = Number(parts.find((p) => p.type === 'month').value);
  return { day, month };
}

/** Täglicher Geburtstags-Job (Glückwünsche). */
async function runBirthdayJob(client) {
  const { day, month } = currentDayMonth(client);
  for (const guild of client.guilds.cache.values()) {
    try {
      if (!client.config.isEnabled(guild.id, MODULE)) continue;
      const channelId = client.config.get(guild.id, MODULE, 'birthdayChannel');
      if (!channelId) continue;

      const rows = await client.db
        .prepare('SELECT user_id FROM birthdays WHERE guild_id = ? AND day = ? AND month = ?')
        .all(guild.id, day, month);
      if (!rows.length) continue;

      let channel;
      try {
        channel = await guild.channels.fetch(channelId);
      } catch {
        channel = null;
      }
      if (!channel || !channel.isTextBased()) continue;

      const mentions = rows.map((r) => `<@${r.user_id}>`).join(', ');
      const e = embed({
        title: '🎂 Herzlichen Glückwunsch!',
        description: `Heute gratulieren wir: ${mentions}\n\nWir wünschen dir alles Gute für dein neues Lebensjahr! 🎉`,
        color: theme.accent,
      });
      await channel.send({ content: mentions, embeds: [e] }).catch(() => {});
    } catch {
      /* Einzelne Guild-Fehler nicht eskalieren */
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Events                                                                      */
/* -------------------------------------------------------------------------- */

const events = [
  {
    name: Events.ClientReady,
    once: true,
    execute(client) {
      if (client.scheduler?.register) {
        client.scheduler.register('social_birthdays', {
          type: 'daily',
          times: ['09:00'],
          handler: (c) => runBirthdayJob(c),
        });
      }
    },
  },
];

/* -------------------------------------------------------------------------- */
/* Slash-Commands                                                              */
/* -------------------------------------------------------------------------- */

const vorschlagCommand = {
  data: new SlashCommandBuilder()
    .setName('vorschlag')
    .setDescription('Reiche einen Vorschlag für die Community ein')
    .addStringOption((o) => o.setName('text').setDescription('Dein Vorschlag').setRequired(true).setMaxLength(1000)),
  async execute(client, interaction) {
    try {
      const guildId = interaction.guildId;
      if (!client.config.isEnabled(guildId, MODULE)) {
        return interaction.reply({ embeds: [warnDisabled(client)], flags: MessageFlags.Ephemeral });
      }

      const content = interaction.options.getString('text', true);
      const channelId = client.config.get(guildId, MODULE, 'suggestionChannel');
      if (!channelId) {
        return interaction.reply({
          embeds: [error('Es ist kein Vorschlagskanal konfiguriert. Bitte an das Team wenden.')],
          flags: MessageFlags.Ephemeral,
        });
      }

      let channel;
      try {
        channel = await interaction.guild.channels.fetch(channelId);
      } catch {
        channel = null;
      }
      if (!channel || !channel.isTextBased()) {
        return interaction.reply({ embeds: [error('Der Vorschlagskanal ist ungültig.')], flags: MessageFlags.Ephemeral });
      }

      const info2 = await client.db
        .prepare('INSERT INTO suggestions (guild_id, user_id, content, status, upvotes, downvotes, created_at) VALUES (?,?,?,?,0,0,?) RETURNING id')
        .run(guildId, interaction.user.id, content, 'offen', Date.now());
      const id = Number(info2.lastInsertRowid);

      const row = await getSuggestion(client.db, id);
      const msg = await channel.send({ embeds: [suggestionEmbed(row)], components: suggestionComponents(id) });
      await client.db.prepare('UPDATE suggestions SET message_id = ? WHERE id = ?').run(msg.id, id);

      return interaction.reply({ embeds: [success(`Dein Vorschlag wurde eingereicht: ${msg.url}`, '✅ Vorschlag erstellt')], flags: MessageFlags.Ephemeral });
    } catch (err) {
      client.logger?.error?.(`/vorschlag Fehler: ${err.message}`);
      return safeReply(interaction, error('Der Vorschlag konnte nicht erstellt werden.'));
    }
  },
};

const geburtstagCommand = {
  data: new SlashCommandBuilder()
    .setName('geburtstag')
    .setDescription('Geburtstage verwalten')
    .addSubcommand((s) =>
      s
        .setName('set')
        .setDescription('Deinen Geburtstag eintragen')
        .addIntegerOption((o) => o.setName('tag').setDescription('Tag (1–31)').setRequired(true).setMinValue(1).setMaxValue(31))
        .addIntegerOption((o) => o.setName('monat').setDescription('Monat (1–12)').setRequired(true).setMinValue(1).setMaxValue(12))
        .addIntegerOption((o) => o.setName('jahr').setDescription('Geburtsjahr (optional)').setRequired(false).setMinValue(1900).setMaxValue(2020))
    )
    .addSubcommand((s) => s.setName('liste').setDescription('Alle eingetragenen Geburtstage anzeigen'))
    .addSubcommand((s) => s.setName('entfernen').setDescription('Deinen Geburtstag entfernen')),
  async execute(client, interaction) {
    try {
      const guildId = interaction.guildId;
      const sub = interaction.options.getSubcommand();

      if (sub === 'set') {
        const day = interaction.options.getInteger('tag', true);
        const month = interaction.options.getInteger('monat', true);
        const year = interaction.options.getInteger('jahr');
        await client.db
          .prepare(
            `INSERT INTO birthdays (guild_id, user_id, day, month, year) VALUES (?,?,?,?,?)
             ON CONFLICT(guild_id, user_id) DO UPDATE SET day = excluded.day, month = excluded.month, year = excluded.year`
          )
          .run(guildId, interaction.user.id, day, month, year ?? null);
        const jahrText = year ? ` ${year}` : '';
        return interaction.reply({
          embeds: [success(`Dein Geburtstag wurde auf **${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${jahrText}** gespeichert.`)],
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'entfernen') {
        const res = await client.db.prepare('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?').run(guildId, interaction.user.id);
        return interaction.reply({
          embeds: [res.changes ? success('Dein Geburtstag wurde entfernt.') : info('Es war kein Geburtstag eingetragen.')],
          flags: MessageFlags.Ephemeral,
        });
      }

      // sub === 'liste'
      const rows = await client.db
        .prepare('SELECT user_id, day, month, year FROM birthdays WHERE guild_id = ? ORDER BY month, day')
        .all(guildId);
      if (!rows.length) {
        return interaction.reply({ embeds: [info('Es sind noch keine Geburtstage eingetragen.')], flags: MessageFlags.Ephemeral });
      }
      const lines = rows.map((r) => {
        const jahr = r.year ? `.${r.year}` : '';
        return `**${String(r.day).padStart(2, '0')}.${String(r.month).padStart(2, '0')}${jahr}** — <@${r.user_id}>`;
      });
      return interaction.reply({
        embeds: [embed({ title: '🎂 Geburtstage', description: truncate(lines.join('\n'), 4000), color: theme.accent })],
        flags: MessageFlags.Ephemeral,
      });
    } catch (err) {
      client.logger?.error?.(`/geburtstag Fehler: ${err.message}`);
      return safeReply(interaction, error('Die Geburtstagsverwaltung ist fehlgeschlagen.'));
    }
  },
};

const rollenCommand = {
  data: new SlashCommandBuilder()
    .setName('rollen')
    .setDescription('Selbst zuweisbare Rollen verwalten (Team)')
    .addSubcommand((s) => s.setName('panel').setDescription('Rollen-Auswahl posten'))
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Eine Rolle zur Auswahl hinzufügen')
        .addRoleOption((o) => o.setName('rolle').setDescription('Die Rolle').setRequired(true))
        .addStringOption((o) => o.setName('label').setDescription('Anzeigename').setRequired(true).setMaxLength(80))
    )
    .addSubcommand((s) =>
      s
        .setName('entfernen')
        .setDescription('Eine Rolle aus der Auswahl entfernen')
        .addRoleOption((o) => o.setName('rolle').setDescription('Die Rolle').setRequired(true))
    ),
  async execute(client, interaction) {
    try {
      if (!isTeam(interaction)) {
        return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      }
      const guildId = interaction.guildId;
      const sub = interaction.options.getSubcommand(false) || 'panel';
      const roles = Array.isArray(client.config.get(guildId, MODULE, 'reactionRoles')) ? client.config.get(guildId, MODULE, 'reactionRoles') : [];

      if (sub === 'add') {
        const role = interaction.options.getRole('rolle', true);
        const label = interaction.options.getString('label', true);
        if (role.id === interaction.guildId) {
          return interaction.reply({ embeds: [error('Die @everyone-Rolle kann nicht verwendet werden.')], flags: MessageFlags.Ephemeral });
        }
        if (roles.some((r) => r.id === role.id)) {
          return interaction.reply({ embeds: [info('Diese Rolle ist bereits in der Auswahl.')], flags: MessageFlags.Ephemeral });
        }
        if (roles.length >= 25) {
          return interaction.reply({ embeds: [error('Maximal 25 Rollen möglich.')], flags: MessageFlags.Ephemeral });
        }
        roles.push({ id: role.id, label });
        await client.config.set(guildId, MODULE, 'reactionRoles', roles);
        return interaction.reply({ embeds: [success(`Rolle <@&${role.id}> als **${label}** hinzugefügt.`)], flags: MessageFlags.Ephemeral });
      }

      if (sub === 'entfernen') {
        const role = interaction.options.getRole('rolle', true);
        const filtered = roles.filter((r) => r.id !== role.id);
        await client.config.set(guildId, MODULE, 'reactionRoles', filtered);
        return interaction.reply({ embeds: [success(`Rolle <@&${role.id}> aus der Auswahl entfernt.`)], flags: MessageFlags.Ephemeral });
      }

      // sub === 'panel'
      if (!roles.length) {
        return interaction.reply({ embeds: [error('Es sind noch keine Rollen konfiguriert. Nutze `/rollen add <rolle> <label>`.')], flags: MessageFlags.Ephemeral });
      }
      const menu = new StringSelectMenuBuilder()
        .setCustomId('social_role_select')
        .setPlaceholder('Wähle deine Rollen …')
        .setMinValues(0)
        .setMaxValues(roles.length)
        .addOptions(roles.slice(0, 25).map((r) => ({ label: truncate(r.label, 100), value: r.id })));
      const panelEmbed = embed({
        title: '🎭 Rollen-Auswahl',
        description: 'Wähle die Rollen, die du erhalten möchtest.\nErneutes Auswählen/Auslassen entfernt die Rolle wieder.',
        color: theme.primary,
      });
      return interaction.reply({ embeds: [panelEmbed], components: [new ActionRowBuilder().addComponents(menu)] });
    } catch (err) {
      client.logger?.error?.(`/rollen Fehler: ${err.message}`);
      return safeReply(interaction, error('Die Rollenverwaltung ist fehlgeschlagen.'));
    }
  },
};

const socialCommand = {
  data: new SlashCommandBuilder()
    .setName('social')
    .setDescription('Social-Community-Übersicht')
    .addSubcommand((s) => s.setName('dashboard').setDescription('Konfiguration & Kanäle anzeigen (Team)')),
  async execute(client, interaction) {
    try {
      if (!isTeam(interaction)) {
        return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
      }
      const guildId = interaction.guildId;
      const cfg = client.config.getModule(guildId, MODULE);
      const ch = (id) => (id ? `<#${id}>` : '_nicht gesetzt_');
      const roles = Array.isArray(cfg.reactionRoles) ? cfg.reactionRoles : [];
      const suggestionCount = (await client.db.prepare('SELECT COUNT(*) AS c FROM suggestions WHERE guild_id = ?').get(guildId)).c;
      const birthdayCount = (await client.db.prepare('SELECT COUNT(*) AS c FROM birthdays WHERE guild_id = ?').get(guildId)).c;

      const e = embed({
        title: '🧩 Social-Community – Dashboard',
        color: theme.primary,
        fields: [
          { name: 'Status', value: cfg.enabled === false ? '⛔ deaktiviert' : '✅ aktiv', inline: true },
          { name: 'Vorschlagskanal', value: ch(cfg.suggestionChannel), inline: true },
          { name: 'Geburtstagskanal', value: ch(cfg.birthdayChannel), inline: true },
          { name: 'Meme-Kanal', value: ch(cfg.memeChannel), inline: true },
          { name: 'Media-Kanal', value: ch(cfg.mediaChannel), inline: true },
          { name: 'Reaction-Rollen', value: `${roles.length} konfiguriert`, inline: true },
          { name: 'Vorschläge', value: `${suggestionCount}`, inline: true },
          { name: 'Geburtstage', value: `${birthdayCount}`, inline: true },
        ],
      });
      return interaction.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
    } catch (err) {
      client.logger?.error?.(`/social dashboard Fehler: ${err.message}`);
      return safeReply(interaction, error('Das Dashboard konnte nicht geladen werden.'));
    }
  },
};

const diskussionCommand = {
  data: new SlashCommandBuilder()
    .setName('diskussion')
    .setDescription('Startet eine Diskussion in einem neuen Thread')
    .addStringOption((o) => o.setName('thema').setDescription('Das Thema der Diskussion').setRequired(true).setMaxLength(200)),
  async execute(client, interaction) {
    try {
      const thema = interaction.options.getString('thema', true);
      const channel = interaction.channel;
      if (!channel || typeof channel.threads?.create !== 'function') {
        return interaction.reply({ embeds: [error('In diesem Kanal können keine Threads erstellt werden.')], flags: MessageFlags.Ephemeral });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      let thread;
      try {
        thread = await channel.threads.create({
          name: truncate(thema, 90),
          autoArchiveDuration: 1440,
          reason: `Diskussion von ${interaction.user.tag}`,
        });
      } catch {
        return interaction.editReply({ embeds: [error('Der Thread konnte nicht erstellt werden (fehlende Rechte?).')] });
      }

      await thread
        .send({
          content: `🧵 **Diskussion:** ${thema}\n\nStarten wir den Austausch! Gestartet von <@${interaction.user.id}>.`,
          embeds: [
            embed({
              title: '🗣️ Offene Diskussion',
              description: 'Bitte bleibt sachlich, respektvoll und beim Thema.',
              color: theme.primary,
            }),
          ],
        })
        .catch(() => {});

      return interaction.editReply({ embeds: [success(`Diskussion erstellt: <#${thread.id}>`)] });
    } catch (err) {
      client.logger?.error?.(`/diskussion Fehler: ${err.message}`);
      if (interaction.deferred || interaction.replied) {
        return interaction.editReply({ embeds: [error('Die Diskussion konnte nicht erstellt werden.')] }).catch(() => {});
      }
      return safeReply(interaction, error('Die Diskussion konnte nicht erstellt werden.'));
    }
  },
};

/* -------------------------------------------------------------------------- */
/* Buttons & Selects                                                           */
/* -------------------------------------------------------------------------- */

const buttons = [
  {
    customId: 'suggestion_vote',
    async execute(client, interaction) {
      try {
        const [, dir, idStr] = interaction.customId.split(':');
        const id = Number(idStr);
        const row = await getSuggestion(client.db, id);
        if (!row) {
          return interaction.reply({ embeds: [error('Dieser Vorschlag existiert nicht mehr.')], flags: MessageFlags.Ephemeral });
        }
        const value = dir === 'up' ? 1 : -1;
        const existing = await client.db.prepare('SELECT value FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?').get(id, interaction.user.id);

        let response;
        if (existing && existing.value === value) {
          await client.db.prepare('DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?').run(id, interaction.user.id);
          response = 'Deine Stimme wurde entfernt.';
        } else {
          await client.db
            .prepare(
              `INSERT INTO suggestion_votes (suggestion_id, user_id, value) VALUES (?,?,?)
               ON CONFLICT(suggestion_id, user_id) DO UPDATE SET value = excluded.value`
            )
            .run(id, interaction.user.id, value);
          response = value === 1 ? 'Du hast **dafür** gestimmt. 👍' : 'Du hast **dagegen** gestimmt. 👎';
        }

        await recountVotes(client.db, id);
        const fresh = await getSuggestion(client.db, id);
        await interaction.message.edit({ embeds: [suggestionEmbed(fresh)] }).catch(() => {});
        return interaction.reply({ embeds: [info(response)], flags: MessageFlags.Ephemeral });
      } catch (err) {
        client.logger?.error?.(`suggestion_vote Fehler: ${err.message}`);
        return safeReply(interaction, error('Die Stimme konnte nicht gezählt werden.'));
      }
    },
  },
  {
    customId: 'suggestion_status',
    async execute(client, interaction) {
      try {
        if (!isTeam(interaction)) {
          return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
        }
        const [, idStr, status] = interaction.customId.split(':');
        const id = Number(idStr);
        if (!STATUSES.includes(status)) {
          return interaction.reply({ embeds: [error('Ungültiger Status.')], flags: MessageFlags.Ephemeral });
        }
        const row = await getSuggestion(client.db, id);
        if (!row) {
          return interaction.reply({ embeds: [error('Dieser Vorschlag existiert nicht mehr.')], flags: MessageFlags.Ephemeral });
        }
        if (row.status === status) {
          return interaction.reply({ embeds: [info('Dieser Status ist bereits gesetzt.')], flags: MessageFlags.Ephemeral });
        }

        await client.db.prepare('UPDATE suggestions SET status = ? WHERE id = ?').run(status, id);
        const fresh = await getSuggestion(client.db, id);
        await interaction.message.edit({ embeds: [suggestionEmbed(fresh)] }).catch(() => {});

        await notifyAuthor(
          client,
          fresh.user_id,
          embed({
            title: `💡 Dein Vorschlag #${fresh.id}`,
            description: `Der Status deines Vorschlags wurde geändert zu: **${STATUS_LABELS[status] || status}**.`,
            color: STATUS_COLORS[status] || theme.primary,
          })
        );

        return interaction.reply({ embeds: [success(`Status auf **${STATUS_LABELS[status] || status}** gesetzt.`)], flags: MessageFlags.Ephemeral });
      } catch (err) {
        client.logger?.error?.(`suggestion_status Fehler: ${err.message}`);
        return safeReply(interaction, error('Der Status konnte nicht gesetzt werden.'));
      }
    },
  },
];

const selects = [
  {
    customId: 'social_role_select',
    async execute(client, interaction) {
      try {
        const member = interaction.member;
        if (!member || !interaction.guild) {
          return interaction.reply({ embeds: [error('Diese Aktion ist nur auf dem Server möglich.')], flags: MessageFlags.Ephemeral });
        }
        const configured = client.config.get(interaction.guildId, MODULE, 'reactionRoles');
        const roles = Array.isArray(configured) ? configured : [];
        const allowed = new Set(roles.map((r) => r.id));
        const selected = interaction.values.filter((v) => allowed.has(v));

        const added = [];
        const removed = [];
        for (const roleId of roles.map((r) => r.id)) {
          const has = member.roles.cache.has(roleId);
          const want = selected.includes(roleId);
          try {
            if (want && !has) {
              await member.roles.add(roleId);
              added.push(roleId);
            } else if (!want && has) {
              await member.roles.remove(roleId);
              removed.push(roleId);
            }
          } catch {
            /* ggf. Rollenhierarchie – ignorieren */
          }
        }

        const parts = [];
        if (added.length) parts.push(`Hinzugefügt: ${added.map((r) => `<@&${r}>`).join(', ')}`);
        if (removed.length) parts.push(`Entfernt: ${removed.map((r) => `<@&${r}>`).join(', ')}`);
        return interaction.reply({
          embeds: [info(parts.length ? parts.join('\n') : 'Keine Änderungen vorgenommen.')],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        client.logger?.error?.(`social_role_select Fehler: ${err.message}`);
        return safeReply(interaction, error('Die Rollen konnten nicht angepasst werden.'));
      }
    },
  },
];

/* -------------------------------------------------------------------------- */
/* Helfer (Modul-lokal)                                                        */
/* -------------------------------------------------------------------------- */

function warnDisabled(client) {
  return { color: client.theme.warning, description: 'Das Modul **social** ist derzeit deaktiviert.' };
}

function safeReply(interaction, embedBuilder) {
  const data = { embeds: [embedBuilder], flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(data).catch(() => {});
  return interaction.reply(data).catch(() => {});
}

module.exports = {
  name: MODULE,
  commands: [vorschlagCommand, geburtstagCommand, rollenCommand, socialCommand, diskussionCommand],
  buttons,
  selects,
  modals: [],
  events,
};
