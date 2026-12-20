// Static button contract check: every <button> in the client sources must declare its type,
// and an icon-only button must carry a readable name. Reports findings; --strict exits non-zero.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const roots = ['apps/personal/src', 'apps/desktop/src/renderer'].map(path => resolve(path));
const strict = process.argv.includes('--strict');
const KIND_CLASSES = ['im-primary', 'im-secondary', 'im-text-button', 'im-icon', 'im-nav-item', 'im-chat-row', 'im-owner', 'im-tab', 'im-chip', 'im-menu-item'];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.name.endsWith('.tsx')) yield path;
  }
}

function openTagEnd(source, start) {
  let quote = '', braces = 0;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (quote) { if (character === quote && source[index - 1] !== '\\') quote = ''; continue; }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (character === '{') braces += 1;
    else if (character === '}') braces -= 1;
    else if (character === '>' && braces === 0) return index;
  }
  return -1;
}

const findings = [];
let buttons = 0, unclassified = 0;
for (const root of roots) {
  for await (const file of walk(root)) {
    const source = await readFile(file, 'utf8');
    const pattern = /<button\b/g;
    let match;
    while ((match = pattern.exec(source))) {
      buttons += 1;
      const end = openTagEnd(source, match.index + 7);
      if (end < 0) continue;
      const tag = source.slice(match.index, end + 1);
      const line = source.slice(0, match.index).split('\n').length;
      const where = relative(resolve('.'), file) + ':' + line;
      const inner = source.slice(end + 1, source.indexOf('</button>', end) < 0 ? end + 1 : source.indexOf('</button>', end));
      if (!/\stype\s*=/.test(tag)) findings.push({ kind: 'missing-type', where, snippet: tag.replace(/\s+/g, ' ').slice(0, 120) });
      const withoutTags = inner.replace(/<[^>]*>/g, '');
      const expressions = [...withoutTags.matchAll(/\{[^{}]*\}/g)].map(item => item[0]);
      const literals = withoutTags.replace(/\{[^{}]*\}/g, '');
      const hasText = /[\p{L}\p{N}]/u.test(literals) || expressions.some(expression => /\b(t|translate)\s*\(/.test(expression) || /["'`]/.test(expression) || /\.(name|title|label|text|summary|status|message)\b/.test(expression));
      const named = /aria-label=|aria-labelledby=|title=/.test(tag);
      if (!hasText && !named) findings.push({ kind: 'icon-only-without-name', where, snippet: tag.replace(/\s+/g, ' ').slice(0, 120) });
      if (/style=\{\{/.test(tag)) findings.push({ kind: 'inline-style', where, snippet: tag.replace(/\s+/g, ' ').slice(0, 120) });
      const className = /className=(?:"([^"]*)"|\{[^}]*\})/.exec(tag)?.[1] || '';
      if (className && !KIND_CLASSES.some(kind => className.includes(kind)) && !/\$\{/.test(className)) unclassified += 1;
    }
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
