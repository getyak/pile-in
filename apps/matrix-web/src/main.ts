import '../../personal/src/pile-in-theme.css';
import './style.css';
import { messageSource } from '../../personal/src/chat-web-link.ts';
import { bindWelcomeComposer, foldJoins } from './welcome-chat.ts';
import { memberServer, serverLabel } from '../../desktop/src/shared/group-directory.ts';
import { roomInfo, monogram } from './room-info.ts';
import { roomSearch } from './room-search.ts';
import { bindAttachmentComposer } from './attachment-composer.ts';
import { composerShortcut } from './composer-keyboard.ts';
import { prepareMatrixImage } from './image-send.ts';
import { prepareMatrixTextFile } from './text-file-send.ts';
import type { MatrixMediaUpload } from './media-send.ts';
import { matrixSendTransaction, RoomSendFailure, RoomSendUnconfirmed } from './outbound.ts';
import { readPendingSends, writePendingSends, type PendingScope } from './pending-sends.ts';
import { replyExcerpt } from './replies.ts';
import { MatrixWorkspace, type AttachmentKind, type MatrixAttachmentContent, type WorkspaceView } from './workspace.ts';
import type { MessageRow, RoomRow } from './rooms.ts';
import type { Policy } from './transport.ts';

declare const __MATRIX_WEB_POLICY__: Policy;
declare const __MATRIX_WEB_IMAGE_SEND__: boolean;
declare const __MATRIX_WEB_TEXT_FILE_SEND__: boolean;
const policy = __MATRIX_WEB_POLICY__;
const welcomeEmbed = policy.welcomeFrame === true && window.top !== window.self &&
  new URLSearchParams(location.search).get('welcome') === '1';
if (welcomeEmbed) {
  document.documentElement.classList.add('web-workspace-page');
  document.querySelector('.conversation .panel-heading')!.append(document.getElementById('history')!);
  document.documentElement.dataset.welcomeEmbed = 'true';
  document.getElementById('room-heading')?.classList.add('sr-only');
}
let welcomeParentConfirmed = false;
const attachmentSending = { image: __MATRIX_WEB_IMAGE_SEND__, 'text-file': __MATRIX_WEB_TEXT_FILE_SEND__ };
function element<T extends HTMLElement>(id: string) { return document.getElementById(id) as T; }
function setText(node: HTMLElement, value: string) { if (node.textContent !== value) node.textContent = value; }

function setBody(node: HTMLElement, value: string) {
  if (node.textContent === value) return;
  const source = welcomeEmbed && messageSource(value);
  if (!source) return setText(node, value);
  const link = document.createElement('a');
  link.dataset.testid = 'matrix-message-source';
  link.dir = 'ltr';
  link.href = source.href;
  link.textContent = source.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  node.replaceChildren(source.prefix, link);
}

const access = element('access'), workspace = element('workspace'), accessStatus = element('access-status');
const login = element<HTMLFormElement>('login'), home = element<HTMLSelectElement>('home');
const mxid = element<HTMLInputElement>('mxid'), password = element<HTMLInputElement>('password');
const retry = element<HTMLButtonElement>('retry'), disconnect = element<HTMLButtonElement>('disconnect');
const pinsDisclosure = element<HTMLDetailsElement>('pins'), pinsList = element('pins-list'), pinPreview = element('pin-preview');
const pinItems = new Map<string, { item: HTMLLIElement; open: HTMLButtonElement; remove: HTMLButtonElement }>();
const timeline = element('timeline'), list = element('rooms'), heading = element('room-heading');
const trust = element('trust'), friends = element<HTMLAnchorElement>('friends-link');
const composer = element<HTMLFormElement>('composer'), message = element<HTMLTextAreaElement>('message');
const send = element<HTMLButtonElement>('send'), note = element('chat-note');
const welcomeComposer = welcomeEmbed ? bindWelcomeComposer(message, send) : undefined;
const replyDraft = element('reply-draft'), replyLabel = element('reply-draft-label'), removeReply = element<HTMLButtonElement>('remove-reply');
const verification = element('verification');
const imageDialog = element<HTMLDialogElement>('image-preview'), imageStatus = element('image-status');
const imageContent = element<HTMLImageElement>('image-content'), imageClose = element<HTMLButtonElement>('image-close');
const textFileDialog = element<HTMLDialogElement>('text-file-preview'), textFileStatus = element('text-file-status');
const textFileTitle = element('text-file-title'), textFileContent = element('text-file-content');
const textFileClose = element<HTMLButtonElement>('text-file-close');
const audioDialog = element<HTMLDialogElement>('audio-preview'), audioStatus = element('audio-status');
const audioContent = element<HTMLAudioElement>('audio-content'), audioClose = element<HTMLButtonElement>('audio-close');
const supportsWaveAudio = Boolean(audioContent.canPlayType('audio/wav'));
const roomItems = new Map<string, { node: HTMLLIElement; button: HTMLButtonElement }>();
const messageItems = new Map<string, { node: HTMLElement; author: HTMLElement; body: HTMLElement; time: HTMLTimeElement;
  image: HTMLButtonElement; file: HTMLButtonElement; audio: HTMLButtonElement; contact: HTMLDetailsElement; contactAddress: HTMLElement;
  quote: HTMLElement; quoteJump: HTMLButtonElement; quoteMissing: HTMLElement; reply: HTMLButtonElement; pin: HTMLButtonElement; replyText?: string; target?: string }>();
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const shortTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const accessText: Record<WorkspaceView['state'], string> = {
  checking: '', login: '用 Matrix 账号登录。这个浏览器会登记为单独的设备。',
  connecting: '', live: '', paused: '正在等待重新连接。', locked: '', ended: '',
};
const trustText = { unknown: '尚未核对', unverified: '设备未核验', verified: '设备已交叉签名核验' };
let controller: MatrixWorkspace | undefined;
let running: Promise<void> | undefined;
let accessState: WorkspaceView['state'] = 'checking';
let activeRoom: string | undefined;
let historyRevision = 0;
type PendingSend = {
  room: string; draftId: string; text: string; replyTo?: string;
  sending: boolean; retryable: boolean; seenInTimeline?: true; restored?: true;
  error?: string; errorKind?: string;
};
const pendingByRoom = new Map<string, PendingSend>();
let deviceScope: string | undefined;
let pendingScope: PendingScope | undefined;
let pendingScopeKey: string | undefined;
const activeSend = () => activeRoom ? pendingByRoom.get(activeRoom) : undefined;
const pendingRow = document.createElement('article');
pendingRow.className = 'message mine';
pendingRow.dataset.testid = 'matrix-web-pending-message';
const pendingBody = document.createElement('p');
const pendingStatus = document.createElement('small');
pendingStatus.setAttribute('role', 'status');
pendingStatus.dataset.testid = 'matrix-web-pending-status';
const retryPending = document.createElement('button');
retryPending.type = 'button';
retryPending.dataset.testid = 'matrix-web-pending-retry';
retryPending.textContent = '重试发送';
const discardPending = document.createElement('button');
discardPending.type = 'button';
discardPending.dataset.testid = 'matrix-web-pending-remove';
discardPending.textContent = '移除待发送消息';
pendingRow.append(pendingBody, pendingStatus, retryPending, discardPending);
let replyTarget: string | undefined;
let verificationSignature = '';
let hadPrivateView = false;
let imageOpener: HTMLButtonElement | undefined;
let fileOpener: HTMLButtonElement | undefined;
let audioOpener: HTMLButtonElement | undefined;

