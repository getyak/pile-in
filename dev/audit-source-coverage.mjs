// Which buttons in the client sources did an audit run never measure?
// Reads every <button> in the sources, derives what its data-testid can be, and matches it
// against the test ids a report measured. Reports the gap; it never fails a build.
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const { parseSync, Visitor } = createRequire(new URL('../apps/personal/package.json', import.meta.url))('vite');
const roots = (process.env.AGENTROOM_SOURCE_ROOTS || 'apps/personal/src,apps/desktop/src/renderer')
  .split(',').map(path => path.trim()).filter(Boolean).map(path => resolve(path));
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, value] = arg.replace(/^--/, '').split('='); return [key, value ?? true]; }));
if (typeof args.report !== 'string') throw new Error('Expected --report=<path to an audit report.json>');

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.name.endsWith('.tsx')) yield path;
  }
}

// A test id can be static, a template with a static head, or built at runtime.
function testIdShape(value) {
  if (!value) return { kind: 'none' };
  if (value.type === 'Literal') return { kind: 'exact', value: String(value.value ?? '') };
  if (value.type !== 'JSXExpressionContainer') return { kind: 'dynamic' };
  const expression = value.expression;
  if (expression.type === 'TemplateLiteral') {
    const head = expression.quasis[0]?.value.cooked ?? '';
    if (!expression.expressions.length) return { kind: 'exact', value: head };
    return head ? { kind: 'prefix', value: head } : { kind: 'dynamic' };
  }
  if (expression.type === 'BinaryExpression' && expression.operator === '+' &&
      expression.left.type === 'Literal' && typeof expression.left.value === 'string' && expression.left.value) {
    if (expression.right.type === 'Literal') return { kind: 'exact', value: expression.left.value + expression.right.value };
    return { kind: 'prefix', value: expression.left.value };
  }
  if (expression.type === 'Literal') return { kind: 'exact', value: String(expression.value ?? '') };
  return { kind: 'dynamic' };
}

const report = JSON.parse(await readFile(resolve(args.report), 'utf8'));
const measured = new Set();
const buttonIds = new Set();
for (const state of report.states ?? []) {
  for (const control of state.controls ?? []) {
    if (!control.testid) continue;
    measured.add(control.testid);
    if (control.tag === 'button') buttonIds.add(control.testid);
  }
}

const buttons = [];
for (const root of roots) {
  for await (const file of walk(root)) {
    const source = await readFile(file, 'utf8');
    const { program, errors } = parseSync(file, source);
    if (errors.length) throw new Error('Could not parse ' + file + ': ' + errors[0].message);
    new Visitor({
      JSXElement(node) {
        const tag = node.openingElement;
        if (tag.name.type !== 'JSXIdentifier' || tag.name.name !== 'button') return;
        const attribute = tag.attributes.find(item => item.type === 'JSXAttribute' && item.name.name === 'data-testid');
        const where = relative(resolve('.'), file) + ':' + source.slice(0, tag.start).split('\n').length;
        const area = relative(resolve('.'), root);
        const shape = testIdShape(attribute?.value);
        buttons.push({ where, area, ...shape });
      },
    }).visit(program);
  }
}

// One rendered id can match a literal and a family of dynamic buttons, or
// several source sites. Never give all of them coverage for a single witness.
const matchable = buttons.filter(b => b.kind === 'exact' || b.kind === 'prefix');
const observed = new Set();
const possible = new Set();
let matchedIds = 0;
for (const id of buttonIds) {
  const matches = matchable.filter(b => b.kind === 'exact' ? b.value === id : id.startsWith(b.value));
  if (matches.length) matchedIds += 1;
  if (matches.length === 1) observed.add(matches[0]);
  else for (const match of matches) possible.add(match);
}

const counts = { buttons: buttons.length, exact: 0, prefix: 0, dynamic: 0, none: 0,
  observed: 0, unobserved: 0, ambiguous: 0 };
const areas = Object.create(null);
const unobserved = [], ambiguous = [];
for (const button of buttons) {
  const area = (areas[button.area] ??= { buttons: 0, observed: 0, unobserved: 0, ambiguous: 0, dynamic: 0, none: 0 });
  area.buttons += 1;
  counts[button.kind] += 1;
  if (button.kind === 'dynamic' || button.kind === 'none') {
    area[button.kind] += 1;
    continue;
  }
  const status = observed.has(button) ? 'observed' : possible.has(button) ? 'ambiguous' : 'unobserved';
  counts[status] += 1;
  area[status] += 1;
  if (status !== 'observed') {
    const list = status === 'ambiguous' ? ambiguous : unobserved;
    list.push({ where: button.where, area: button.area, kind: button.kind, match: button.value });
  }
}
const measuredWithoutButton = measured.size - matchedIds;
const result = { report: resolve(args.report), measuredTestIds: measured.size, measuredWithoutButton, counts, areas, unobserved, ambiguous };
const output = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output');
await mkdir(output, { recursive: true });
await writeFile(join(output, 'audit-source-coverage.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ report: result.report, measuredTestIds: measured.size, measuredWithoutButton, counts, areas }, null, 2));
for (const entry of unobserved.slice(0, 80)) console.log('unobserved\t' + entry.where + '\t' + entry.kind + '\t' + entry.match);
