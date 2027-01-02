'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');

assert.match(html, /id="runOddsWorkflow"/, 'The UI must expose the manual workflow link.');
assert.match(html, /https:\/\/github\.com\/PronoKikz\/pronokikz\/actions\/workflows\/odds-refresh\.yml/, 'The link must target the official odds workflow.');
assert.match(html, /Relire les dernières cotes publiées/, 'The refresh button must describe its read-only behavior.');
assert.match(html, /Ce bouton relit uniquement les données déjà publiées/, 'The UI must not claim that the button triggers a server workflow.');
assert.doesNotMatch(html, /(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|Authorization\s*:\s*Bearer)/i, 'No GitHub credential may be embedded in the static app.');

console.log('OK audit button: read-only refresh, secure workflow link, no embedded credential.');
