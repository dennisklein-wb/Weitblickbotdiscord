'use strict';

/**
 * Prüft alle JavaScript-Dateien unter src/ rekursiv auf Syntaxfehler.
 * Nutzt "node --check" (reiner Syntaxcheck, keine Ausführung).
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..', 'src');
const files = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
}

walk(root);

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    failed++;
    console.error(`\n❌ Syntaxfehler: ${path.relative(root, file)}`);
    console.error(String(err.stderr || err.message));
  }
}

if (failed === 0) {
  console.log(`✅ ${files.length} Dateien ohne Syntaxfehler geprüft.`);
} else {
  console.error(`\n${failed} von ${files.length} Dateien fehlerhaft.`);
  process.exit(1);
}
