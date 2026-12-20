// Static button contract check: every <button> in the client sources must declare its type,
// and a button that provably renders no readable name must carry aria-label, aria-labelledby
// or title. A button whose label comes from a value this check cannot resolve is reported as
// unverified-accessible-name instead, so the blocking finding only ever names a real defect.
// Reports findings; --strict exits non-zero.
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const { parseSync, Visitor } = createRequire(new URL('../apps/personal/package.json', import.meta.url))('vite');
const roots = (process.env.AGENTROOM_BUTTON_CONTRACT_ROOTS || 'apps/personal/src,apps/desktop/src/renderer')
  .split(',').map(path => resolve(path.trim())).filter(Boolean);
const strict = process.argv.includes('--strict');
const KIND_CLASSES = ['im-primary', 'im-secondary', 'im-text-button', 'im-icon', 'im-nav-item', 'im-chat-row', 'im-owner', 'im-tab', 'im-chip', 'im-menu-item'];
const READABLE = /[\p{L}\p{N}]/u;
const NAME_LIKE = /(?:name|title|label|text|summary|status|message)$/i;
// A self-closing component is an icon only when every prop is presentational and at least one
// of them says so. Anything else may render text, so the check stays out of the way.
const ICON_PROPS = new Set(['size', 'strokeWidth', 'stroke', 'color', 'fill', 'className', 'style', 'weight', 'absoluteStrokeWidth', 'rotate', 'width', 'height', 'aria-hidden']);
const ICON_MARKERS = new Set(['size', 'strokeWidth', 'className', 'aria-hidden', 'width', 'height']);

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.name.endsWith('.tsx')) yield path;
  }
}

// 'yes' renders readable text, 'no' renders none, 'unknown' needs browser verification.
// Only JSX children count, never the text of tags, event handlers or comments.
function combine(states) {
  if (states.includes('yes')) return 'yes';
  return states.includes('unknown') ? 'unknown' : 'no';
}

function staticText(node) {
  if (!node) return null;
  if (node.type === 'Literal') return String(node.value ?? '');
  if (node.type === 'JSXExpressionContainer') return staticText(node.expression);
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis.map(part => part.value.raw).join('');
  return null;
}

function elementState(node) {
  const tag = node.openingElement;
  const name = tag.name.type === 'JSXIdentifier' ? tag.name.name : '';
  const attributes = new Map(tag.attributes.filter(item => item.type === 'JSXAttribute')
    .map(item => [item.name.name, item.value]));
  // A hidden subtree contributes nothing to the accessible name.
  if (staticText(attributes.get('aria-hidden')) === 'true') return 'no';
  for (const key of ['alt', 'aria-label']) {
    if (!attributes.has(key)) continue;
    const text = staticText(attributes.get(key));
    if (text === null) return 'unknown';
    if (READABLE.test(text)) return 'yes';
  }
  if (node.children.length) return combine(node.children.map(labelState));
  if (/^[A-Z]/.test(name)) {
    const props = [...attributes.keys()];
    return props.length && props.every(prop => ICON_PROPS.has(prop)) && props.some(prop => ICON_MARKERS.has(prop)) ? 'no' : 'unknown';
  }
  return 'no';
}

function labelState(node) {
  if (!node) return 'no';
  switch (node.type) {
    case 'JSXText':
    case 'Literal': return READABLE.test(String(node.value ?? '')) ? 'yes' : 'no';
    case 'ParenthesizedExpression': return labelState(node.expression);
    case 'JSXFragment': return combine(node.children.map(labelState));
    case 'JSXElement': return elementState(node);
    case 'JSXExpressionContainer': return labelState(node.expression);
    case 'TemplateLiteral':
      if (node.quasis.some(part => READABLE.test(part.value.raw))) return 'yes';
      return combine(node.expressions.map(labelState));
    case 'ConditionalExpression': return combine([labelState(node.consequent), labelState(node.alternate)]);
    case 'LogicalExpression':
      // a && b renders only b; a || b renders either side.
      return node.operator === '&&' ? labelState(node.right) : combine([labelState(node.left), labelState(node.right)]);
    case 'Identifier': return NAME_LIKE.test(node.name) ? 'yes' : 'unknown';
    case 'MemberExpression':
      if (node.computed || node.property.type !== 'Identifier') return 'unknown';
      return NAME_LIKE.test(node.property.name) ? 'yes' : 'unknown';
    case 'CallExpression': return ['t', 'translate'].includes(node.callee.name) ? 'yes' : 'unknown';
    case 'BinaryExpression': return combine([labelState(node.left), labelState(node.right)]);
    default: return 'unknown';
  }
}

const findings = [];
let buttons = 0, unclassified = 0;
for (const root of roots) {
  for await (const file of walk(root)) {
    const source = await readFile(file, 'utf8');
    const { program, errors } = parseSync(file, source);
    if (errors.length) throw new Error('Could not parse ' + file + ': ' + errors[0].message);
    new Visitor({
      JSXElement(node) {
        const tag = node.openingElement;
        if (tag.name.type !== 'JSXIdentifier' || tag.name.name !== 'button') return;
        buttons += 1;
        const attributes = new Map(tag.attributes.filter(item => item.type === 'JSXAttribute')
          .map(item => [item.name.name, item.value]));
        const where = relative(resolve('.'), file) + ':' + source.slice(0, tag.start).split('\n').length;
        const snippet = source.slice(tag.start, tag.end).replace(/\s+/g, ' ').slice(0, 120);
        const flag = kind => findings.push({ kind, where, snippet });
        if (!attributes.has('type')) flag('missing-type');
        const named = ['aria-label', 'aria-labelledby', 'title'].some(name => attributes.has(name));
        if (!named) {
          const states = node.children.map(labelState);
          if (!states.includes('yes')) flag(states.every(state => state === 'no') ? 'check-accessible-name' : 'unverified-accessible-name');
        }
        if (attributes.has('style')) flag('inline-style');
        const className = attributes.get('className')?.value;
        if (typeof className === 'string' && className && !KIND_CLASSES.some(kind => className.includes(kind))) unclassified += 1;
      },
    }).visit(program);
  }
}

const counts = findings.reduce((sum, finding) => { sum[finding.kind] = (sum[finding.kind] || 0) + 1; return sum; }, {});
const report = { buttons, unclassified, findings: findings.length, counts, items: findings };
const output = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output');
await mkdir(output, { recursive: true });
await writeFile(join(output, 'button-contract.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ buttons, unclassified, findings: findings.length, counts }, null, 2));
for (const finding of findings.slice(0, 60)) console.log(finding.kind + '\t' + finding.where + '\t' + finding.snippet);
if (strict && findings.length) process.exit(1);
