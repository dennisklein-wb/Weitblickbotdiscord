'use strict';

/**
 * Modul "admin" – Zentrales Admin-System (Section 15 – Central Admin Control).
 * Bündelt den Slash-Command /weitblick-admin, das interaktive Admin-Panel
 * sowie die zugehörigen Button- und Select-Menü-Handler.
 */

const { data, execute, autocomplete } = require('./commands');
const { buttons, selects } = require('./panel');

module.exports = {
  name: 'admin',
  commands: [{ data, execute, autocomplete }],
  buttons,
  selects,
  modals: [],
  events: [],
};