function attachmentTarget(kind: AttachmentKind) {
  const client = controller, room = activeRoom;
  if (!client || !room) return;
  const selected = client.attachmentSelectionScope(room, kind);
  if (!selected) return;
  const current = () => controller === client && activeRoom === room && selected();
  return { name: heading.textContent || '当前会话', current,
    send: (upload: MatrixMediaUpload<MatrixAttachmentContent>, draftId: string, draftCurrent: () => boolean) =>
      client.sendAttachment(room, kind, upload, draftId, () => current() && draftCurrent()),
    discard: (draftId: string) => client.discardSendDraft(draftId) };
}
const announceAttachment = (status: string) => setText(note, status);
const attachmentComposers = [
  __MATRIX_WEB_IMAGE_SEND__ && bindAttachmentComposer('image', prepareMatrixImage, () => attachmentTarget('image'), announceAttachment),
  __MATRIX_WEB_TEXT_FILE_SEND__ && bindAttachmentComposer('text-file', prepareMatrixTextFile, () => attachmentTarget('text-file'), announceAttachment),
];

for (const origin of policy.homes) home.add(new Option(new URL(origin).host, origin));
friends.href = `${policy.friendsOrigin}/app`;

function persistPendingSends() {
  if (!pendingScope) return;
  writePendingSends(localStorage, pendingScope, [...pendingByRoom.values()].map(attempt => ({
    room: attempt.room, draftId: attempt.draftId, text: attempt.text, retryable: attempt.retryable,
    ...(attempt.replyTo !== undefined && { replyTo: attempt.replyTo }),
    ...(attempt.error !== undefined && { error: attempt.error }),
    ...(attempt.errorKind !== undefined && { errorKind: attempt.errorKind }),
  })));
}

function loadPendingSends(scope: PendingScope) {
  pendingByRoom.clear();
  for (const stored of readPendingSends(localStorage, scope)) pendingByRoom.set(stored.room, { ...stored, sending: false, restored: true });
  pendingScope = scope;
  pendingScopeKey = JSON.stringify([scope.friendsOrigin, scope.home, scope.mxid, scope.device]);
}

function forgetPendingSends() {
  if (pendingScope) writePendingSends(localStorage, pendingScope, []);
  pendingByRoom.clear();
  pendingScope = undefined;
  pendingScopeKey = undefined;
}

function reconcileRestoredPending() {
  const attempt = activeSend();
  if (!attempt?.restored) return;
  attempt.restored = undefined;
  if (!attempt.replyTo) return;
  const original = messageItems.get(attempt.replyTo);
  if (original?.replyText) return;
  attempt.replyTo = undefined;
  const notice = '原消息不在当前已加载的记录里，已保留原文并移除引用；重试会作为普通消息发送。';
  attempt.error = attempt.error ? attempt.error + ' ' + notice : notice;
  attempt.errorKind = 'unknown';
  persistPendingSends();
}

