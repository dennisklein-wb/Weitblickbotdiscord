// weitblickService.js — Zentrale Datenschicht für alle 12 Weitblick-Module.
// Nutzt die generische Key-Value-Datenbank, daher keine Schema-Migration nötig.

import { getFromDb, setInDb } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { WB_APPOINTMENT_STATUS, WB_TICKET_STATUS, WB_MODULE_DEFAULTS } from '../config/weitblick.js';

const K = {
  config: (g) => `guild:${g}:weitblick:config`,
  members: (g) => `guild:${g}:weitblick:members`,
  invites: (g) => `guild:${g}:weitblick:invites`,
  consents: (g) => `guild:${g}:weitblick:consents`,
  tickets: (g) => `guild:${g}:weitblick:tickets`,
  employees: (g) => `guild:${g}:weitblick:employees`,
  appointments: (g) => `guild:${g}:weitblick:appointments`,
  events: (g) => `guild:${g}:weitblick:events`,
  results: (g) => `guild:${g}:weitblick:results`,
  duels: (g) => `guild:${g}:weitblick:duels`,
  challenges: (g) => `guild:${g}:weitblick:challenges`,
  challengeEntries: (g) => `guild:${g}:weitblick:challenge_entries`,
  suggestions: (g) => `guild:${g}:weitblick:suggestions`,
  suggestionVotes: (g) => `guild:${g}:weitblick:suggestion_votes`,
  birthdays: (g) => `guild:${g}:weitblick:birthdays`,
  polls: (g) => `guild:${g}:weitblick:polls`,
  pollVotes: (g) => `guild:${g}:weitblick:poll_votes`,
  knowledge: (g) => `guild:${g}:weitblick:knowledge`,
  quiz: (g) => `guild:${g}:weitblick:quiz`,
  quizParticipation: (g) => `guild:${g}:weitblick:quiz_participation`,
  giveaways: (g) => `guild:${g}:weitblick:giveaways`,
  memberEvents: (g) => `guild:${g}:weitblick:member_events`,
  tempVoice: (g) => `guild:${g}:weitblick:tempvoice`,
  warnings: (g) => `guild:${g}:weitblick:warnings`,
  moderationLog: (g) => `guild:${g}:weitblick:moderation_log`,
  leads: (g) => `guild:${g}:weitblick:leads`,
  leadNotes: (g) => `guild:${g}:weitblick:lead_notes`,
  leadAudit: (g) => `guild:${g}:weitblick:lead_audit`,
  alerts: (g) => `guild:${g}:weitblick:alerts`,
};

