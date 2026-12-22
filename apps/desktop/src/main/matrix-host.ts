import type { MatrixGroupRunScope } from "../../../personal/src/matrix-group-contract";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { BrowserWindow, dialog, ipcMain, net, safeStorage, session, type IpcMainEvent } from "electron";
import { matrixMediaLimit, type MatrixAgentCommand, type MatrixCommand, type MatrixSnapshot } from "../../../personal/src/matrix-contract";
import type { FederatedAgentDirectorySnapshot, FederatedRoomAgents } from "../../../personal/src/federated-agent-contract";
import type { FederatedAgentCommand, FederatedReply } from "./personal-host";
import type { FederatedAuthoritySnapshot, FederatedRoomAuthority, FederatedSourceOwner, MatrixAgentAuthority } from "../shared/matrix-agent-authority";
import { wireAgentDirectory, wireFriendAgentDirectory, type AgentDeviceIncoming, type AgentDeviceReceipt, type AgentDeviceSend } from "../shared/matrix-agent-device";
import {
  MATRIX_IPC, isManagedMatrixAccountKey, isMatrixAgentCommand, isMatrixMessageId, matrixKeyFileLimit, readMatrixCommand, readMatrixHome, readMxid, sameMatrixOwnAgentScope,
  type ManagedMatrixAccount, type ManagedMatrixSession, type MatrixCryptoSession, type MatrixRuntimeCommand, type MatrixRuntimeResult, type MatrixSessionRecord, type MatrixShareDraft,
} from "../shared/federated-matrix";
import type { OfficialWelcomeRoom } from "../shared/official-welcome";
import { isLoopbackHost } from "../../../personal/src/loopback.mjs";
import { isTrustedDocument } from "../shared/personal-api";
import { DesktopStorage } from "./storage";
import { desktopLocale, t } from "../shared/locale";

const scheme = "agentroom-matrix";
const sessionFile = "matrix-session.bin";
const waitingAgents = (): FederatedRoomAgents => ({ ready: false, cards: [], candidates: [], shared: null, outgoing: [], requests: [], grants: [], artifacts: [], identityRequests: [], identityOutbox: [] });
type VerifiedRoom = Extract<FederatedRoomAuthority, { state: "verified" }>;
type MediaCommand = Extract<MatrixCommand, { action: "media-send" | "media-preview" | "media-save" }>;
type KeyFileCommand = Extract<MatrixCommand, { action: "keys-import" | "keys-export" }>;
type SavedMatrixSession = MatrixSessionRecord & { managedAccountKey?: string };
type ManagedMatrixBridge = { account(): Promise<ManagedMatrixAccount>; open(deviceId: string): Promise<ManagedMatrixSession> };
const signedOut = (): MatrixSnapshot => ({ state: "signed-out", rooms: [] });

async function readEncryptedKeys(path: string): Promise<string> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || !info.size || info.size > matrixKeyFileLimit) throw new Error();
      const chunks: Buffer[] = [];
      for await (const chunk of file.createReadStream({ end: matrixKeyFileLimit, autoClose: false })) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      if (!buffer.length || buffer.length > matrixKeyFileLimit) throw new Error();
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } finally { await file.close(); }
  } catch {
    throw new Error(t("matrixsetup.error.roomKeysUnreadable"));
  }
}

function readCryptoSession(value: unknown): MatrixCryptoSession {
  const stored = value as MatrixCryptoSession | undefined;
  if (!stored || typeof stored.deviceId !== "string" || !stored.deviceId ||
      typeof stored.storagePassword !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(stored.storagePassword)) {
    throw new Error(t("matrixsetup.error.sessionRestoreFailed"));
  }
  return {
    homeserver: readMatrixHome(stored.homeserver), userId: readMxid(stored.userId),
    deviceId: stored.deviceId, storagePassword: stored.storagePassword,
  };
}

function readSession(value: unknown): SavedMatrixSession {
  const stored = value as SavedMatrixSession | undefined;
  if (!stored || typeof stored.accessToken !== "string" || !stored.accessToken ||
      (stored.managedAccountKey !== undefined && !isManagedMatrixAccountKey(stored.managedAccountKey))) {
    throw new Error(t("matrixsetup.error.sessionRestoreFailed"));
  }
  return {
    ...readCryptoSession(stored), accessToken: stored.accessToken,
    ...(stored.managedAccountKey && { managedAccountKey: stored.managedAccountKey }),
  };
}

interface PendingRequest {
  resolve(result: MatrixRuntimeResult | { error: string }): void;
  reject(error: Error): void;
}

export class MatrixHost {
  private readonly documentUrl: string;
  private readonly developmentOrigin?: string;
  private readonly partition: Electron.Session;
  private readonly storage: DesktopStorage;
  private readonly sessionPath: string;
  private window?: BrowserWindow;
  private initializing?: Promise<void>;
  private readonly pending = new Map<string, PendingRequest>();
  private operations = Promise.resolve();
  private mediaTransfers = new Set<AbortController>();
  private activeOrigin?: string;
  private persistedSession?: SavedMatrixSession;
  private activeManagedKey?: string;
  private managedEpoch = 0;
  private managedAgentFence = Promise.resolve();
  private online = true;
  private agentAccount?: Pick<MatrixSessionRecord, "userId" | "deviceId">;
  private agentAuthority?: MatrixAgentAuthority;
  private authoritySequence = 0;
  private authorityEpoch = 0;
  private ownerLeaseDeadline = 0;
  private signingOut = false;
  // Snapshot retries deduplicate within this publisher. After a restart, a new
  // snapshot must reach the peer even if the server acknowledged an older one.
  private readonly sharePublisherId = randomUUID();
  private readonly sharedTransactions = new Map<string, string>();
  private directoryEpoch = 0;
  private directoryWrites = 0;
  private readonly directorySends = new Set<AbortController>();
  private syncingShares = false;
  private readonly promotingShares = new Set<string>();
  private proofTimer?: ReturnType<typeof setTimeout>;
  private proofInterval?: ReturnType<typeof setInterval>;
  private refreshingProof = false;
  private readonly groupConsentWrites = new Set<string>();
  private readonly groupReplyPublishes = new Map<string, AbortController>();
  private ownReplyTimer?: ReturnType<typeof setTimeout>;
  private ownReplyFlush?: AbortController;
  private ownReplyRefresh = false;
  private ownPreparedAwaitingEcho = false;
  private ownReplyFailures = new Map<string, NonNullable<MatrixSnapshot["ownAgentFailures"]>>();
  private refreshAgain = false;

