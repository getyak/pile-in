import { localAttachmentContext } from './chat-attachments.mjs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { lstat, readFile, realpath, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createAcpRuntime, createFileSessionStore } from './integration-sdks.mjs';
import { ownedACPProcessGroupAlive } from './acp-client.mjs';
import { APIError, digest } from './store.mjs';
import { claudeACPEnvironment } from './assistant-manager.mjs';

const launcher = fileURLToPath(new URL('acp-launch.mjs', import.meta.url));
const ownershipPath = directory => join(directory, 'acpx-processes');

export async function ownedACPChildrenAlive(directory) {
  let value;
  try { value = await readFile(ownershipPath(directory), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return false; return true; }
  if (value.length > 16384 || !/^(?:[0-9]+\n)+$/.test(value)) return true;
  return (await Promise.all(value.trim().split('\n').map(pid => ownedACPProcessGroupAlive(Number(pid))))).some(Boolean);
}

const adapterName = 'agentroom-accepted';
const error = (code, message) => new APIError(503, code, message);
const failed = () => error('acp_execution_failed', 'ACP 助手未返回可确认的结果。');
const cancelled = () => error('cancelled', '已停止原 ACP 会话。');
const stoppedUnknown = () => error('stop_unconfirmed', 'ACP 助手的停止尚未确认。');

async function claudeFileIsInWorkspace(workspace, request) {
  const filename = request.toolCall?.rawInput?.file_path;
  if (typeof filename !== 'string' || !filename || /[\u0000-\u001f]/.test(filename)) return false;
  const within = (root, path) => {
    const rel = relative(root, path);
    return Boolean(rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
  };
  try {
    const root = await realpath(workspace);
    const target = resolve(root, filename);
    if (!within(root, target)) return false;
    try { await lstat(target); }
    catch (cause) {
      if (cause.code !== 'ENOENT') throw cause;
      const parent = await realpath(dirname(target));
      return parent === root || within(root, parent);
    }
    const realTarget = await realpath(target);
    return within(root, realTarget);
  } catch { return false; }
}

export async function executeManagedACP({ launch, workspace, directory, sessionKey, previous, prompt, mediaFiles = [], signal,
  onEvent, onProcess, beforeDispatch, assertWorkspace, assertActive, requestPermission, claudePrivateChat = false, model, thinking, redact = value => value, redactRecord = value => value, env = {}, maxBytes = 2_000_000, timeoutMs = 300_000 }) {
  if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 2_000_000) {
    throw error('acp_input_limit', '本轮 ACP 输入为空或超过上限。');
  }
  if (!isAbsolute(launch.command) || signal?.aborted) throw signal?.aborted ? cancelled() : failed();
  if (await ownedACPChildrenAlive(directory)) throw stoppedUnknown();
  const receiptPath = ownershipPath(directory);
  await unlink(receiptPath).catch(cause => { if (cause.code !== 'ENOENT') throw stoppedUnknown(); });
  const launchArgs = [process.execPath, launcher, receiptPath, claudePrivateChat ? 'claude-private' : 'standard',
    launch.command, ...launch.args];
  const registry = {
    list: () => [adapterName],
    resolve: name => {
      if (name !== adapterName) throw failed();
      return launchArgs;
    },
  };
  let resumable = false;
  let promptCapabilities;
  const owned = new Set();
  let workspaceFailure;
  const sessionStore = createFileSessionStore({ stateDir: join(directory, 'acpx') });
  const runtime = createAcpRuntime({
    cwd: workspace,
    agentRegistry: registry,
    sessionStore: {
      load: key => sessionStore.load(key),
      save: record => {
        for (const key of ['acpSessionId', 'agentSessionId']) {
          if (record[key] && redact(record[key]) !== record[key]) throw failed();
        }
        // The original agent owns its native history. AgentRoom already stores
        // the visible turns and resumes solely by the provider's exact ID.
        return sessionStore.save(redactRecord({ ...record, messages: [] }));
      },
    },
    fs: false,
    terminal: false,
    permissionMode: 'deny-all',
    agentProcessEnv: { ...(claudePrivateChat ? claudeACPEnvironment(env) : env), ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
    timeoutMs: Math.min(timeoutMs, 15_000),
    processLifecycle: {
      async onBeforeSpawn() {
        if (signal?.aborted) throw cancelled();
        try { await assertWorkspace?.(); }
        catch (cause) { workspaceFailure = cause; throw cause; }
      },
      onSpawned(started) {
        owned.add(started.pid);
        if (started.scope.kind === 'runtime-session') onProcess?.(started);
      },
    },
    onAcpMessage(direction, message) {
      const capabilities = direction === 'inbound' && message.result?.protocolVersion && message.result.agentCapabilities;
      if (capabilities) {
        resumable = capabilities.loadSession === true || Boolean(capabilities.sessionCapabilities?.resume);
        promptCapabilities = capabilities.promptCapabilities;
      }
    },
  });
  const emit = (phase, text) => onEvent?.({ type: 'progress', phase, ...(text ? { text } : {}) });
  let denialCount = 0;
  try {
    emit('preparing');
    let handle;
    try {
      handle = await runtime.ensureSession({
        agent: adapterName, sessionKey, cwd: workspace, mode: 'persistent',
        ...(previous ? { resumeSessionId: previous.agentSessionId } : {}),
      });
    } catch (cause) {
      if (signal?.aborted) throw cancelled();
      if (workspaceFailure) throw workspaceFailure;
      if (previous) throw error('acp_resume_failed', '原 ACP 会话暂时无法恢复。请检查助手，或从新聊天开始。');
      if (/AUTH/i.test(String(cause?.code))) throw error('authentication_required', '请先通过原助手完成登录。');
      throw failed();
    }
    const agentSessionId = handle.backendSessionId;
    if (!agentSessionId || (previous && previous.agentSessionId !== agentSessionId)) {
      throw error('acp_resume_failed', '助手未返回原会话标识，本次消息未发送。');
    }
    const controls = [['mode', claudePrivateChat ? 'default' : null], ['model', model], ['effort', thinking]];
    for (const [key, value] of controls) {
      if (!value) continue;
      try {
        const applied = await runtime.setConfigOption({ handle, key, value, signal, assertActive });
        if (!applied?.configOptions?.some(option => option.id === key && option.currentValue === value)) {
          throw failed();
        }
      } catch {
        if (signal?.aborted) throw cancelled();
        if (key === 'mode') throw error('acp_permission_mode_unavailable', 'Claude Code ACP 未确认逐次审批模式，本次消息尚未发送。');
        throw error(key === 'model' ? 'model_unavailable' : 'thinking_unavailable',
          key === 'model' ? 'Claude Code ACP 未接受所选模型，请在联系人设置中重新选择。' : 'Claude Code ACP 未接受所选思考深度，请在联系人设置中调整。');
      }
    }
    const attachments = mediaFiles.filter(file => ['image', 'audio'].includes(file.media.kind) && promptCapabilities?.[file.media.kind] === true);
    const text = prompt + localAttachmentContext(mediaFiles);
    const attachmentBytes = attachments.reduce((total, file) => total + Math.ceil(file.bytes.length / 3) * 4 + 256, 0);
    if (claudePrivateChat && Buffer.byteLength(JSON.stringify(text)) + attachmentBytes > 60 * 1024 * 1024) {
      throw error('acp_input_limit', 'Claude Code ACP 的聊天与附件超过本轮大小限制，本次尚未发送。');
    }
    await assertWorkspace?.();
    if (signal?.aborted) throw cancelled();
    beforeDispatch?.({ agentSessionId });

    const turnSignal = new AbortController();
    const turn = runtime.startTurn({
      handle, text,
      attachments: attachments.map(file => ({ mediaType: file.media.mime, data: file.bytes.toString('base64') })),
      requestId: sessionKey + ':' + crypto.randomUUID(), mode: 'prompt', signal: turnSignal.signal, assertActive, timeoutMs,
      async onPermissionRequest(request, context) {
        const requested = request.raw;
        if (requested.sessionId !== agentSessionId || !Array.isArray(requested.options) || requested.options.length > 20
          || requested.options.some(item => typeof item?.optionId !== 'string' || !item.optionId.trim() || item.optionId.length > 200)
          || new Set(requested.options.map(item => item.optionId)).size !== requested.options.length) {
          denialCount++;
          return { outcome: 'cancel' };
        }
        const stopSignal = signal ? AbortSignal.any([signal, context.signal]) : context.signal;
        const withinWorkspace = async () => {
          if (!claudePrivateChat) return true;
          try { await assertWorkspace?.(); }
          catch { return false; }
          return claudeFileIsInWorkspace(workspace, requested);
        };
        const option = !stopSignal.aborted && await withinWorkspace() && await requestPermission?.(requested, stopSignal);
        const allowed = requested.options.find(item => item.kind === 'allow_once' && item.optionId === option);
        if (allowed && await withinWorkspace() && !stopSignal.aborted) return { outcome: 'selected', optionId: allowed.optionId };
        denialCount++;
        const deny = requested.options.find(item => item.kind === 'reject_once');
        return !stopSignal.aborted && deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancel' };
      },
    });
    const interrupt = () => turnSignal.abort(signal.reason);
    signal?.addEventListener('abort', interrupt, { once: true });
    if (signal?.aborted) interrupt();
    let body = '';
    let bytes = 0;
    try {
      emit('waiting');
      for await (const event of turn.events) {
        if (event.type === 'tool_call') {
          emit('waiting');
        } else if (event.type === 'text_delta' && event.stream !== 'thought') {
          bytes += Buffer.byteLength(event.text);
          if (bytes > maxBytes) {
            turnSignal.abort();
            await turn.result;
            throw error('output_limit', 'ACP 助手的输出超过上限。');
          }
          body += event.text;
          emit('writing', redact(body));
        }
      }
      const result = await turn.result;
      if (signal?.aborted && result.status === 'cancelled' && result.stopReason === 'cancelled') throw cancelled();
      if (result.status !== 'completed' || result.stopReason !== 'end_turn' || !body.trim()) {
        if (signal?.aborted) throw error('acp_result_unknown', '已停止本机助手，原运行结果待核查。');
        if (result.status === 'failed' &&
            /authentication required|authentication failed|invalid_key|auth_required/i.test(
              [result.error.code, result.error.detailCode, result.error.message].filter(Boolean).join(' '))) {
          throw error('authentication_required', 'Claude Code 当前登录或网关认证未通过，请在原助手中检查账号和连接配置。');
        }
        throw failed();
      }
    } finally {
      signal?.removeEventListener('abort', interrupt);
    }
    const markdown = redact(body.trim());
    const conversationReceipt = { agentSessionId, resumable: previous?.resumable || resumable,
      body: markdown, sha256: digest(markdown) };
    return { markdown, conversationReceipt, identity: { agentId: launch.agentId, version: launch.version || null, protocol: 'acp', ...(model ? { model } : {}) },
      verification: { scope: 'acp_text_output', externalEffectsVerified: false, permissionsDenied: denialCount } };
  } finally {
    try {
      await runtime.shutdown();
      if ((await Promise.all([...owned].map(ownedACPProcessGroupAlive))).some(Boolean) || await ownedACPChildrenAlive(directory)) {
        throw stoppedUnknown();
      }
      await unlink(receiptPath).catch(cause => { if (cause.code !== 'ENOENT') throw stoppedUnknown(); });
    } catch { throw stoppedUnknown(); }
  }
}