function clearPendingSend(attempt: PendingSend) {
  if (pendingByRoom.get(attempt.room) !== attempt) return;
  controller?.discardSendDraft(attempt.draftId);
  pendingByRoom.delete(attempt.room);
  persistPendingSends();
  if (activeRoom === attempt.room) {
    pendingRow.remove();
    refreshComposer();
  }
}

function clearDraft() {
  welcomeComposer?.close();
  if (welcomeEmbed) message.rows = 1;
  pendingRow.remove();
  message.value = '';
  replyTarget = undefined;
  refreshComposer();
}

function showPendingSend() {
  const attempt = activeSend();
  if (!attempt || attempt.seenInTimeline) { pendingRow.remove(); return; }
  setText(pendingBody, attempt.text);
  setText(pendingStatus, attempt.sending ? '正在加密发送…' : attempt.error ?? '发送尚未确认');
  pendingStatus.dataset.kind = attempt.sending ? 'sending' : attempt.errorKind ?? 'unconfirmed';
  pendingStatus.dataset.state = attempt.sending ? 'sending' : attempt.retryable ? 'failed' : 'uncertain';
  retryPending.hidden = attempt.sending || !attempt.retryable;
  pendingRow.setAttribute('aria-busy', String(attempt.sending));
  if (!pendingRow.isConnected) timeline.append(pendingRow);
}

function selectedReplyText() {
  const item = replyTarget && messageItems.get(replyTarget);
  return item && item.replyText ? item.author.textContent + ' · ' + item.replyText : '';
}

function nearLatestMessage() {
  return timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 56;
}

// Keep the last message visible as the keyboard, split view or reply bar changes height.
let followLatest = true;
timeline.addEventListener('scroll', () => { followLatest = nearLatestMessage(); });
new ResizeObserver(() => {
  if (activeRoom && followLatest) timeline.scrollTop = timeline.scrollHeight;
}).observe(timeline);

function refreshComposer() {
  const text = selectedReplyText();
  replyDraft.hidden = replyTarget === undefined;
  removeReply.disabled = false;
  setText(replyLabel, replyTarget === undefined ? '' : text ? '回复 ' + text : '原消息已不可查看。可移除引用并保留草稿。');
  send.disabled = Boolean(activeSend()) || !message.value.trim() || Boolean(replyTarget && !text);
}

function roomList(rooms: RoomRow[], selected?: string) {
  const ids = new Set(rooms.map(room => room.id));
  for (const [id, item] of roomItems) if (!ids.has(id)) { item.node.remove(); roomItems.delete(id); }
  let position: Element | null = list.firstElementChild;
  for (const room of rooms) {
    let item = roomItems.get(room.id);
    if (!item) {
      const node = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.testid = 'matrix-web-room';
      button.addEventListener('click', () => {
        controller?.select(room.id);
        if (window.matchMedia('(max-width: 680px)').matches) heading.focus();
      });
      node.append(button);
      item = { node, button };
      roomItems.set(room.id, item);
    }
    setText(item.button, room.name);
    if (room.id === selected) item.button.setAttribute('aria-current', 'true');
    else item.button.removeAttribute('aria-current');
    if (item.node !== position) list.insertBefore(item.node, position);
    position = item.node.nextElementSibling;
  }
  element('rooms-empty').hidden = rooms.length > 0;
}

const info = roomInfo(() => { void controller?.leaveWelcome(); });
const search = roomSearch(id => {
  const target = messageItems.get(id)?.node;
  if (!target?.isConnected) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center' });
}, () => { if (activeRoom) void controller?.loadOlder(activeRoom); });

function authorName(row: MessageRow, owner: string) {
  const localpart = row.from.slice(1).split(':', 1)[0] ?? '';
  const brief = localpart.startsWith('ar_') ? '成员 ' + localpart.slice(-4) : localpart;
  return row.welcomeContact || (welcomeEmbed ? row.from === owner ? '你' : row.participant || brief : row.from);
}

