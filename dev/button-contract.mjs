// Static button contract check: every <button> in the client sources must declare its type,
// and an icon-only button must carry a readable name. Reports findings; --strict exits non-zero.
// --fail-on=<kind[,kind]> exits non-zero only when a finding of one of those kinds exists, so a
// single rule can be enforced in CI while the other kinds stay advisory.
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const { parseSync, Visitor } = createRequire(new URL('../apps/personal/package.json', import.meta.url))('vite');
const roots = ['apps/personal/src', 'apps/desktop/src/renderer'].map(path => resolve(path));
const KINDS = ['missing-type', 'check-accessible-name', 'inline-style'];
const strict = process.argv.includes('--strict');
// A gate that quietly stops gating is worse than no gate, so a misspelt kind, an empty
// value or the space-separated form is an error instead of a silent pass.
const failOnArgs = process.argv.filter(argument => argument === '--fail-on' || argument.startsWith('--fail-on='));
const failOn = [...new Set(failOnArgs.flatMap(argument => argument.slice('--fail-on='.length).split(','))
  .map(kind => kind.trim()).filter(Boolean))];
if (failOnArgs.length) {
  const unknown = failOn.filter(kind => !KINDS.includes(kind));
  if (!failOn.length || unknown.length) {
    console.error('--fail-on=<kind[,kind]> needs ' + KINDS.join(', ') + '; received ' + JSON.stringify(failOnArgs));
    process.exit(2);
  }
}
const KIND_CLASSES = ['im-primary', 'im-secondary', 'im-text-button', 'im-icon', 'im-nav-item', 'im-chat-row', 'im-owner', 'im-tab', 'im-chip', 'im-menu-item'];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.name.endsWith('.tsx')) yield path;
  }
}

// Only inspect JSX children, never the text of tags, event handlers or comments.
// A value supplied by a component or expression may need browser verification.
function hasLabel(node) {
  if (!node) return false;
  switch (node.type) {
    case 'JSXText':
    case 'Literal': return /[\p{L}\p{N}]/u.test(String(node.value ?? ''));
    case 'JSXFragment':
    case 'JSXElement': return node.children.some(hasLabel);
    case 'JSXExpressionContainer': return hasLabel(node.expression);
    case 'TemplateLiteral': return node.quasis.some(part => part.value.raw.trim()) || node.expressions.some(hasLabel);
    case 'ConditionalExpression': return hasLabel(node.consequent) || hasLabel(node.alternate);
    case 'LogicalExpression': return hasLabel(node.right) || (node.operator !== '&&' && hasLabel(node.left));
    case 'Identifier': return /(?:name|title|label|text|summary|status|message)$/i.test(node.name);
    case 'MemberExpression': return hasLabel(node.property);
    case 'CallExpression': return ['t', 'translate'].includes(node.callee.name);
    default: return false;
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
        if (!named && !node.children.some(hasLabel)) flag('check-accessible-name');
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
