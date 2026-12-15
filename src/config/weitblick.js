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