const nowIso = () => new Date().toISOString();
const uid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Lokaler Tages-Schlüssel (YYYY-MM-DD) für Streak-Vergleiche. */
function dateKeyLocal(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function readList(key) {
  const value = await getFromDb(key, []);
  return Array.isArray(value) ? value : [];
}

async function mutate(key, fn) {
  const list = await readList(key);
  const result = await fn(list);
  await setInDb(key, list);
  return result;
}

const DEFAULT_CONFIG = {
  enabled: false,
  onboarding: { enabled: false, channelId: null, rulesChannelId: null, messageId: null },
  roles: {
    deutsch: null, english: null, weitblick: null, expats: null, wealth: null, retirement: null,
    realestate: null, insurance: null, planning: null, expat_life: null, staff: null, moderator: null, admin: null,
  },
  tickets: { enabled: false, categoryId: null, staffRoleId: null, logChannelId: null },
  events: { enabled: false, announcementChannelId: null },
  voice: { ...WB_MODULE_DEFAULTS.voice },
  security: { enabled: false, logChannelId: null, antiInvite: true, antiPhishing: true },
  statistics: { enabled: false, channelId: null, dashboardChannelId: null },
  ai: { enabled: false, channelId: null },
  invites: { fallbackCode: true },
  // Portierte Module (Standardwerte aus der zentralen Konfiguration).
  welcome: { ...WB_MODULE_DEFAULTS.welcome },
  calculators: { ...WB_MODULE_DEFAULTS.calculators },
  quiz: { ...WB_MODULE_DEFAULTS.quiz },
  duel: { ...WB_MODULE_DEFAULTS.duel },
  xp: { ...WB_MODULE_DEFAULTS.xp },
  challenges: { ...WB_MODULE_DEFAULTS.challenges },
  social: { ...WB_MODULE_DEFAULTS.social },
  polls: { ...WB_MODULE_DEFAULTS.polls },
  aiInterest: { ...WB_MODULE_DEFAULTS.aiInterest },
  crm: { ...WB_MODULE_DEFAULTS.crm },
  moderation: { ...WB_MODULE_DEFAULTS.moderation },
  analytics: { ...WB_MODULE_DEFAULTS.analytics },
};

export async function getConfig(guildId) {
  const stored = await getFromDb(K.config(guildId), {});
  const out = { ...DEFAULT_CONFIG, ...stored };
  for (const section of Object.keys(DEFAULT_CONFIG)) {
    if (DEFAULT_CONFIG[section] && typeof DEFAULT_CONFIG[section] === 'object' && !Array.isArray(DEFAULT_CONFIG[section])) {
      out[section] = { ...DEFAULT_CONFIG[section], ...(stored[section] || {}) };
    }
  }
  return out;
}

export async function updateConfig(guildId, updates = {}) {
  const current = await getConfig(guildId);
  const merged = { ...current, ...updates };
  for (const section of Object.keys(DEFAULT_CONFIG)) {
    if (updates[section] && DEFAULT_CONFIG[section] && typeof DEFAULT_CONFIG[section] === 'object') {
      merged[section] = { ...current[section], ...updates[section] };
    }
  }
  await setInDb(K.config(guildId), merged);
  return merged;
}

export async function findMember(guildId, userId) {
  const members = await readList(K.members(guildId));
  return members.find((m) => m.userId === userId) || null;
}

export async function upsertMember(guildId, userId, data = {}) {
  return mutate(K.members(guildId), (list) => {
    const i = list.findIndex((m) => m.userId === userId);
    if (i >= 0) {
      list[i] = { ...list[i], ...data, updatedAt: nowIso() };
      return list[i];
    }
    const created = { userId, language: 'de', projects: [], interests: [], rulesAccepted: false, joinedAt: nowIso(), ...data };
    list.push(created);
    return created;
  });
}

export async function listMembers(guildId) {
  return readList(K.members(guildId));
}

export async function addConsent(guildId, userId, { purpose, ticketId = null, grantedBy = null }) {
  return mutate(K.consents(guildId), (list) => {
    const i = list.findIndex((c) => c.userId === userId && c.purpose === purpose);
    const record = { userId, purpose, ticketId, status: 'granted', grantedAt: nowIso(), grantedBy };
    if (i >= 0) { list[i] = { ...list[i], ...record }; return list[i]; }
    list.push({ id: uid('consent'), ...record });
    return list[list.length - 1];
  });
}

export async function revokeConsent(guildId, userId, purpose) {
  return mutate(K.consents(guildId), (list) => {
    const i = list.findIndex((c) => c.userId === userId && c.purpose === purpose);
    if (i < 0) return null;
    list[i] = { ...list[i], status: 'revoked', revokedAt: nowIso() };
    return list[i];
  });
}

export async function getConsents(guildId, userId = null) {
  const consents = await readList(K.consents(guildId));
  return userId ? consents.filter((c) => c.userId === userId) : consents;
}

export async function createTicket(guildId, { userId, category, channelId = null, subject = null }) {
  return mutate(K.tickets(guildId), (list) => {
    const ticket = {
      id: uid('ticket'), number: list.length + 1, userId, category, channelId, subject,
      status: WB_TICKET_STATUS.OPEN, assignedTo: null, consentGranted: false, notes: [],
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    list.push(ticket);
    return ticket;
  });
}

export async function getTicket(guildId, ref) {
  const list = await readList(K.tickets(guildId));
  return list.find((t) => t.id === ref || t.channelId === ref) || null;
}

export async function listTickets(guildId, filter = {}) {
  const list = await readList(K.tickets(guildId));
  return list.filter((t) => (!filter.status || t.status === filter.status)
    && (!filter.assignedTo || t.assignedTo === filter.assignedTo)
    && (!filter.userId || t.userId === filter.userId));
}

export async function updateTicket(guildId, ref, updates) {
  return mutate(K.tickets(guildId), (list) => {
    const i = list.findIndex((t) => t.id === ref || t.channelId === ref);
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

export async function assignTicket(guildId, ref, employeeId) {
  return updateTicket(guildId, ref, { assignedTo: employeeId, status: WB_TICKET_STATUS.ASSIGNED });
}

export async function appendTicketNote(guildId, ref, note) {
  const ticket = await getTicket(guildId, ref);
  if (!ticket) return null;
  const notes = Array.isArray(ticket.notes) ? [...ticket.notes] : [];
  notes.push({ at: nowIso(), ...note });
  return updateTicket(guildId, ref, { notes });
}

export async function setEmployee(guildId, userId, data = {}) {
  return mutate(K.employees(guildId), (list) => {
    const i = list.findIndex((e) => e.userId === userId);
    if (i >= 0) { list[i] = { ...list[i], ...data, updatedAt: nowIso() }; return list[i]; }
    const e = { userId, active: true, skills: [], createdAt: nowIso(), ...data };
    list.push(e);
    return e;
  });
}

export async function listEmployees(guildId, onlyActive = true) {
  const list = await readList(K.employees(guildId));
  return onlyActive ? list.filter((e) => e.active !== false) : list;
}

export async function isEmployee(guildId, userId) {
  return (await listEmployees(guildId)).some((e) => e.userId === userId);
}

export async function createAppointment(guildId, data) {
  return mutate(K.appointments(guildId), (list) => {
    const appt = {
      id: uid('appt'),
      status: WB_APPOINTMENT_STATUS.NEW,
      remindersSent: { h24: false, h2: false },
      createdAt: nowIso(),
      ...data,
    };
    list.push(appt);
    return appt;
  });
}

export async function listAppointments(guildId, filter = {}) {
  const list = await readList(K.appointments(guildId));
  return list.filter((a) => (!filter.status || a.status === filter.status)
    && (!filter.employeeId || a.employeeId === filter.employeeId));
}

export async function getAppointment(guildId, id) {
  return (await readList(K.appointments(guildId))).find((a) => a.id === id) || null;
}

export async function updateAppointment(guildId, id, updates) {
  return mutate(K.appointments(guildId), (list) => {
    const i = list.findIndex((a) => a.id === id);
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

export async function getDueReminders(guildId, now = Date.now()) {
  const due = [];
  for (const appt of await listAppointments(guildId)) {
    if (!appt.scheduledAt || [WB_APPOINTMENT_STATUS.DONE, WB_APPOINTMENT_STATUS.CANCELLED].includes(appt.status)) continue;
    const scheduled = new Date(appt.scheduledAt).getTime();
    if (Number.isNaN(scheduled)) continue;
    const diff = scheduled - now;
    const r = appt.remindersSent || {};
    if (!r.h24 && diff <= 24 * 3600000 && diff > 2 * 3600000) due.push({ appointment: appt, type: 'h24' });
    else if (!r.h2 && diff <= 2 * 3600000 && diff > 0) due.push({ appointment: appt, type: 'h2' });
  }
  return due;
}

export async function createEvent(guildId, data) {
  return mutate(K.events(guildId), (list) => {
    const event = { id: uid('event'), participants: [], status: 'open', createdAt: nowIso(), ...data };
    list.push(event);
    return event;
  });
}

export async function listEvents(guildId) {
  return readList(K.events(guildId));
}

export async function getEvent(guildId, id) {
  return (await listEvents(guildId)).find((e) => e.id === id) || null;
}

export async function toggleEventParticipation(guildId, id, userId) {
  return mutate(K.events(guildId), (list) => {
    const i = list.findIndex((e) => e.id === id);
    if (i < 0) return null;
    const participants = Array.isArray(list[i].participants) ? [...list[i].participants] : [];
    const pos = participants.indexOf(userId);
    let joined;
    if (pos >= 0) { participants.splice(pos, 1); joined = false; } else { participants.push(userId); joined = true; }
    list[i] = { ...list[i], participants, updatedAt: nowIso() };
    return { event: list[i], joined };
  });
}

/** Aktualisiert ein Event partiell. */
export async function updateEvent(guildId, id, updates) {
  return mutate(K.events(guildId), (list) => {
    const i = list.findIndex((e) => e.id === id);
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

/** Meldet einen Nutzer an (bzw. auf die Warteliste) und liefert den Status. */
export async function registerEventSignup(guildId, id, userId) {
  return mutate(K.events(guildId), (list) => {
    const i = list.findIndex((e) => e.id === id);
    if (i < 0) return { status: 'missing' };
    const ev = list[i];
    const participants = Array.isArray(ev.participants) ? [...ev.participants] : [];
    const waitlist = Array.isArray(ev.waitlist) ? [...ev.waitlist] : [];
    if (participants.includes(userId)) return { status: 'already' };

    const capacity = Number(ev.capacity) || 0;
    let status;
    if (capacity > 0 && participants.length >= capacity) {
      if (waitlist.includes(userId)) return { status: 'already' };
      waitlist.push(userId);
      status = 'waitlist';
    } else {
      const wIdx = waitlist.indexOf(userId);
      if (wIdx >= 0) waitlist.splice(wIdx, 1);
      participants.push(userId);
      status = 'confirmed';
    }
    list[i] = { ...ev, participants, waitlist, updatedAt: nowIso() };
    return { status, event: list[i] };
  });
}

/** Meldet einen Nutzer ab und befördert ggf. die erste wartende Person nach. */
export async function cancelEventSignup(guildId, id, userId) {
  return mutate(K.events(guildId), (list) => {
    const i = list.findIndex((e) => e.id === id);
    if (i < 0) return { status: 'missing' };
    const ev = list[i];
    let participants = Array.isArray(ev.participants) ? [...ev.participants] : [];
    let waitlist = Array.isArray(ev.waitlist) ? [...ev.waitlist] : [];
    const wasConfirmed = participants.includes(userId);
    if (!wasConfirmed && !waitlist.includes(userId)) return { changed: false };

    participants = participants.filter((u) => u !== userId);
    waitlist = waitlist.filter((u) => u !== userId);

    let promoted = null;
    const capacity = Number(ev.capacity) || 0;
    if (wasConfirmed && waitlist.length && capacity >= 0) {
      promoted = waitlist.shift();
      participants.push(promoted);
    }
    list[i] = {
      ...ev,
      participants,
      waitlist,
      attended: Array.isArray(ev.attended) ? ev.attended.filter((u) => u !== userId) : [],
      updatedAt: nowIso(),
    };
    return { changed: true, promoted, event: list[i] };
  });
}

/** Erfasst die Anwesenheit eines Nutzers. */
export async function markEventAttendance(guildId, id, userId) {
  return mutate(K.events(guildId), (list) => {
    const i = list.findIndex((e) => e.id === id);
    if (i < 0) return null;
    const ev = list[i];
    const participants = Array.isArray(ev.participants) ? [...ev.participants] : [];
    if (!participants.includes(userId)) participants.push(userId);
    const attended = Array.isArray(ev.attended) ? [...ev.attended] : [];
    if (!attended.includes(userId)) attended.push(userId);
    list[i] = { ...ev, participants, attended, updatedAt: nowIso() };
    return list[i];
  });
}

/** Liefert geplante Events, deren Beginn noch aussteht, sortiert nach Startzeit. */
export async function listUpcomingEvents(guildId, now = Date.now()) {
  return (await readList(K.events(guildId)))
    .filter((e) => e.status === 'geplant' && Number(e.startsAt) >= now)
    .sort((a, b) => Number(a.startsAt) - Number(b.startsAt));
}

/** Erstellt ein Gewinnspiel. */
export async function createGiveaway(guildId, data) {
  return mutate(K.giveaways(guildId), (list) => {
    const giveaway = {
      id: uid('giveaway'),
      guildId,
      status: 'laufend',
      participants: [],
      winners: [],
      messageId: null,
      createdAt: nowIso(),
      ...data,
    };
    list.push(giveaway);
    return giveaway;
  });
}

export async function listGiveaways(guildId) {
  return readList(K.giveaways(guildId));
}

export async function getGiveaway(guildId, id) {
  return (await listGiveaways(guildId)).find((g) => g.id === id) || null;
}

export async function updateGiveaway(guildId, id, updates) {
  return mutate(K.giveaways(guildId), (list) => {
    const i = list.findIndex((g) => g.id === id);
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

/** Registriert eine Teilnahme an einem Gewinnspiel. */
export async function joinGiveaway(guildId, id, userId) {
  return mutate(K.giveaways(guildId), (list) => {
    const i = list.findIndex((g) => g.id === id);
    if (i < 0) return { status: 'missing' };
    const g = list[i];
    const participants = Array.isArray(g.participants) ? [...g.participants] : [];
    if (participants.includes(userId)) return { status: 'already' };
    participants.push(userId);
    list[i] = { ...g, participants, updatedAt: nowIso() };
    return { status: 'joined', giveaway: list[i] };
  });
}

/** Zieht eine Teilnahme an einem Gewinnspiel zurück. */
export async function leaveGiveaway(guildId, id, userId) {
  return mutate(K.giveaways(guildId), (list) => {
    const i = list.findIndex((g) => g.id === id);
    if (i < 0) return { status: 'missing' };
    const g = list[i];
    const participants = Array.isArray(g.participants) ? g.participants : [];
    if (!participants.includes(userId)) return { status: 'not' };
    list[i] = { ...g, participants: participants.filter((u) => u !== userId), updatedAt: nowIso() };
    return { status: 'left', giveaway: list[i] };
  });
}

/* -------------------- Mitglieder-Ereignisse (Willkommen) ----------------- */

/** Protokolliert ein Mitglieder-Ereignis (join/rejoin/leave). */
export async function recordMemberEvent(guildId, { userId, type }) {
  return mutate(K.memberEvents(guildId), (list) => {
    list.push({ userId, type, at: Date.now() });
    if (list.length > 5000) list.splice(0, list.length - 5000);
    return { userId, type };
  });
}

/** Prüft, ob ein Nutzer bereits zuvor beigetreten ist (Rejoin-Erkennung). */
export async function hasPreviousJoin(guildId, userId) {
  const list = await readList(K.memberEvents(guildId));
  return list.some((e) => e.userId === userId && (e.type === 'join' || e.type === 'rejoin'));
}

/** Liefert die jüngsten Mitglieder-Ereignisse (älteste zuerst). */
export async function listMemberEvents(guildId, limit = 100) {
  const list = await readList(K.memberEvents(guildId));
  return list.slice(-limit);
}

/* ------------------- Temporäre Sprachkanäle (Voice) ---------------------- */

/** Liest den Eintrag zu einem temporären Sprachkanal. */
export async function getTempVoice(guildId, channelId) {
  const map = await getFromDb(K.tempVoice(guildId), {});
  return map[channelId] || null;
}

/** Registriert einen temporären Sprachkanal samt Besitzer. */
export async function setTempVoice(guildId, channelId, ownerId) {
  const map = await getFromDb(K.tempVoice(guildId), {});
  map[channelId] = { ownerId, createdAt: Date.now() };
  await setInDb(K.tempVoice(guildId), map);
  return map[channelId];
}

/** Ändert den Besitzer eines temporären Sprachkanals. */
export async function setTempVoiceOwner(guildId, channelId, ownerId) {
  const map = await getFromDb(K.tempVoice(guildId), {});
  if (!map[channelId]) return null;
  map[channelId] = { ...map[channelId], ownerId, updatedAt: Date.now() };
  await setInDb(K.tempVoice(guildId), map);
  return map[channelId];
}

/** Entfernt den Eintrag eines temporären Sprachkanals. */
export async function deleteTempVoice(guildId, channelId) {
  const map = await getFromDb(K.tempVoice(guildId), {});
  if (!map[channelId]) return false;
  delete map[channelId];
  await setInDb(K.tempVoice(guildId), map);
  return true;
}

/** Anzahl registrierter temporärer Sprachkanäle. */
export async function countTempVoice(guildId) {
  const map = await getFromDb(K.tempVoice(guildId), {});
  return Object.keys(map).length;
}

/* ------------------------- Moderation (Warnungen & Log) ------------------ */

/** Legt eine Verwarnung an und liefert sie zurück. */
export async function addModerationWarning(guildId, { userId, moderatorId = 'auto', reason = null }) {
  return mutate(K.warnings(guildId), (list) => {
    const id = list.reduce((max, w) => Math.max(max, Number(w.id) || 0), 0) + 1;
    const warning = { id, userId, moderatorId, reason: reason ? String(reason) : null, createdAt: Date.now() };
    list.push(warning);
    if (list.length > 5000) list.splice(0, list.length - 5000);
    return warning;
  });
}

/** Verwarnungen eines Nutzers (neueste zuerst). */
export async function listModerationWarnings(guildId, userId, limit = 20) {
  const list = await readList(K.warnings(guildId));
  return list
    .filter((w) => w.userId === userId)
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, limit);
}

/** Anzahl der Verwarnungen eines Nutzers. */
export async function countModerationWarnings(guildId, userId) {
  const list = await readList(K.warnings(guildId));
  return list.filter((w) => w.userId === userId).length;
}

/** Entfernt eine Verwarnung anhand ihrer ID. */
export async function removeModerationWarning(guildId, id) {
  return mutate(K.warnings(guildId), (list) => {
    const i = list.findIndex((w) => Number(w.id) === Number(id));
    if (i < 0) return null;
    return list.splice(i, 1)[0];
  });
}

/** Schreibt einen Moderations-Log-Eintrag. */
export async function addModerationLog(guildId, { action, moderatorId = null, targetId = null, reason = null }) {
  return mutate(K.moderationLog(guildId), (list) => {
    list.push({ action, moderatorId, targetId, reason: reason ? String(reason) : null, createdAt: Date.now() });
    if (list.length > 5000) list.splice(0, list.length - 5000);
    return { action };
  });
}

/** Moderations-Log (neueste zuerst), optional auf ein Ziel beschränkt. */
export async function listModerationLog(guildId, { targetId = null, limit = 15 } = {}) {
  const list = await readList(K.moderationLog(guildId));
  const filtered = targetId ? list.filter((e) => e.targetId === targetId) : list;
  return [...filtered].reverse().slice(0, limit);
}

export async function recordQuizResult(guildId, userId, { correct, points = 1, questionId = null }) {
  const now = Date.now();
  const updated = await mutate(K.results(guildId), (list) => {
    const i = list.findIndex((r) => r.userId === userId);
    const base = i >= 0
      ? list[i]
      : { userId, correct: 0, total: 0, points: 0, streak: 0, bestStreak: 0, lastPlayedAt: null };
    let streak = base.streak || 0;
    if (correct) {
      const today = dateKeyLocal(now);
      const yesterday = dateKeyLocal(now - 86400000);
      const lastDay = base.lastPlayedAt ? dateKeyLocal(base.lastPlayedAt) : null;
      const lastWasToday = lastDay === today;
      streak = lastWasToday ? streak : lastDay === yesterday ? streak + 1 : 1;
    } else {
      streak = 0;
    }
    const next = {
      ...base,
      userId,
      correct: (base.correct || 0) + (correct ? 1 : 0),
      total: (base.total || 0) + 1,
      points: (base.points || 0) + (correct ? points : 0),
      streak,
      bestStreak: Math.max(base.bestStreak || 0, streak),
      lastPlayedAt: now,
      updatedAt: nowIso(),
    };
    if (i >= 0) list[i] = next; else list.push(next);
    return next;
  });

  await mutate(K.quizParticipation(guildId), (list) => {
    list.push({ userId, questionId, correct: correct ? 1 : 0, at: now });
    if (list.length > 5000) list.splice(0, list.length - 5000);
    return null;
  });

  return updated;
}

export async function getQuizResult(guildId, userId) {
  return (await readList(K.results(guildId))).find((r) => r.userId === userId) || null;
}

/** Kurzform für die Statistik-Anzeige (Teilnahmen/Genauigkeit/Serie). */
export async function getQuizStats(guildId, userId) {
  const stats = await getQuizResult(guildId, userId);
  if (!stats) return null;
  const { total = 0, correct = 0 } = stats;
  return { ...stats, accuracy: total ? Math.round((correct / total) * 100) : 0 };
}

export async function getQuizLeaderboard(guildId, limit = 10) {
  const list = await readList(K.results(guildId));
  return [...list].sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, limit);
}

/** Ranking nach Zeitraum ('daily'|'weekly'|'monthly'|'alltime'). */
export async function getQuizRanking(guildId, period = 'alltime', limit = 10) {
  if (period === 'alltime') {
    const list = await readList(K.results(guildId));
    return [...list]
      .sort((a, b) => (b.correct || 0) - (a.correct || 0) || (a.total || 0) - (b.total || 0))
      .slice(0, limit)
      .map((r) => ({ userId: r.userId, correct: r.correct || 0, total: r.total || 0, points: r.points || 0 }));
  }

  const now = Date.now();
  let since;
  if (period === 'daily') {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    since = d.getTime();
  } else if (period === 'weekly') {
    since = now - 7 * 86400000;
  } else if (period === 'monthly') {
    since = now - 30 * 86400000;
  } else {
    since = 0;
  }

  const map = new Map();
  for (const p of await readList(K.quizParticipation(guildId))) {
    if (p.at < since) continue;
    const s = map.get(p.userId) || { userId: p.userId, correct: 0, total: 0 };
    s.correct += p.correct ? 1 : 0;
    s.total += 1;
    map.set(p.userId, s);
  }
  return [...map.values()]
    .sort((a, b) => b.correct - a.correct || a.total - b.total)
    .slice(0, limit);
}

/** Alle Quiz-Ergebnisse eines Servers (für aggregierte Kennzahlen). */
export async function listQuizResults(guildId) {
  return readList(K.results(guildId));
}

export async function setQuizState(guildId, state) {
  await setInDb(K.quiz(guildId), state);
  return state;
}

export async function getQuizState(guildId) {
  return getFromDb(K.quiz(guildId), null);
}

/* --------------------------------- Duelle -------------------------------- */

export async function recordDuelResult(guildId, { challengerId, opponentId, scoreChallenger, scoreOpponent, winnerId = null }) {
  return mutate(K.duels(guildId), (list) => {
    const record = {
      id: uid('duel'),
      challengerId,
      opponentId,
      scoreChallenger,
      scoreOpponent,
      winnerId,
      finishedAt: nowIso(),
    };
    list.push(record);
    return record;
  });
}

export async function getDuelStats(guildId, userId) {
  const list = await readList(K.duels(guildId));
  const involved = list.filter((d) => d.challengerId === userId || d.opponentId === userId);
  const total = involved.length;
  const wins = involved.filter((d) => d.winnerId === userId).length;
  const draws = involved.filter((d) => !d.winnerId).length;
  const losses = Math.max(0, total - wins - draws);
  const winrate = total ? Math.round((wins / total) * 100) : 0;
  return { total, wins, losses, draws, winrate };
}

export async function getDuelSummary(guildId) {
  const list = await readList(K.duels(guildId));
  return { total: list.length };
}

/* ------------------------------ Challenges ------------------------------- */

export async function createChallenge(guildId, data = {}) {
  return mutate(K.challenges(guildId), (list) => {
    const nextId = list.reduce((max, c) => Math.max(max, Number(c.id) || 0), 0) + 1;
    const challenge = { id: nextId, guildId, status: 'laufend', createdAt: nowIso(), ...data };
    list.push(challenge);
    return challenge;
  });
}

export async function listChallenges(guildId, filter = {}) {
  const list = await readList(K.challenges(guildId));
  return list.filter((c) => (!filter.status || c.status === filter.status)
    && (!filter.type || c.type === filter.type));
}

export async function getChallenge(guildId, id) {
  return (await readList(K.challenges(guildId))).find((c) => Number(c.id) === Number(id)) || null;
}

export async function updateChallenge(guildId, id, updates) {
  return mutate(K.challenges(guildId), (list) => {
    const i = list.findIndex((c) => Number(c.id) === Number(id));
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

export async function storeChallengeEntry(guildId, challengeId, userId, { value = null, correct = null } = {}) {
  return mutate(K.challengeEntries(guildId), (list) => {
    const i = list.findIndex((e) => Number(e.challengeId) === Number(challengeId) && e.userId === userId);
    const entry = { challengeId: Number(challengeId), userId, value, correct, createdAt: nowIso() };
    if (i >= 0) list[i] = entry; else list.push(entry);
    return entry;
  });
}

export async function listChallengeEntries(guildId, challengeId = null) {
  const list = await readList(K.challengeEntries(guildId));
  return challengeId == null ? list : list.filter((e) => Number(e.challengeId) === Number(challengeId));
}

/* ------------------------------ Vorschläge ------------------------------- */

export async function createSuggestion(guildId, { userId, content }) {
  return mutate(K.suggestions(guildId), (list) => {
    const nextId = list.reduce((max, s) => Math.max(max, Number(s.id) || 0), 0) + 1;
    const suggestion = { id: nextId, userId, content, status: 'offen', upvotes: 0, downvotes: 0, messageId: null, createdAt: nowIso() };
    list.push(suggestion);
    return suggestion;
  });
}

export async function getSuggestion(guildId, id) {
  return (await readList(K.suggestions(guildId))).find((s) => Number(s.id) === Number(id)) || null;
}

export async function listSuggestions(guildId) {
  return readList(K.suggestions(guildId));
}

export async function updateSuggestion(guildId, id, updates) {
  return mutate(K.suggestions(guildId), (list) => {
    const i = list.findIndex((s) => Number(s.id) === Number(id));
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

/** Setzt/entfernt eine Stimme und gibt das Abstimmungsergebnis zurück. */
export async function voteSuggestion(guildId, suggestionId, userId, value) {
  let action = 'added';
  await mutate(K.suggestionVotes(guildId), (list) => {
    const i = list.findIndex((v) => Number(v.suggestionId) === Number(suggestionId) && v.userId === userId);
    if (i >= 0 && list[i].value === value) {
      list.splice(i, 1);
      action = 'removed';
    } else if (i >= 0) {
      list[i] = { ...list[i], value };
    } else {
      list.push({ suggestionId: Number(suggestionId), userId, value });
    }
    return null;
  });
  return { action, ...(await recountSuggestionVotes(guildId, suggestionId)) };
}

/** Zählt die Stimmen eines Vorschlags neu und aktualisiert den Datensatz. */
export async function recountSuggestionVotes(guildId, suggestionId) {
  const votes = await readList(K.suggestionVotes(guildId));
  const mine = votes.filter((v) => Number(v.suggestionId) === Number(suggestionId));
  const up = mine.filter((v) => v.value === 1).length;
  const down = mine.filter((v) => v.value === -1).length;
  await updateSuggestion(guildId, suggestionId, { upvotes: up, downvotes: down });
  return { up, down };
}

/* ------------------------------ Geburtstage ------------------------------ */

export async function setBirthday(guildId, userId, { day, month, year = null }) {
  return mutate(K.birthdays(guildId), (list) => {
    const i = list.findIndex((b) => b.userId === userId);
    const entry = { userId, day: Number(day), month: Number(month), year: year ? Number(year) : null };
    if (i >= 0) list[i] = entry; else list.push(entry);
    return entry;
  });
}

export async function removeBirthday(guildId, userId) {
  return mutate(K.birthdays(guildId), (list) => {
    const i = list.findIndex((b) => b.userId === userId);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  });
}

export async function listBirthdays(guildId) {
  const list = await readList(K.birthdays(guildId));
  return [...list].sort((a, b) => (a.month - b.month) || (a.day - b.day));
}

export async function getBirthdaysByDay(guildId, day, month) {
  return (await readList(K.birthdays(guildId))).filter((b) => b.day === Number(day) && b.month === Number(month));
}

/* -------------------------------- Umfragen ------------------------------- */

export async function createPoll(guildId, { channelId, question, options, endsAt }) {
  return mutate(K.polls(guildId), (list) => {
    const nextId = list.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1;
    const poll = {
      id: nextId, guildId, channelId, question, options: options.map(String),
      messageId: null, endsAt, status: 'laufend', createdAt: Math.floor(Date.now() / 1000),
    };
    list.push(poll);
    return poll;
  });
}

export async function getPoll(guildId, id) {
  return (await readList(K.polls(guildId))).find((p) => Number(p.id) === Number(id)) || null;
}

export async function listPolls(guildId, filter = {}) {
  const list = await readList(K.polls(guildId));
  return list.filter((p) => !filter.status || p.status === filter.status);
}

export async function updatePoll(guildId, id, updates) {
  return mutate(K.polls(guildId), (list) => {
    const i = list.findIndex((p) => Number(p.id) === Number(id));
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

export async function deletePoll(guildId, id) {
  return mutate(K.polls(guildId), (list) => {
    const i = list.findIndex((p) => Number(p.id) === Number(id));
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  });
}

/** Stimmenzählung einer Umfrage (Array je Option). */
export async function getPollCounts(guildId, pollId, optionCount) {
  const counts = new Array(optionCount).fill(0);
  const votes = await readList(K.pollVotes(guildId));
  for (const v of votes) {
    if (Number(v.pollId) === Number(pollId) && v.optionIndex >= 0 && v.optionIndex < counts.length) counts[v.optionIndex] += 1;
  }
  return counts;
}

/** Speichert/ändert/entfernt die Stimme eines Nutzers. */
export async function votePoll(guildId, pollId, userId, optionIndex) {
  let action = 'set';
  await mutate(K.pollVotes(guildId), (list) => {
    const i = list.findIndex((v) => Number(v.pollId) === Number(pollId) && v.userId === userId);
    if (i >= 0 && Number(list[i].optionIndex) === Number(optionIndex)) {
      list.splice(i, 1);
      action = 'removed';
    } else if (i >= 0) {
      list[i] = { ...list[i], optionIndex: Number(optionIndex) };
    } else {
      list.push({ pollId: Number(pollId), userId, optionIndex: Number(optionIndex) });
    }
    return null;
  });
  return { action };
}

export async function getInvites(guildId) {
  const data = await getFromDb(K.invites(guildId), { counts: {}, origins: [] });
  return { counts: data.counts || {}, origins: data.origins || [] };
}

export async function getInviteUses(guildId) {
  return getInvites(guildId);
}

export async function recordJoin(guildId, { userId, source = 'UNKNOWN', viaInviteCode = null }) {
  const data = await getInvites(guildId);
  const origins = [...data.origins, { userId, source, viaInviteCode, at: nowIso() }].slice(-2000);
  const counts = { ...data.counts };
  counts[source] = (counts[source] || 0) + 1;
  await setInDb(K.invites(guildId), { counts, origins });
  await upsertMember(guildId, userId, { inviteSource: source, inviteCode: viaInviteCode });
  return { counts, origins };
}

/* -------------------------- Leads (Internes CRM) ------------------------- */

/** Liest alle Leads eines Servers. */
export async function listLeads(guildId) {
  return readList(K.leads(guildId));
}

/** Zählt Leads gruppiert nach Status. */
export async function countLeadsByStatus(guildId) {
  const leads = await readList(K.leads(guildId));
  const counts = {};
  for (const l of leads) counts[l.status] = (counts[l.status] || 0) + 1;
  return counts;
}

/** Lädt einen einzelnen Lead. */
export async function getLead(guildId, id) {
  return (await readList(K.leads(guildId))).find((l) => Number(l.id) === Number(id)) || null;
}

/** Legt einen neuen Lead an. */
export async function createLead(guildId, data = {}) {
  return mutate(K.leads(guildId), (list) => {
    const nextId = list.reduce((max, l) => Math.max(max, Number(l.id) || 0), 0) + 1;
    const now = nowIso();
    const lead = {
      id: nextId,
      guildId,
      status: 'neu',
      priority: 'normal',
      source: 'manuell',
      followUpAt: null,
      createdAt: now,
      updatedAt: now,
      ...data,
    };
    list.push(lead);
    return lead;
  });
}

/** Aktualisiert Felder eines Leads. */
export async function updateLead(guildId, id, updates = {}) {
  return mutate(K.leads(guildId), (list) => {
    const i = list.findIndex((l) => Number(l.id) === Number(id));
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates, updatedAt: nowIso() };
    return list[i];
  });
}

/** Löscht einen Lead samt zugehöriger Notizen. */
export async function deleteLead(guildId, id) {
  const removed = await mutate(K.leads(guildId), (list) => {
    const i = list.findIndex((l) => Number(l.id) === Number(id));
    if (i < 0) return null;
    return list.splice(i, 1)[0];
  });
  if (removed) {
    await mutate(K.leadNotes(guildId), (list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        if (Number(list[i].leadId) === Number(id)) list.splice(i, 1);
      }
      return null;
    });
  }
  return removed;
}

/** Fügt einem Lead eine Notiz hinzu. */
export async function addLeadNote(guildId, leadId, authorId, content) {
  return mutate(K.leadNotes(guildId), (list) => {
    const nextId = list.reduce((max, n) => Math.max(max, Number(n.id) || 0), 0) + 1;
    const note = { id: nextId, guildId, leadId: Number(leadId), authorId, content, createdAt: nowIso() };
    list.push(note);
    return note;
  });
}

/** Neueste Notizen eines Leads. */
export async function listLeadNotes(guildId, leadId, limit = 5) {
  const list = (await readList(K.leadNotes(guildId))).filter((n) => Number(n.leadId) === Number(leadId));
  return list.sort((a, b) => Number(b.id) - Number(a.id)).slice(0, limit);
}

/** Schreibt einen Audit-Eintrag. */
export async function addLeadAudit(guildId, { leadId = null, actorId = null, action, detail = null }) {
  return mutate(K.leadAudit(guildId), (list) => {
    const nextId = list.reduce((max, a) => Math.max(max, Number(a.id) || 0), 0) + 1;
    const entry = {
      id: nextId,
      guildId,
      leadId: leadId == null ? null : Number(leadId),
      actorId,
      action,
      detail: detail == null ? null : String(detail),
      createdAt: nowIso(),
    };
    list.push(entry);
    return entry;
  });
}

/** Aktueller Berater = letzter Zuweisungseintrag im Audit-Log. */
export async function getLeadAdvisor(guildId, leadId) {
  const entries = (await readList(K.leadAudit(guildId)))
    .filter((a) => Number(a.leadId) === Number(leadId) && a.action === 'berater_zuweisung')
    .sort((a, b) => Number(b.id) - Number(a.id));
  return entries[0]?.detail || null;
}

/** Audit-Einträge (optional auf einen Lead beschränkt), neueste zuerst. */
export async function listLeadAudit(guildId, { leadId = null, limit = 25 } = {}) {
  const list = await readList(K.leadAudit(guildId));
  const filtered = leadId == null ? list : list.filter((a) => Number(a.leadId) === Number(leadId));
  return [...filtered].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, limit);
}

/** Leads mit fälligem oder überfälligem Follow-up. */
export async function listDueFollowUps(guildId, at = Date.now()) {
  const cutoff = at instanceof Date ? at.getTime() : Number(at);
  return (await readList(K.leads(guildId)))
    .filter((l) => l.followUpAt != null && Number(l.followUpAt) <= cutoff)
    .sort((a, b) => Number(a.followUpAt) - Number(b.followUpAt));
}

/* ------------------- AI-Interesse-Hinweise (nur Team) -------------------- */

/** Legt einen neuen Hinweis an. */
export async function createAlert(guildId, data = {}) {
  return mutate(K.alerts(guildId), (list) => {
    const nextId = list.reduce((max, a) => Math.max(max, Number(a.id) || 0), 0) + 1;
    const alert = { id: nextId, guildId, status: 'neu', createdAt: nowIso(), ...data };
    list.push(alert);
    return alert;
  });
}

/** Listet Hinweise (neueste zuerst), optional nach Status gefiltert. */
export async function listAlerts(guildId, { status = null, limit = 5 } = {}) {
  const list = await readList(K.alerts(guildId));
  const filtered = status ? list.filter((a) => a.status === status) : list;
  return [...filtered].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, limit);
}

export async function getAlert(guildId, id) {
  return (await readList(K.alerts(guildId))).find((a) => Number(a.id) === Number(id)) || null;
}

export async function updateAlert(guildId, id, updates) {
  return mutate(K.alerts(guildId), (list) => {
    const i = list.findIndex((a) => Number(a.id) === Number(id));
    if (i < 0) return null;
    list[i] = { ...list[i], ...updates };
    return list[i];
  });
}

/** Löscht einen Hinweis. */
export async function deleteAlert(guildId, id) {
  return mutate(K.alerts(guildId), (list) => {
    const i = list.findIndex((a) => Number(a.id) === Number(id));
    if (i < 0) return null;
    return list.splice(i, 1)[0];
  });
}

export async function addKnowledge(guildId, entry) {
  return mutate(K.knowledge(guildId), (list) => {
    const i = list.findIndex((k) => k.key === entry.key);
    if (i >= 0) { list[i] = { ...list[i], ...entry }; return list[i]; }
    const e = { id: uid('kb'), ...entry };
    list.push(e);
    return e;
  });
}

export async function listKnowledge(guildId) {
  return readList(K.knowledge(guildId));
}

export async function searchKnowledge(guildId, query, limit = 3) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  return (await listKnowledge(guildId))
    .map((entry) => {
      const hay = `${entry.key} ${entry.title || ''} ${entry.content || ''}`.toLowerCase();
      return { entry, score: terms.reduce((a, t) => a + (hay.includes(t) ? 1 : 0), 0) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.entry);
}

export async function computeStats(guild) {
  const guildId = guild.id;
  const [members, tickets, appointments, events, invites] = await Promise.all([
    listMembers(guildId), listTickets(guildId), listAppointments(guildId), listEvents(guildId), getInvites(guildId),
  ]);
  const languages = { de: 0, en: 0, both: 0 };
  const projects = { weitblick: 0, expats: 0 };
  for (const m of members) {
    if (languages[m.language] !== undefined) languages[m.language] += 1;
    for (const p of m.projects || []) if (projects[p] !== undefined) projects[p] += 1;
  }
  return {
    totalMembers: guild.memberCount,
    trackedMembers: members.length,
    languages,
    projects,
    invites: invites.counts,
    events: events.length,
    eventParticipants: events.reduce((a, e) => a + (e.participants?.length || 0), 0),
    openTickets: tickets.filter((t) => t.status !== WB_TICKET_STATUS.CLOSED).length,
    totalTickets: tickets.length,
    appointments: appointments.length,
    completedAppointments: appointments.filter((a) => a.status === WB_APPOINTMENT_STATUS.DONE).length,
    generatedAt: nowIso(),
  };
}

export async function getEmployeePerformance(guildId) {
  const [tickets, appointments] = await Promise.all([listTickets(guildId), listAppointments(guildId)]);
  const map = new Map();
  const ensure = (id) => {
    if (!map.has(id)) map.set(id, { employeeId: id, assigned: 0, closed: 0, appointments: 0, completed: 0 });
    return map.get(id);
  };
  for (const t of tickets) {
    if (!t.assignedTo) continue;
    const s = ensure(t.assignedTo);
    s.assigned += 1;
    if (t.status === WB_TICKET_STATUS.CLOSED) s.closed += 1;
  }
  for (const a of appointments) {
    if (!a.employeeId) continue;
    const s = ensure(a.employeeId);
    s.appointments += 1;
    if (a.status === WB_APPOINTMENT_STATUS.DONE) s.completed += 1;
  }
  return Array.from(map.values());
}

logger.debug('[weitblickService] loaded');