function showMessages(rows: MessageRow[], owner: string, changedRoom: boolean, prepended: boolean, pins: WorkspaceView['pins']) {
  const pinnedIds = new Set(pins?.ids);
  const follow = changedRoom || !prepended && nearLatestMessage();
  const top = prepended ? timeline.getBoundingClientRect().top : undefined;
  let anchor = top === undefined ? undefined : Array.from(timeline.children)
    .find(node => node.getBoundingClientRect().bottom > top);
  const offset = anchor?.getBoundingClientRect().top;
  const ids = new Set(rows.map(row => row.id));
  for (const [id, item] of messageItems) if (changedRoom || !ids.has(id)) { item.node.remove(); messageItems.delete(id); }
  let position: Element | null = timeline.firstElementChild;
  for (const row of rows) {
    let item = messageItems.get(row.id);
    if (!item) {
      const node = document.createElement('article'), author = document.createElement('strong'),
        body = document.createElement('p'), time = document.createElement('time'), image = document.createElement('button'),
        file = document.createElement('button'), audio = document.createElement('button');
      const meta = document.createElement('div');
      const quote = document.createElement('aside'), quoteJump = document.createElement('button'), quoteMissing = document.createElement('small');
      quote.className = 'reply-quote';
      quoteJump.type = 'button';
      quoteJump.dataset.testid = 'matrix-web-reply-jump';
      quoteMissing.dataset.testid = 'matrix-web-reply-missing';
      quoteMissing.textContent = '原消息暂不可查看';
      quote.append(quoteJump, quoteMissing);
      quoteJump.addEventListener('click', () => {
        const current = messageItems.get(row.id);
        if (!activeRoom || current?.node !== node || !current.target) return;
        const target = messageItems.get(current.target)?.node;
        if (!target?.isConnected) return;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      });
      meta.className = 'message-meta';
      author.dir = 'auto';
      const server = document.createElement('bdi');
      server.dir = 'ltr';
      server.dataset.testid = 'group-sender-server';
      const serverName = memberServer(row.from);
      server.textContent = serverLabel(serverName);
      if (serverName !== server.textContent) server.title = serverName;
      server.hidden = !welcomeEmbed || row.from === owner && !row.welcomeContact;
      meta.append(author, server, time);
      node.dataset.testid = 'matrix-web-message';
      node.dataset.messageId = row.id;
      node.tabIndex = -1;
      body.dataset.testid = 'matrix-web-message-body';
      image.type = 'button';
      image.dataset.testid = 'matrix-web-image-open';
      image.textContent = '查看加密图片';
      image.addEventListener('click', () => {
        if (!activeRoom || !controller) return;
        imageOpener = image;
        void controller.openImage(activeRoom, row.id);
      });
      file.type = 'button';
      file.className = 'message-file';
      file.dataset.testid = 'matrix-web-file-open';
      file.addEventListener('click', () => {
        if (!activeRoom || !controller) return;
        fileOpener = file;
        void controller.openTextFile(activeRoom, row.id);
      });
      audio.type = 'button';
      audio.dataset.testid = 'matrix-web-audio-open';
      audio.textContent = '播放加密音频';
      audio.addEventListener('click', () => {
        if (!activeRoom || !controller || !supportsWaveAudio) return;
        audioOpener = audio;
        void controller.openAudio(activeRoom, row.id);
      });
      const reply = document.createElement('button');
      reply.type = 'button';
      reply.className = 'message-reply';
      reply.dataset.testid = 'matrix-web-message-reply';
      reply.textContent = '回复';
      reply.addEventListener('click', () => {
        const selected = messageItems.get(row.id);
        if (!activeRoom || selected?.node !== node || !selected.replyText) return;
        replyTarget = row.id;
        refreshComposer();
        message.focus();
      });
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'message-pin';
      pin.dataset.testid = 'matrix-web-message-pin';
      pin.addEventListener('click', () => {
        if (activeRoom && messageItems.get(row.id)?.node === node) {
          void controller?.changePin(activeRoom, row.id, pin.getAttribute('aria-pressed') !== 'true');
        }
      });
      const contact = document.createElement('details');
      contact.className = 'welcome-member-card';
      const contactLabel = document.createElement('summary'), contactAddress = document.createElement('code');
      contactLabel.textContent = '成员名片';
      contact.append(contactLabel, contactAddress);
      const actions = document.createElement('span');
      actions.className = 'message-actions';
      actions.append(reply, pin);
      node.append(meta, quote, body, image, file, audio, actions, contact);
      item = { node, author, body, time, image, file, audio, quote, quoteJump, quoteMissing, reply, pin, contact, contactAddress };
      messageItems.set(row.id, item);
    }
    item.node.classList.add('message');
    item.node.classList.toggle('mine', row.from === owner);
    if (!row.welcomeContact) {
      item.node.hidden = false;
      item.node.classList.remove('folded');
      item.node.querySelector('.join-toggle')?.remove();
    }
    const authorLabel = authorName(row, owner);
    item.author.hidden = row.from === owner && !row.welcomeContact;
    if (welcomeEmbed) item.node.dataset.portrait = monogram(row.participant || authorLabel);
    item.node.classList.toggle('welcome-contact', Boolean(row.welcomeContact));
    setText(item.author, authorLabel);
    item.author.title = row.from;
    item.contact.hidden = !row.welcomeContact;
    if (row.welcomeContact) setText(item.contactAddress, row.from);
    item.replyText = row.welcomeContact ? undefined : replyExcerpt(row);
    item.reply.hidden = !item.replyText;
    item.reply.setAttribute('aria-label', '回复 ' + authorLabel + ' 的消息');
    const pinned = pinnedIds.has(row.id);
    item.pin.hidden = Boolean(row.welcomeContact) || !pins?.canEdit || !pinMessageLabel(row);
    item.pin.disabled = pins?.busy === true;
    item.pin.setAttribute('aria-pressed', String(pinned));
    setText(item.pin, pinned ? '取消置顶' : '置顶');
    item.target = row.quote?.target;
    item.quote.hidden = row.replyTo === undefined;
    item.quoteJump.hidden = row.quote === undefined;
    item.quoteMissing.hidden = row.quote !== undefined;
    const label = row.quote?.text ?? '';
    setText(item.quoteJump, label);
    item.quoteJump.setAttribute('aria-label', label ? '定位原消息 ' + label : '定位原消息');
    const audioPlayable = row.audio === true && supportsWaveAudio;
    const unsupported = row.unsupportedAttachment || row.audio === true && !audioPlayable;
    item.body.hidden = row.image === true || row.fileName !== undefined || audioPlayable;
    item.image.hidden = row.image !== true;
    item.file.hidden = row.fileName === undefined;
    item.audio.hidden = !audioPlayable;
    setText(item.file, row.fileName ?? '');
    if (row.fileName) item.file.setAttribute('aria-label', '查看加密文本文件 ' + row.fileName);
    else item.file.removeAttribute('aria-label');
    setBody(item.body, item.body.hidden ? '' : unsupported ? '加密附件 · 无法预览' : row.welcomeContact ? '加入了群聊' : row.text ?? '等待解密');
    item.body.dataset.testid = unsupported ? 'matrix-web-unsupported-attachment' : 'matrix-web-message-body';
    item.body.classList.toggle('muted', row.text === undefined);
    item.time.hidden = row.time === undefined;
    if (row.time !== undefined) {
      const date = new Date(row.time);
      item.time.dateTime = date.toISOString();
      item.time.title = timeFormat.format(date);
      setText(item.time, (welcomeEmbed ? shortTime : timeFormat).format(date));
    }
    if (item.node !== position) timeline.insertBefore(item.node, position);
    position = item.node.nextElementSibling;
  }
  if (welcomeEmbed) anchor = foldJoins(rows, messageItems, anchor);
  const attempt = activeSend();
  if (attempt && rows.some(row => row.from === owner && row.ownTransactionId === matrixSendTransaction(attempt.draftId))) {
    attempt.seenInTimeline = true;
    if (!attempt.sending) clearPendingSend(attempt);
  }
  showPendingSend();
  if (!follow && anchor?.isConnected && offset !== undefined) timeline.scrollTop += anchor.getBoundingClientRect().top - offset;
  return follow;
}

