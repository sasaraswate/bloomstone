#!/usr/bin/env node
// Fails when a production dependency has a licence outside the reviewed list
// (docs/SECURITY.md, "Dependencies and licences"). Run: node scripts/check-licences.mjs
import { execFileSync } from 'node:child_process';

const PERMISSIVE = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'CC-BY-4.0', // caniuse-lite data
]);
// Reviewed exceptions: used unmodified, dynamically linked or build-time only.
const REVIEWED = new Map([
  ['@img/sharp-libvips-linux-x64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-linuxmusl-x64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-linux-arm64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-linuxmusl-arm64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-darwin-arm64', 'LGPL-3.0-or-later'],
  ['lightningcss', 'MPL-2.0'],
  ['lightningcss-linux-x64-gnu', 'MPL-2.0'],
  ['lightningcss-linux-x64-musl', 'MPL-2.0'],
  ['lightningcss-linux-arm64-gnu', 'MPL-2.0'],
  ['lightningcss-linux-arm64-musl', 'MPL-2.0'],
  ['lightningcss-darwin-arm64', 'MPL-2.0'],
]);

const list = JSON.parse(
  execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
);
const problems = [];
let count = 0;
for (const [licence, pkgs] of Object.entries(list)) {
  for (const p of pkgs) {
    count++;
    if (PERMISSIVE.has(licence)) continue;
    if (REVIEWED.get(p.name) === licence) continue;
    problems.push(`${p.name} (${licence})`);
  }
}
if (problems.length) {
  console.error(`Licences that need review:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Licences OK: ${count} production packages`);
