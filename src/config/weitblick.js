'use strict';

/**
 * Zentrale statische Konfiguration des WEITBLICK.Group Bots.
 * Alle Werte hier sind Standardwerte. Zur Laufzeit überschreibbare
 * Einstellungen liegen in der Datenbank (ConfigService) und werden
 * über /weitblick-admin verwaltet.
 */

const theme = {
  primary: 0x1f8b4c, // WEITBLICK-Grün
  accent: 0x2ecc71,
  danger: 0xe74c3c,
  warning: 0xf1c40f,
  info: 0x3498db,
  neutral: 0x2b2d31,
  success: 0x2ecc71,
};

/** Level-System (Modul: xp). */
const levels = [
  { level: 1, name: 'Finanz-Anfänger', xp: 0 },
  { level: 2, name: 'Entdecker', xp: 100 },
  { level: 3, name: 'Wissbegierig', xp: 300 },
  { level: 4, name: 'Kenner', xp: 700 },
  { level: 5, name: 'Profi', xp: 1500 },
  { level: 6, name: 'WEITBLICK Experte', xp: 3000 },
];

/** Standardwerte aller Module. Werden beim Start in die DB geschrieben, sofern nicht vorhanden. */
const defaults = {
  welcome: {
    enabled: true,
    welcomeChannel: null,
    rulesChannel: null,
    rulesMessage: null,
    autoRole: null,
    memberRole: null,
    interestRoles: [],
    notifyRoles: [],
    requireRulesAcceptance: false,
    minAccountAgeDays: 0,
    publicMessage: 'Willkommen {user} auf dem WEITBLICK.Group Server! 🎉',
    dmEnabled: true,
    joinLogChannel: null,
    leaveLogChannel: null,
  },
  voice: {
    enabled: true,
    hubChannel: null,
    category: null,
    panelChannel: null,
    defaultLimit: 0,
    roomNameTemplate: '🔊 {user}s Raum',
  },
  quiz: {
    enabled: true,
    channel: null,
    times: ['12:00', '18:00'],
    revealDelaySeconds: 300,
    xpPerParticipation: 5,
    xpPerCorrect: 15,
    streakBonusXp: 5,
  },
  duel: {
    enabled: true,
    answerTimeoutSeconds: 30,
    questionCount: 10,
    xpPerWin: 50,
  },
  xp: {
    enabled: true,
    xpPerMessage: 2,
    messageCooldownSeconds: 60,
  },
  challenges: {
    enabled: true,
    channel: null,
    announceChannel: null,
  },
  social: {
    enabled: true,
    suggestionChannel: null,
    birthdayChannel: null,
    memeChannel: null,
    mediaChannel: null,
  },
  calculators: {
    enabled: true,
    category: null,
  },
  polls: {
    enabled: true,
    channel: null,
  },
  giveaways: {
    enabled: true,
    channel: null,
  },
  events: {
    enabled: true,
    announceChannel: null,
    reminderMinutes: 30,
  },
  aiInterest: {
    enabled: true,
    monitoredChannels: [],
    alertChannel: null,
    categories: ['altersvorsorge', 'vermoegensaufbau', 'versicherung', 'immobilien', 'finanzplanung'],
    sensitivity: 2, // 1 = streng, 2 = ausgewogen, 3 = sensibel
    optedOutUsers: [],
  },
  crm: {
    enabled: true,
    category: null,
    teamRoles: [],
    retentionDays: 365,
  },
  moderation: {
    enabled: true,
    logChannel: null,
    alertChannel: null,
    blockedWords: [],
    antiRaidEnabled: true,
    minAccountAgeDays: 7,
    maxMentions: 8,
    maxLinkCount: 3,
    autoTimeoutMinutes: 10,
    warnThresholds: [3, 5, 8],
  },
  analytics: {
    enabled: true,
    reportChannel: null,
    weeklyReportDay: 1, // 0 = Sonntag, 1 = Montag
    weeklyReportTime: '09:00',
  },
};

/** Übersicht aller Module für /weitblick-admin und Öffentlichkeit. */
const modules = {
  welcome: { label: 'Willkommen & Mitgliederverwaltung', description: 'Begrüßung, Rollen, Regeln, Join/Leave-Logs.' },
  voice: { label: 'Sprachkanal-Manager', description: 'Join-to-Create, temporäre Räume, Besitzerrechte.' },
  quiz: { label: 'Finanz-Quiz', description: 'Zwei Quizze täglich mit Auswertung und Ranking.' },
  duel: { label: '1v1 Quiz-Duelle', description: 'Direkte Quiz-Duelle zwischen Mitgliedern.' },
  xp: { label: 'XP, Level & Rankings', description: 'Fortschritt, Level und Ranglisten.' },
  challenges: { label: 'Challenges & Community-Spiele', description: 'Tägliche/wöchentliche Aufgaben und Wettbewerbe.' },
  social: { label: 'Social-Community', description: 'Vorschläge, Geburtstage, Reaction-Roles, Highlights.' },
  calculators: { label: 'Finanzrechner', description: 'Interaktive Bildungsrechner (keine Beratung).' },
  polls: { label: 'Umfragen & Gewinnspiele', description: 'Abstimmungen, Giveaways, Gewinnerauslosung.' },
  events: { label: 'Events & Webinare', description: 'Veranstaltungen mit Anmeldung und Warteliste.' },
  aiInterest: { label: 'AI-Interesse-Erkennung', description: 'Transparente Erkennung frei geäußerten Interesses.' },
  crm: { label: 'Internes CRM & Lead-Management', description: 'Lead-Übersicht, Status, Notizen, Audit-Log.' },
  moderation: { label: 'Moderation & Sicherheit', description: 'Anti-Spam, Anti-Raid, Verwarnungen, Logs.' },
  analytics: { label: 'Analytics & Reporting', description: 'Kennzahlen und automatische Wochenberichte.' },
  admin: { label: 'Zentrales Admin-System', description: 'Zentrale Konfiguration über /weitblick-admin.' },
};

/** CRM-Status-Werte. */
const leadStatuses = [
  'neu',
  'in_pruefung',
  'kontakt_angefragt',
  'termin_vereinbart',
  'beratung_abgeschlossen',
  'kein_weiteres_interesse',
];

/** Ausführliche, anonymisierte Wochenreport-Kennzahlen-Namen. */
module.exports = { theme, levels, defaults, modules, leadStatuses };
