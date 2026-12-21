// Which buttons in the client sources did an audit run never measure?
// Reads every <button> in the sources, derives what its data-testid can be, and matches it
// against the test ids a report measured. Reports the gap; it never fails a build.
// A measured id is credited to the most specific source that can produce it: a static
// data-testid anywhere in the sources (a link, an input, a summary) outranks a template
// prefix, and a longer prefix outranks a shorter one. When several sources can produce the
// same id the button is reported as ambiguous instead of counted as measured.
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const { parseSync, Visitor } = createRequire(new URL('../apps/personal/package.json', import.meta.url))('vite');
const roots = (process.env.AGENTROOM_SOURCE_ROOTS || 'apps/personal/src,apps/desktop/src/renderer')
  .split(',').map(path => path.trim()).filter(Boolean).map(path => resolve(path));
const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const text = arg.replace(/^--/, '');
  const cut = text.indexOf('=');
  return cut === -1 ? [text, true] : [text.slice(0, cut), text.slice(cut + 1)];
}));
if (typeof args.report !== 'string') throw new Error('Expected --report=<path to an audit report.json>');

async function* walk(dir) {
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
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

// A runtime-built id still carries the fixed heads it can be built from; another source that
// can produce the same id must not be credited for it.
function dynamicHeads(node, found = new Set()) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) { for (const item of node) dynamicHeads(item, found); return found; }
  if (node.type === 'TemplateLiteral') {
    const head = node.quasis?.[0]?.value?.cooked ?? '';
    if (head) found.add(head);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+' && node.left?.type === 'Literal' && typeof node.left.value === 'string' && node.left.value) found.add(node.left.value);
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
    dynamicHeads(node[key], found);
  }
  return found;
}

const report = JSON.parse(await readFile(resolve(args.report), 'utf8'));
const measuredTags = new Map();
for (const state of report.states ?? []) {
  for (const control of state.controls ?? []) {
    if (!control.testid) continue;
    if (!measuredTags.has(control.testid)) measuredTags.set(control.testid, new Set());
    measuredTags.get(control.testid).add(String(control.tag || 'unknown'));
  }
}
const measuredList = [...measuredTags.keys()];

// Every data-testid in the sources can explain a measured id; only the ones on <button> count as buttons.
const claims = [];
const buttons = [];
for (const root of roots) {
  for await (const file of walk(root)) {
    const source = await readFile(file, 'utf8');
    const { program, errors } = parseSync(file, source);
    if (errors.length) throw new Error('Could not parse ' + file + ': ' + errors[0].message);
    new Visitor({
      JSXElement(node) {
        const tag = node.openingElement;
        const element = tag.name.type === 'JSXIdentifier' ? tag.name.name : 'component';
        const isButton = element === 'button';
        const attribute = tag.attributes.find(item => item.type === 'JSXAttribute' && item.name.name === 'data-testid');
        if (!attribute && !isButton) return;
        const claim = {
          where: relative(resolve('.'), file) + ':' + source.slice(0, tag.start).split('\n').length,
          area: relative(resolve('.'), root),
          element,
          ...testIdShape(attribute?.value),
          heads: attribute?.value?.type === 'JSXExpressionContainer' ? [...dynamicHeads(attribute.value.expression)] : [],
          ids: new Set(),
          ambiguousIds: new Set(),
        };
        claims.push(claim);
        if (isButton) buttons.push(claim);
      },
    }).visit(program);
  }
}

// Credit each measured id to the most specific source that can produce it.
const attributed = new Set();
for (const id of measuredList) {
  const eligible = measuredTags.get(id).has('button') ? claims : claims.filter(claim => claim.element !== 'button');
  const exact = eligible.filter(claim => claim.kind === 'exact' && claim.value === id);
  if (exact.length) {
    attributed.add(id);
    if (exact.length === 1) exact[0].ids.add(id);
    else for (const claim of exact) claim.ambiguousIds.add(id);
    continue;
  }
  const headLength = claim => claim.kind === 'prefix' ? (id.startsWith(claim.value) ? claim.value.length : 0)
    : claim.kind === 'dynamic' ? Math.max(0, ...claim.heads.filter(head => id.startsWith(head)).map(head => head.length))
      : 0;
  const candidates = eligible.filter(claim => headLength(claim) > 0);
  if (!candidates.length) continue;
  const longest = Math.max(...candidates.map(claim => headLength(claim)));
  const winners = candidates.filter(claim => headLength(claim) === longest);
  attributed.add(id);
  if (winners.length > 1) for (const claim of winners) claim.ambiguousIds.add(id);
  else winners[0].ids.add(id);
}

for (const button of buttons) {
  button.ambiguous = button.ids.size === 0 && button.ambiguousIds.size > 0 &&
    (button.kind === 'exact' || button.kind === 'prefix');
  button.observed = button.kind === 'dynamic' || button.kind === 'none' || button.ambiguous ? null : button.ids.size > 0;
}

const counts = { buttons: buttons.length, exact: 0, prefix: 0, dynamic: 0, none: 0, observed: 0, unobserved: 0, ambiguous: 0 };
for (const button of buttons) {
  counts[button.kind] += 1;
  if (button.observed === true) counts.observed += 1;
  if (button.observed === false) counts.unobserved += 1;
  if (button.ambiguous) counts.ambiguous += 1;
}
const describe = button => ({ where: button.where, area: button.area, kind: button.kind, match: button.value });
const unobserved = buttons.filter(button => button.observed === false).map(describe);
const ambiguous = buttons.filter(button => button.ambiguous)
  .map(button => ({ ...describe(button), ids: [...button.ambiguousIds].sort() }));
const areas = {};
for (const button of buttons) {
  const area = (areas[button.area] ??= { buttons: 0, observed: 0, unobserved: 0, ambiguous: 0, dynamic: 0, none: 0 });
  area.buttons += 1;
  if (button.observed === true) area.observed += 1;
  if (button.observed === false) area.unobserved += 1;
  if (button.ambiguous) area.ambiguous += 1;
  if (button.kind === 'dynamic') area.dynamic += 1;
  if (button.kind === 'none') area.none += 1;
}
// A measured id can come from a link, an input, a summary or a runtime-built id rather than a
// source <button> the scan can match: those are counted from the report's own element tags.
const measuredButtonIds = measuredList.filter(id => measuredTags.get(id).has('button')).length;
const measuredNonButtonIds = measuredList.length - measuredButtonIds;
const measuredUnattributedIds = measuredList.filter(id => !attributed.has(id)).length;
const observedTestIds = new Set(buttons.flatMap(button => [...button.ids])).size;
const result = {
  report: resolve(args.report),
  measuredTestIds: measuredTags.size,
  measuredButtonIds,
  measuredNonButtonIds,
  measuredUnattributedIds,
  observedTestIds,
  counts,
  areas,
  unobserved,
  ambiguous,
};
const output = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright');
await mkdir(output, { recursive: true });
await writeFile(join(output, 'audit-source-coverage.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  report: result.report,
  measuredTestIds: result.measuredTestIds,
  measuredButtonIds,
  measuredNonButtonIds,
  measuredUnattributedIds,
  observedTestIds,
  counts,
  areas,
}, null, 2));
const shown = unobserved.slice(0, 80);
for (const entry of shown) console.log('unobserved\t' + entry.where + '\t' + entry.kind + '\t' + entry.match);
if (unobserved.length > shown.length) console.log('... ' + shown.length + ' of ' + unobserved.length + ' unobserved buttons shown; the JSON holds the full list');
for (const entry of ambiguous) console.log('ambiguous\t' + entry.where + '\t' + entry.match + '\t' + entry.ids.join(','));
