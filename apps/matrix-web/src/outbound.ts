import { matchesReplyRelation } from './replies.ts';

const roomSend = /^\/_matrix\/client\/.+\/rooms\/[^/]+\/send(?:\/|$)/;
const maximumWireLength = 128 * 1024;
const megolm = 'm.megolm.v1.aes-sha2';
const allowedFields = new Set(['algorithm', 'ciphertext', 'session_id', 'sender_key', 'device_id', 'm.relates_to']);
const base64 = /^[A-Za-z0-9+/_=-]+$/;

export type OutboundPermit = {
  path: string;
  device: string;
  replyTo?: string;
  signal: AbortSignal;
  authorize(): Promise<void>;
  startDispatch?(): void;
  noteResponse?(status: number): void;
};

export function matrixSendTransaction(draftId: string) {
  return 'agentroom-web-' + draftId;
}

export function matrixEncryptedSendPath(roomId: string, transaction: string) {
  return '/_matrix/client/v3/rooms/' + encodeURIComponent(roomId) + '/send/m.room.encrypted/' + encodeURIComponent(transaction);
}

function encryptedBody(input: BodyInit | null | undefined, permit: OutboundPermit) {
  if (typeof input !== 'string' || !input || input.length > maximumWireLength) return false;
  let body: Record<string, unknown>;
  try { body = JSON.parse(input); } catch { return false; }
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).every(key => allowedFields.has(key))) return false;
  const key = (value: unknown) => typeof value === 'string' && value.length <= 256 && base64.test(value);
  return body.algorithm === megolm && typeof body.ciphertext === 'string' && base64.test(body.ciphertext) && key(body.session_id) &&
    (body.sender_key === undefined || key(body.sender_key)) && (body.device_id === undefined || body.device_id === permit.device) &&
    matchesReplyRelation(body['m.relates_to'], permit.replyTo);
}

export function protectMatrixRoomMessages(transport: typeof fetch, readPermit: () => OutboundPermit | undefined): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (!roomSend.test(url.pathname)) return transport(input, init);
    const permit = readPermit();
    if (!permit || init?.method !== 'PUT' || url.pathname !== permit.path || url.search ||
        !encryptedBody(init.body, permit)) throw new Error('Matrix room write is outside the encrypted send scope.');
    const signal = init.signal ? AbortSignal.any([init.signal, permit.signal]) : permit.signal;
    signal.throwIfAborted();
    await permit.authorize();
    signal.throwIfAborted();
    if (readPermit() !== permit) throw new Error('Matrix room write is no longer current.');
    permit.startDispatch?.();
    const response = await transport(input, { ...init, signal });
    permit.noteResponse?.(response.status);
    return response;
  };
}


// The SDK retries ConnectionError/TimeoutError but stops on AbortError. Convert the
// scope signals we attach to device-key traffic so a timed-out attempt is cancelled
// immediately instead of scheduling the SDK's exponential retry chain.
export function abortAsCancelled(signals: readonly AbortSignal[]) {
  const controller = new AbortController();
  const cancel = () => controller.abort(new DOMException('Matrix Web send scope ended.', 'AbortError'));
  const combined = AbortSignal.any([...signals]);
  if (combined.aborted) cancel();
  else combined.addEventListener('abort', cancel, { once: true });
  return controller.signal;
}

export async function withinSendScope<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  try { return await Promise.race([work, aborted]); }
  finally { if (cancel) signal.removeEventListener('abort', cancel); }
}

export function confirmedRoomSend(receipt: unknown): boolean {
  if (!receipt || typeof receipt !== 'object' || !('event_id' in receipt)) return false;
  return typeof receipt.event_id === 'string' && /^\$[^\s\x00-\x20\x7f]{1,254}$/.test(receipt.event_id);
}


export type UnconfirmedRoomSend = { scope: string; fingerprint: string; transaction: string; rejectedStatus?: number };

export function matchesSendDraft(receipt: UnconfirmedRoomSend, scope: string, fingerprint: string) {
  return receipt.scope === scope && receipt.fingerprint === fingerprint;
}