function pinMessageLabel(row: MessageRow | undefined) {
  return row?.text ?? (row?.image ? '图片' : row?.audio ? '语音' : row?.fileName ? '文件 · ' + row.fileName :
    row?.unsupportedAttachment ? '加密附件' : undefined);
}

function showPins(pins: WorkspaceView['pins'], messages: MessageRow[], reset = false) {
  const ids = new Set(pins?.ids);
  if (reset || !ids.size) pinsDisclosure.open = false;
  pinsDisclosure.hidden = !ids.size;
  for (const [id, entry] of pinItems) {
    if (reset || !ids.has(id)) {
      entry.item.remove();
      pinItems.delete(id);
    }
  }
  setText(element('pins-label'), ids.size ? '置顶消息 · ' + ids.size : '置顶消息');
  const byId = new Map(messages.map(row => [row.id, row]));
  let position = pinsList.firstElementChild;
  for (const id of ids) {
    let entry = pinItems.get(id);
    if (!entry) {
      const item = document.createElement('li'), open = document.createElement('button'), remove = document.createElement('button');
      open.type = remove.type = 'button';
      open.className = 'pin-message-open';
      open.dir = 'auto';
      open.dataset.testid = 'matrix-web-pins-item';
      remove.dataset.testid = 'matrix-web-pins-remove';
      remove.textContent = '取消置顶';
      open.addEventListener('click', () => {
        const row = messageItems.get(id)?.node;
        if (row?.isConnected && open.dataset.loaded === 'true') {
          pinsDisclosure.open = false;
          row.focus({ preventScroll: true });
          row.scrollIntoView({ block: 'center' });
        } else if (activeRoom) void controller?.changePin(activeRoom, id);
      });
      remove.addEventListener('click', () => { if (activeRoom) void controller?.changePin(activeRoom, id, false); });
      item.append(open, remove);
      entry = { item, open, remove };
      pinItems.set(id, entry);
    }
    const label = pinMessageLabel(byId.get(id));
    setText(entry.open, label?.trim().slice(0, 112) || '置顶消息');
    entry.open.dataset.loaded = String(label !== undefined);
    entry.open.disabled = !label && pins?.busy === true;
    entry.remove.hidden = !pins?.canEdit;
    entry.remove.disabled = pins?.busy === true;
    if (entry.item !== position) pinsList.insertBefore(entry.item, position);
    position = entry.item.nextElementSibling;
  }
  const preview = pins?.preview;
  pinPreview.hidden = !preview;
  setText(pinPreview, preview ? preview.failed ? '这条置顶消息当前不可查看。' :
    pinMessageLabel(preview.message) ?? '正在读取置顶消息…' : '');
}

pinsDisclosure.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !pinsDisclosure.open) return;
  pinsDisclosure.open = false;
  element('pins-label').focus();
  event.stopPropagation();
});

