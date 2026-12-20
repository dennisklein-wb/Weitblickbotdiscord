// wbEmbeds.js — Embed-Helfer im WEITBLICK-Design (TitanBot-konform, numerische Farben).

import { createEmbed } from './embeds.js';
import { WB_THEME } from '../config/weitblick.js';

export const WB_FOOTER = 'WEITBLICK.Group • Bildungsangebot, keine individuelle Finanzberatung';

/** Baut ein Standard-Embed im WEITBLICK-Design. */
export function embed({ title, description, color = WB_THEME.primary, fields, footer = WB_FOOTER, thumbnail, image, timestamp = false } = {}) {
  return createEmbed({
    title: title || undefined,
    description: description || undefined,
    color,
    fields: fields || [],
    footer: footer || null,
    thumbnail: thumbnail || null,
    image: image || null,
    timestamp: Boolean(timestamp),
  });
}

export function success(description, title) {
  return embed({ title: title ?? 'Erfolg', description, color: WB_THEME.success });
}

export function error(description, title) {
  return embed({ title: title ?? 'Hinweis', description, color: WB_THEME.danger, footer: null });
}

export function info(description, title) {
  return embed({ title: title ?? 'Information', description, color: WB_THEME.info, footer: null });
}

export function warn(description, title) {
  return embed({ title: title ?? 'Achtung', description, color: WB_THEME.warning, footer: null });
}

/** Progressbar für XP/Level. */
export function progressBar(current, total, length = 12) {
  const ratio = total <= 0 ? 0 : Math.min(1, current / total);
  const filled = Math.round(ratio * length);
  return `\`${'█'.repeat(filled)}${'░'.repeat(length - filled)}\` ${Math.round(ratio * 100)} %`;
}
