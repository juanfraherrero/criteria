#!/usr/bin/env node
// Checks that docs/testing.md's catalog lists exactly the automated tests in
// the code: every Go test function and every Vitest test (unit and e2e) of
// server/, and the Node tests of landing/. A missing or stale row
// fails the check. Run from anywhere: node scripts/test-catalog.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const server = join(root, 'server');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const inCode = new Map(); // name → where it was found

for (const line of run('go', ['test', '-list', '.*', './...'], root).split('\n')) {
  if (/^(Test|Fuzz|Example)\w*$/.test(line)) inCode.set(line, 'go');
}

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
for (const config of ['vitest.config.ts', 'vitest.config.e2e.ts']) {
  const listed = JSON.parse(run(npx, ['vitest', 'list', '--json', '--config', config], server));
  for (const t of listed) inCode.set(t.name, t.file.replace(server + '/', 'server/'));
}

// The landing has no installed dependencies. Its suite runs against a
// temporary SQLite database and reports the test names directly via TAP.
const landing = run(process.execPath, ['--test', '--test-reporter=tap', 'test.mjs'], join(root, 'landing'));
for (const [, name] of landing.matchAll(/^ok \d+ - (.+)$/gm)) inCode.set(name, 'landing/test.mjs');

const doc = readFileSync(join(root, 'docs/testing.md'), 'utf8');
const section = doc.split('<!-- catalog:start -->')[1]?.split('<!-- catalog:end -->')[0];
if (section === undefined) {
  console.error('docs/testing.md has no <!-- catalog:start --> … <!-- catalog:end --> section');
  process.exit(1);
}
const inCatalog = new Set();
const repeated = [];
for (const line of section.split('\n')) {
  const m = /^\| `([^`]+)` \|/.exec(line);
  if (!m) continue;
  if (inCatalog.has(m[1])) repeated.push(m[1]);
  inCatalog.add(m[1]);
}

const missing = [...inCode.keys()].filter((name) => !inCatalog.has(name));
const stale = [...inCatalog].filter((name) => !inCode.has(name));

for (const name of missing) console.error(`not in the catalog: ${name}  (${inCode.get(name)})`);
for (const name of stale) console.error(`in the catalog, but no such test: ${name}`);
for (const name of repeated) console.error(`listed twice: ${name}`);
if (missing.length || stale.length || repeated.length) {
  console.error('\nAdd a row per new test to docs/testing.md (with what it guarantees), and remove rows of deleted tests.');
  process.exit(1);
}
console.log(`test catalog ok: ${inCode.size} tests, all listed in docs/testing.md`);