// A definitive server rejection is evidence, not ambiguity: keep the receipt and
// record the status so the failure stays distinguishable from a lost response.
// The receipt is cleared only by a confirmed send or an explicit discard.
export function noteRoomSendResponse(receipt: UnconfirmedRoomSend, status: number) {
  if (rejectedRoomSend(status)) receipt.rejectedStatus = status;
  return receipt;
}

export function roomSendAwaitingConfirmation(receipt: UnconfirmedRoomSend | undefined) {
  return receipt !== undefined && receipt.rejectedStatus === undefined;
}

export function isRoomSendAuthFailure(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const record = current as Record<string, unknown>;
    if (record.httpStatus === 401 || record.errcode === 'M_UNKNOWN_TOKEN' || record.name === 'TokenRefreshError') return true;
    current = record.cause;
  }
  return false;
}

export type EncryptionPreparationState = { key: string; failed: boolean };

export function shouldStartEncryptionPreparation(
  existing: EncryptionPreparationState | undefined, key: string, retryFailed = false) {
  return !existing || existing.key !== key || existing.failed && retryFailed;
}

export type RoomSendFailureKind = 'timeout' | 'key-distribution' | 'authentication' | 'server' | 'rate-limit' | 'network' | 'unknown';

export type RoomSendFailureContext = {
  dispatched?: boolean;
  aborted?: boolean;
  timedOut?: boolean;
  stage?: 'preparing' | 'sending';
};

type RoomSendFailureDetails = {
  kind: RoomSendFailureKind;
  retryable: boolean;
  httpStatus?: number;
  errcode?: string;
  retryAfterMs?: number;
};

export class RoomSendFailure extends Error {
  readonly kind: RoomSendFailureKind;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly errcode?: string;
  readonly retryAfterMs?: number;

  constructor(message: string, details: Partial<RoomSendFailureDetails> = {}) {
    super(message);
    this.name = 'RoomSendFailure';
    this.kind = details.kind ?? 'unknown';
    this.retryable = details.retryable ?? true;
    this.httpStatus = details.httpStatus;
    this.errcode = details.errcode;
    this.retryAfterMs = details.retryAfterMs;
  }
}

export class RoomSendUnconfirmed extends RoomSendFailure {
  readonly canRetry: boolean;
  constructor(canRetry = true, message = '发送尚未确认。重试会复用同一发送编号。', details: Partial<RoomSendFailureDetails> = {}) {
    super(message, { ...details, retryable: canRetry });
    this.name = 'RoomSendUnconfirmed';
    this.canRetry = canRetry;
  }
}