function showHistory(view: WorkspaceView['history']) {
  const controls = element('history');
  const button = element<HTMLButtonElement>('load-older');
  const hadFocus = document.activeElement === button;
  const state = view?.state;
  controls.hidden = !state || state === 'start' && !view?.revision;
  button.hidden = !state || state === 'start' || state === 'limit';
  button.setAttribute('aria-disabled', String(state === 'loading'));
  setText(button, state === 'retry' ? '重试加载更早消息' : '加载更早消息');
  const status = element('history-status');
  setText(status, state === 'loading' ? '' : state === 'start' && view?.revision ? '已到会话开头'
    : state === 'limit' ? '已达到此页面的历史显示上限' : state === 'retry' ? '暂时无法加载更早消息。' : '');
  status.hidden = !status.textContent;
  if (hadFocus && button.hidden && !status.hidden) status.focus({ preventScroll: true });
}

function showImage(image: WorkspaceView['image'], allowFocus: boolean) {
  const url = image?.state === 'ready' ? image.url : undefined;
  imageContent.hidden = !url;
  if (url) {
    if (imageContent.getAttribute('src') !== url) imageContent.src = url;
  } else imageContent.removeAttribute('src');
  setText(imageStatus, image?.state === 'loading' ? '正在核验并解密图片…' : image?.state === 'unavailable' ? '暂时无法查看此加密图片。' : '');
  imageStatus.hidden = !imageStatus.textContent;
  if (image && !imageDialog.open) {
    imageDialog.showModal();
    imageClose.focus();
  } else if (!image && imageDialog.open) {
    imageDialog.close();
    const opener = imageOpener;
    imageOpener = undefined;
    if (allowFocus && opener?.isConnected && !opener.hidden) opener.focus();
  }
}

function showTextFile(file: WorkspaceView['textFile'], allowFocus: boolean) {
  const ready = file?.state === 'ready' ? file : undefined;
  setText(textFileTitle, ready?.name ?? '加密文本文件');
  setText(textFileContent, ready ? ready.text || '此文件为空。' : '');
  textFileContent.hidden = !ready;
  setText(textFileStatus, file?.state === 'loading' ? '正在核验并解密文本文件…' :
    file?.state === 'unavailable' ? '暂时无法查看此加密文本文件。' : '');
  textFileStatus.hidden = !textFileStatus.textContent;
  if (file && !textFileDialog.open) {
    textFileDialog.showModal();
    textFileClose.focus();
  } else if (!file && textFileDialog.open) {
    textFileDialog.close();
    const opener = fileOpener;
    fileOpener = undefined;
    if (allowFocus && opener?.isConnected && !opener.hidden) opener.focus();
  }
}

function showAudio(audio: WorkspaceView['audio'], allowFocus: boolean) {
  const url = audio?.state === 'ready' ? audio.url : undefined;
  const source = audioContent.getAttribute('src');
  if (url && source !== url) {
    audioContent.src = url;
  } else if (!url && source !== null) {
    audioContent.pause();
    audioContent.removeAttribute('src');
    audioContent.load();
  }
  audioContent.hidden = !url;
  setText(audioStatus, audio?.state === 'loading' ? '正在核验并解密音频…' :
    audio?.state === 'unavailable' ? '暂时无法播放此加密音频。' : '');
  audioStatus.hidden = !audioStatus.textContent;
  if (audio && !audioDialog.open) {
    audioDialog.showModal();
    audioClose.focus();
  } else if (!audio && audioDialog.open) {
    audioDialog.close();
    const opener = audioOpener;
    audioOpener = undefined;
    if (allowFocus && opener?.isConnected && !opener.hidden) opener.focus();
  }
}

function showVerification(view: WorkspaceView) {
  const request = view.verification;
  const signature = JSON.stringify(request ?? view.device?.trust ?? '');
  if (signature === verificationSignature) return;
  verificationSignature = signature;
  verification.replaceChildren();
  const action = (value: Parameters<MatrixWorkspace['verify']>[0], label: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.testid = 'matrix-web-verification-' + value;
    button.textContent = label;
    button.addEventListener('click', () => { void controller?.verify(value); });
    verification.append(button);
  };
  if (!request) { action('request', '用自己的 Matrix 设备核验'); return; }
  const help = document.createElement('p');
  help.setAttribute('role', 'status');
  help.dataset.testid = 'matrix-web-verification-status';
  help.textContent = (request.device ? `设备 ${request.device} · ` : '') + ({ incoming: '收到核验请求', ready: '可以开始比较短码',
    comparing: '与另一台设备逐项比较短码', waiting: '正在等待另一台设备' })[request.phase];
  verification.append(help);
  if (request.phase === 'incoming') action('accept', '接受核验');
  if (request.phase === 'ready') action('start', '比较短码');
  if (request.phase === 'comparing') {
    const values = document.createElement('ul');
    values.className = 'sas';
    for (const code of request.emoji?.map(([symbol, name]) => `${symbol} ${name}`) ?? request.decimal?.map(String) ?? []) {
      const item = document.createElement('li');
      item.dataset.testid = 'matrix-web-verification-sas-code';
      item.textContent = code;
      values.append(item);
    }
    verification.append(values);
    if (values.children.length) { action('match', '全部一致'); action('mismatch', '不一致'); }
  }
  action('cancel', '取消核验');
}

