#!/usr/bin/env node
// R230: splits one Playwright project's spec files into N shards by measured seconds, for the iPhone WebKit job
// (`e2e-webkit` in .github/workflows/ci.yml). Playwright's --shard cuts the files, in alphabetical order, into equal test
// counts; an iPhone test costs about 10 s in the payment-* and phase5-borrower-* files and 3 to 4 s elsewhere, so equal
// counts put those files into one shard whatever the shard count. Here each file goes whole to a shard by greedy LPT:
// files by weight, heaviest first (ties by name), each to the shard with the least seconds so far (ties to the lowest
// shard). A file without a weight gets the median weight, so a new spec is always run. The spec files are the ones
// Playwright itself lists for the project (`--list --reporter=json`), so testMatch and testIgnore apply unchanged.
//
//   node scripts/ci/shard-files.mjs --project mobile-webkit --shard 2/4                   prints shard 2's files
//   node scripts/ci/shard-files.mjs --project mobile-webkit --shard 2/4 --out <file>      also writes a --test-list file
//                                                                                          and checks Playwright lists
//                                                                                          exactly those files from it
//   node scripts/ci/shard-files.mjs --project mobile-webkit --weights-from-logs <log>... [--out <file>]
//
// The job runs `npx playwright test --project=<project> --test-list=<file>`. A --test-list line is a path relative to
// testDir and Playwright compares it whole, so one file name never selects another that contains it.
//
// Refreshing the weights (scripts/ci/webkit-shard-weights.json): download the logs of the four `e2e iPhone WebKit` jobs
// of a recent green `Development checks` run (job page, "Download log archive"; or the REST endpoint
// /repos/{owner}/{repo}/actions/jobs/{job_id}/logs) and run the --weights-from-logs form above with all four logs and
// `--out scripts/ci/webkit-shard-weights.json`. It sums, per spec file, each test's first passing duration (a test that
// never passed counts its first failed attempt; skipped tests count 0) and keeps only the files the project lists now.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const weightsPath = path.join(root, 'scripts/ci/webkit-shard-weights.json');
const testDirPrefix = 'tests/e2e/';

export function parseShard(value) {
  const m = /^(\d+)\/(\d+)$/.exec(value ?? '');
  const n = m ? Number(m[1]) : 0;
  const total = m ? Number(m[2]) : 0;
  if (!m || total < 1 || n < 1 || n > total) throw new Error(`--shard must be N/T with 1 <= N <= T, got "${value}"`);
  return { n, total };
}