  constructor(private readonly userData: string, devUrl: string | undefined, private readonly onChanged: () => void,
    private readonly replaceAgentAuthority?: (proof: FederatedAuthoritySnapshot) => Promise<unknown>,
    private readonly admitAgentPacket?: (packet: AgentDeviceIncoming) => Promise<boolean>,
    private readonly agentAction?: <C extends FederatedAgentCommand>(command: C) => Promise<FederatedReply[C["action"]]>,
    private readonly managedMatrix?: ManagedMatrixBridge, private readonly welcomeRoom?: OfficialWelcomeRoom) {
    this.storage = new DesktopStorage(userData, sessionFile);
    this.sessionPath = join(userData, sessionFile);
    this.documentUrl = devUrl ? new URL("matrix/index.html", `${devUrl.replace(/\/+$/, "")}/`).href
      : `${scheme}://runtime/matrix/index.html`;
    this.developmentOrigin = devUrl ? new URL(devUrl).origin : undefined;
    this.partition = session.fromPartition("persist:agentroom-matrix");
    this.partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    this.partition.setPermissionCheckHandler(() => false);
    this.partition.protocol.handle(scheme, request => this.loadAsset(request));
    this.partition.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url);
      const application = url.protocol === `${scheme}:` && url.hostname === "runtime"
        || Boolean(this.developmentOrigin && url.origin === this.developmentOrigin);
      const homeserver = Boolean(this.activeOrigin && url.origin === this.activeOrigin && url.pathname.startsWith("/_matrix/"));
      callback({ cancel: !application && !homeserver });
    });
    this.partition.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== "mainFrame" || !isTrustedDocument(details.url, this.documentUrl)) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      callback({ responseHeaders: { ...details.responseHeaders,
        "Content-Security-Policy": [this.documentCsp()] } });
    });
    ipcMain.on(MATRIX_IPC.result, this.receive);
    ipcMain.on(MATRIX_IPC.signal, this.signal);
    ipcMain.on(MATRIX_IPC.authorityChanged, this.authorityChanged);
    ipcMain.on(MATRIX_IPC.deviceInboxChanged, this.deviceInboxChanged);
    ipcMain.on(MATRIX_IPC.locale, this.locale);
    if (replaceAgentAuthority) this.proofInterval = setInterval(() => this.recheckAgentAuthority(), 12_000);
  }

  private documentCsp() {
    // Chromium's CSP source grammar does not accept IPv6 host literals.
    // The session network filter and SDK fetch still pin the chosen Matrix origin.
    const connection = ["'self'", "https:", "http:"];
    return ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", `connect-src ${connection.join(" ")}`,
      "worker-src 'self' blob:", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'"].join("; ");
  }

  private async loadAsset(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.hostname !== "runtime" ||
        !(url.pathname === "/matrix/index.html" || /^\/assets\/[A-Za-z0-9_.-]+$/.test(url.pathname))) {
      return new Response("Not found", { status: 404 });
    }
    const asset = pathToFileURL(join(__dirname, "../renderer", url.pathname.slice(1))).href;
    const response = await net.fetch(asset, { bypassCustomProtocolHandlers: true });
    if (url.pathname !== "/matrix/index.html") return response;
    const headers = new Headers(response.headers);
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Content-Security-Policy", this.documentCsp());
    return new Response(response.body, { status: response.status, headers });
  }

  private trusted(event: IpcMainEvent) {
    return this.online && this.window && event.sender === this.window.webContents &&
      event.senderFrame === this.window.webContents.mainFrame && isTrustedDocument(event.senderFrame.url, this.documentUrl);
  }

  private locale = (event: IpcMainEvent) => {
    event.returnValue = this.trusted(event) ? desktopLocale() : null;
  };

  /** The Matrix runtime has no language owner of its own; it follows the main process. */
  notifyLocale(locale: string) {
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send(MATRIX_IPC.localeChanged, locale);
  }

  private receive = (event: IpcMainEvent, id: string, result: MatrixRuntimeResult | { error: string }) => {
    if (this.trusted(event)) this.pending.get(id)?.resolve(result);
  };

  private signal = (event: IpcMainEvent) => {
    if (!this.trusted(event)) return;
    this.onChanged();
    this.queueOwnAgentReplies(this.ownPreparedAwaitingEcho ? 500 : 1000);
  };

  private authorityChanged = (event: IpcMainEvent, kind: unknown) => {
    if (!this.trusted(event) || this.signingOut || (kind !== "rooms" && kind !== "owner")) return;
    this.authorityEpoch++;
    if (this.agentAuthority?.owner && (kind === "owner" || this.agentAuthority.channels.length || this.agentAuthority.groups?.length)) {
      void this.pauseAgentAuthority(kind === "owner").catch(() => {});
    }
    this.recheckAgentAuthority();
  };

  private deviceInboxChanged = (event: IpcMainEvent) => {
    if (this.trusted(event)) this.recheckAgentAuthority();
  };

  recheckAgentAuthority() {
    if (!this.online || this.signingOut || !this.replaceAgentAuthority || !this.agentAccount || !this.window || this.proofTimer) return;
    this.proofTimer = setTimeout(() => {
      this.proofTimer = undefined;
      void this.refreshAgentAuthority().catch(() => { /* The last lease expires if the utility is unavailable. */ });
    }, 150);
  }

  async changeAgentVisibility<T>(write: (epoch: number) => Promise<T>): Promise<T> {
    const epoch = ++this.directoryEpoch;
    this.directoryWrites++;
    for (const controller of this.directorySends) controller.abort();
    this.sharedTransactions.clear();
    const win = this.window;
    let restore = false;
    try {
      if (win && !win.isDestroyed()) {
        try { await this.send({ action: "agent-directory-fence" }, AbortSignal.timeout(2500)); }
        catch {
          if (this.window === win && !win.isDestroyed()) { win.destroy(); restore = true; }
        }
      }
      return await write(epoch);
    }
    finally {
      this.directoryWrites--;
      if (restore && this.online && !this.signingOut) void this.startSaved().catch(() => {});
      else this.recheckAgentAuthority();
    }
  }

  private async refreshAgentAuthority() {
    if (this.refreshingProof) { this.refreshAgain = true; return; }
    const account = this.agentAccount;
    const win = this.window;
    const epoch = this.authorityEpoch;
    if (!account || !win || !this.online || this.signingOut) return;
    this.refreshingProof = true;
    try {
      const reply = await this.send({ action: "agent-authority" }).catch(() => undefined);
      const proof = reply?.agentAuthority;
      if (this.agentAccount !== account || this.window !== win || !this.online || this.signingOut || epoch !== this.authorityEpoch) return;
      if (proof?.owner?.ownerMxid === account.userId && proof.owner.sourceDeviceId === account.deviceId && proof.validUntil > Date.now()) {
        await this.applyAgentAuthority(proof);
        void this.syncAgentShares(proof, epoch, reply?.shareDrafts ?? []).catch(() => {});
        const acknowledged: string[] = [];
        for (const inbox of reply?.agentPackets ?? []) {
          if (this.window !== win || this.signingOut || epoch !== this.authorityEpoch || proof.validUntil <= Date.now()) break;
          if (await this.admitAgentPacket?.(inbox.packet).catch(() => false)) acknowledged.push(inbox.inboxId);
        }
        if (acknowledged.length && this.window === win && this.agentAccount === account) {
          await this.send({ action: "agent-device-ack", inboxIds: acknowledged });
          this.onChanged();
          this.recheckAgentAuthority();
        }
      } else if (this.agentAuthority?.channels.length || this.agentAuthority?.groups?.length) {
        await this.pauseAgentAuthority();
      }
    } finally {
      this.refreshingProof = false;
      if (this.refreshAgain) { this.refreshAgain = false; this.recheckAgentAuthority(); }
    }
  }

  private async applyAgentAuthority(proof: MatrixAgentAuthority) {
    const sequence = ++this.authoritySequence;
    this.agentAuthority = proof;
    if (proof.owner) this.ownerLeaseDeadline = Math.max(this.ownerLeaseDeadline, proof.validUntil);
    await this.replaceAgentAuthority?.({ ...proof, sequence });
    if (!proof.owner && this.authoritySequence === sequence) this.ownerLeaseDeadline = 0;
    if (proof.owner && this.authoritySequence === sequence && proof.groups?.some(group => group.state === "verified" && group.publicParticipation))
      this.queueOwnAgentReplies();
  }

  private async pauseAgentAuthority(logout = false) {
    const observedAt = Date.now();
    await this.applyAgentAuthority({ owner: logout ? null : this.agentAuthority?.owner ?? null,
      observedAt, validUntil: observedAt + 12_000, channels: [] });
  }

  private async endAgentAuthority() {
    const expiration = this.ownerLeaseDeadline;
    this.authorityEpoch++;
    this.agentAccount = undefined;
    if (expiration <= Date.now()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const expired = new Promise<void>(resolve => { timer = setTimeout(resolve, Math.max(0, expiration - Date.now())); });
      await Promise.race([this.pauseAgentAuthority(true).catch(() => expired), expired]);
    } finally { clearTimeout(timer); }
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(operation);
    this.operations = result.then(() => {}, () => {});
    return result;
  }

  workspaceMatrixConnection(publicOrigin?: string) {
    try {
      const session = this.savedSession();
      if (!session || session.managedAccountKey || this.agentAccount?.userId !== session.userId ||
          this.agentAccount?.deviceId !== session.deviceId || this.activeOrigin !== session.homeserver) return undefined;
      const url = new URL(session.homeserver);
      if (publicOrigin && isLoopbackHost(url.hostname)) {
        const publicUrl = new URL(readMatrixHome(publicOrigin));
        const serverName = session.userId.slice(session.userId.indexOf(":") + 1);
        if (publicUrl.protocol !== "https:" || publicUrl.host !== serverName) return undefined;
        return { origin: publicUrl.origin, userId: session.userId };
      }
      if (url.protocol !== "https:" || url.origin !== session.homeserver) return undefined;
      return { origin: url.origin, userId: session.userId };
    } catch { return undefined; }
  }

  private savedSession() {
    if (!existsSync(this.sessionPath)) this.persistedSession = undefined;
    else this.persistedSession ??= readSession(this.storage.loadSession());
    return this.persistedSession;
  }

  private saveSession(saved: SavedMatrixSession) {
    this.storage.saveSession(saved);
    if (!existsSync(this.sessionPath)) throw new Error(t("matrixsetup.error.sessionSaveFailed"));
    this.persistedSession = saved;
  }

  private clearSession() {
    this.storage.clearSession();
    this.persistedSession = undefined;
  }

  private recoveryStorage(saved: SavedMatrixSession) {
    const { managedAccountKey, homeserver, userId } = saved;
    const binding = createHash("sha256").update(JSON.stringify([managedAccountKey, homeserver, userId])).digest("hex");
    const file = `matrix-crypto-${binding}.bin`;
    return { storage: new DesktopStorage(this.userData, file), path: join(this.userData, file), binding };
  }

  private recoveredCrypto(saved: SavedMatrixSession): MatrixCryptoSession | undefined {
    const { storage, path, binding } = this.recoveryStorage(saved);
    if (!existsSync(path)) return;
    const record = storage.loadSession() as { binding?: unknown; crypto?: unknown } | null;
    if (record?.binding !== binding) throw new Error(t("matrixsetup.error.oldDeviceKeysUnreadable"));
    const crypto = readCryptoSession(record.crypto);
    if (crypto.homeserver !== saved.homeserver || crypto.userId !== saved.userId) throw new Error(t("matrixclient.error.roomKeysAccountMismatch"));
    return crypto;
  }

  private keepCryptoSource(saved: SavedMatrixSession) {
    const { storage, path, binding } = this.recoveryStorage(saved);
    if (!safeStorage.isEncryptionAvailable()) throw new Error(t("matrixsetup.error.secureStoreUnavailable"));
    storage.saveSession({ binding, crypto: readCryptoSession(saved) });
    if (!existsSync(path)) throw new Error(t("matrixsetup.error.localKeysNotRetained"));
  }

  private async managedAccount(epoch = this.managedEpoch) {
    const reply = await this.managedMatrix?.account();
    if (!reply || (reply.accountKey !== null && !isManagedMatrixAccountKey(reply.accountKey))) {
      throw new Error(t("matrixsetup.error.pileInAccountUnverifiable"));
    }
    if (!this.online || epoch !== this.managedEpoch) throw new Error(t("matrixconversations.error.accountChanged"));
    return reply.accountKey;
  }

  private suspendManagedRuntime() {
    if (!this.activeManagedKey) return false;
    this.activeManagedKey = undefined;
    this.activeOrigin = undefined;
    for (const transfer of this.mediaTransfers) transfer.abort();
    this.managedEpoch++;
    this.stopOwnAgentReplies();
    for (const controller of this.directorySends) controller.abort();
    this.sharedTransactions.clear();
    this.managedAgentFence = this.endAgentAuthority();
    this.window?.destroy();
    this.onChanged();
    return true;
  }

  private async revokeManagedDevice(saved: MatrixSessionRecord) {
    try {
      const reply = await net.fetch(`${saved.homeserver}/_matrix/client/v3/logout`, {
        method: "POST", headers: { Authorization: `Bearer ${saved.accessToken}`, "Content-Type": "application/json" }, body: "{}",
        credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4_000), bypassCustomProtocolHandlers: true,
      });
      await reply.body?.cancel().catch(() => {});
      return reply.ok || reply.status === 401;
    } catch { return false; }
  }

  private async retireManagedSession(saved: SavedMatrixSession) {
    this.suspendManagedRuntime();
    let keysRetained = true;
    try {
      // An older build may have saved only the session. Keep an existing source if a transfer was interrupted.
      if (!this.recoveredCrypto(saved)) this.keepCryptoSource(saved);
    } catch { keysRetained = false; }
    this.clearSession();
    const [revoked] = await Promise.all([this.revokeManagedDevice(saved), this.managedAgentFence]);
    return { revoked, keysRetained };
  }

  private async verifiedSession(saved: SavedMatrixSession | undefined) {
    if (!saved?.managedAccountKey) return saved;
    let current: string | null;
    try { current = await this.managedAccount(); }
    catch (error) { this.suspendManagedRuntime(); throw error; }
    if (current === saved.managedAccountKey) return saved;
    await this.retireManagedSession(saved);
  }

  friendsAccountChanged(): Promise<void> {
    if (!this.suspendManagedRuntime()) this.managedEpoch++;
    return this.serialize(async () => {
      if (!this.online) return;
      const saved = this.savedSession();
      if (!saved?.managedAccountKey) return;
      try { await this.verifiedSession(saved); }
      finally { this.onChanged(); }
    });
  }

  pauseManagedSession() {
    this.suspendManagedRuntime();
  }

  private async validateActiveManagedAccount() {
    const expected = this.activeManagedKey;
    if (!expected) return;
    let current: string | null;
    try { current = await this.managedAccount(); }
    catch (error) { this.suspendManagedRuntime(); throw error; }
    if (current === expected) return;
    void this.friendsAccountChanged().catch(() => {});
    throw new Error(t("matrixconversations.error.accountChanged"));
  }

  private async connectManaged(isTrustedParent?: () => boolean) {
    if (!this.managedMatrix) throw new Error(t("desktopstatus.matrix.managedUnavailable"));
    if (!safeStorage.isEncryptionAvailable()) throw new Error(t("matrixsetup.error.secureStoreUnavailable"));
    if (isTrustedParent && !isTrustedParent()) throw new Error(t("matrixsetup.error.windowChanged"));
    const epoch = this.managedEpoch;
    const key = await this.managedAccount(epoch);
    if (key === null) throw new Error(t("matrixsetup.error.pileInSignInFirst"));
    const deviceId = randomBytes(16).toString("hex").toUpperCase();
    const minted = await this.managedMatrix.open(deviceId);
    const saved = readSession({ ...minted, managedAccountKey: minted.accountKey, storagePassword: randomBytes(32).toString("base64url") });
    try {
      const current = await this.managedAccount(epoch);
      if (minted.accountKey !== key || saved.deviceId !== deviceId || current !== key) {
        throw new Error(t("matrixsetup.error.pileInAccountReconnect"));
      }
      if (isTrustedParent && !isTrustedParent()) throw new Error(t("matrixsetup.error.windowChanged"));
      this.saveSession(saved);
    } catch (error) {
      void this.revokeManagedDevice(saved);
      throw error;
    }
    return saved;
  }

  private async launch(saved?: SavedMatrixSession) {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        session: this.partition, preload: join(__dirname, "../preload/matrix.js"),
        sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
        backgroundThrottling: false,
      },
    });
    this.window = win;
    this.activeManagedKey = saved?.managedAccountKey;
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.webContents.on("will-frame-navigate", event => { if (!event.isMainFrame) event.preventDefault(); });
    win.webContents.on("render-process-gone", () => { if (!win.isDestroyed()) win.destroy(); });
    win.on("closed", () => {
      if (this.window === win) {
        this.window = undefined;
        if (this.activeManagedKey) {
          this.activeManagedKey = undefined;
          this.activeOrigin = undefined;
          this.managedEpoch++;
        }
        this.stopOwnAgentReplies();
        this.authorityEpoch++;
        if (this.online && this.agentAccount) void this.pauseAgentAuthority().catch(() => {});
        this.agentAccount = undefined;
      }
      for (const pending of this.pending.values()) pending.reject(new Error(t("matrixsetup.error.backendClosed")));
      this.pending.clear();
    });
    try {
      await win.loadURL(this.documentUrl);
      if (!this.online || this.window !== win || win.isDestroyed()) throw new Error(t("matrixsetup.error.accountClosedRetry"));
      if (saved) {
        this.activeOrigin = saved.homeserver;
        const { managedAccountKey, ...session } = saved;
        const previousCrypto = managedAccountKey ? this.recoveredCrypto(saved) : undefined;
        await this.send({ action: "restore", session, welcomeRoom: this.welcomeRoom,
          ...(previousCrypto && previousCrypto.deviceId !== session.deviceId && { previousCrypto }) });
        if (managedAccountKey) await this.validateActiveManagedAccount();
        if (!this.online || this.window !== win || win.isDestroyed()) throw new Error(t("matrixsetup.error.accountClosedRetry"));
        if (managedAccountKey && previousCrypto?.deviceId !== session.deviceId) this.keepCryptoSource(saved);
        this.agentAccount = { userId: saved.userId, deviceId: saved.deviceId };
        this.recheckAgentAuthority();
        this.queueOwnAgentReplies();
      }
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  }

  private async ensure(saved?: SavedMatrixSession) {
    if (this.initializing) return this.initializing;
    if (this.window && !this.window.isDestroyed()) return;
    this.initializing = this.launch(saved).finally(() => { this.initializing = undefined; });
    return this.initializing;
  }

  private async send(command: MatrixRuntimeCommand, signal?: AbortSignal): Promise<MatrixRuntimeResult> {
    const win = this.window;
    if (!win || win.isDestroyed()) throw new Error(t("matrixsetup.error.backendNotReady"));
    if (this.activeManagedKey) {
      await this.validateActiveManagedAccount();
      if (this.window !== win || win.isDestroyed()) throw new Error(t("matrixclient.error.accountChanged"));
    }
    const id = randomUUID();
    signal?.throwIfAborted();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      if (!win.isDestroyed()) win.webContents.send(MATRIX_IPC.cancel, id);
      this.pending.get(id)?.reject(new Error(t("matrixsetup.error.actionStopped")));
    };
    try {
      const reply = await new Promise<MatrixRuntimeResult | { error: string }>((resolve, reject) => {
        timeout = setTimeout(() => {
          if (!win.isDestroyed()) win.webContents.send(MATRIX_IPC.cancel, id);
          reject(new Error(t("matrixsetup.error.actionTimeout")));
        }, command.action.startsWith("media-") ? 90_000 : 45_000);
        this.pending.set(id, { resolve, reject });
        signal?.addEventListener("abort", cancel, { once: true });
        win.webContents.send(MATRIX_IPC.command, id, command);
      });
      if (!reply || "error" in reply) throw new Error(reply?.error || t("matrixsetup.error.backendNoReply"));
      return reply;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      this.pending.delete(id);
    }
  }

  async publishAgentReceipt(receipt: AgentDeviceReceipt, signal: AbortSignal) {
    const deadline = this.agentAuthority;
    if (!this.online || this.signingOut || !deadline?.owner || deadline.validUntil <= Date.now() ||
        receipt.owner.ownerMxid !== deadline.owner.ownerMxid || receipt.owner.sourceDeviceId !== deadline.owner.sourceDeviceId ||
        receipt.owner.sourceGeneration !== deadline.owner.sourceGeneration) throw new Error(t("matrixsetup.error.agentReceiptSourceChanged"));
    const { deviceAck } = await this.send({ action: "agent-device-receipt", receipt }, signal);
    if (deviceAck?.transactionId !== receipt.transactionId ||
        (receipt.roomReply ? !isMatrixMessageId(deviceAck.eventId) : deviceAck.eventId !== `olm:${receipt.transactionId}`)) throw new Error(t("matrixsetup.error.agentReceiptUnconfirmed"));
    return deviceAck;
  }

  async checkGroupAgentDispatch(scope: MatrixGroupRunScope, signal: AbortSignal) {
    const account = this.agentAccount, epoch = this.authorityEpoch;
    const { roomId, sourceDeviceId, target: { ownerMxid, agentId } } = scope;
    const consentKey = JSON.stringify([roomId, ownerMxid, sourceDeviceId, agentId]);
    const current = () => {
      const proof = this.agentAuthority;
      return this.online && !this.signingOut && !signal.aborted && account === this.agentAccount &&
        account?.userId === ownerMxid && account.deviceId === sourceDeviceId && epoch === this.authorityEpoch &&
        proof?.owner?.ownerMxid === ownerMxid && proof.owner.sourceDeviceId === sourceDeviceId &&
        proof.validUntil > Date.now() && !this.groupConsentWrites.has(consentKey);
    };
    if (!current()) return false;
    const result = await this.send({ action: "matrix-group-before-dispatch", scope }, signal);
    return current() && result.groupDispatchApproved === true;
  }

  private async publishDevicePacket(delivery: AgentDeviceSend, signal = AbortSignal.timeout(18_000)) {
    const { deviceAck } = await this.send({ action: "agent-device-send", delivery }, signal);
    if (deviceAck?.eventId !== `olm:${delivery.envelope.transactionId}` || deviceAck.transactionId !== delivery.envelope.transactionId) {
      throw new Error(t("matrixsetup.error.agentMessageUnconfirmed"));
    }
  }

  private async sendAgentDirectory(owner: FederatedSourceOwner, edge: VerifiedRoom, directory: FederatedAgentDirectorySnapshot, epoch: number, directoryEpoch: number) {
    if (!directory.revision || this.directoryWrites || directoryEpoch !== this.directoryEpoch || epoch !== this.authorityEpoch || this.signingOut) return;
    const current = await this.agentAction?.({ action: "directory", withFolderSupport: true, owner, scope: { ownerMxid: owner.ownerMxid, peerMxid: edge.peerMxid, roomId: edge.roomId } });
    if (!current || current.revision !== directory.revision) return;
    const { folderAgents, ...cards } = current;
    const base = wireFriendAgentDirectory(cards);
    const full = { kind: "directory" as const, ...wireAgentDirectory(cards), ...(folderAgents?.length ? { folderAgents } : {}), delegation: true as const, ownerReadable: true as const, roomReplies: true as const };
    const needsBase = full.identityFiles || full.directory.cards.some(card => card.skills.length);
    const variants = edge.friendshipOnly ? [base, { ...base, kind: "directory" as const, ownerReadable: true as const, roomReplies: true as const }] :
      needsBase ? [base, full] : [full];
    const interval = Math.floor(Date.now() / 120_000);
    for (const wire of variants) {
      if (this.directoryWrites || directoryEpoch !== this.directoryEpoch || epoch !== this.authorityEpoch || this.signingOut) return;
      const key = `${wire.kind}:${edge.roomId}`;
      const transactionId = createHash("sha256").update(JSON.stringify([this.sharePublisherId, owner, key, edge.channelGeneration, edge.peerDeviceIds, interval, wire])).digest("hex");
      if (this.sharedTransactions.get(key) === transactionId) continue;
      const controller = new AbortController();
      this.directorySends.add(controller);
      try {
        await this.publishDevicePacket({ owner, peerIdentityKey: edge.peerIdentityKey,
          envelope: { version: 1, transactionId, addressedTo: edge.peerMxid, createdAt: interval * 120_000, roomId: edge.roomId,
            membershipGeneration: edge.membershipGeneration, channelGeneration: edge.channelGeneration, ...wire } },
        AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)]));
        if (!controller.signal.aborted) this.sharedTransactions.set(key, transactionId);
      } finally { this.directorySends.delete(controller); }
    }
  }

  private async syncAgentShares(proof: MatrixAgentAuthority, epoch: number, drafts: MatrixShareDraft[]) {
    if (this.syncingShares || this.directoryWrites || !proof.owner || !this.agentAction) return;
    this.syncingShares = true;
    const owner = proof.owner;
    const directoryEpoch = this.directoryEpoch;
    const current = () => !this.signingOut && this.authorityEpoch === epoch && this.directoryEpoch === directoryEpoch && proof.validUntil > Date.now();
    try {
      await this.agentAction({ action: "profile-list", ownerMxid: owner.ownerMxid });
      const deliveries = await this.agentAction({ action: "delegation-outbox", owner }).catch(() => []);
      for (const delivery of deliveries ?? []) {
        if (!current()) return;
        const { envelope } = delivery;
        if (envelope.kind !== "delegated-call") continue;
        try {
          await this.publishDevicePacket(delivery);
          await this.agentAction({ action: "device-call-sent", owner, scope: { ownerMxid: owner.ownerMxid,
            roomId: envelope.roomId, peerMxid: envelope.addressedTo }, requestId: envelope.requestId });
        } catch { /* Reconcile the same request on the next verified sync. */ }
      }
      for (const edge of proof.channels) {
        if (!current()) return;
        if (edge.state !== "verified") continue;
        try {
          const scope = { ownerMxid: owner.ownerMxid, roomId: edge.roomId, peerMxid: edge.peerMxid };
          const draft = drafts.find(item => item.roomId === edge.roomId && item.peerMxid === edge.peerMxid && item.receiptId === edge.channelGeneration);
          let directory = await this.agentAction({ action: "directory", owner, scope, includeDefaults: !draft });
          if (draft) {
            if (this.signingOut || this.authorityEpoch !== epoch || this.directoryEpoch !== directoryEpoch) return;
            this.promotingShares.add(edge.roomId);
            try {
              directory = await this.agentAction({ action: "apply-invitation-directory", owner, scope, receiptId: edge.channelGeneration,
                selections: draft.selections, showAllFriendProfiles: draft.showAllFriendProfiles });
            } finally {
              this.promotingShares.delete(edge.roomId);
            }
            if (this.signingOut || this.authorityEpoch !== epoch || this.directoryEpoch !== directoryEpoch) return;
            await this.send({ action: "agent-share-draft-ack", roomId: edge.roomId, receiptId: edge.channelGeneration,
              ...(draft.draftId ? { draftId: draft.draftId } : {}) });
          }
          const profile = await this.agentAction({ action: "profile-shared", owner, scope }).catch(() => undefined);
          if (!current()) return;
          if (profile?.epoch && profile.revision) {
            const interval = Math.floor(Date.now() / 300_000);
            const payload = { kind: "profile-card" as const, names: profile.cards.map(card => card.name) };
            const key = `${payload.kind}:${edge.roomId}`;
            const transactionId = createHash("sha256").update(JSON.stringify([this.sharePublisherId, key, owner, edge.peerMxid, edge.membershipGeneration,
              edge.channelGeneration, edge.peerDeviceIds, interval, profile.epoch, profile.revision, payload])).digest("hex");
            if (this.sharedTransactions.get(key) !== transactionId) {
              const controller = new AbortController();
              this.directorySends.add(controller);
              try {
                await this.publishDevicePacket({ owner, peerIdentityKey: edge.peerIdentityKey,
                  envelope: { version: 1, ...payload, transactionId, addressedTo: edge.peerMxid, createdAt: Date.now(),
                    roomId: edge.roomId, membershipGeneration: edge.membershipGeneration, channelGeneration: edge.channelGeneration,
                    profileEpoch: profile.epoch, profileRevision: profile.revision } },
                AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)]));
                if (!controller.signal.aborted) this.sharedTransactions.set(key, transactionId);
              } catch { /* Retry during the next verified sync. */ }
              finally { this.directorySends.delete(controller); }
            }
          }
          if (directory) await this.sendAgentDirectory(owner, edge, directory, epoch, directoryEpoch);
        } catch { /* The source directory is durable and may be retried on the next sync. */ }
      }
    } finally { this.syncingShares = false; }
  }

  callerProjectOwner(expected?: FederatedSourceOwner): FederatedSourceOwner | undefined {
    const proof = this.agentAuthority;
    if (!proof?.owner || this.signingOut || !this.online || proof.validUntil <= Date.now() ||
        this.agentAccount?.userId !== proof.owner.ownerMxid || this.agentAccount.deviceId !== proof.owner.sourceDeviceId) return undefined;
    if (expected && (expected.ownerMxid !== proof.owner.ownerMxid || expected.sourceDeviceId !== proof.owner.sourceDeviceId ||
        expected.sourceGeneration !== proof.owner.sourceGeneration)) return undefined;
    return proof.owner;
  }

  async bindCallerProject(owner: FederatedSourceOwner, directory: string): Promise<void> {
    if (!this.callerProjectOwner(owner) || !this.agentAction) throw new Error(t("desktopstatus.project.contextChanged"));
    await this.agentAction({ action: "register-caller-project", owner, directory });
  }

  private async requestAgent(command: MatrixAgentCommand, expectedAccount?: string, parent?: BrowserWindow, isTrustedParent?: () => boolean): Promise<MatrixSnapshot> {
    const { snapshot, shareDraft } = await this.send({ action: "timeline", roomId: command.roomId });
    const proof = this.agentAuthority;
    const edge = proof?.channels.find(channel => channel.roomId === command.roomId);
    const room = snapshot.rooms.find(item => item.id === command.roomId && item.kind === "contact" && item.accepted && item.membership === "join");
    if (this.signingOut || !this.agentAction || !room || !proof?.owner || proof.validUntil <= Date.now() || edge?.state !== "verified" || edge.peerMxid !== room.peerMxid) {
      this.recheckAgentAuthority();
      if (command.action === "agent-view") return { ...snapshot, agents: waitingAgents() };
      throw new Error(t("matrixsetup.error.friendAgentSyncing"));
    }
    const owner = proof.owner, epoch = this.authorityEpoch;
    const scope = { ownerMxid: owner.ownerMxid, roomId: edge.roomId, peerMxid: edge.peerMxid };
    const targetKey = "targetKey" in command ? command.targetKey : undefined;
    const groupRoomId = "groupRoomId" in command ? command.groupRoomId : undefined;
    const view = await this.agentAction({ action: "device-view", owner, scope, targetKey, groupRoomId });
    if (epoch !== this.authorityEpoch) {
      if (command.action === "agent-view") return { ...snapshot, agents: waitingAgents() };
      throw new Error(t("matrixsetup.error.friendOrDeviceChanged"));
    }
    const applicableDraft = shareDraft?.peerMxid === scope.peerMxid &&
      (shareDraft.preview ? shareDraft.receiptId === edge.channelGeneration : shareDraft.receiptId !== edge.channelGeneration) ? shareDraft : undefined;
    if (command.action === "agent-view") {
      if (targetKey || groupRoomId) return { ...snapshot, agents: view };
      const proposedShare = applicableDraft
        ? applicableDraft.selections.flatMap(({ agentId, skillIds, visibilityVersion }) => {
            const candidate = view.candidates.find(item => item.agentId === agentId && item.visibilityVersion === visibilityVersion);
            return candidate ? [{ agentId, skillIds: skillIds.filter(id => candidate.skills.some(skill => skill.id === id)) }] : [];
          }) : undefined;
      return { ...snapshot, agents: { ...view, ...(proposedShare ? { proposedShare } : {}) } };
    }
    switch (command.action) {
      case "agent-template-import": {
        const importedAgent = await this.agentAction({ action: "import-agent-template", owner, scope, input: command.input });
        return { ...snapshot, importedAgent };
      }
      case "agent-share": {
        const directory = await this.changeAgentVisibility(() => this.agentAction!({ action: "save-directory", owner, scope,
          input: { expectedVersion: command.expectedVersion, selections: command.selections, showAllFriendProfiles: command.showAllFriendProfiles } }));
        const directoryEpoch = this.directoryEpoch;
        if (command.selections !== undefined && shareDraft?.peerMxid === scope.peerMxid && epoch === this.authorityEpoch) {
          await this.send({ action: "agent-share-draft-ack", roomId: edge.roomId, receiptId: edge.channelGeneration,
            ...(shareDraft.draftId ? { draftId: shareDraft.draftId } : {}) });
        }
        await this.sendAgentDirectory(owner, edge, directory, epoch, directoryEpoch);
        break;
      }
      case "agent-share-one": {
        if (applicableDraft) throw new Error(t("matrixsetup.error.shareSettingsUnconfirmed"));
        const { expectedVersion, agentId, enabled } = command;
        const directory = await this.changeAgentVisibility(() => this.agentAction!({ action: "set-agent-sharing", owner, scope,
          input: { expectedVersion, agentId, enabled } }));
        await this.sendAgentDirectory(owner, edge, directory, epoch, this.directoryEpoch).catch(() => {
          throw new Error(t("matrixsetup.error.shareSettingsSaved"));
        });
        break;
      }
      case "agent-folder-review": {
        const { targetKey, requestId, choice, draftId } = command;
        if (!parent || !isTrustedParent?.() || expectedAccount !== owner.ownerMxid || !this.callerProjectOwner(owner)) throw new Error(t("matrixsetup.error.reopenFriendChat"));
        await this.agentAction({ action: "device-folder-review", owner, scope, targetKey, requestId, choice, draftId });
        break;
      }
      case "agent-call": {
        const { requestId, publicationId, targetKey, purpose, groupRoomId, ownerReadable } = command;
        let folderToken: string | undefined;
        if (command.folderProjectId) {
          const current = () => isTrustedParent?.() && expectedAccount === owner.ownerMxid &&
            epoch === this.authorityEpoch && this.callerProjectOwner(owner);
          const card = view.cards.find(item => item.targetKey === targetKey && item.publicationId === publicationId);
          if (!parent || !current() || !card?.callerFolder || !ownerReadable || edge.friendshipOnly) throw new Error(t("matrixsetup.error.reopenVerifiedFriendChat"));
          const offer = await this.agentAction({ action: "device-folder-offer", owner, scope, targetKey, projectId: command.folderProjectId });
          if (!current()) throw new Error(t("matrixsetup.error.deviceChanged"));
          const answer = await dialog.showMessageBox(parent, {
            type: "question", message: t("matrixsetup.dialog.fileRead.message"),
            detail: [offer.root, "", edge.peerMxid + " · " + card.name,
              offer.truncated ? t("matrixsetup.dialog.fileRead.truncated", { count: offer.count }) : t("matrixsetup.dialog.fileRead.full", { count: offer.count }),
              t("matrixsetup.dialog.fileRead.detail")].join("\n"),
            buttons: [t("matrixsetup.dialog.fileRead.allow"), t("common.cancel")], defaultId: 1, cancelId: 1,
          });
          if (answer.response !== 0) return { ...snapshot, agents: view, folderCancelled: true };
          if (!current()) throw new Error(t("matrixsetup.error.deviceChanged"));
          folderToken = offer.token;
        }
        const delivery = await this.agentAction({ action: "prepare-device-call", owner, scope, input: { requestId, publicationId, targetKey, purpose, groupRoomId, ownerReadable, ...(folderToken && { folderToken }) } });
        if (delivery) {
          await this.publishDevicePacket(delivery);
          await this.agentAction({ action: "device-call-sent", owner, scope, requestId });
        }
        break;
      }
      case "agent-ask-in-room": {
        const { text, transactionId, publicationId, replyTo, message } = command;
        const card = view.cards.find(item => item.publicationId === publicationId && item.targetKey === targetKey &&
          item.availability === "ready" && item.ownerReadable && item.roomReplies);
        if (!card || !view.ready) throw new Error(t("matrixsetup.error.friendAgentCannotReceive"));
        const sent = await this.send({ action: "friend-agent-room-question", transactionId, text, publicationId,
          name: card.name, ...(replyTo && { replyTo }), ...(message && { message }), scope: { owner, roomId: room.id, peerMxid: edge.peerMxid,
            channelGeneration: edge.channelGeneration, membershipGeneration: edge.membershipGeneration } });
        const roomEventId = sent.friendAgentRoomEventId;
        if (!isMatrixMessageId(roomEventId) || epoch !== this.authorityEpoch || this.signingOut) {
          throw new Error(t("matrixsetup.error.originalEncryptedMessageUnconfirmed"));
        }
        const requestId = createHash("sha256").update(JSON.stringify(["matrix-agent-room-call", room.id, roomEventId])).digest("hex");
        const delivery = await this.agentAction({ action: "prepare-device-call", owner, scope, input: {
          requestId, publicationId, targetKey: card.targetKey, purpose: text, ownerReadable: true,
          roomEventId, roomTransactionId: transactionId,
        } });
        if (delivery) {
          if (epoch !== this.authorityEpoch || this.signingOut) throw new Error(t("matrixsetup.error.friendOrDeviceChangedRetry"));
          await this.publishDevicePacket(delivery);
          await this.agentAction({ action: "device-call-sent", owner, scope, requestId });
        }
        return this.withFriendAgentCalls(sent.snapshot, room.id);
      }
      case "agent-project-save": {
        const call = view.outgoing.find(item => item.id === command.requestId);
        const sameContext = () => isTrustedParent?.() && epoch === this.authorityEpoch && this.callerProjectOwner(owner);
        if (call?.state !== "succeeded" || !call.result || !parent || !sameContext() ||
            !expectedAccount || expectedAccount !== owner.ownerMxid || snapshot.account?.mxid !== expectedAccount) {
          throw new Error(t("matrixsetup.error.replyNotInCompletedCall"));
        }
        const expectedResultHash = createHash("sha256").update(call.result).digest("hex");
        const selection = await dialog.showOpenDialog(parent, {
          title: t("matrixsetup.dialog.saveReply.title"), message: t("matrixsetup.dialog.saveReply.message"),
          properties: ["openDirectory"],
        });
        if (!sameContext()) throw new Error(t("matrixsetup.error.contextChangedReselect"));
        if (selection.canceled || !selection.filePaths[0]) return { ...snapshot, agents: view };
        await this.agentAction({ action: "device-project-save", owner, scope, expectedResultHash,
          requestId: call.id, targetKey: command.targetKey, directory: selection.filePaths[0] });
        const updated = await this.agentAction({ action: "device-view", owner, scope, targetKey });
        if (!sameContext()) throw new Error(t("matrixsetup.error.contextChangedReopenChat"));
        return { ...snapshot, agents: updated };
      }
      case "agent-identity-propose": {
        const { proposal, targetKey } = command;
        const delivery = await this.agentAction({ action: "prepare-device-identity", owner, scope, input: { proposal, targetKey } });
        if (delivery) {
          await this.publishDevicePacket(delivery);
          await this.agentAction({ action: "device-identity-sent", owner, scope, proposalId: proposal.id });
        }
        break;
      }
      case "agent-identity-review":
        await this.agentAction({ action: "device-identity-review", owner, scope, proposalId: command.proposalId, version: command.version, choice: command.choice });
        this.recheckAgentAuthority();
        break;
      case "agent-decide": {
        const { requestKey, version, decision, workspaceFiles } = command;
        if (!view.requests.some(request => request.id === requestKey)) throw new Error(t("matrixsetup.error.callOutOfScope"));
        await this.agentAction({ action: "decide", owner, requestKey, decision: decision === "deny" ? { version, action: "deny" }
          : { version, action: "allow", duration: decision, workspaceFiles, ...(decision === "once" ? {} : { maxUses: 100, maxConcurrent: 1, maxCostUnits: 100 }) } });
        break;
      }
      case "agent-revoke":
        if (!view.grants.some(grant => grant.id === command.grantId)) throw new Error(t("matrixsetup.error.grantOutOfScope"));
        await this.agentAction({ action: "revoke", owner, grantId: command.grantId, version: command.version });
        break;
      case "agent-artifact-review":
        await this.agentAction({ action: "device-artifact-review", owner, scope, groupRoomId, draftId: command.draftId, version: command.version, decision: command.decision });
        break;
      case "agent-workspace-edit-preview": {
        const workspaceEdit = await this.agentAction({ action: "device-workspace-edit-preview", owner, scope, groupRoomId, draftId: command.draftId });
        return epoch === this.authorityEpoch ? { ...snapshot, workspaceEdit } : snapshot;
      }
      case "agent-workspace-edit-review":
        await this.agentAction({ action: "device-workspace-edit-review", owner, scope, groupRoomId, draftId: command.draftId, version: command.version, decision: command.decision });
        break;
    }
    const updated = await this.agentAction({ action: "device-view", owner, scope, targetKey, groupRoomId });
    return { ...snapshot, agents: epoch === this.authorityEpoch ? updated : waitingAgents() };
  }

  private async askOwnAgent(command: Extract<MatrixCommand, { action: "own-agent-ask" }>): Promise<MatrixSnapshot> {
    const account = this.agentAccount, utility = this.agentAction;
    if (!account || !utility || this.signingOut) throw new Error(t("matrixsetup.error.localAgentNotReady"));
    const { snapshot, ownAgentScope: scope } = await this.send({ action: "own-agent-context", roomId: command.roomId });
    if (!scope || scope.ownerMxid !== account.userId || scope.deviceId !== account.deviceId || this.agentAccount !== account) {
      throw new Error(t("matrixsetup.error.waitFriendChatSync"));
    }
    const request = { scope, requestId: command.transactionId };
    const prepared = await utility({ action: "matrix-dm-prepare", ...request,
      agentId: command.agentId, text: command.text, ...(command.includeHistory && { includeHistory: true }) }).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "matrix_dm_agent_unavailable") return null;
      throw error;
    });
    if (!prepared) return { ...snapshot, ownAgentSendRejection: "unavailable" };
    const { humanText } = prepared;
    try {
      if (this.agentAccount !== account || this.signingOut) throw new Error(t("matrixclient.error.accountSwitched"));
      const mentionName = humanText.startsWith("@") && humanText.endsWith(" " + command.text)
        ? humanText.slice(1, -(command.text.length + 1)) : undefined;
      const sent = await this.send({ action: "own-agent-message", scope, text: humanText, transactionId: command.transactionId,
        ...(mentionName && { mentionName }) });
      if (!sent.ownAgentScope || !sameMatrixOwnAgentScope(scope, sent.ownAgentScope) || this.agentAccount !== account || this.signingOut) {
        throw new Error(t("matrixsetup.error.friendChatChanged"));
      }
      const humanTextHash = createHash("sha256").update(humanText).digest("hex");
      const result = await this.send({ action: "own-agent-confirm", scope, transactionId: command.transactionId, humanTextHash });
      const current = result.ownAgentScope;
      if (this.agentAccount !== account || this.signingOut || current === null || (current && !sameMatrixOwnAgentScope(scope, current))) {
        throw new Error(t("matrixsetup.error.friendChatChanged"));
      }
      if (current && result.ownAgentReceipt) await utility({ action: "matrix-dm-dispatch", ...request, receipt: result.ownAgentReceipt });
      return sent.snapshot;
    } finally { this.queueOwnAgentReplies(); }
  }

  private queueOwnAgentReplies(wait = 1000) {
    if (!this.online || this.signingOut || !this.agentAccount || !this.window || !this.agentAction || this.ownReplyTimer) return;
    if (this.ownReplyFlush) { this.ownReplyRefresh = true; return; }
    this.ownReplyTimer = setTimeout(() => {
      this.ownReplyTimer = undefined;
      void this.flushOwnAgentReplies();
    }, wait);
    this.ownReplyTimer.unref?.();
  }

  private stopOwnAgentReplies() {
    clearTimeout(this.ownReplyTimer);
    this.ownReplyTimer = undefined;
    this.ownReplyRefresh = false;
    this.ownReplyFailures.clear();
    this.ownPreparedAwaitingEcho = false;
    this.ownReplyFlush?.abort();
  }

  private async flushOwnAgentReplies() {
    const account = this.agentAccount, utility = this.agentAction;
    if (!this.online || this.signingOut || !account || !utility) return;
    const flush = new AbortController();
    this.ownReplyFlush = flush;
    const { signal } = flush;
    let retry = true;
    try {
      const { pending, replies, prepared = [], failures = [] } = await utility({ action: "matrix-dm-replies", ownerMxid: account.userId, deviceId: account.deviceId });
      if (signal.aborted || this.agentAccount !== account || this.signingOut) return;
      const groupPending = await this.flushGroupAgentWork(account, utility, signal);
      retry = pending || groupPending;
      this.ownPreparedAwaitingEcho = prepared.length > 0;
      const failed = new Map<string, NonNullable<MatrixSnapshot["ownAgentFailures"]>>();
      for (const { scope, requestId, name } of failures) {
        if (scope.ownerMxid !== account.userId || scope.deviceId !== account.deviceId) continue;
        const rows = failed.get(scope.roomId) ?? [];
        rows.push({ requestId, name });
        failed.set(scope.roomId, rows);
      }
      if (JSON.stringify([...failed]) !== JSON.stringify([...this.ownReplyFailures])) {
        this.ownReplyFailures = failed;
        this.onChanged();
      }
      for (const { scope, requestId, humanTextHash } of prepared) {
        if (signal.aborted || this.agentAccount !== account || this.signingOut) return;
        if (scope.ownerMxid !== account.userId || scope.deviceId !== account.deviceId) continue;
        try {
          const result = await this.send({ action: "own-agent-confirm", scope, transactionId: requestId, humanTextHash }, signal);
          if (signal.aborted || this.agentAccount !== account || this.signingOut) return;
          const current = result.ownAgentScope;
          if (!current || !sameMatrixOwnAgentScope(scope, current)) continue;
          if (result.ownAgentReceipt) {
            await utility({ action: "matrix-dm-dispatch", scope, requestId, receipt: result.ownAgentReceipt });
            retry = true;
          }
        } catch { retry = true; }
      }
      for (const { scope, requestId, name, runtime, text } of replies) {
        if (signal.aborted || this.agentAccount !== account || this.signingOut) return;
        if (scope.ownerMxid !== account.userId || scope.deviceId !== account.deviceId) continue;
        try {
          const { ownAgentScope: current } = await this.send({ action: "own-agent-context", roomId: scope.roomId }, signal);
          if (current === undefined) { retry = true; continue; }
          if (current && sameMatrixOwnAgentScope(scope, current)) {
            const transactionId = createHash("sha256").update(JSON.stringify(["matrix-dm-reply", scope.roomId, scope.ownerMxid, scope.deviceId, requestId])).digest("hex");
            await this.send({ action: "own-agent-message", scope, text, transactionId, agent: { name, runtime } }, signal);
          }
          if (signal.aborted || this.agentAccount !== account || this.signingOut) return;
          await utility({ action: "matrix-dm-finish", scope, requestId });
        } catch { retry = true; }
      }
    } catch { retry = true; }
    finally {
      this.ownReplyFlush = undefined;
      const refresh = this.ownReplyRefresh;
      this.ownReplyRefresh = false;
      if ((retry && !signal.aborted && this.agentAccount === account) || refresh) this.queueOwnAgentReplies(refresh ? 1000 : 4000);
    }
  }

  private async flushGroupAgentWork(account: { userId: string; deviceId: string },
    utility: NonNullable<MatrixHost["agentAction"]>, signal: AbortSignal) {
    const current = () => !signal.aborted && this.agentAccount === account && !this.signingOut;
    const proof = this.agentAuthority;
    const own = proof?.owner;
    if (!current() || !own || own.ownerMxid !== account.userId || own.sourceDeviceId !== account.deviceId ||
        proof.validUntil <= Date.now()) return false;
    const { groupTriggers = [], groupScanPending } = await this.send({ action: "matrix-group-scan" }, signal);
    if (!current()) return false;
    const confirmed = new Set<string>();
    const waiting = new Set<string>();
    for (const trigger of groupTriggers) {
      const { scope } = trigger;
      if (!current() || proof !== this.agentAuthority) return true;
      if (scope.target.ownerMxid !== account.userId || scope.sourceDeviceId !== account.deviceId) continue;
      try {
        await utility({ action: "matrix-group-dispatch", trigger });
        confirmed.add(scope.eventId);
      } catch { waiting.add(scope.eventId); }
    }
    const eventIds = [...confirmed].filter(id => !waiting.has(id));
    if (current() && eventIds.length) await this.send({ action: "matrix-group-ack", eventIds }, signal);
    if (!current()) return false;
    const { pending, replies } = await utility({ action: "matrix-group-replies", ownerMxid: account.userId, deviceId: account.deviceId });
    for (const reply of replies) {
      if (!current() || proof !== this.agentAuthority) return true;
      const { scope } = reply;
      if (scope.target.ownerMxid !== account.userId || scope.sourceDeviceId !== account.deviceId) continue;
      const consentKey = JSON.stringify([scope.roomId, scope.target.ownerMxid, scope.sourceDeviceId, scope.target.agentId]);
      if (this.groupConsentWrites.has(consentKey)) continue;
      const allowed = await utility({ action: "matrix-group-consent-check", scope });
      if (!current() || proof !== this.agentAuthority) return true;
      if (this.groupConsentWrites.has(consentKey)) continue;
      if (!allowed.current) {
        await utility({ action: "matrix-group-finish", scope });
        continue;
      }
      const transactionId = createHash("sha256").update(JSON.stringify(["matrix-group-reply", scope.roomId, scope.eventId,
        scope.target.ownerMxid, scope.target.agentId])).digest("hex");
      const publication = new AbortController();
      this.groupReplyPublishes.set(consentKey, publication);
      try {
        const { groupReplyStatus } = await this.send({ action: "matrix-group-publish", reply, transactionId },
          AbortSignal.any([signal, publication.signal]));
        if (current() && (groupReplyStatus === "sent" || groupReplyStatus === "discarded")) {
          await utility({ action: "matrix-group-finish", scope });
        }
      } finally {
        this.groupReplyPublishes.delete(consentKey);
      }
    }
    return pending || groupScanPending === true || waiting.size > 0;
  }

  private async requestGroupAgents(roomId: string): Promise<MatrixSnapshot> {
    const { snapshot } = await this.send({ action: "timeline", roomId });
    const room = snapshot.rooms.find(entry => entry.id === roomId && entry.kind === "group" && entry.membership === "join" && entry.encrypted);
    const proof = this.agentAuthority, epoch = this.authorityEpoch;
    if (!room || !proof?.owner || proof.validUntil <= Date.now() || !this.agentAction || this.signingOut) {
      this.recheckAgentAuthority();
      return snapshot;
    }
    const groupAgents = await this.agentAction({ action: "group-agent-view", owner: proof.owner, roomId });
    return epoch === this.authorityEpoch ? { ...snapshot, groupAgents } : snapshot;
  }

  private async transferKeys(command: KeyFileCommand, parent?: BrowserWindow): Promise<MatrixSnapshot> {
    if (!this.agentAccount) throw new Error(t("matrixclient.error.signInFirst"));
    const runtime = this.window;
    const filters = [{ name: t("matrixsetup.dialog.keyFile.filter"), extensions: ["txt", "keys"] }];
    const confirmRuntime = () => {
      if (!this.online || !runtime || this.window !== runtime || runtime.isDestroyed()) throw new Error(t("matrixsetup.error.accountClosedReopen"));
    };
    if (command.action === "keys-import") {
      const options = { title: t("matrixsetup.dialog.keyFile.importTitle"), filters, properties: ["openFile" as const] };
      const selection = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options));
      if (selection.canceled || !selection.filePaths[0]) return (await this.send({ action: "status" })).snapshot;
      const encryptedKeys = await readEncryptedKeys(selection.filePaths[0]);
      confirmRuntime();
      return (await this.send({ ...command, encryptedKeys })).snapshot;
    }

    const options = { title: t("matrixsetup.dialog.keyFile.exportTitle"), filters, defaultPath: `agentroom-matrix-keys-${new Date().toISOString().slice(0, 10)}.txt` };
    const selection = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options));
    if (selection.canceled || !selection.filePath) return (await this.send({ action: "status" })).snapshot;
    confirmRuntime();
    const { snapshot, encryptedKeys } = await this.send(command);
    confirmRuntime();
    if (!encryptedKeys || Buffer.byteLength(encryptedKeys) > matrixKeyFileLimit) throw new Error(t("matrixsetup.error.encryptedKeysFailed"));
    try { await writeFile(selection.filePath, encryptedKeys, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(t("matrixsetup.error.fileExists"));
      throw new Error(t("matrixsetup.error.keyFileSaveFailed"));
    }
    return { ...snapshot, notice: t("matrixsetup.notice.roomKeysSaved") };
  }

  request(input: unknown, parent?: BrowserWindow, isTrustedParent?: () => boolean): Promise<MatrixSnapshot> {
    let expectedAccount: string | undefined;
    let expectedDeviceId: string | undefined;
    if (input && typeof input === "object" && !Array.isArray(input) && ("expectedAccount" in input || "expectedDeviceId" in input)) {
      const { expectedAccount: account, expectedDeviceId: device, ...command } = input as Record<string, unknown>;
      if (account !== undefined) expectedAccount = readMxid(account);
      if (device !== undefined) {
        if (!expectedAccount || typeof device !== "string" || !device.trim() || device.length > 255) throw new Error(t("matrixsetup.error.invalidSendDevice"));
        expectedDeviceId = device;
      }
      input = command;
    }
    const command = readMatrixCommand(input);
    if ((command.action === "group-invite" || command.action === "timeline" && command.history) &&
        (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenMatrixChat"));
    if ((command.action === "pin-open" || command.action === "pin-set") && (!expectedAccount || !expectedDeviceId)) {
      throw new Error(t("matrixsetup.error.reopenMatrixChat"));
    }
    if ((command.action === "group-public-agents-setup" || command.action === "group-participation-set" || command.action === "group-public-agent-set" ||
        command.action === "send" && command.groupAgentTargets) && (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenMatrixGroup"));
    if (command.action === "send" && (command.agentCard || command.contactCard || command.mentionMxids || command.displayMentions) && (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenMatrixChat"));
    if ((command.action === "agent-folder-review" || (command.action === "agent-call" && command.folderProjectId)) &&
        (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.openFriendChatOnDevice"));
    if (command.action === "agent-ask-in-room" && (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenMatrixDm"));
    if (command.action === "welcome-join" && (!this.welcomeRoom || !expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.welcomeRoomUnavailable"));
    if ((command.action === "owner-agent-activity" || command.action === "agent-share-one") &&
        (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenAgentSharing"));
    if (command.action === "presence-share-set" && (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenMatrixAccountSettings"));
    const contactPreference = command.action === "contact-preference-set" || command.action === "contact-alias-set";
    if (contactPreference && (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenMatrixContacts"));
    if (command.action === "friend-preview" && (!expectedAccount || !expectedDeviceId)) throw new Error(t("matrixsetup.error.reopenFriendEntry"));
    if (command.action === "media-send" || command.action === "media-preview" || command.action === "media-save") {
      if (!expectedAccount || !expectedDeviceId) throw new Error(t("matrixsetup.error.reopenMatrixChat"));
      return this.requestMedia(command, expectedAccount, expectedDeviceId, parent);
    }
    return this.serialize(async () => {
      if (!this.online) throw new Error(t("matrixsetup.error.backendClosing"));
      if (command.action === "logout") return this.logout();
      let saved = await this.verifiedSession(this.savedSession());
      const epoch = this.managedEpoch;
      if (command.action === "connect-managed") {
        if (saved && !saved.managedAccountKey) throw new Error(t("matrixclient.error.signOutFirst"));
        if (!saved) {
          saved = await this.connectManaged(isTrustedParent);
          this.window?.destroy();
        }
      }
      if (!this.window && !saved && command.action === "status") return signedOut();
      if (saved?.managedAccountKey) {
        await this.managedAgentFence;
        if (!this.online || epoch !== this.managedEpoch) throw new Error(t("matrixconversations.error.accountChanged"));
      }
      await this.ensure(saved);
      if (contactPreference && (this.agentAccount?.userId !== expectedAccount || this.agentAccount?.deviceId !== expectedDeviceId)) {
        throw new Error(t("matrixsetup.error.accountOrDeviceChanged"));
      }
      if (expectedDeviceId && this.agentAccount?.deviceId !== expectedDeviceId) throw new Error(t("matrixsetup.error.verifyOnOriginalDevice"));
      const snapshot = await this.execute(command.action === "connect-managed" ? { action: "status" } : command, expectedAccount, parent, isTrustedParent);
      if (!saved?.managedAccountKey) return snapshot;
      if (epoch !== this.managedEpoch || this.activeManagedKey !== saved.managedAccountKey) throw new Error(t("matrixconversations.error.accountChanged"));
      return snapshot.account ? { ...snapshot, account: { ...snapshot.account, managed: true } } : snapshot;
    });
  }

  private async requestMedia(command: MediaCommand, expectedAccount: string, expectedDeviceId: string, parent?: BrowserWindow) {
    if (this.mediaTransfers.size >= 2) throw new Error(t("matrixsetup.error.otherAttachmentsBusy"));
    const controller = new AbortController();
    this.mediaTransfers.add(controller);
    try {
      const win = await this.serialize(async () => {
        if (!this.online || this.signingOut || controller.signal.aborted) throw new Error(t("matrixsetup.error.accountClosed"));
        const saved = await this.verifiedSession(this.savedSession());
        if (!saved || saved.userId !== expectedAccount || saved.deviceId !== expectedDeviceId) throw new Error(t("matrixsetup.error.reopenMatrixChat"));
        if (saved.managedAccountKey) await this.managedAgentFence;
        if (controller.signal.aborted) throw new Error(t("matrixsetup.error.accountClosed"));
        await this.ensure(saved);
        return this.window;
      });
      const assertCurrent = () => {
        if (!this.online || this.signingOut || controller.signal.aborted || !win || win !== this.window || win.isDestroyed() ||
            this.agentAccount?.userId !== expectedAccount || this.agentAccount.deviceId !== expectedDeviceId) throw new Error(t("matrixsetup.error.accountChanged"));
      };
      assertCurrent();
      const { snapshot, mediaData } = await this.send(command, controller.signal);
      assertCurrent();
      if (command.action === "media-send") return { ...snapshot, account: snapshot.account && { ...snapshot.account, ...(this.activeManagedKey && { managed: true }) } };
      if (!mediaData || !(mediaData.bytes instanceof ArrayBuffer) || mediaData.bytes.byteLength > matrixMediaLimit) throw new Error(t("chatmedia.media.error.read"));
      if (command.action === "media-preview") return { ...snapshot, mediaData };
      const options = { title: t("matrixsetup.dialog.mediaSave.title"), defaultPath: mediaData.info.name };
      const selection = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options));
      if (selection.canceled || !selection.filePath) return snapshot;
      await this.validateActiveManagedAccount();
      assertCurrent();
      const temporary = join(dirname(selection.filePath), `.agentroom-attachment-${randomUUID()}.tmp`);
      const output = await open(temporary, "wx", 0o600);
      try {
        try { await output.writeFile(new Uint8Array(mediaData.bytes)); }
        finally { await output.close(); }
        assertCurrent();
        await rename(temporary, selection.filePath);
      } finally { await rm(temporary, { force: true }); }
      return snapshot;
    } finally { this.mediaTransfers.delete(controller); }
  }

  private async logout(): Promise<MatrixSnapshot> {
    const notice = t("matrixclient.notice.signedOutLocally");
    this.signingOut = true;
    for (const transfer of this.mediaTransfers) transfer.abort();
    this.stopOwnAgentReplies();
    try {
      let outcome: MatrixSnapshot;
      try {
        const saved = this.savedSession();
        if (saved?.managedAccountKey) {
          const { revoked, keysRetained } = await this.retireManagedSession(saved);
          const messages = [!revoked && notice, !keysRetained && t("matrixsetup.error.localKeysNotRetained")].filter(Boolean);
          return { ...signedOut(), ...(messages.length && { notice: messages.join(t("matrixsetup.notice.separator")) }) };
        }
        await this.endAgentAuthority();
        await this.ensure(saved);
        outcome = (await this.send({ action: "logout" })).snapshot;
      } catch { outcome = { ...signedOut(), notice }; }
      this.clearSession();
      return outcome;
    } finally {
      this.agentAccount = undefined;
      this.activeOrigin = undefined;
      this.window?.destroy();
      this.signingOut = false;
    }
  }

  private async execute(command: Exclude<MatrixCommand, { action: "connect-managed" | "logout" }>, expectedAccount: string | undefined, parent?: BrowserWindow, isTrustedParent?: () => boolean): Promise<MatrixSnapshot> {
    if (expectedAccount && this.agentAccount?.userId !== expectedAccount) throw new Error(t("matrixsetup.error.accountChangedRefreshApprovals"));
    if (command.action === "profile-agent-set") {
      const { snapshot } = await this.send({ action: "status" });
      if (!expectedAccount || snapshot.account?.mxid !== expectedAccount ||
          this.agentAccount?.userId !== expectedAccount || !this.agentAction) {
        throw new Error(t("matrixsetup.error.currentAccountChanged"));
      }
      const result = await this.changeAgentVisibility(() => this.agentAction!({ action: "profile-visibility", ownerMxid: expectedAccount,
        contactId: command.agentId, visible: command.visible }));
      return { ...snapshot, profileAgents: result.cards };
    }
    if (command.action === "owner-agent-activity") {
      const { snapshot } = await this.send({ action: "status" });
      const proof = this.agentAuthority, epoch = this.authorityEpoch;
      if (this.signingOut || !expectedAccount || snapshot.account?.mxid !== expectedAccount ||
          proof?.owner?.ownerMxid !== expectedAccount || proof.owner.sourceDeviceId !== snapshot.account.deviceId ||
          this.agentAccount?.deviceId !== proof.owner.sourceDeviceId || proof.validUntil <= Date.now() || !this.agentAction) {
        this.recheckAgentAuthority();
        throw new Error(t("matrixsetup.error.waitAccountAndDeviceCheck"));
      }
      const result = command.conversationId
        ? { ownerAgentActivityHistory: await this.agentAction({ action: "owner-activity-history", owner: proof.owner,
          conversationId: command.conversationId, beforeId: command.beforeId }) }
        : { ownerAgentActivity: await this.agentAction({ action: "owner-activity", owner: proof.owner }) };
      if (this.signingOut || epoch !== this.authorityEpoch || proof.validUntil <= Date.now()) throw new Error(t("matrixsetup.error.accountOrFriendChanged"));
      return { ...snapshot, ...result };
    }
    if (command.action === "own-agent-ask") return this.askOwnAgent(command);
    if (command.action === "contact-preview-share") {
      return this.changeAgentVisibility(async epoch => {
        const current = () => epoch === this.directoryEpoch && this.directoryWrites === 1;
        if (!current()) throw new Error(t("matrixsetup.error.agentVisibilityUpdating"));
        const proof = this.agentAuthority;
        if (!proof?.owner || !this.agentAction || proof.validUntil <= Date.now()) {
          this.recheckAgentAuthority();
          throw new Error(t("matrixsetup.error.verifyingDevice"));
        }
        const channel = proof.channels.find(edge => edge.roomId === command.roomId);
        if (this.promotingShares.has(command.roomId) || (channel?.state === "verified" && !channel.friendshipOnly) || channel?.state === "closed") {
          throw new Error(t("matrixsetup.error.friendVerificationChanged"));
        }
        const candidates = await this.agentAction({ action: "candidates", owner: proof.owner });
        if (!current() || proof !== this.agentAuthority || command.entries.some(entry => !candidates.some(candidate =>
          candidate.agentId === entry.agentId && candidate.name === entry.name && candidate.visibilityVersion === entry.visibilityVersion))) {
          throw new Error(t("matrixsetup.error.agentStateChanged"));
        }
        return (await this.send(command)).snapshot;
      });
    }
    if (isMatrixAgentCommand(command)) return this.requestAgent(command, expectedAccount, parent, isTrustedParent);
    if (command.action === "group-public-agent-set") {
      const account = this.agentAccount, utility = this.agentAction;
      if (!account || !utility || this.signingOut) throw new Error(t("matrixsetup.error.reopenMatrixGroup"));
      const { userId: ownerMxid, deviceId } = account;
      const { roomId, agentId } = command;
      const consentKey = JSON.stringify([roomId, ownerMxid, deviceId, agentId]);
      this.groupConsentWrites.add(consentKey);
      this.groupReplyPublishes.get(consentKey)?.abort();
      try {
        let candidateName: string | undefined;
        if (command.enabled) {
          const proof = this.agentAuthority;
          if (!proof?.owner || proof.validUntil <= Date.now()) {
            this.recheckAgentAuthority();
            throw new Error(t("matrixsetup.error.waitDeviceCheck"));
          }
          const candidates = await utility({ action: "candidates", owner: proof.owner });
          const candidate = candidates.find(agent => agent.agentId === agentId);
          if (proof !== this.agentAuthority || !candidate) throw new Error(t("matrixsetup.error.agentNotShareable"));
          candidateName = candidate.name;
        }
        if (account !== this.agentAccount || this.signingOut) throw new Error(t("matrixclient.error.accountSwitched"));
        const grant = command.enabled ? { id: randomUUID(), proactive: command.proactive === true } : undefined;
        await utility({ action: "matrix-group-consent-set", roomId, ownerMxid, deviceId, agentId, ...(grant && { grant }) });
        if (account !== this.agentAccount || this.signingOut) throw new Error(t("matrixclient.error.accountSwitched"));
        return (await this.send({ ...command, name: candidateName, grantId: grant?.id })).snapshot;
      } finally {
        this.groupConsentWrites.delete(consentKey);
        this.queueOwnAgentReplies();
      }
    }
    if (command.action === "group-agent-view") return this.requestGroupAgents(command.roomId);
    if (command.action === "group-agent-set" && command.enabled) {
      const proof = this.agentAuthority;
      if (!this.agentAction || !proof?.owner || proof.validUntil <= Date.now()) {
        this.recheckAgentAuthority();
        throw new Error(t("matrixsetup.error.waitDeviceCheck"));
      }
      const candidates = await this.agentAction({ action: "candidates", owner: proof.owner });
      if (proof !== this.agentAuthority || !candidates.some(agent => agent.agentId === command.agentId)) throw new Error(t("matrixsetup.error.agentNotShareable"));
    }
    if (command.action === "keys-import" || command.action === "keys-export") return this.transferKeys(command, parent);
    if (command.action === "login" || command.action === "register") {
      if (!safeStorage.isEncryptionAvailable()) throw new Error(t("matrixsetup.error.secureStoreUnavailable"));
      if (existsSync(this.sessionPath)) throw new Error(t("matrixclient.error.signOutFirst"));
      this.activeOrigin = command.homeserver;
      try {
        const reply = await this.send({ ...command, storagePassword: randomBytes(32).toString("base64url"), welcomeRoom: this.welcomeRoom });
        const saved = readSession(reply.session);
        if (saved.managedAccountKey) throw new Error(t("matrixsetup.error.sessionSaveFailed"));
        this.saveSession(saved);
        this.agentAccount = { userId: saved.userId, deviceId: saved.deviceId };
        this.recheckAgentAuthority();
        this.queueOwnAgentReplies();
        return reply.snapshot;
      } catch (error) {
        this.activeOrigin = undefined;
        this.window?.destroy();
        throw error;
      }
    }
    const { snapshot } = await this.send(command);
    if (command.action === "timeline") return this.withFriendAgentCalls({ ...snapshot,
      ownAgentFailures: this.ownReplyFailures.get(command.roomId) ?? [] }, command.roomId);
    if (command.action !== "status") return snapshot;
    const proof = this.agentAuthority, epoch = this.authorityEpoch;
    const account = snapshot.account?.mxid;
    const localProfile = account && this.agentAccount?.userId === account &&
      await this.agentAction?.({ action: "profile-list", ownerMxid: account }).catch(() => undefined);
    const profileAgents = localProfile && this.agentAccount?.userId === account ? localProfile.cards : undefined;
    if (!snapshot.account || !proof?.owner || proof.owner.ownerMxid !== snapshot.account.mxid || proof.validUntil <= Date.now() || !this.agentAction) {
      return { ...snapshot, profileAgents, agentConversations: [], agentApprovals: [] };
    }
    const [agentConversations, agentApprovals] = await Promise.all([
      this.agentAction({ action: "device-conversations", owner: proof.owner }).catch(() => []),
      this.agentAction({ action: "approval-inbox", owner: proof.owner }).catch(() => []),
    ]);
    const current = epoch === this.authorityEpoch && proof.validUntil > Date.now();
    return { ...snapshot, profileAgents, agentConversations: current ? agentConversations : [], agentApprovals: current ? agentApprovals : [] };
  }

  private async withFriendAgentCalls(snapshot: MatrixSnapshot, roomId: string): Promise<MatrixSnapshot> {
    if (!snapshot.messages?.some(message => message.ownTransactionId && (message.replyTo || message.displayMentions?.some(mention => mention.kind === "agent")))) return snapshot;
    const proof = this.agentAuthority, epoch = this.authorityEpoch;
    const edge = proof?.channels.find(channel => channel.roomId === roomId);
    const owner = proof?.owner;
    if (!owner || edge?.state !== "verified" || owner.ownerMxid !== snapshot.account?.mxid ||
        proof.validUntil <= Date.now() || !this.agentAction || this.signingOut) return snapshot;
    const scope = { ownerMxid: owner.ownerMxid, roomId, peerMxid: edge.peerMxid };
    const view = await this.agentAction({ action: "device-view", owner, scope }).catch(() => undefined);
    if (!view?.ready || epoch !== this.authorityEpoch) return snapshot;
    const replies = new Map(snapshot.messages?.flatMap(message => message.sender === edge.peerMxid && message.replyTo && message.agent?.publicationId ?
      [[message.replyTo, message.agent.publicationId] as const] : []) ?? []);
    const friendAgentCalls = view.outgoing.flatMap(call => call.roomTransactionId ? [{
      requestId: call.id, transactionId: call.roomTransactionId, name: call.agentName,
      state: call.roomEventId && replies.get(call.roomEventId) === call.publicationId ? "succeeded" as const : call.state,
    }] : []);
    return { ...snapshot, ...(friendAgentCalls.length && { friendAgentCalls }) };
  }

  async startSaved() {
    if (existsSync(this.sessionPath)) await this.request({ action: "status" });
  }

  stop() {
    this.online = false;
    for (const transfer of this.mediaTransfers) transfer.abort();
    this.persistedSession = undefined;
    this.stopOwnAgentReplies();
    clearTimeout(this.proofTimer);
    clearInterval(this.proofInterval);
    this.window?.destroy();
    ipcMain.removeListener(MATRIX_IPC.result, this.receive);
    ipcMain.removeListener(MATRIX_IPC.signal, this.signal);
    ipcMain.removeListener(MATRIX_IPC.authorityChanged, this.authorityChanged);
    ipcMain.removeListener(MATRIX_IPC.deviceInboxChanged, this.deviceInboxChanged);
    ipcMain.removeListener(MATRIX_IPC.locale, this.locale);
  }
}
