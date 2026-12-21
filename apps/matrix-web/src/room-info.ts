import type { WorkspaceView } from './workspace.ts';
import { byServer, matchesMember, memberServer, serverLabel, shortAccount, welcomeExamples } from '../../desktop/src/shared/group-directory.ts';

export function monogram(name: string) {
  return Array.from(name.replace(/^@/, '').trim())[0]?.toUpperCase() || '群';
}

function label<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

const tasks = {
  design: '检查深色模式下的文字对比度', film: '从拍摄素材里挑出好镜头', plants: '整理阳台菜园的生长日记',
  walk: '规划周末沿河散步的路线', audio: '给播客访谈标注章节和时间点', books: '串起不同书里写过的批注',
};

export function roomInfo(leave: () => void) {
  const open = document.querySelector<HTMLButtonElement>('#room-people')!;
  const more = document.querySelector<HTMLButtonElement>('#room-more')!;
  const portraits = open.querySelector('span')!;
  const count = open.querySelector('strong')!;
  const panel = document.querySelector<HTMLDialogElement>('#room-info')!;
  const query = panel.querySelector('input')!;
  const results = panel.querySelector<HTMLElement>('.room-results')!;
  const exit = panel.querySelector<HTMLButtonElement>('#leave-welcome')!;
  const identity = panel.querySelector<HTMLElement>('.room-identity')!;
  const intro = panel.querySelector<HTMLElement>('.room-intro')!;
  const notice = panel.querySelector<HTMLElement>('.room-notice')!;
  const joined = panel.querySelector<HTMLButtonElement>('nav button:first-child')!;
  const examples = panel.querySelector<HTMLButtonElement>('nav button:last-child')!;
  let members: NonNullable<WorkspaceView['members']> = [];
  let owner = '';
  let confirming = false;
  let showingExamples = false;

  function render() {
    if (!panel.open) return;
    const rows = document.createDocumentFragment();
    const people = showingExamples ? welcomeExamples.map(person => ({
      ...person, description: tasks[person.task],
    })) : members.map(({ id, name }) => ({ id, name, server: memberServer(id) }));
    const shown = people.filter(person => matchesMember([person.server, serverLabel(person.server), person.name,
      'id' in person ? person.id : person.agent + ' ' + person.description].join(' '), query.value));
    for (const [server, group] of byServer(shown, memberServer(owner))) {
      const heading = label('h4', serverLabel(server) || '未知服务器');
      if (server && serverLabel(server) !== server) heading.title = server;
      heading.dataset.testid = 'group-server-heading';
      heading.append(label('span', String(group.length)));
      rows.append(heading);
      for (const member of group) {
        const person = document.createElement('div');
        const portrait = label('b', monogram(member.name));
        portrait.setAttribute('aria-hidden', 'true');
        person.append(portrait);
        if ('id' in member) {
          person.dataset.testid = 'group-member-row';
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.dataset.testid = 'group-account-toggle';
          const account = shortAccount(member.id);
          const name = member.name === member.id ? account : member.name;
          summary.append(label('bdi', name), member.id === owner ? ' · 我' : '');
          if (name === account) summary.append(' ›');
          else summary.append(label('small', account + ' ›'));
          const address = label('small', member.id);
          address.dir = 'ltr';
          address.dataset.testid = 'group-full-id';
          details.append(summary, address);
          person.append(details);
        } else {
          person.dataset.testid = 'group-example-row';
          const description = label('span', member.name + ' · ' + member.agent);
          description.append(label('small', member.description));
          person.append(description, label('small', '● 离线'));
        }
        rows.append(person);
      }
    }
    if (!shown.length) rows.append('没有找到匹配项');
    results.replaceChildren(rows);
  }

  function select(samples: boolean) {
    showingExamples = samples;
    joined.setAttribute('aria-pressed', String(!samples));
    examples.setAttribute('aria-pressed', String(samples));
    notice.hidden = !samples;
    confirming = false;
    exit.textContent = '退出群聊';
    query.value = '';
    results.scrollTop = 0;
    render();
  }

  function close() {
    panel.close();
    results.replaceChildren();
    select(false);
  }
  more.onclick = open.onclick = () => { panel.showModal(); render(); };
  joined.onclick = () => select(false);
  examples.onclick = () => select(true);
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
      owner = '';
      portraits.replaceChildren();
      identity.querySelector('span')!.replaceChildren();
      identity.querySelector('h3')!.textContent = '';
      identity.querySelector('small')!.textContent = '';
      intro.textContent = '';
      count.textContent = '';
      more.hidden = open.hidden = true;
    },
    update(view: WorkspaceView, own: string, official: boolean) {
      const next = view.members ?? [];
      const changed = next.length !== members.length || next.some(({ id, name }, i) =>
        id !== members[i]?.id || name !== members[i]?.name);
      members = next;
      owner = own;
      more.hidden = open.hidden = false;
      examples.hidden = !official;
      count.textContent = members.length ? members.length + ' 位成员' : '群资料';
      portraits.replaceChildren(...members.slice(0, 4).map(member => label('b', monogram(member.name))));
      identity.querySelector('span')!.replaceChildren(...Array.from(portraits.children, tile => tile.cloneNode(true)));
      identity.querySelector('h3')!.textContent = official ? '来都来了' : view.rooms?.find(room => room.id === view.roomId)?.name ?? '加密会话';
      const servers = new Set(members.map(member => memberServer(member.id)).filter(Boolean));
      identity.querySelector('small')!.textContent = '端到端加密 · ' + count.textContent + ' · ' + servers.size + ' 个服务器';
      intro.textContent = official ? '今天让 Agent 帮你做了什么？晒晒成果，也聊聊它卡在哪一步。' : view.topic ?? '';
      intro.hidden = !intro.textContent;
      if (changed && !showingExamples) render();
    },
  };
}