// The spec files (relative to testDir) that Playwright lists for the project, sorted. Extra arguments narrow the list.
export function listProjectFiles(project, extraArgs = []) {
  const env = { ...process.env, PLAYWRIGHT_WEBKIT: '1' };
  delete env.PLAYWRIGHT_JSON_OUTPUT_NAME;
  delete env.PLAYWRIGHT_JSON_OUTPUT_FILE;
  const out = execFileSync(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--list', '--reporter=json', `--project=${project}`, ...extraArgs], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  const report = JSON.parse(out);
  if (report.errors?.length) throw new Error(`playwright --list reported errors: ${report.errors.map((e) => e.message).join('; ')}`);
  return [...new Set((report.suites ?? []).map((s) => s.file))].sort(byName);
}

function byName(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function readWeights(file = weightsPath) {
  const weights = JSON.parse(readFileSync(file, 'utf8'));
  if (!weights || typeof weights !== 'object' || Array.isArray(weights)) throw new Error(`${file}: expected an object of spec file to seconds`);
  for (const [name, sec] of Object.entries(weights)) if (!Number.isFinite(sec) || sec < 0) throw new Error(`${file}: "${name}" must be a number of seconds >= 0`);
  return weights;
}

export function median(values) {
  if (!values.length) return 1;
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// Greedy LPT. Returns `total` shards, each { seconds, files } with its files in name order.
export function assign(files, weights, total) {
  const unique = [...new Set(files)];
  if (unique.length < total) throw new Error(`${unique.length} spec files cannot fill ${total} shards`);
  const known = unique.filter((f) => Object.hasOwn(weights, f)).map((f) => weights[f]);
  const fallback = median(known);
  const items = unique.map((file) => ({ file, sec: Object.hasOwn(weights, file) ? weights[file] : fallback })).sort((a, b) => b.sec - a.sec || byName(a.file, b.file));
  const shards = Array.from({ length: total }, () => ({ seconds: 0, files: [] }));
  for (const { file, sec } of items) {
    let best = 0;
    for (let i = 1; i < total; i++) if (shards[i].seconds < shards[best].seconds) best = i;
    shards[best].files.push(file);
    shards[best].seconds += sec;
  }
  for (const s of shards) s.files.sort(byName);
  return shards;
}

// Seconds per spec file from Playwright list-reporter output (GitHub job logs: timestamps and colour codes allowed).
export function weightsFromLogs(texts, project) {
  const line = /(✓|✘|-)\s+\d+ \[([^\]]+)\] › (\S+?):(\d+):\d+ › (.*?)(?: \((\d+(?:\.\d+)?)(ms|s|m|h)\))?\s*$/;
  const unit = { ms: 0.001, s: 1, m: 60, h: 3600 };
  const tests = new Map();
  for (const text of texts) {
    for (const raw of text.split('\n')) {
      // Job logs carry ANSI colour codes; strip them before matching.
      const m = line.exec(raw.replace(/\x1b\[[0-9;]*m/g, ''));
      if (!m || m[2] !== project) continue;
      const file = m[3].startsWith(testDirPrefix) ? m[3].slice(testDirPrefix.length) : m[3];
      const key = `${file}:${m[4]} › ${m[5].replace(/ \(retry #\d+\)$/, '')}`;
      const sec = m[6] ? Number(m[6]) * unit[m[7]] : 0;
      const seen = tests.get(key);
      if (!seen) tests.set(key, { file, sec, passed: m[1] === '✓' });
      else if (!seen.passed && m[1] === '✓') tests.set(key, { file, sec, passed: true });
    }
  }
  const weights = {};
  for (const { file, sec } of tests.values()) weights[file] = (weights[file] ?? 0) + sec;
  return Object.fromEntries(Object.entries(weights).sort(([a], [b]) => byName(a, b)).map(([f, s]) => [f, Math.round(s)]));
}

function args(argv) {
  const out = { logs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project' || a === '--shard' || a === '--out' || a === '--weights') out[a.slice(2)] = argv[++i];
    else if (a === '--weights-from-logs') while (argv[i + 1] && !argv[i + 1].startsWith('--')) out.logs.push(argv[++i]);
    else throw new Error(`unknown argument "${a}"`);
  }
  if (!out.project) throw new Error('--project is required');
  return out;
}

function main(argv) {
  const opt = args(argv);
  const projectFiles = listProjectFiles(opt.project);
  if (opt.logs.length) {
    const all = weightsFromLogs(opt.logs.map((f) => readFileSync(f, 'utf8')), opt.project);
    const kept = Object.fromEntries(Object.entries(all).filter(([f]) => projectFiles.includes(f)));
    const json = `${JSON.stringify(kept, null, 2)}\n`;
    if (opt.out) writeFileSync(opt.out, json);
    else process.stdout.write(json);
    const missing = projectFiles.filter((f) => !Object.hasOwn(kept, f));
    if (missing.length) process.stderr.write(`no duration in the logs (median used when sharding): ${missing.join(', ')}\n`);
    return;
  }
  const { n, total } = parseShard(opt.shard);
  const shard = assign(projectFiles, readWeights(opt.weights ?? weightsPath), total)[n - 1];
  if (opt.out) {
    writeFileSync(opt.out, `${shard.files.join('\n')}\n`);
    const listed = listProjectFiles(opt.project, [`--test-list=${opt.out}`]);
    if (listed.join('\n') !== shard.files.join('\n')) throw new Error(`playwright lists ${listed.length} files from ${opt.out}, expected ${shard.files.length}`);
  }
  process.stderr.write(`${opt.project} shard ${n}/${total}: ${shard.files.length} of ${projectFiles.length} spec files, ${Math.round(shard.seconds)} s by weight\n`);
  process.stdout.write(`${shard.files.join('\n')}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`shard-files: ${e.message}\n`);
    process.exit(1);
  }
}
