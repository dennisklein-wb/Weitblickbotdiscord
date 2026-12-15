// weitblickService.js — Zentrale Datenschicht für alle 12 Weitblick-Module.
// Nutzt die generische Key-Value-Datenbank, daher keine Schema-Migration nötig.

import { getFromDb, setInDb } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { WB_APPOINTMENT_STATUS, WB_TICKET_STATUS } from '../config/weitblick.js';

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
  knowledge: (g) => `guild:${g}:weitblick:knowledge`,
  quiz: (g) => `guild:${g}:weitblick:quiz`,
};

const nowIso = () => new Date().toISOString();
const uid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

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
  voice: { enabled: false, hubChannelId: null, categoryId: null },
  security: { enabled: false, logChannelId: null, antiInvite: true, antiPhishing: true },
  statistics: { enabled: false, channelId: null, dashboardChannelId: null },
  ai: { enabled: false, channelId: null },
  invites: { fallbackCode: true },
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

export async function recordQuizResult(guildId, userId, { correct, points = 1 }) {
  return mutate(K.results(guildId), (list) => {
    const i = list.findIndex((r) => r.userId === userId);
    const base = i >= 0 ? list[i] : { userId, correct: 0, total: 0, points: 0 };
    const updated = {
      userId,
      correct: (base.correct || 0) + (correct ? 1 : 0),
      total: (base.total || 0) + 1,
      points: (base.points || 0) + (correct ? points : 0),
      updatedAt: nowIso(),
    };
    if (i >= 0) list[i] = updated; else list.push(updated);
    return updated;
  });
}

export async function getQuizResult(guildId, userId) {
  return (await readList(K.results(guildId))).find((r) => r.userId === userId) || null;
}

export async function getQuizLeaderboard(guildId, limit = 10) {
  const list = await readList(K.results(guildId));
  return [...list].sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, limit);
}

export async function setQuizState(guildId, state) {
  await setInDb(K.quiz(guildId), state);
  return state;
}

export async function getQuizState(guildId) {
  return getFromDb(K.quiz(guildId), null);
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