function render(view: WorkspaceView) {
  accessState = view.state;
  const welcomeStatus = view.welcomeStatus ?? (['paused', 'locked', 'ended'].includes(view.state) ? 'retry' : 'joining');
  if (welcomeEmbed) window.parent.postMessage({ type: 'pile-in-official-welcome', status: welcomeStatus }, policy.friendsOrigin);
  const live = view.state === 'live' && (!welcomeEmbed || welcomeStatus === 'joined') && view.device;
  workspace.hidden = !live;
  access.hidden = Boolean(live);
  if (!live) {
    for (const attachment of attachmentComposers) if (attachment) attachment.sync();
    search.clear();
    info.clear();
    showHistory(undefined);
    showPins(undefined, [], true);
    showImage(undefined, false);
    showTextFile(undefined, false);
    showAudio(undefined, false);
  }
  login.hidden = welcomeEmbed || view.state !== 'login';
  retry.hidden = welcomeEmbed ? welcomeStatus !== 'retry' : !(['paused', 'ended', 'locked'] as const).some(state => state === view.state);
  setText(accessStatus, welcomeEmbed && welcomeStatus === 'left' ? '你已退出官方群。'
    : welcomeEmbed && welcomeStatus === 'retry' ? '暂时无法加入官方群，请重试。'
    : welcomeEmbed && !live ? '' : view.note ?? accessText[view.state]);
  if (!live) {
    if (view.state === 'ended' && view.retired) forgetPendingSends();
    if (view.state === 'ended' || view.state === 'locked' || view.state === 'login') {
      if (view.state !== 'login') { mxid.value = ''; password.value = ''; }
      deviceScope = undefined;
    }
    if (hadPrivateView) {
      hadPrivateView = false;
      activeRoom = undefined;
      list.replaceChildren(); timeline.replaceChildren(); roomItems.clear(); messageItems.clear();
      setText(element('device-user'), ''); setText(element('device-id'), ''); setText(element('device-home'), '');
      setText(heading, '选择一个会话'); setText(note, ''); setText(trust, '');
      verification.replaceChildren(); verificationSignature = '';
      clearDraft();
      if (view.state === 'ended') element('access-title').focus();
    }
    return;
  }
  hadPrivateView = true;
  const verifiedScope = JSON.stringify([live.home, live.mxid, live.id]);
  const changedDevice = deviceScope !== verifiedScope;
  if (changedDevice) {
    deviceScope = verifiedScope;
    const scope: PendingScope = { friendsOrigin: policy.friendsOrigin, home: live.home, mxid: live.mxid, device: live.id };
    const key = JSON.stringify([scope.friendsOrigin, scope.home, scope.mxid, scope.device]);
    if (key !== pendingScopeKey) {
      if (pendingScope) writePendingSends(localStorage, pendingScope, []);
      loadPendingSends(scope);
    }
  }
  const rooms = view.rooms ?? [];
  const changedRoom = changedDevice || activeRoom !== view.roomId;
  if (changedRoom || !view.roomId) { search.clear(); info.clear(); }
  if (view.roomId) info.update(view, live.mxid, welcomeEmbed);
  activeRoom = view.roomId;
  if (changedRoom) {
    clearDraft();
  }
  workspace.classList.toggle('has-room', Boolean(activeRoom));
  roomList(rooms, activeRoom);
  setText(heading, rooms.find(item => item.id === activeRoom)?.name ?? '选择一个会话');
  setText(element('device-user'), live.mxid); setText(element('device-id'), live.id); setText(element('device-home'), live.home);
  setText(trust, trustText[live.trust]);
  showVerification(view);
  const nextRevision = view.history?.revision ?? 0;
  const messages = view.messages ?? [];
  followLatest = showMessages(messages, live.mxid, changedRoom, !changedRoom && nextRevision > historyRevision, view.pins);
  reconcileRestoredPending();
  showPendingSend();
  showPins(view.pins, messages, changedRoom);
  historyRevision = nextRevision;
  showHistory(view.history);
  if (activeRoom) search.update(messages, row => authorName(row, live.mxid), view.history);
  showImage(view.image, !changedRoom);
  showTextFile(view.textFile, !changedRoom);
  showAudio(view.audio, !changedRoom);
  composer.hidden = !activeRoom;
  for (const attachment of attachmentComposers) if (attachment) attachment.sync();
  refreshComposer();
  if (view.note || changedRoom) setText(note, view.note ?? '');
  // The pins, history controls and composer change the available height on first entry.
  if (followLatest) timeline.scrollTop = timeline.scrollHeight;
}

function open() {
  if (running || welcomeEmbed && !welcomeParentConfirmed) return;
  if (location.origin !== policy.appOrigin || (window.top !== window.self && !welcomeEmbed) || !window.isSecureContext || !navigator.locks || !window.indexedDB) {
    setText(accessStatus, '此页面只能在配置的安全浏览器地址中独立运行。');
    return;
  }
  try {
    sessionStorage.setItem('agentroom-matrix-web-storage-check', '1');
    sessionStorage.removeItem('agentroom-matrix-web-storage-check');
  } catch {
    setText(accessStatus, '此浏览器无法使用独立的标签页存储。');
    return;
  }
  friends.hidden = welcomeEmbed;
  const next = new MatrixWorkspace(policy, render, attachmentSending, welcomeEmbed);
  controller = next;
  running = next.run().catch(() => render({ state: 'ended', note: '浏览器无法使用独立的加密存储。' })).finally(() => {
    if (controller === next) { controller = undefined; running = undefined; }
  });
}

