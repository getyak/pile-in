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
    const head = expression.quasis[0]?.value.raw ?? '';
    return head ? { kind: 'prefix', value: head } : { kind: 'dynamic' };
  }
  if (expression.type === 'BinaryExpression' && expression.left.type === 'Literal') return { kind: 'prefix', value: String(expression.left.value ?? '') };
  if (expression.type === 'Literal') return { kind: 'exact', value: String(expression.value ?? '') };
  return { kind: 'dynamic' };
}

const report = JSON.parse(await readFile(resolve(args.report), 'utf8'));
const measured = new Set();
for (const state of report.states ?? []) {
  for (const control of state.controls ?? []) if (control.testid) measured.add(control.testid);
}
const measuredList = [...measured];

const buttons = [];
const matchedIds = new Set();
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
        let observed = null;
        if (shape.kind === 'exact') observed = measured.has(shape.value);
        else if (shape.kind === 'prefix') observed = measuredList.some(id => id.startsWith(shape.value));
        if (observed) matchedIds.add(shape.value);
        buttons.push({ where, area, ...shape, observed });
      },
    }).visit(program);
  }
}

const counts = { buttons: buttons.length, exact: 0, prefix: 0, dynamic: 0, none: 0, observed: 0, unobserved: 0 };
for (const button of buttons) {
  counts[button.kind] += 1;
  if (button.observed === true) counts.observed += 1;
  if (button.observed === false) counts.unobserved += 1;
}
const unobserved = buttons.filter(button => button.observed === false)
  .map(button => ({ where: button.where, area: button.area, kind: button.kind, match: button.value }));
const areas = {};
for (const button of buttons) {
  const area = (areas[button.area] ??= { buttons: 0, observed: 0, unobserved: 0, dynamic: 0, none: 0 });
  area.buttons += 1;
  if (button.observed === true) area.observed += 1;
  if (button.observed === false) area.unobserved += 1;
  if (button.kind === 'dynamic') area.dynamic += 1;
  if (button.kind === 'none') area.none += 1;
}
// A measured id can belong to a link, an input or a role=button element rather than a <button>.
const measuredWithoutButton = measuredList.filter(id => !matchedIds.has(id) && !buttons.some(button => button.kind === 'prefix' && id.startsWith(button.value))).length;
const result = { report: resolve(args.report), measuredTestIds: measured.size, measuredWithoutButton, counts, areas, unobserved };
const output = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output');
await mkdir(output, { recursive: true });
await writeFile(join(output, 'audit-source-coverage.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ report: result.report, measuredTestIds: measured.size, measuredWithoutButton, counts, areas }, null, 2));
for (const entry of unobserved.slice(0, 80)) console.log('unobserved\t' + entry.where + '\t' + entry.kind + '\t' + entry.match);
