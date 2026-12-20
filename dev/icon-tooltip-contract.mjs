// Static icon-control contract: an icon-only button that carries a readable name must
// also expose a hover tooltip, so a pointer user can tell what it does without
// clicking. Reports findings; --strict exits non-zero.
//
// Scope is the controls styled as icon buttons (im-icon, icon-button,
// web-icon-button). Controls that read from their surroundings — avatars, colour
// swatches, row pins, media viewer arrows — keep that contextual affordance and
// are deliberately out of scope. A control that already points at its own
// description element (aria-describedby) shows a tooltip of its own and is
// skipped.
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { parseSync, Visitor } = createRequire(new URL('../apps/personal/package.json', import.meta.url))('vite');
const roots = ['apps/personal/src', 'apps/desktop/src/renderer'].map(path => resolve(path));
const ICON_CLASSES = ['im-icon', 'icon-button', 'web-icon-button'];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.name.endsWith('.tsx')) yield path;
  }
}

// A class may come from a literal or from any branch of an expression.
function classNames(node) {
  if (!node) return [];
  switch (node.type) {
    case 'Literal':
    case 'StringLiteral': return [String(node.value ?? '')];
    case 'JSXExpressionContainer': return classNames(node.expression);
    case 'ConditionalExpression': return [...classNames(node.consequent), ...classNames(node.alternate)];
    case 'LogicalExpression': return [...classNames(node.left), ...classNames(node.right)];
    case 'TemplateLiteral': return node.quasis.map(part => part.value.raw);
    case 'BinaryExpression': return [...classNames(node.left), ...classNames(node.right)];
    default: return [];
  }
}

export async function scanIconTooltips() {
  const findings = [];
  let iconButtons = 0;
  for (const root of roots) {
    for await (const file of walk(root)) {
      const source = await readFile(file, 'utf8');
      const { program, errors } = parseSync(file, source);
      if (errors.length) throw new Error('Could not parse ' + file + ': ' + errors[0].message);
      new Visitor({
        JSXElement(node) {
          const tag = node.openingElement;
          if (tag.name.type !== 'JSXIdentifier' || tag.name.name !== 'button') return;
          const attributes = new Map(tag.attributes.filter(item => item.type === 'JSXAttribute')
            .map(item => [item.name.name, item.value]));
          const classes = classNames(attributes.get('className')).join(' ');
          if (!ICON_CLASSES.some(kind => classes.split(/\s+/).includes(kind))) return;
          iconButtons += 1;
          if (attributes.has('title')) return;
          // A control that already points at its own description element shows a
          // tooltip of its own; a second native one would only duplicate it.
          if (attributes.has('aria-describedby')) return;
          const named = attributes.has('aria-label') || attributes.has('aria-labelledby');
          const where = relative(resolve('.'), file) + ':' + source.slice(0, tag.start).split('\n').length;
          const snippet = source.slice(tag.start, tag.end).replace(/\s+/g, ' ').slice(0, 140);
          findings.push({ kind: named ? 'missing-tooltip' : 'missing-name-and-tooltip', where, snippet });
        },
      }).visit(program);
    }
  }
  return { iconButtons, findings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { iconButtons, findings } = await scanIconTooltips();
  const counts = findings.reduce((sum, finding) => { sum[finding.kind] = (sum[finding.kind] || 0) + 1; return sum; }, {});
  console.log(JSON.stringify({ iconButtons, findings: findings.length, counts }, null, 2));
  for (const finding of findings) console.log(finding.kind + '\t' + finding.where + '\t' + finding.snippet);
  if (process.argv.includes('--strict') && findings.length) process.exit(1);
}
