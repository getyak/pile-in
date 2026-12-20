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
  .split(',').map(path => path.trim()).filter(Boolean).map(path => resolve(path));
if (!roots.length) throw new Error('Expected at least one button contract root');
const KINDS = ['unverified-accessible-name', 'missing-type', 'check-accessible-name', 'inline-style'];
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const selectors = args.filter(argument => argument !== '--strict');
// Preserve empty entries so a second valid selector cannot mask a typo.
const failOn = [...new Set(selectors.flatMap(arg => arg.slice('--fail-on='.length).split(','))
  .map(kind => kind.trim()))];
if (selectors.some(arg => !arg.startsWith('--fail-on=')) || failOn.some(kind => !KINDS.includes(kind))) {
  console.error('Use --strict or --fail-on=<kind[,kind]> with: ' + KINDS.join(', '));
  process.exit(2);
}
const KIND_CLASSES = ['im-primary', 'im-secondary', 'im-text-button', 'im-icon', 'im-nav-item', 'im-chat-row', 'im-owner', 'im-tab', 'im-chip', 'im-menu-item'];
// A name is empty or it is not: punctuation such as "×" still names the control.
const READABLE = /\S/u;
const NAME_LIKE = /(?:name|title|label|text|summary|status|message)$/i;
const COMPARISONS = new Set(['==', '===', '!=', '!==', '>', '>=', '<', '<=', 'in', 'instanceof']);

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

function classifyLabels(program) {
  const icons = new Set();
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== 'lucide-react') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ImportSpecifier') icons.add(specifier.local.name);
    }
  }

  function elementState(node) {
    const tag = node.openingElement;
    const name = tag.name.type === 'JSXIdentifier' ? tag.name.name : '';
    const attributes = new Map(tag.attributes.filter(item => item.type === 'JSXAttribute')
      .map(item => [item.name.name, item.value]));
    if (tag.attributes.some(prop => prop.type === 'JSXSpreadAttribute')) return 'unknown';
    // A hidden subtree contributes nothing to the accessible name; a hidden state this check
    // cannot resolve may hide the text, so it stays unverified.
    if (attributes.has('aria-hidden')) {
      const hidden = attributes.get('aria-hidden');
      const value = staticText(hidden);
      if (hidden === null || value === 'true') return 'no';
      if (value !== 'false') return 'unknown';
    }
    // A name attribute only adds to the element; it never hides readable children.
    let attribute = 'no';
    for (const key of ['alt', 'aria-label', 'title']) {
      if (!attributes.has(key)) continue;
      const text = staticText(attributes.get(key));
      if (text === null) attribute = 'unknown';
      else if (text.trim()) return 'yes';
    }
    let content;
    // Presentation props alone tell us nothing about a local component's output.
    if (!name || /^[A-Z]/.test(name)) content = icons.has(name) && !node.children.length ? 'no' : 'unknown';
    else if (attributes.has('children')) content = 'unknown';
    else content = combine(node.children.map(labelState));
    return combine([attribute, content]);
  }

  function labelState(node) {
    if (!node) return 'no';
    switch (node.type) {
      case 'JSXEmptyExpression': return 'no';
      case 'JSXText': return READABLE.test(node.value) ? 'yes' : 'no';
      case 'Literal':
        if (typeof node.value === 'boolean' || node.value === null) return 'no';
        return READABLE.test(String(node.value)) ? 'yes' : 'no';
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
      case 'UnaryExpression': return ['!', 'void'].includes(node.operator) ? 'no' : 'unknown';
      case 'BinaryExpression':
        if (COMPARISONS.has(node.operator)) return 'no';
        return node.operator === '+' ? combine([labelState(node.left), labelState(node.right)]) : 'unknown';
      default: return 'unknown';
    }
  }

  return labelState;
}

// Labels may follow their controls, and JSX alone cannot prove which branches
// mount together. Defer possible associations to the browser's element.labels.
function possibleLabels(program) {
  const targets = new Set();
  const wrappers = [];
  new Visitor({
    JSXElement(node) {
      const tag = node.openingElement;
      if (tag.name.type !== 'JSXIdentifier' || tag.name.name !== 'label') return;
      const binding = tag.attributes.find(prop => prop.type === 'JSXAttribute' && prop.name.name === 'htmlFor');
      if (!binding) wrappers.push(node);
      else targets.add(staticText(binding.value));
    },
  }).visit(program);
  return (tag, attributes) => {
    if (wrappers.some(node => node.start < tag.start && tag.end < node.end)) return true;
    if (!targets.size || !attributes.has('id')) return false;
    const id = staticText(attributes.get('id'));
    return id === null || targets.has(null) || targets.has(id);
  };
}

const findings = [];
let buttons = 0, unclassified = 0;
for (const root of roots) {
  for await (const file of walk(root)) {
    const source = await readFile(file, 'utf8');
    const { program, errors } = parseSync(file, source);
    if (errors.length) throw new Error('Could not parse ' + file + ': ' + errors[0].message);
    const labelState = classifyLabels(program);
    const mayHaveLabel = possibleLabels(program);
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
        const named = ['aria-label', 'aria-labelledby', 'title'].some(name => {
          if (!attributes.has(name)) return false;
          const text = staticText(attributes.get(name));
          return text === null || Boolean(text.trim());
        });
        if (!named) {
          const states = node.children.map(labelState);
          if (attributes.has('children') || mayHaveLabel(tag, attributes) ||
              tag.attributes.some(prop => prop.type === 'JSXSpreadAttribute')) states.push('unknown');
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
const blocking = findings.filter(finding => failOn.includes(finding.kind));
if (failOn.length) {
  console.log('fail-on ' + failOn.join(',') + ': ' + blocking.length + ' blocking finding(s)');
  // Name what blocks the gate; a count alone does not say which file to fix.
  for (const finding of blocking.slice(0, 60)) console.log(finding.kind + '\t' + finding.where + '\t' + finding.snippet);
}
if (strict && findings.length) process.exit(1);
if (blocking.length) process.exit(1);
