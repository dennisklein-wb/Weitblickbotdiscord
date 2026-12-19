'use strict';

const { env } = require('./env');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[env.logLevel] || LEVELS.info;

function ts() {
  return new Date().toISOString().replace('T', ' ').replace('Z', '');
}

function log(level, scope, message, meta) {
  if (LEVELS[level] < threshold) return;
  const prefix = `[${ts()}] [${level.toUpperCase()}]${scope ? ` [${scope}]` : ''}`;
  const line = `${prefix} ${message}`;
  const sink = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (meta !== undefined) sink(line, meta);
  else sink(line);
}

/** Erzeugt einen Logger für einen bestimmten Bereich (z.B. Modulnamen). */
function createLogger(scope) {
  return {
    debug: (msg, meta) => log('debug', scope, msg, meta),
    info: (msg, meta) => log('info', scope, msg, meta),
    warn: (msg, meta) => log('warn', scope, msg, meta),
    error: (msg, meta) => log('error', scope, msg, meta),
  };
}

module.exports = { createLogger };
