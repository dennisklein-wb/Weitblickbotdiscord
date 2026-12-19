'use strict';

const { env } = require('./env');
const { createLogger } = require('./logger');

const log = createLogger('scheduler');
const TICK_MS = 20000;

/** Liefert aktuelle Stunde/Minute und Datum in der konfigurierten Zeitzone. */
function localNow(timezone) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const h = Number(parts.hour);
  const m = Number(parts.minute);
  return { h, m, minutes: h * 60 + m, dateKey: `${parts.year}-${parts.month}-${parts.day}`, timezone };
}

/**
 * Leichtgewichtiger Scheduler für wiederkehrende Aufgaben.
 * Unterstützt: daily (HH:MM-Liste), interval (alle X ms) und einmalige Aufgaben.
 */
class Scheduler {
  constructor(timezone = env.timezone) {
    this.timezone = timezone;
    this.jobs = new Map(); // id -> job
    this.timer = null;
  }

  register(id, job) {
    this.jobs.set(id, { ...job, id, lastRunKey: null });
    log.debug(`Job registriert: ${id} (${job.type})`);
    return this;
  }

  unregister(id) {
    this.jobs.delete(id);
  }

  /** Startet Intervalle (daily-Jobs werden über den Tick geprüft). */
  start(client) {
    this.client = client;
    for (const job of this.jobs.values()) {
      if (job.type === 'interval' && job.everyMs > 0) {
        this._run(job);
        job.handle = setInterval(() => this._run(job), job.everyMs);
      } else if (job.type === 'once') {
        const delay = Math.max(0, (job.at || 0) - Date.now());
        job.handle = setTimeout(() => this._removeIfOnce(job), delay);
      }
    }
    this.timer = setInterval(() => this._tick(), TICK_MS);
    this._tick();
    log.info(`Scheduler gestartet (${this.jobs.size} Jobs, Zeitzone ${this.timezone}).`);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    for (const job of this.jobs.values()) {
      if (job.handle) clearInterval(job.handle);
    }
  }

  _removeIfOnce(job) {
    this._run(job);
    this.jobs.delete(job.id);
  }

  _tick() {
    const now = localNow(this.timezone);
    for (const job of this.jobs.values()) {
      if (job.type !== 'daily') continue;
      const times = Array.isArray(job.times) ? job.times : [];
      for (const t of times) {
        const [hh, mm] = String(t).split(':').map(Number);
        if (Number.isNaN(hh) || Number.isNaN(mm)) continue;
        const target = hh * 60 + mm;
        const key = `${job.id}:${now.dateKey}:${t}`;
        // Treffer innerhalb eines Tick-Fensters und noch nicht gelaufen
        if (now.minutes >= target && now.minutes < target + Math.ceil(TICK_MS / 60000) + 1 && job.lastRunKey !== key) {
          job.lastRunKey = key;
          this._run(job);
        }
      }
    }
  }

  _run(job) {
    try {
      const result = job.handler(this.client);
      if (result && typeof result.catch === 'function') {
        result.catch((err) => log.error(`Fehler im Job ${job.id}: ${err.stack || err.message}`));
      }
    } catch (err) {
      log.error(`Fehler im Job ${job.id}: ${err.stack || err.message}`);
    }
  }
}

module.exports = { Scheduler, localNow };
