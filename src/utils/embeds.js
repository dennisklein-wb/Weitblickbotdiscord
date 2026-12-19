'use strict';

const { EmbedBuilder } = require('discord.js');
const { theme } = require('../config/weitblick');

const FOOTER = 'WEITBLICK.Group • Bildungsangebot, keine individuelle Finanzberatung';

/** Baut ein Standard-Embed im WEITBLICK-Design. */
function embed({ title, description, color = theme.primary, fields, footer = FOOTER, thumbnail, image, timestamp = false } = {}) {
  const e = new EmbedBuilder().setColor(color);
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  if (fields && fields.length) e.addFields(fields);
  if (footer) e.setFooter({ text: footer });
  if (thumbnail) e.setThumbnail(thumbnail);
  if (image) e.setImage(image);
  if (timestamp) e.setTimestamp(new Date());
  return e;
}

function success(description, title) {
  return embed({ title: title ?? '✅ Erfolg', description, color: theme.success });
}

function error(description, title) {
  return embed({ title: title ?? '⚠️ Hinweis', description, color: theme.danger, footer: null });
}

function info(description, title) {
  return embed({ title: title ?? 'ℹ️ Information', description, color: theme.info, footer: null });
}

function warn(description, title) {
  return embed({ title: title ?? '⚠️ Achtung', description, color: theme.warning, footer: null });
}

/** Progressbar für XP/Level. */
function progressBar(current, total, length = 12) {
  const ratio = total <= 0 ? 0 : Math.min(1, current / total);
  const filled = Math.round(ratio * length);
  return `\`${'█'.repeat(filled)}${'░'.repeat(length - filled)}\` ${Math.round(ratio * 100)} %`;
}

module.exports = { embed, success, error, info, warn, progressBar, FOOTER, theme };
