// Run with Node 22+. Signed XCResults are optional. The last five points
// require a separate review of SpringBoard's screenshot (see docs/personal).
import { run } from 'node:test';
import { basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const suites = ['agent-scheduler', 'mobile-companion', 'friends-live-activities',
  'friends-activity-apns', 'mobile-live-activity-integration'];
const cases = new Map([
  ['I1', [5, 'Owner status, pairing and withdrawal']],
  ['I2', [5, 'Relay, delivery and APNs payload']],
  ['I3', [5, 'Timer receipt and privacy']],
  ['I4', [5, 'Signed owner tracking']],
  ['I5', [10, 'Signed timer tracking, completion and next slot']],
  ['S1', [10, 'Existing scheduling contracts']],
  ['S2', [10, '90 daily slots, DST and restart']],
  ['S3', [5, 'Delayed callback']],
  ['S4', [5, 'Overnight queue']],
  ['D1', [15, '31 verified document revisions']],
  ['D2', [10, 'Plan, preview and rename isolation']],
  ['D3', [5, 'Needs input and malformed output']],
  ['D4', [5, 'Corrupt prior revision']],
]);
const groups = [
  ['scheduled activity:', 'I3'], ['90 daily slots', 'S2'], ['a delayed older callback', 'S3'],
  ['a daily turn queued overnight', 'S4'], ['document: a month', 'D1'], ['document: two plans', 'D2'],
  ['document: autonomous', 'D3'], ['document: lost', 'D4'],
];
const results = new Map();
const add = (id, ok) => results.set(id, [...(results.get(id) || []), ok]);
const files = suites.map(name => fileURLToPath(new URL('../apps/personal/server/' + name + '.test.mjs', import.meta.url)));
const completed = new Set();
let failed = false;
for await (const { type, data } of run({ files, concurrency: 1 })) {
  if (type !== 'test:pass' && type !== 'test:fail') continue;
  const suite = basename(data.file ?? '', '.test.mjs');
  const ok = type === 'test:pass' && !data.skip && !data.todo;
  if (!ok) {
    console.error(suite, data.name, data.details?.error?.message || 'missing result');
    failed = true;
  }
  if (!suites.includes(suite)) continue;
  completed.add(suite);
  const group = groups.find(([prefix]) => data.name.startsWith(prefix))?.[1];
  add(group ?? (suite === 'agent-scheduler' ? 'S1' : suite === 'mobile-companion' ? 'I1' : 'I2'), ok);
}

const native = { testExactRunLiveActivity: 'I4', testScheduledRunLiveActivity: 'I5' };
function visit(node) {
  if (node.nodeType === 'Test Case') {
    const id = native[node.name.replace(/\(\)$/, '')];
    if (id && node.nodeIdentifier?.includes('AgentRoomAcceptanceTests/')) add(id, node.result === 'Passed');
  }
  node.children?.forEach(visit);
}
for (const bundle of process.argv.slice(2)) {
  const raw = execFileSync('xcrun', ['xcresulttool', 'get', 'test-results', 'tests', '--path', bundle], { encoding: 'utf8' });
  JSON.parse(raw).testNodes.forEach(visit);
}

let score = 0;
for (const [id, [points, label]] of cases) {
  const checks = results.get(id) ?? [];
  const passed = checks.filter(Boolean).length;
  const earned = checks.length && passed === checks.length ? points : 0;
  score += earned;
  console.log(id, label, earned + '/' + points, checks.length ? '(' + passed + '/' + checks.length + ')' : '(unverified)');
}
console.log('Automated points', score, '/ 95');
console.log('I6 · 5 points pending visual review of the system island. No automatic pass.');
if (failed || completed.size !== suites.length || score !== 95) process.exitCode = 1;
