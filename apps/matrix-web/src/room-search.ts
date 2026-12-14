import type { MessageRow } from './rooms.ts';
import type { WorkspaceView } from './workspace.ts';

export function roomSearch(jump: (id: string) => void, loadOlder: () => void) {
  const open = document.querySelector<HTMLButtonElement>('#room-find')!;
  const panel = document.querySelector<HTMLDialogElement>('#room-search')!;
  const query = panel.querySelector<HTMLInputElement>('input[type=search]')!;
  const day = panel.querySelector<HTMLInputElement>('input[type=date]')!;
  const kind = panel.querySelector('select')!;
  const results = panel.querySelector<HTMLElement>('.room-results')!;
  const earlier = panel.querySelector<HTMLButtonElement>('.room-earlier')!;
  const stamp = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
  let rows: MessageRow[] = [];
  let history: WorkspaceView['history'];
  let author: (row: MessageRow) => string = () => '';

  function render() {
    if (!panel.open) return;
    const term = query.value.trim().toLowerCase();
    const focused = document.activeElement;
    const selectedId = focused instanceof HTMLButtonElement && results.contains(focused) ? focused.dataset.messageId : undefined;
    let restore: HTMLButtonElement | undefined;
    const items = document.createDocumentFragment();
    for (const row of [...rows].reverse()) {
      if (row.welcomeContact) continue;
      const body = row.fileName ?? (row.image ? '图片' : row.audio ? '音频' : row.unsupportedAttachment ? '加密附件' : row.text);
      if (!body || (kind.value === 'files' && !row.fileName) || (kind.value === 'media' && !row.image) ||
          (kind.value === 'audio' && !row.audio) || (kind.value === 'links' && !/(?:https?:\/\/|www\.)\S+/i.test(body))) continue;
      const date = row.time === undefined ? undefined : new Date(row.time);
      if (day.value && (!date || date.toDateString() !== new Date(day.value + 'T00:00').toDateString())) continue;
      const name = author(row);
      const hit = body.toLowerCase().indexOf(term);
      if (hit < 0 && !name.toLowerCase().includes(term)) continue;
      const button = document.createElement('button');
      button.dataset.testid = 'chat-history-result';
      button.dataset.messageId = row.id;
      if (row.id === selectedId) restore = button;
      const byline = document.createElement('small');
      byline.textContent = name + (date ? ' · ' + stamp.format(date) : '');
      button.append(byline);
      if (hit >= 0 && term) {
        const mark = document.createElement('mark');
        mark.textContent = body.slice(hit, hit + term.length);
        button.append(hit > 30 ? '…' : '', body.slice(Math.max(0, hit - 30), hit), mark, body.slice(hit + term.length, hit + term.length + 140));
      } else button.append(body.slice(0, 175));
      button.onclick = () => { close(); jump(row.id); };
      items.append(button);
    }
    if (!items.childElementCount) items.append('已加载的消息中没有匹配结果');
    results.replaceChildren(items);
    if (selectedId) (restore ?? query).focus({ preventScroll: true });
    earlier.hidden = !history || history.state === 'start' || history.state === 'limit';
    earlier.disabled = history?.state === 'loading';
    earlier.textContent = earlier.disabled ? '加载中…' : history?.state === 'retry' ? '重试加载更早消息' : '加载更早消息';
  }

  function close() {
    if (panel.open) panel.close();
    query.value = day.value = kind.value = '';
    results.replaceChildren();
  }
  open.onclick = () => { panel.showModal(); query.focus(); render(); };
  earlier.onclick = loadOlder;
  panel.querySelector<HTMLButtonElement>('.room-close')!.onclick = close;
  panel.oncancel = close;
  panel.oninput = () => { render(); results.scrollTop = 0; };
  query.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') results.querySelector('button')?.click();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey || !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== 'f' || open.hidden || document.querySelector('dialog[open]:not(#room-search)')) return;
    e.preventDefault();
    if (panel.open) query.select();
    else open.click();
  });
  return {
    clear() {
      close();
      open.hidden = true;
      rows = [];
      author = () => '';
      history = undefined;
    },
    update(messages: MessageRow[], label: typeof author, page: typeof history) {
      open.hidden = false;
      rows = messages;
      author = label;
      history = page;
      render();
    },
  };
}
