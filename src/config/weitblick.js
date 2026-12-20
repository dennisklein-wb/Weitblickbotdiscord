// weitblick.js — Zentrale Single Source of Truth für alle statischen Weitblick-Daten.

export const WB_LANGUAGES = {
  de: { id: 'de', label: 'Deutsch', emoji: '🇩🇪', role: 'Deutsch' },
  en: { id: 'en', label: 'English', emoji: '🇬🇧', role: 'English' },
  both: { id: 'both', label: 'Deutsch & English', emoji: '🌍', role: null },
};

export const WB_PROJECTS = {
  weitblick: { id: 'weitblick', label: 'Weitblick', emoji: '🌅', role: 'Weitblick' },
  expats: { id: 'expats', label: 'Experts for Expats', emoji: '🌍', role: 'Experts for Expats' },
};

export const WB_INTERESTS = {
  wealth: { id: 'wealth', label: 'Vermögensaufbau', emoji: '📈', role: 'Vermögensaufbau' },
  retirement: { id: 'retirement', label: 'Altersvorsorge', emoji: '🧓', role: 'Altersvorsorge' },
  realestate: { id: 'realestate', label: 'Immobilien', emoji: '🏡', role: 'Immobilien' },
  insurance: { id: 'insurance', label: 'Versicherungen', emoji: '🛡️', role: 'Versicherungen' },
  planning: { id: 'planning', label: 'Finanzplanung', emoji: '💰', role: 'Finanzplanung' },
  expat_life: { id: 'expat_life', label: 'Leben und Finanzen in Deutschland', emoji: '🌍', role: 'Leben und Finanzen' },
};

export const WB_INVITE_SOURCES = {
  COLD_CALL: 'Cold Calls',
  GRUNDBERATUNG: 'Grundberatung',
  BESTAND: 'Bestandskunden',
  EMPFEHLUNG: 'Empfehlungen',
  SOCIAL: 'Weitblick Social Media',
  EXPATS: 'Experts for Expats',
  PARTNER: 'Kooperationspartner',
};

export const WB_TICKET_CATEGORIES = {
  planning: { id: 'planning', label: 'Allgemeine Finanzplanung', emoji: '💰' },
  wealth: { id: 'wealth', label: 'Vermögensaufbau', emoji: '📈' },
  retirement: { id: 'retirement', label: 'Altersvorsorge', emoji: '🧓' },
  realestate: { id: 'realestate', label: 'Immobilien und Finanzierung', emoji: '🏡' },
  insurance: { id: 'insurance', label: 'Versicherungen', emoji: '🛡️' },
  expats: { id: 'expats', label: 'Experts for Expats', emoji: '🌍' },
  general: { id: 'general', label: 'Allgemeine Frage', emoji: '❓' },
};

export const WB_APPOINTMENT_STATUS = {
  NEW: 'Neu',
  CONTACTED: 'Kontakt hergestellt',
  SCHEDULED: 'Termin vereinbart',
  COMPLETED: 'Termin durchgeführt',
  RESCHEDULED: 'Verschoben',
  NO_SHOW: 'Nicht erschienen',
  DONE: 'Abgeschlossen',
  CANCELLED: 'Abgebrochen',
};

export const WB_TICKET_STATUS = {
  OPEN: 'open',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  CLOSED: 'closed',
};

export const WB_EVENT_TEMPLATES = [
  { id: 'finanzabend', label: 'Finanzabend', emoji: '💹', rhythm: 'Jeden Mittwoch' },
  { id: 'experten_runde', label: 'Experten-Fragerunde', emoji: '🧠', rhythm: 'Jeden Freitag' },
  { id: 'immobilien_talk', label: 'Immobilien-Talk', emoji: '🏡', rhythm: 'Zweimal monatlich' },
  { id: 'expat_runde', label: 'Expat-Fragerunde', emoji: '🌍', rhythm: 'Zweimal monatlich' },
  { id: 'community_abend', label: 'Community-Abend', emoji: '🎉', rhythm: 'Jeden Sonntag' },
];

export const WB_VOICE_TEMPLATES = [
  { id: 'kaffee', label: 'Kaffeerunde', emoji: '☕' },
  { id: 'finanztalk', label: 'Finanz-Talk', emoji: '📈' },
  { id: 'immo', label: 'Immobilien-Talk', emoji: '🏡' },
  { id: 'gaming', label: 'Gaming', emoji: '🎮' },
  { id: 'fragen', label: 'Fragen und Antworten', emoji: '🧠' },
  { id: 'expat', label: 'Expat-Austausch', emoji: '🌍' },
];

