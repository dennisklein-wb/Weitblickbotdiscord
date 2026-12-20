// wbHelpers.js — Allgemeine Hilfsfunktionen für die Weitblick-Module.
// ESM-Port der Hilfsfunktionen des WEITBLICK-Bots.

/** Formatiert eine Zahl als deutschen Euro-Betrag. */
export function formatEuro(value, decimals = 2) {
  const n = Number(value) || 0;
  return n.toLocaleString('de-DE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Formatiert eine Zahl mit deutschen Trennzeichen. */
export function formatNumber(value, decimals = 2) {
  const n = Number(value) || 0;
  return n.toLocaleString('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Formatiert einen Prozentwert. */
export function formatPercent(value, decimals = 1) {
  const n = Number(value) || 0;
  return `${formatNumber(n, decimals)} %`;
}

/** Unix-Sekunden aus einem Date/Number. */
export function toUnix(date) {
  const d = date instanceof Date ? date : new Date(date);
  return Math.floor(d.getTime() / 1000);
}

/** Formatiert einen relativen Discord-Zeitstempel. */
export function discordTimestamp(date, style = 'F') {
  return `<t:${toUnix(date)}:${style}>`;
}

/** Zerschneidet ein Array in Blöcke. */
export function chunk(array, size) {
  const out = [];
  for (let i = 0; i < array.length; i += size) out.push(array.slice(i, i + size));
  return out;
}

/** Schüttelt ein Array (Fisher-Yates). */
export function shuffle(array) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Zufälliges Element. */
export function pick(array) {
  return array[Math.floor(Math.random() * array.length)];
}

/** Begrenzt eine Zahl auf einen Bereich. */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** Sicheres Aufteilen einer langen Nachricht in <2000-Zeichen-Stücke. */
export function splitMessage(text, limit = 2000) {
  if (text.length <= limit) return [text];
  const parts = [];
  let current = '';
  for (const line of text.split('\n')) {
    if ((current + '\n' + line).length > limit) {
      parts.push(current);
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Datum als YYYY-MM-DD in lokaler Zeitzone. */
export function dateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Maskiert Discord-Markdown in Nutzereingaben. */
export function escapeMarkdown(text = '') {
  return String(text).replace(/([\\`*_{}[\]()#+\-.!|>~])/g, '\\$1');
}

/** Kürzt Text auf eine maximale Länge. */
export function truncate(text, max = 100) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Erzeugt eine zufällige ID (für quizzes/challenges). */
export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Parst "HH:MM" zu Minuten seit Mitternacht. */
export function parseTime(str) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(str).trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
