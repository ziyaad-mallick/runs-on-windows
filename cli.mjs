#!/usr/bin/env node
import { scanRepo, parseRepo } from './lib/scan.js';
const args = process.argv.slice(2), json = args.includes('--json');
const repos = args.filter((a) => !a.startsWith('--'));
if (!repos.length) { console.error('Usage: node cli.mjs <owner/repo> [more repos] [--json]'); process.exit(2); }
const say = { no: 'No', mostly: 'Mostly', clear: 'Nothing found', unknown: 'Can’t tell' };
for (const a of repos) {
  const slug = parseRepo(a);
  if (!slug) { console.error(`${a}: not a GitHub repo`); process.exitCode = 2; continue; }
  try {
    const r = await scanRepo(slug);
    if (json) { console.log(JSON.stringify(r)); continue; }
    console.log(`\n${slug}: ${say[r.verdict]}  (${r.read} source files read, ${r.files} in repo)`);
    for (const f of r.findings) {
      console.log(`  [${f.level}] ${f.title} x${f.count}`);
      for (const w of f.where.slice(0, args.includes('--all') ? 8 : 3)) console.log(`      ${w.path}${w.line ? ':' + w.line : ''}  ${w.code || ''}`);
    }
  } catch (e) { console.error(`${slug}: ${e.code || e.message}`); process.exitCode = 1; }
}