element('load-older').addEventListener('click', () => {
  if (activeRoom) void controller?.loadOlder(activeRoom);
});

login.addEventListener('submit', event => {
  event.preventDefault();
  const input = { home: home.value, mxid: mxid.value.trim(), password: password.value };
  password.value = '';
  controller?.login(input);
});
retry.addEventListener('click', () => {
  if (!running) open();
  else if (accessState === 'ended' || accessState === 'locked') void running.then(open);
  else if (welcomeEmbed && accessState === 'live') controller?.retryWelcome();
  else controller?.recheck();
});
disconnect.addEventListener('click', () => { void controller?.disconnect(); });
imageClose.addEventListener('click', () => controller?.closeImage());
imageDialog.addEventListener('cancel', event => { event.preventDefault(); controller?.closeImage(); });
textFileClose.addEventListener('click', () => controller?.closeTextFile());
textFileDialog.addEventListener('cancel', event => { event.preventDefault(); controller?.closeTextFile(); });
audioClose.addEventListener('click', () => controller?.closeAudio());
audioDialog.addEventListener('cancel', event => { event.preventDefault(); controller?.closeAudio(); });
audioContent.addEventListener('error', () => {
  const url = audioContent.getAttribute('src');
  if (url && audioContent.error && audioContent.currentSrc === url) controller?.audioPlaybackFailed(url);
});
element('back').addEventListener('click', () => {
  const opener = activeRoom && roomItems.get(activeRoom)?.button;
  controller?.select(undefined);
  (opener || list.querySelector('button'))?.focus();
});
message.addEventListener('input', () => { refreshComposer(); if (activeRoom) controller?.prepareEncryption(activeRoom, true); });
message.addEventListener('focus', () => { if (activeRoom) controller?.prepareEncryption(activeRoom, true); });
message.addEventListener('keydown', event => {
  const action = composerShortcut(event, replyTarget !== undefined, welcomeComposer?.enterSends());
  if (!action) return;
  event.preventDefault();
  if (action === 'remove-reply') removeReply.click();
  if (action === 'send' && !send.disabled) composer.requestSubmit(send);
});
removeReply.addEventListener('click', () => {
  replyTarget = undefined;
  refreshComposer();
  message.focus();
});

async function transmit(attempt: PendingSend) {
  const client = controller;
  if (!client || activeSend() !== attempt || attempt.sending || !attempt.retryable) return;
  attempt.sending = true;
  attempt.error = undefined;
  attempt.errorKind = undefined;
  persistPendingSends();
  showPendingSend();
  refreshComposer();
  setText(note, '');
  const retained = () => pendingByRoom.get(attempt.room) === attempt;
  const current = () => retained() && controller === client && activeRoom === attempt.room;
  try {
    const sent = await client.send(attempt.room, attempt.text, attempt.draftId, current, attempt.replyTo);
    if (!retained()) return;
    if (sent) clearPendingSend(attempt);
    else if (current()) setText(note, '暂时无法发送。可重试原消息。');
  } catch (error) {
    if (!retained()) return;
    if (error instanceof RoomSendFailure) {
      attempt.retryable = error instanceof RoomSendUnconfirmed ? error.canRetry : error.retryable;
      attempt.error = error.message;
      attempt.errorKind = error.kind;
    } else {
      attempt.error = '发送失败：' + (error instanceof Error ? error.message : '未知错误').slice(0, 160);
      attempt.errorKind = 'unknown';
    }
    persistPendingSends();
    if (current()) setText(note, attempt.error);
  } finally {
    attempt.sending = false;
    if (attempt.seenInTimeline) clearPendingSend(attempt);
    if (current()) {
      showPendingSend();
      refreshComposer();
    }
  }
}

retryPending.addEventListener('click', () => { const attempt = activeSend(); if (attempt) void transmit(attempt); });
discardPending.addEventListener('click', () => {
  const attempt = activeSend();
  if (attempt) clearPendingSend(attempt);
  setText(note, '');
});
composer.addEventListener('submit', event => {
  event.preventDefault();
  const text = message.value.trim();
  if (!activeRoom || activeSend() || !controller || !text || replyTarget && !selectedReplyText()) return;
  const attempt: PendingSend = { room: activeRoom, draftId: crypto.randomUUID(), text, replyTo: replyTarget, sending: false, retryable: true };
  pendingByRoom.set(attempt.room, attempt);
  persistPendingSends();
  message.value = '';
  replyTarget = undefined;
  showPendingSend();
  timeline.scrollTop = timeline.scrollHeight;
  void transmit(attempt);
});
window.addEventListener('pagehide', () => {
  for (const attachment of attachmentComposers) if (attachment) attachment.clear();
  controller?.stop();
});
window.addEventListener('pageshow', event => { if (event.persisted) void (running ?? Promise.resolve()).then(open); });
if (welcomeEmbed) {
  window.addEventListener('message', event => {
    if (event.origin !== policy.friendsOrigin || event.source !== window.parent ||
        event.data?.type !== 'pile-in-welcome-open') return;
    welcomeParentConfirmed = true;
    open();
  });
} else open();
