// Every event a page sends must have a handler on the server (a missing one fails silently in the browser).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const handled = new Set([...server.matchAll(/socket\.on\('([^']+)'/g)].map(m => m[1]));
const pub = path.join(__dirname, '..', 'public');
const missing = [];
for (const f of fs.readdirSync(pub).filter(f => f.endsWith('.js') || f.endsWith('.html'))) {
  const src = fs.readFileSync(path.join(pub, f), 'utf8');
  for (const m of src.matchAll(/(?:socket|Party|this)\.emit\('([^']+)'/g)) if (!handled.has(m[1])) missing.push(`${f}: ${m[1]}`);
}
assert.deepStrictEqual(missing, [], 'events with no server handler: ' + missing.join(', '));
console.log(`wiring ok (${handled.size} events)`);
