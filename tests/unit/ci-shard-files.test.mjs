// R230: the iPhone WebKit job's weighted file split (scripts/ci/shard-files.mjs, scripts/ci/webkit-shard-weights.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assign, listProjectFiles, median, parseShard, readWeights, weightsFromLogs } from '../../scripts/ci/shard-files.mjs';

const script = fileURLToPath(new URL('../../scripts/ci/shard-files.mjs', import.meta.url));
const run = promisify(execFile);
const project = 'mobile-webkit';
const projectFiles = listProjectFiles(project);
const weights = readWeights();

function assertPartition(shards, files) {
  const all = shards.flatMap((s) => s.files);
  assert.equal(new Set(all).size, all.length, 'no file is in two shards');
  assert.deepEqual([...all].sort(), [...files].sort(), 'the shards together are exactly the spec set');
  for (const s of shards) assert.ok(s.files.length > 0, 'no shard is empty');
}

test('the weights name only spec files the iPhone project lists, as whole seconds', () => {
  assert.ok(projectFiles.length > 40, `mobile-webkit lists ${projectFiles.length} spec files`);
  for (const [file, sec] of Object.entries(weights)) {
    assert.ok(projectFiles.includes(file), `${file} is listed for ${project}`);
    assert.ok(Number.isInteger(sec) && sec >= 0, `${file}: ${sec}`);
  }
  assert.deepEqual(Object.keys(weights), Object.keys(weights).sort(), 'keys in name order, so a refresh diffs cleanly');
});

test('each N/4 is disjoint, the four cover the project exactly, also with an unweighted new spec', () => {
  assertPartition(assign(projectFiles, weights, 4), projectFiles);
  const added = [...projectFiles, 'zz-new-unweighted.spec.ts', 'aa-new-unweighted.spec.ts'];
  const shards = assign(added, weights, 4);
  assertPartition(shards, added);
  const fallback = median(projectFiles.filter((f) => Object.hasOwn(weights, f)).map((f) => weights[f]));
  const total = projectFiles.reduce((sum, f) => sum + (weights[f] ?? fallback), 0) + 2 * fallback;
  assert.equal(shards.reduce((sum, s) => sum + s.seconds, 0), total, 'a file without a weight counts the median');
});

test('the split is deterministic: same input in any order, same shards', () => {
  const first = assign(projectFiles, weights, 4);
  const reversed = assign([...projectFiles].reverse(), weights, 4);
  const shuffled = assign([...projectFiles].sort((a, b) => (a.length - b.length) || (a < b ? 1 : -1)), weights, 4);
  assert.deepEqual(reversed, first);
  assert.deepEqual(shuffled, first);
});

test('greedy LPT: heaviest first, ties by name, each to the lightest shard (lowest on a tie)', () => {
  const w = { 'a.spec.ts': 5, 'b.spec.ts': 5, 'c.spec.ts': 4, 'd.spec.ts': 3, 'e.spec.ts': 3 };
  assert.deepEqual(assign(Object.keys(w), w, 2), [
    // a to 1 (tie, lowest), b to 2, c to 1 (tie), d to 2 (8 against 9), e to 2 (8 against 9)
    { seconds: 9, files: ['a.spec.ts', 'c.spec.ts'] },
    { seconds: 11, files: ['b.spec.ts', 'd.spec.ts', 'e.spec.ts'] },
  ]);
  assert.deepEqual(median([3, 1, 2]), 2);
  assert.deepEqual(median([4, 1, 2, 3]), 2.5);
  assert.throws(() => assign(['a.spec.ts'], w, 2), /cannot fill 2 shards/);
  assert.deepEqual(parseShard('3/4'), { n: 3, total: 4 });
  for (const bad of ['0/4', '5/4', '4', '1/0', '']) assert.throws(() => parseShard(bad), /--shard/);
});

test('the CLI prints N/4 for 1 to 4; Playwright lists exactly those files from the --test-list it writes', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'shard-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const results = await Promise.all([1, 2, 3, 4].map((n) => run(process.execPath, [script, '--project', project, '--shard', `${n}/4`, '--out', path.join(dir, `${n}.txt`)])));
  const printed = results.map(({ stdout }) => stdout.trim().split('\n'));
  assertPartition(printed.map((files) => ({ files })), projectFiles);
  for (let n = 1; n <= 4; n++) assert.deepEqual((await readFile(path.join(dir, `${n}.txt`), 'utf8')).trim().split('\n'), printed[n - 1]);
  assert.deepEqual(printed, assign(projectFiles, weights, 4).map((s) => s.files));
});

test('a --test-list line selects its own file only, never one whose name contains it', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'shard-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // A positional file filter is a pattern matched anywhere in the path ("unified-receiving" also selects
  // unified-receiving-independent); a --test-list line must equal the file's path from testDir.
  const pick = ['unified-receiving.spec.ts', 'live-read.spec.ts'];
  for (const f of [...pick, 'unified-receiving-independent.spec.ts', 'collection-read.spec.ts', 'loan-read.spec.ts']) assert.ok(projectFiles.includes(f), f);
  const list = path.join(dir, 'list.txt');
  await writeFile(list, `${pick.join('\n')}\n`);
  assert.deepEqual(listProjectFiles(project, [`--test-list=${list}`]), [...pick].sort());
});

test('weights from list-reporter logs: first passing duration per test, retries and colour codes handled', () => {
  const log = [
    '2026-12-21T01:25:26.0231777Z   ✓    1 [mobile-webkit] › tests/e2e/a.spec.ts:7:1 › one (5.5s)',
    '2026-12-21T01:25:27.0000000Z   ✘    2 [mobile-webkit] › tests/e2e/a.spec.ts:9:1 › two (30.0s)',
    '2026-12-21T01:25:28.0000000Z   ✓    3 [mobile-webkit] › tests/e2e/a.spec.ts:9:1 › two (retry #1) (4.0s)',
    '2026-12-21T01:25:29.0000000Z   \x1b[32m✓\x1b[39m    4 [mobile-webkit] › tests/e2e/b.spec.ts:3:1 › three › nested (1.2m)',
    '2026-12-21T01:25:30.0000000Z   -    5 [mobile-webkit] › tests/e2e/c.spec.ts:3:1 › skipped',
    '2026-12-21T01:25:31.0000000Z   ✘    6 [mobile-webkit] › tests/e2e/c.spec.ts:8:1 › never passed (900ms)',
    '2026-12-21T01:25:32.0000000Z   ✓    7 [tablet-webkit-portrait] › tests/e2e/a.spec.ts:7:1 › one (2.0s)',
  ].join('\n');
  assert.deepEqual(weightsFromLogs([log], project), { 'a.spec.ts': 10, 'b.spec.ts': 72, 'c.spec.ts': 1 });
});
