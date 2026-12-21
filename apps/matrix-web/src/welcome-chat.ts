import { insertComposerEmoji } from '../../personal/src/composer-emoji.ts';
import type { MessageRow } from './rooms.ts';

// Keep the original articles in timeline order so pagination, search and live
// updates can still use event IDs. Only adjacent membership events fold.
export function foldJoins(rows: MessageRow[], items: Map<string, { node: HTMLElement }>, anchor?: Element) {
  for (let i = 0; i < rows.length;) {
    const start = i++;
    if (!rows[start]?.welcomeContact) continue;
    while (rows[i]?.welcomeContact) i++;
    const nodes = rows.slice(start, i).map(row => items.get(row.id)!.node);
    const first = nodes[0]!;
    // A previous page can extend this run and move the disclosure to a new
    // first event. Keep the reader's expansion and visible scroll anchor.
    const expandedBefore = nodes.some(node => node.querySelector('.join-toggle[aria-expanded="true"]') ||
      node.contains(document.activeElement) && node !== first);
    for (const node of nodes) {
      if (node !== first || nodes.length === 1) node.querySelector('.join-toggle')?.remove();
    }
    first.hidden = false;
    if (nodes.length === 1) {
      first.classList.remove('folded');
      continue;
    }
    let toggle = first.querySelector<HTMLButtonElement>('.join-toggle');
    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'join-toggle';
      toggle.dataset.testid = 'matrix-web-joins';
      first.prepend(toggle);
    }
    const update = (expanded: boolean) => {
      first.classList.toggle('folded', !expanded);
      for (const node of nodes.slice(1)) node.hidden = !expanded;
      toggle.setAttribute('aria-expanded', String(expanded));
      const label = expanded ? '收起入群通知' : nodes.length + ' 条入群通知';
      if (toggle.textContent !== label) toggle.textContent = label;
    };
    toggle.onclick = () => update(toggle.getAttribute('aria-expanded') !== 'true');
    update(expandedBefore);
    if (!expandedBefore && anchor && nodes.some(node => node === anchor)) anchor = first;
  }
  return anchor;
}

export function bindWelcomeComposer(field: HTMLTextAreaElement, send: HTMLButtonElement) {
  field.rows = 1;
  if (!CSS.supports('field-sizing', 'content')) {
    const resize = () => {
      field.rows = 1;
      field.rows = Math.min(6, Math.max(1, Math.ceil((field.scrollHeight - 22) / 22)));
    };
    field.addEventListener('input', resize);
    field.form?.addEventListener('submit', () => queueMicrotask(resize));
  }
  field.placeholder = '发消息到「来都来了」';
  const touch = matchMedia('(pointer: coarse)');
  const shortcuts = () => {
    send.setAttribute('aria-keyshortcuts', touch.matches ? 'Control+Enter Meta+Enter' : 'Enter Control+Enter Meta+Enter');
    send.title = touch.matches ? '发送（Ctrl 或 ⌘ + Enter）' : '发送（Enter），换行（Shift + Enter）';
  };
  shortcuts();
  touch.addEventListener('change', shortcuts);
  const trigger = document.getElementById('emoji-toggle')!;
  const picker = document.getElementById('emoji-picker')!;
  const notice = picker.querySelector('small')!;
  const close = () => {
    picker.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    notice.hidden = true;
  };
  trigger.hidden = false;
  trigger.onclick = () => {
    if (!picker.hidden) return close();
    picker.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    picker.querySelector('button')?.focus();
  };
  for (const glyph of ['😊', '😂', '❤️', '🎉', '👍', '👍🏽', '🤔', '👀', '✅', '✨', '🇨🇳', '👨‍👩‍👧‍👦']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.testid = 'im-composer-emoji-' + glyph;
    button.textContent = glyph;
    button.onclick = () => {
      const next = insertComposerEmoji(field.value, field.selectionStart, field.selectionEnd, glyph, field.maxLength);
      if (!next) { notice.hidden = false; return; }
      field.value = next.value;
      field.setSelectionRange(next.caret, next.caret);
      close();
      field.focus();
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    picker.insertBefore(button, notice);
  }
  picker.onkeydown = event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    close();
    trigger.focus();
  };
  const outside = (event: Event) => {
    if (!picker.hidden && !event.composedPath().includes(trigger) && !event.composedPath().includes(picker)) close();
  };
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
  window.addEventListener('blur', close);
  return { close, enterSends: () => !touch.matches };
}