export const WB_DAILY_QUESTIONS = [
  {
    id: 'inflation',
    question: 'Was passiert mit der Kaufkraft deines Geldes, wenn die Inflation steigt und dein Guthaben unverändert bleibt?',
    options: ['Sie bleibt gleich', 'Sie sinkt', 'Sie steigt', 'Keine Auswirkung'],
    correct: 1,
    explanation: 'Steigt die Inflation, verliert jede Geldeinheit an Wert. Bei unverändertem Guthaben sinkt die reale Kaufkraft.',
  },
  {
    id: 'diversifikation',
    question: 'Welcher Begriff beschreibt die Streuung von Anlagen zur Risikoverringerung?',
    options: ['Spekulation', 'Diversifikation', 'Leverage', 'Volatilität'],
    correct: 1,
    explanation: 'Diversifikation verteilt Kapital auf verschiedene Anlagen und reduziert so das Gesamtrisiko.',
  },
  {
    id: 'rendite',
    question: 'Was gibt die Rendite einer Kapitalanlage an?',
    options: ['Den Kaufpreis', 'Den Ertrag im Verhältnis zum Einsatz', 'Steuern', 'Den Zinssatz der Bank'],
    correct: 1,
    explanation: 'Die Rendite beschreibt den Ertrag einer Anlage im Verhältnis zum eingesetzten Kapital.',
  },
  {
    id: 'zinseszins',
    question: 'Was beschreibt der Zinseszinseffekt?',
    options: [
      'Zinsen werden nur auf das Startkapital gezahlt',
      'Erträge werden reinvestiert und erzeugen selbst wieder Erträge',
      'Zinsen sinken mit der Zeit',
      'Ein einmaliger Bonus',
    ],
    correct: 1,
    explanation: 'Beim Zinseszins werden Erträge reinvestiert, sodass sie künftig selbst verzinst werden.',
  },
];

export const WB_SENSITIVE_WARNING =
  'Bitte teile **keine** Kontodaten, Versicherungsunterlagen, Gehaltsabrechnungen oder sonstigen sensiblen Finanzunterlagen in Discord.';

export const WB_FINANCE_DISCLAIMER =
  'Dies ist allgemeine Finanzbildung und keine persönliche Anlageempfehlung.';

export const WB_AI_SYSTEM_PROMPT =
  'Du bist der Weitblick Community-Assistent. Beantworte allgemeine Finanzfragen, erkläre Begriffe und verweise auf passende Kanäle. '
  + 'Gib niemals individuelle Anlageempfehlungen und werte keine persönlichen Finanzdaten aus. '
  + 'Bei konkreten Beratungsfragen verweise an einen Mitarbeiter.';

// ---------------------------------------------------------------------------
// Statische Konfiguration der portierten Weitblick-Module
// ---------------------------------------------------------------------------

/** Farbthema (numerische Werte, direkt von createEmbed/getColor akzeptiert). */
export const WB_THEME = {
  primary: 0x1f8b4c, // WEITBLICK-Grün
  accent: 0x2ecc71,
  danger: 0xe74c3c,
  warning: 0xf1c40f,
  info: 0x3498db,
  neutral: 0x2b2d31,
  success: 0x2ecc71,
};

/** Level-System (Modul: xp). */
export const WB_LEVELS = [
  { level: 1, name: 'Finanz-Anfänger', xp: 0 },
  { level: 2, name: 'Entdecker', xp: 100 },
  { level: 3, name: 'Wissbegierig', xp: 300 },
  { level: 4, name: 'Kenner', xp: 700 },
  { level: 5, name: 'Profi', xp: 1500 },
  { level: 6, name: 'WEITBLICK Experte', xp: 3000 },
];

/** Standardwerte aller portierten Module. */
export const WB_MODULE_DEFAULTS = {
  welcome: {
    enabled: true,
    welcomeChannel: null,
    rulesChannel: null,
    autoRole: null,
    memberRole: null,
    joinLogChannel: null,
    leaveLogChannel: null,
    interestRoles: [],
    notifyRoles: [],
    minAccountAgeDays: 0,
    dmEnabled: true,
    requireRulesAcceptance: false,
    publicMessage: 'Willkommen {user} auf {server}! 🎉',
    rulesMessage: null,
  },
  voice: {
    enabled: true,
    hubChannelId: null,
    categoryId: null,
    panelChannelId: null,
    defaultLimit: 0,
    roomNameTemplate: '🔊 {user}s Raum',
  },
  calculators: { enabled: true, category: null },
  quiz: { enabled: true, channel: null, times: ['12:00', '18:00'], revealDelaySeconds: 300, xpPerParticipation: 5, xpPerCorrect: 15, streakBonusXp: 5 },
  duel: { enabled: true, answerTimeoutSeconds: 30, questionCount: 10, xpPerWin: 50 },
  xp: { enabled: true, xpPerMessage: 2, messageCooldownSeconds: 60 },
  challenges: { enabled: true, channel: null, announceChannel: null },
  social: { enabled: true, suggestionChannel: null, birthdayChannel: null, memeChannel: null, mediaChannel: null },
  polls: { enabled: true, channel: null },
  events: { enabled: true, announceChannelId: null, reminderMinutes: 30 },
  aiInterest: {
    enabled: true,
    monitoredChannels: [],
    alertChannel: null,
    categories: ['altersvorsorge', 'vermoegensaufbau', 'versicherung', 'immobilien', 'finanzplanung'],
    sensitivity: 2, // 1 = streng, 2 = ausgewogen, 3 = sensibel
    optedOutUsers: [],
  },
  crm: { enabled: true, category: null, teamRoles: [], retentionDays: 365 },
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
  analytics: { enabled: true, reportChannel: null, weeklyReportDay: 1, weeklyReportTime: '09:00' },
};

/** Übersicht aller Module für /weitblick admin und Öffentlichkeit. */
export const WB_MODULES = {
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
  admin: { label: 'Zentrales Admin-System', description: 'Zentrale Konfiguration über /weitblick admin.' },
};

/** CRM-Status-Werte. */
export const WB_LEAD_STATUSES = [
  'neu',
  'in_pruefung',
  'kontakt_angefragt',
  'termin_vereinbart',
  'beratung_abgeschlossen',
  'kein_weiteres_interesse',
];