function errorDetail(error: unknown) {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return text.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function requestPath(url: unknown) {
  if (typeof url !== 'string') return '';
  try { return new URL(url, 'https://matrix.invalid').pathname; } catch { return ''; }
}

function retryAfter(error: unknown) {
  if (!error || typeof error !== 'object' || typeof (error as { getRetryAfterMs?: unknown }).getRetryAfterMs !== 'function') return undefined;
  try {
    const value = (error as { getRetryAfterMs: () => number | null }).getRetryAfterMs();
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
  } catch { return undefined; }
}

export function describeRoomSendFailure(error: unknown, context: RoomSendFailureContext = {}) {
  if (error instanceof RoomSendFailure) {
    return { message: error.message, kind: error.kind, retryable: error.retryable,
      ...(error.httpStatus !== undefined && { httpStatus: error.httpStatus }),
      ...(error.errcode !== undefined && { errcode: error.errcode }),
      ...(error.retryAfterMs !== undefined && { retryAfterMs: error.retryAfterMs }) };
  }
  const record = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const name = typeof record.name === 'string' ? record.name : '';
  const message = errorDetail(error);
  const httpStatus = typeof record.httpStatus === 'number' && Number.isInteger(record.httpStatus) ? record.httpStatus : undefined;
  const errcode = typeof record.errcode === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(record.errcode) ? record.errcode : undefined;
  const keyStep = /\/keys(?:\/|$)|\/sendToDevice(?:\/|$)/.test(requestPath(record.url));
  const dispatched = context.dispatched === true;
  const suffix = httpStatus !== undefined ? `（${httpStatus}${errcode ? ' ' + errcode : ''}）` : errcode ? `（${errcode}）` : '';
  const base = { ...(httpStatus !== undefined && { httpStatus }), ...(errcode !== undefined && { errcode }) };

  if (context.timedOut || name === 'TimeoutError') {
    if (dispatched) return { message: '发送尚未确认：等待服务器确认超时。重试会复用同一发送编号。', kind: 'timeout' as const, retryable: true, ...base };
    return { message: context.stage === 'preparing'
      ? '准备加密密钥超时：首次在新设备上发送需要把群密钥分发给成员。消息尚未发出，可以重试。'
      : '发送超时：消息尚未确认，可以重试。', kind: 'timeout' as const, retryable: true, ...base };
  }
  if (httpStatus !== undefined) {
    if (httpStatus === 401) return { message: `发送未完成：Matrix 登录凭据已失效${suffix}，正在重新连接。`, kind: 'authentication' as const, retryable: true, ...base };
    if (httpStatus === 429) {
      const after = retryAfter(error);
      const wait = after !== undefined ? `，约 ${Math.max(1, Math.ceil(after / 1000))} 秒后再试` : '';
      return { message: `发送未完成：服务器限流${suffix}${wait}。`, kind: 'rate-limit' as const, retryable: true, ...base,
        ...(after !== undefined && { retryAfterMs: after }) };
    }
    if (httpStatus >= 500) return { message: dispatched
      ? `发送尚未确认：服务器暂时不可用${suffix}。重试会复用同一发送编号。`
      : `发送未完成：服务器暂时不可用${suffix}，可以重试。`, kind: 'server' as const, retryable: true, ...base };
    if (keyStep) return { message: `加密密钥分发失败${suffix}：无法为群成员建立加密会话。消息尚未发出，可以重试。`, kind: 'key-distribution' as const, retryable: true, ...base };
    return { message: `服务器拒绝了这条消息${suffix}。`, kind: 'server' as const, retryable: true, ...base };
  }
  if (context.aborted || name === 'AbortError') return {
    message: '发送已暂停：当前会话或页面状态发生变化。消息尚未确认，恢复后可重试。', kind: 'network' as const, retryable: true, ...base };
  if (name === 'AuthorityFailure') return {
    message: `发送未完成：${message || '需要重新确认 Matrix 授权。'}`, kind: 'authentication' as const, retryable: true, ...base };
  if (name === 'ConnectionError' || error instanceof TypeError || /fetch|network connection|networkerror/i.test(message)) return {
    message: dispatched ? '发送尚未确认：网络连接中断。重试会复用同一发送编号。' : '发送未完成：网络连接中断，请检查网络后重试。',
    kind: 'network' as const, retryable: true, ...base };
  if (keyStep) return { message: `加密密钥分发失败${suffix}：无法为群成员建立加密会话。消息尚未发出，可以重试。`, kind: 'key-distribution' as const, retryable: true, ...base };
  const detail = message || name || '未知错误';
  return { message: context.stage === 'preparing' ? `准备加密发送失败：${detail}` : `发送失败：${detail}`,
    kind: 'unknown' as const, retryable: true, ...base };
}

export function toRoomSendFailure(error: unknown, context: RoomSendFailureContext = {}) {
  if (error instanceof RoomSendFailure) return error;
  const info = describeRoomSendFailure(error, context);
  return context.dispatched ? new RoomSendUnconfirmed(info.retryable, info.message, info) : new RoomSendFailure(info.message, info);
}

export function rejectedRoomSend(status: number) {
  return [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(status);
}

export async function scopedRoomSendKey(scope: readonly string[], text: string) {
  const material = new TextEncoder().encode(JSON.stringify([...scope, text]));
  const digest = await crypto.subtle.digest('SHA-256', material);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
