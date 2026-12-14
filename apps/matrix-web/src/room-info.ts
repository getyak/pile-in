import type { WorkspaceView } from './workspace.ts';

export function monogram(name: string) {
  return Array.from(name.replace(/^@/, '').trim())[0]?.toUpperCase() || '群';
}

export function roomInfo(leave: () => void) {
  const open = document.querySelector<HTMLButtonElement>('#room-people')!;
  const portraits = open.querySelector('span')!;
  const count = open.querySelector('strong')!;
  const panel = document.querySelector<HTMLDialogElement>('#room-info')!;
  const query = panel.querySelector('input')!;
  const results = panel.querySelector<HTMLElement>('.room-results')!;
  const exit = panel.querySelector<HTMLButtonElement>('#leave-welcome')!;
  let members: NonNullable<WorkspaceView['members']> = [];
  let confirming = false;

  function render() {
    if (!panel.open) return;
    const term = query.value.trim().toLowerCase();
    const rows = document.createDocumentFragment();
    for (const { id, name } of members) {
      if (!name.toLowerCase().includes(term) && !id.toLowerCase().includes(term)) continue;
      const person = document.createElement('div');
      person.dataset.testid = 'group-member-row';
      person.dir = 'auto';
      const address = document.createElement('small');
      address.dir = 'ltr';
      address.textContent = id;
      person.append(name, address);
      rows.append(person);
    }
    if (!rows.childElementCount) rows.append('没有找到群成员');
    results.replaceChildren(rows);
  }

  function close() {
    panel.close();
    results.replaceChildren();
    query.value = '';
    confirming = false;
    exit.textContent = '退出群聊';
  }
  open.onclick = () => { panel.showModal(); query.focus(); render(); };
  panel.querySelector<HTMLButtonElement>('.room-close')!.onclick = close;
  panel.oncancel = close;
  query.oninput = render;
  exit.onclick = () => {
    if (confirming) { close(); leave(); return; }
    confirming = true;
    exit.textContent = '确认退出群聊';
  };
  return {
    clear() {
      close();
      members = [];
      portraits.replaceChildren();
      count.textContent = '';
      open.hidden = true;
    },
    update(people: WorkspaceView['members']) {
      members = people ?? [];
      open.hidden = false;
      count.textContent = members.length ? members.length + ' 位成员' : '群资料';
      portraits.replaceChildren(...members.slice(0, 4).map(member => {
        const tile = document.createElement('b');
        tile.textContent = monogram(member.name);
        return tile;
      }));
      render();
    },
  };
}
