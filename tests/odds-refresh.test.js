'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'..','odds-refresh.js'),'utf8');
assert.match(source,/const key=process\.env\.FOOTBALLODDS_API_KEY;\s*if\(!key\).*?return \[\];/s,'FootballOddsAPI doit être désactivée sans clé réelle');
assert.doesNotMatch(source,/FOOTBALLODDS_API_KEY\s*\|\|\s*['"]demo['"]/,'la clé demo ne doit jamais servir de source de marché');
assert.match(source,/marketStatus=ev\.quotes\?'matched':'probabilities-only'/,'un consensus sans cotes réelles ne doit pas être présenté comme des cotes bookmaker');
console.log('OK — aucune donnée de démonstration utilisée comme marché bookmaker');
