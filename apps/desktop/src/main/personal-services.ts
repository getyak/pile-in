// Main-process-only adapter. Provider credentials stay in ConnectorStore / isolated
// Electron partitions. Only private progress contains the local A2A bearer token.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { NotSentError, SERVICES, PERSONAL_SERVICES, type AvatarImage, type ConnectorSummary, type DirectConnectorEvent, type LoginProgress, type ServiceId, type NativeApproval } from "./connectors/types";
import type { ServiceAccount } from "../../../personal/src/desktop-contract";
import type { InboundMessage } from "./connectors/protocol";
import type { GatewayInput } from "./connectors/gateway";
import type { ConnectorsEnv } from "./connectors/manager";
import { t } from "../shared/locale";

export class CredentialStorageUnavailable extends Error {
  constructor() { super(t("desktopstatus.services.keychainUnavailable")); }
}

export type PersonalServiceInstance = { instanceId: string; name: string; url: string; token: string; service?: ServiceId };
export type PersonalServicesProgress = Exclude<LoginProgress, { state: "ready" }> | { state: "ready"; instances: PersonalServiceInstance[] };
export type PublicPersonalServicesProgress = Exclude<LoginProgress, { state: "ready" }> | { state: "ready"; instances: { instanceId: string; name: string }[] };
export type PersonalServiceSummary = Omit<ConnectorSummary, "url" | "connectionId"> & { avatarDataUrl?: string; gatewayReview?: { taskId: string; createdAt: string } };
export interface PersonalServicesManager {
  start(): Promise<void>;
  stop(): Promise<void>;
  list(): ConnectorSummary[];
  accountInfo?(id: string): ServiceAccount | undefined;
  setAccountLabel?(id: string, label: string): void;
  registrations(): { instanceId: string; name: string; token: string }[];
  begin(service: ServiceId, gateway?: GatewayInput): string;
  progress(id: string): LoginProgress;
  choose(id: string, choice: string): void;
  submit(id: string, value: string): void;
  cancel(id: string): void;
  open(id: string): void;
  remove(id: string): Promise<void>;
  handleLink?(url: string): boolean;
  decideDirect?(id: string, externalId: string, choice: string): Promise<void>;
  sendDirect(id: string, message: InboundMessage): Promise<void>;
  avatarDirect?(id: string): Promise<AvatarImage | null>;
}
export type PersonalServicesOptions = {
  disabled?: boolean;
  userData: string;
  env?: ConnectorsEnv;
  onAvatarsChanged?(): void;
  createManager?(input: { directory: string; partitionPrefix: string; onEvent(id: string, event: DirectConnectorEvent): void }): PersonalServicesManager | Promise<PersonalServicesManager>;
};
type TaskState = "submitted" | "working" | "input-required" | "completed" | "failed" | "unknown";
type TaskRecord = {
  id: string; instanceId: string; messageId: string; requestHash: string;
  state: TaskState; createdAt: string; updatedAt: string; text: string[];
  explanation?: string; gatewayReviewedAt?: string; uncertain?: boolean; approvalWait?: boolean;
};
type ApprovalResponse = { id: string; instanceId: string; hash: string; cardId: string; revision: string; requestGeneration?: string; unboundGeneration?: string; state: "sending" | "accepted" | "unknown" | "stale" };
type Manifest = { version: 1; chosenPort: number; tasks: TaskRecord[]; approvals?: (NativeApproval & { instanceId: string })[]; responses?: ApprovalResponse[] };
const validId = /^[A-Za-z0-9_-]{1,160}$/;
const now = () => new Date().toISOString();
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const unresolved = (task: TaskRecord) => !["completed", "failed"].includes(task.state);
// Directory fsync is a POSIX durability step. Windows opens a directory but rejects fsync on it
// (EPERM), which would fail every save and make a relaunch report native_restore_failed.
export const syncDirectory = (directory: string, platform = process.platform) => {
  if (platform === "win32") return;
  const handle = openSync(directory, "r");
  try { fsyncSync(handle); } finally { closeSync(handle); }
};

/** No network, keychain access or directory creation until restore/list/begin. */
export class PersonalServices {
  private readonly directory: string;
  private readonly manifestPath: string;
  private manager: PersonalServicesManager | null = null;
  private server: Server | null = null;
  private manifest: Manifest = { version: 1, chosenPort: 0, tasks: [] };
  private initializing: Promise<void> | null = null;
  private stopping = false;
  private startedAt: string | null = null;
  private stopPromise: Promise<void> | null = null;
  private storageFault = false;
  private readonly secrets = new Set<string>();
  private readonly sends = new Map<string, { accepted: boolean; completionReady: boolean; buffered: DirectConnectorEvent[] }>();
  private readonly loginFlows = new Set<string>();
  private readonly avatarImages = new Map<string, string>();
  private readonly avatarRequests = new Map<string, Promise<void>>();
  constructor(private readonly options: PersonalServicesOptions) {
    this.directory = join(options.userData, "personal-services");
    this.manifestPath = join(this.directory, "manifest.json");
  }

  get disabled() { return this.options.disabled === true; }
  services() {
    if (this.disabled) return [];
    return PERSONAL_SERVICES.map((service) => ({ ...service, notice: t("desktopstatus.services.notice") }));
  }
  hasUnresolvedTasks() { return this.storageFault || this.manifest.tasks.some(task => unresolved(task)) || Boolean(this.manifest.approvals?.some(card => card.state === "pending")); }
  // An update reopens this exact store. Historical unknown receipts and pending
  // cards survive it and must still prevent a profile switch or a duplicate send.
  hasUpdateBlockers() {
    return this.storageFault || Boolean(this.initializing) ||
      this.manifest.tasks.some(task => unresolved(task) && (task.state !== "unknown" || this.sends.has(task.id))) ||
      Boolean(this.manifest.responses?.some(receipt => receipt.state === "sending"));
  }
  hasPendingLogin() {
    for (const flowId of this.loginFlows) {
      const state = this.manager?.progress(flowId).state;
      if (state && ['ready', 'failed', 'cancelled'].includes(state)) this.loginFlows.delete(flowId);
    }
    return this.loginFlows.size > 0;
  }
  async restore(): Promise<boolean> {
    if (this.disabled || !existsSync(this.manifestPath)) return false;
    await this.initialize(); return true;
  }
  async list(): Promise<PersonalServiceSummary[]> {
    await this.initialize();
    return this.manager!.list().map(({ id, service, name, status, message, canOpen }) => {
      this.refreshAvatar(id);
      const avatarDataUrl = this.avatarImages.get(id);
      const task = service === "openclaw" || service === "hermes" ? this.manifest.tasks.find(item =>
        item.instanceId === id && item.state === "unknown" && !this.sends.has(item.id)) : undefined;
      return { id, service, name: this.clean(name), status,
        ...(task ? { gatewayReview: { taskId: task.id, createdAt: task.createdAt } } : {}), ...(message ? { message: this.clean(message) } : {}), canOpen, ...(avatarDataUrl ? { avatarDataUrl } : {}) };
    });
  }
  /** Owner-only ledger metadata; no prompts, provider URLs or credentials. */
  async snapshot(instances?: PersonalServiceSummary[]) {
    await this.initialize();
    return { port: this.manifest.chosenPort, startedAt: this.startedAt, instances: instances ?? await this.list(),
      tasks: this.manifest.tasks.map(({ id, instanceId, messageId, state, gatewayReviewedAt }) =>
        ({ id, instanceId, messageId, state, ...(gatewayReviewedAt ? { gatewayReviewedAt } : {}) })) };
  }
  private refreshAvatar(id: string) {
    const manager = this.manager;
    if (!manager?.avatarDirect || this.stopping || this.avatarRequests.has(id)) return;
    const pending = Promise.resolve().then(() => manager.avatarDirect!(id)).catch(() => null).then(image => {
      if (this.stopping || this.manager !== manager || !manager.registrations().some(entry => entry.instanceId === id)) return;
      const value = image?.mime === "image/png" && image.data.length <= 512_000 && image.data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? `data:image/png;base64,${image.data.toString("base64")}` : undefined;
      if (this.avatarImages.get(id) === value) return;
      if (value) this.avatarImages.set(id, value); else this.avatarImages.delete(id);
      this.options.onAvatarsChanged?.();
    }).finally(() => { this.avatarRequests.delete(id); });
    this.avatarRequests.set(id, pending);
  }
  accountInfo(id: string) {
    const info = this.manager?.accountInfo?.(id);
    if (!info) return;
    const { number, shared, label, name, email, persona } = info;
    return this.cleanValue({ number, shared, label, name, email, persona });
  }
  // A closed HTTP request has no callback channel. Only an explicit owner
  // acknowledgment of this exact receipt can release an ambiguous gateway turn.
  async reviewGateway(instanceId: string, taskId: string) {
    await this.initialize();
    const service = this.manager?.list().find(item => item.id === instanceId)?.service;
    const task = this.manifest.tasks.find(item => item.instanceId === instanceId && item.id === taskId);
    if ((service !== "openclaw" && service !== "hermes") || !task || task.state !== "unknown" ||
        this.sends.has(taskId) || this.stopping || this.storageFault) throw Error("No gateway receipt to review");
    const previous = { ...task };
    task.state = "failed";
    task.uncertain = false;
    task.gatewayReviewedAt = task.updatedAt = now();
    task.explanation = t("connections.gateway.reviewed");
    try { this.save(); }
    catch (error) { delete task.gatewayReviewedAt; Object.assign(task, previous); throw error; }
  }
  async setAccountLabel(id: string, label: string) {
    await this.initialize();
    if (!this.manager?.setAccountLabel) throw new Error("Account not found");
    this.manager.setAccountLabel(id, label);
  }
  async begin(service: ServiceId, gateway?: GatewayInput): Promise<string> {
    if (gateway ? service !== "openclaw" && service !== "hermes" : !SERVICES.some((entry) => entry.id === service)) throw new Error("Unknown personal service");
    await this.initialize(); const flowId = this.manager!.begin(service, gateway); this.loginFlows.add(flowId); return flowId;
  }
  /** PRIVATE: only main may register these tokens with its owned personal backend. */
  async registrations(): Promise<PersonalServiceInstance[]> {
    await this.initialize();
    return this.manager!.registrations().map((entry) => {
      this.secrets.add(entry.token);
      return { ...entry, url: this.urlFor(entry.instanceId) };
    });
  }
  async progress(flowId: string): Promise<PersonalServicesProgress> {
    await this.initialize();
    const progress = this.manager!.progress(flowId);
    if (progress.state !== "ready") { const clean = this.cleanValue(progress); clean.state = progress.state; return clean; }
    return { state: "ready", instances: progress.instances.map((entry) => {
      this.secrets.add(entry.token);
      return { instanceId: entry.instanceId, name: this.clean(entry.name), token: entry.token, url: this.urlFor(entry.instanceId), service: this.manager!.list().find(item => item.id === entry.instanceId)?.service };
    }) };
  }
  async publicProgress(flowId: string): Promise<PublicPersonalServicesProgress> {
    const progress = await this.progress(flowId);
    if (progress.state === "ready") return { state: "ready", instances: progress.instances.map(({ instanceId, name }) => ({ instanceId, name })) };
    if (progress.state === "failed" && progress.message === "gateway.address") return { state: "failed", message: t("connections.gateway.addressError") };
    if (progress.state === "failed" && progress.message === "gateway.auth") return { state: "failed", message: t("connections.gateway.authError") };
    if (progress.state === "failed" && progress.message === "gateway.unavailable") return { state: "failed", message: t("connections.gateway.unavailable") };
    if (progress.state === "failed" && progress.message === "No new assistants") return { state: "failed", message: t("connections.services.noNew") };
    if (progress.state === "failed" && /This account has no Grok Bot/.test(progress.message)) return { state: "failed", message: t("desktopstatus.services.noGrokBotAccount") };
    if (progress.state === "failed" && /^Grok sign-in timed out/.test(progress.message)) return { state: "failed", message: t("desktopstatus.services.grokSignInTimedOut") };
    if (progress.state === "failed") return { state: "failed", message: /^Sign-in page (could not load|load timed out)/.test(progress.message) ? t("desktopstatus.services.signInPageFailedToLoad") : t("desktopstatus.services.signInIncomplete") };
    if (progress.state === "input") return { state: "input", message: t("desktopstatus.services.followInstructions"), label: progress.label, secret: progress.secret,
      ...(progress.link ? { link: progress.link } : {}), ...(progress.error ? { error: t("desktopstatus.services.inputRejected") } : {}) };
    if (progress.state === "choose") return { state: "choose", message: t("desktopstatus.services.chooseAssistant"), choices: progress.choices };
    if (progress.state === "waiting") {
      let link: { label: string; url: string } | undefined;
      if (progress.link) try {
        const url = new URL(progress.link.url);
        const base = new URL(this.options.env?.grok.webUrl ?? process.env.AGENTSTUDIO_GROKBOT_WEB_URL ?? "https://cursor.com");
        const allowed = ["challenge", "uuid", "mode", "redirectTarget", "supportsSelectedTeamLogin"];
        if ((url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")) && !url.username && !url.password && !url.hash
          && url.origin === base.origin && url.pathname === `${base.pathname.replace(/\/$/, "")}/loginDeepControl` && url.searchParams.has("challenge") && url.searchParams.has("uuid")
          && [...url.searchParams.keys()].every(key => allowed.includes(key))) link = { label: t("connections.flow.grokLoginLink"), url: url.href };
      } catch { /* Never expose callback URLs, credentials or malformed links. */ }
      const grok = /Grok sign-in/i.test(progress.message);
      const message = grok ? /interrupted/.test(progress.message) ? t("desktopstatus.services.receiptNotFoundYet")
        : /browser unavailable/.test(progress.message) ? t("desktopstatus.services.signInPageDidNotOpen")
        : t("desktopstatus.services.completeGrokSignIn")
        : /^Loading sign-in page/.test(progress.message) ? t("desktopstatus.services.loadingSignInPage")
        : /checking|connecting|creating/i.test(progress.message) ? t("desktopstatus.services.checkingAccount") : t("desktopstatus.services.verifyInOriginal");
      return { state: "waiting", message, ...(link ? { link, expiresAt: progress.expiresAt } : {}), ...(progress.actions ? { actions: progress.actions.map(action => ({ ...action, label: action.id === "api-key" ? t("desktopstatus.services.useAccessKey") : action.label })) } : {}) };
    }
    return { state: "cancelled" };
  }
  async choose(flowId: string, choiceId: string) { await this.initialize(); await this.manager!.choose(flowId, choiceId); }
  async submit(flowId: string, value: string) {
    if (typeof value !== "string" || value.length > 8000 || /[\r\n\x00]/.test(value)) throw new Error("Invalid sign-in value");
    await this.initialize(); if (value) this.secrets.add(value); this.manager!.submit(flowId, value);
  }
  async cancel(flowId: string) { await this.initialize(); this.manager!.cancel(flowId); this.loginFlows.delete(flowId); }
  async open(instanceId: string) { await this.initialize(); this.manager!.open(instanceId); }
  async remove(instanceId: string) {
    await this.initialize();
    if (!validId.test(instanceId) || !this.manager!.registrations().some((entry) => entry.instanceId === instanceId)) throw new Error("Unknown personal service instance");
    if (this.manifest.tasks.some((task) => task.instanceId === instanceId && unresolved(task))) throw new Error(t("desktopstatus.services.connectionHasUnresolvedWork"));
    if (this.manifest.approvals?.some(card => card.instanceId === instanceId && card.state === "pending")) throw new Error(t("desktopstatus.services.connectionHasPendingApproval"));
    await this.manager!.remove(instanceId);
    this.avatarImages.delete(instanceId);
  }
  handleLink(url: string) { return this.manager?.handleLink?.(url) ?? false; }
  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    const pending = this.stopOwned(); this.stopPromise = pending; return pending;
  }
  private async stopOwned() {
    this.stopping = true;
    await this.initializing?.catch(() => {});
    if (this.server && !this.storageFault) {
      for (const task of this.manifest.tasks) if (unresolved(task) && !task.approvalWait && !this.manifest.approvals?.some(card => card.instanceId === task.instanceId && card.replyTo === task.messageId)) { task.state = "unknown"; task.uncertain = true; task.updatedAt = now(); task.explanation = t("desktopstatus.services.appClosedUnconfirmed"); }
      try { this.save(); } catch { /* durable prior records remain for restart reconciliation */ }
    }
    try { if (this.manager) await this.manager.stop(); }
    finally {
      this.manager = null;
      const server = this.server; this.server = null;
      if (server) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
    }
  }

  private clean(value: string): string {
    let text = value;
    for (const secret of this.secrets) if (secret) text = text.replaceAll(secret, "[redacted]");
    return text;
  }
  private cleanValue<T>(value: T): T {
    const visit = (item: unknown): unknown => typeof item === "string" ? this.clean(item)
      : Array.isArray(item) ? item.map(visit)
      : item && typeof item === "object" ? Object.fromEntries(Object.entries(item).map(([key, content]) => [key, visit(content)])) : item;
    return visit(value) as T;
  }
  private urlFor(id: string) { return `http://127.0.0.1:${this.manifest.chosenPort}/a2a/${id}`; }
  private save() {
    const temporary = join(this.directory, `.manifest-${randomUUID()}.tmp`);
    let fd: number | undefined;
    try {
      fd = openSync(temporary, "wx", 0o600); writeFileSync(fd, JSON.stringify(this.manifest)); fsyncSync(fd); closeSync(fd); fd = undefined;
      renameSync(temporary, this.manifestPath); chmodSync(this.manifestPath, 0o600);
      syncDirectory(this.directory);
    } catch (error) { this.storageFault = true; throw error; }
    finally { if (fd !== undefined) closeSync(fd); try { unlinkSync(temporary); } catch { /* renamed */ } }
  }
  private async initialize(): Promise<void> {
    if (this.disabled || this.stopping || this.storageFault) throw new Error("Personal services are unavailable; original records have been retained");
    if (this.manager) return;
    if (this.initializing) return this.initializing;
    const pending = this.initializeOwned();
    this.initializing = pending;
    try { await pending; } finally { if (this.initializing === pending) this.initializing = null; }
  }
  private async initializeOwned() {
    // A background catalog read must not create a manifest that would block
    // the next launch, or rewrite saved tasks before we can restore them.
    if (!this.options.createManager) {
      const { safeStorage } = await import("electron");
      if (!safeStorage.isEncryptionAvailable()) throw new CredentialStorageUnavailable();
    }
    this.startedAt = now();
    mkdirSync(this.directory, { recursive: true, mode: 0o700 }); chmodSync(this.directory, 0o700);
    if (existsSync(this.manifestPath)) {
      const input = JSON.parse(readFileSync(this.manifestPath, "utf8")) as Manifest;
      if (input.version !== 1 || !Number.isInteger(input.chosenPort) || input.chosenPort < 1 || input.chosenPort > 65535 || !Array.isArray(input.tasks)
        || input.tasks.some((task) => !task || !validId.test(task.id) || !validId.test(task.instanceId) || !validId.test(task.messageId) || !Array.isArray(task.text) || task.text.some((text) => typeof text !== "string") || !/^[0-9a-f]{64}$/.test(task.requestHash)
          || !["submitted", "working", "input-required", "completed", "failed", "unknown"].includes(task.state))) throw new Error("Personal services manifest is invalid; original data has been retained");
      this.manifest = input;
      for (const response of input.responses ?? []) if (response.state === "sending") response.state = "unknown";
      for (const task of input.tasks) if (unresolved(task)) {
        const knownApproval = input.approvals?.some(card => card.instanceId === task.instanceId && card.replyTo === task.messageId);
        if (!task.uncertain && ["working", "input-required"].includes(task.state) && (task.approvalWait || knownApproval)) {
          this.sends.set(task.id, { accepted: true, completionReady: task.state === "working" && task.text.length > 0, buffered: [] }); continue;
        }
        task.state = "unknown"; task.uncertain = true; task.updatedAt = now(); task.explanation = t("desktopstatus.services.appRestartedUnconfirmed");
      }
    }
    const server = createServer((req, res) => { void this.handle(req, res).catch(() => {
      if (!res.headersSent) this.json(res, 500, { error: { code: "personal_service_error", message: t("desktopstatus.services.responseUnconfirmed") } });
    }); });
    try {
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(this.manifest.chosenPort, "127.0.0.1", resolve); });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Personal service host has no local address");
      this.manifest.chosenPort = address.port; this.server = server; this.save();
      const onEvent = (id: string, event: DirectConnectorEvent) => this.event(id, event);
      let manager: PersonalServicesManager;
      if (this.options.createManager) manager = await this.options.createManager({ directory: this.directory, partitionPrefix: "persist:agentstudio-personal-services", onEvent });
      else {
        const { ConnectorManager, connectorsEnvFromProcess } = await import("./connectors/manager");
        manager = new ConnectorManager({ ...(this.options.env ?? connectorsEnvFromProcess()), port: 0 }, this.directory,
          { partitionPrefix: "persist:agentstudio-personal-services", eventSink: onEvent, disableTracing: true });
      }
      try { await manager.start(); } catch (error) { await manager.stop().catch(() => {}); throw error; }
      if (existsSync(join(this.directory, "connectors.bin")) && !manager.registrations().length) {
        await manager.stop(); throw new Error(t("desktopstatus.services.savedConnectionsNotRestored"));
      }
      this.manager = manager;
      for (const entry of manager.registrations()) this.secrets.add(entry.token);
    } catch (error) {
      this.server = null; server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));
      throw error;
    }
  }
  private json(res: ServerResponse, status: number, value: unknown) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(value));
  }
  private taskResult(task: TaskRecord) {
    return { kind: "task", id: task.id, contextId: task.instanceId,
      status: { state: task.state, timestamp: task.updatedAt, ...(task.explanation ? { message: { kind: "message", role: "agent", messageId: `${task.id}_status`, parts: [{ kind: "text", text: task.explanation }] } } : {}) },
      ...(task.state === "completed" ? { artifacts: [{ artifactId: `${task.id}_result`, name: t("desktopstatus.services.resultName"), parts: [{ kind: "text", text: task.text.join("\n\n") }] }] } : {}),
      metadata: { source: "personal-service", receiptScope: "single_active_service_conversation", uncertain: Boolean(task.uncertain), replayAllowed: false } };
  }
  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (this.stopping || this.storageFault) return this.json(res, 503, { error: "Personal service storage or lifecycle is unavailable; accepted requests are not replayed" });
    const port = this.manifest.chosenPort;
    const host = req.headers.host;
    if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host ?? "") || req.headers.origin !== undefined || req.headers["sec-fetch-site"] === "cross-site") return this.json(res, 403, { error: "Local service access only" });
    const match = /^\/a2a\/([A-Za-z0-9_-]{1,160})$/.exec(req.url ?? "");
    if (!match || req.method !== "POST" || req.headers["content-type"]?.split(";")[0] !== "application/json") return this.json(res, 404, { error: "Not found" });
    const instanceId = match[1]!;
    const instance = this.manager?.registrations().find((entry) => entry.instanceId === instanceId);
    const got = Buffer.from(req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? "");
    const expected = Buffer.from(instance?.token ?? "");
    if (!instance || !got.length || got.length !== expected.length || !timingSafeEqual(got, expected)) return this.json(res, 401, { error: "Unauthenticated" });
    this.secrets.add(instance.token);
    let bytes = 0; const chunks: Buffer[] = [];
    for await (const chunk of req) {
      bytes += (chunk as Buffer).length;
      if (bytes > 1_000_000) { this.json(res, 413, { error: "Request too large" }); return; }
      chunks.push(chunk as Buffer);
    }
    let body: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return this.json(res, 400, { error: "Invalid JSON" }); }
    if (!body || body.jsonrpc !== "2.0" || (typeof body.id !== "string" && typeof body.id !== "number")) return this.json(res, 400, { error: "Invalid JSON-RPC request" });
    const rpcError = (code: number, message: string) => this.json(res, 200, { jsonrpc: "2.0", id: body.id, error: { code, message } });
    const params = body.params as { id?: unknown; message?: { kind?: unknown; role?: unknown; messageId?: unknown; contextId?: unknown; parts?: unknown } } | null;
    if (body.method === "agentstudio/approvals/list") {
      const approvals = (this.manifest.approvals ?? []).filter(card => card.instanceId === instanceId).map(card => {
        const response = this.manifest.responses?.find(item => item.instanceId === instanceId && item.cardId === card.id && item.state !== "stale"
          && (item.requestGeneration ? item.requestGeneration === card.requestGeneration : !card.requestGeneration || item.revision === card.revision));
        const ambiguous = this.manifest.responses?.some(item => item.instanceId === instanceId && item.cardId === card.id && !item.requestGeneration
          && item.state !== "stale" && item.unboundGeneration === card.requestGeneration);
        return { ...card, ...(response ? { deliveryState: response.state, responseRequestId: response.id } : ambiguous ? { deliveryState: "unknown" } : {}) };
      });
      return this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: { approvals } });
    }
    if (body.method === "agentstudio/approvals/respond") {
      const answer = body.params as { id?: string; revision?: string; choice?: string; requestId?: string } | null;
      if (!answer || typeof answer.requestId !== "string" || !validId.test(answer.requestId) || typeof answer.id !== "string" || typeof answer.revision !== "string" || typeof answer.choice !== "string") return rpcError(-32602, "Invalid approval response");
      const hash = digest(JSON.stringify([answer.id, answer.revision, answer.choice]));
      const responses = this.manifest.responses ??= [];
      const prior = responses.find(item => item.instanceId === instanceId && item.id === answer.requestId);
      if (prior) return prior.hash === hash ? this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: { state: prior.state } }) : rpcError(-32602, "Response ID belongs to another choice");
      const card = this.manifest.approvals?.find(item => item.instanceId === instanceId && item.id === answer.id);
      if (card?.originalAppOnly) return rpcError(-32003, "This permission must be decided in the original application");
      if (!card || card.state !== "pending" || card.revision !== answer.revision || !card.choices.some(item => item.key === answer.choice) || !this.manager?.decideDirect) return rpcError(-32003, "Approval was changed or answered; refresh before choosing");
      if (responses.some(item => item.instanceId === instanceId && item.cardId === card.id && item.state !== "stale"
        && (item.state !== "accepted" || !card.requestGeneration || (item.requestGeneration || item.unboundGeneration) === card.requestGeneration
          || !item.requestGeneration && !item.unboundGeneration))) return rpcError(-32003, "An answer was already attempted; inspect the original service");
      const receipt: ApprovalResponse = { id: answer.requestId, instanceId, hash, cardId: card.id, revision: card.revision, requestGeneration: card.requestGeneration, state: "sending" };
      responses.push(receipt); this.save(); // Never replay an uncertain provider mutation.
      try { await this.manager.decideDirect(instanceId, card.id, answer.choice); receipt.state = "accepted"; }
      catch (error) { receipt.state = error instanceof Error && error.message === "unknown approval" ? "stale" : "unknown"; }
      this.save(); return this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: { state: receipt.state } });
    }
    if (body.method === "tasks/get") {
      const task = this.manifest.tasks.find((entry) => entry.id === params?.id && entry.instanceId === instanceId);
      return task ? this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: this.taskResult(task) }) : rpcError(-32001, "Unknown task");
    }
    if (body.method !== "message/send") return rpcError(-32601, "Unsupported method");
    const message = params?.message;
    if (!message || message.kind !== "message" || message.role !== "user" || typeof message.messageId !== "string" || !validId.test(message.messageId)
      || !Array.isArray(message.parts) || !message.parts.length || message.parts.some((part: unknown) => !part || typeof part !== "object" || (part as { kind?: unknown }).kind !== "text" || typeof (part as { text?: unknown }).text !== "string")) return rpcError(-32602, "A text message with a stable messageId is required");
    const text = (message.parts as { kind: string; text: string }[]).map((part) => part.text).join("\n\n");
    if (!text.trim() || text.length > 100_000) return rpcError(-32602, "Invalid message length");
    const contextId = message.contextId;
    if (contextId !== undefined && (typeof contextId !== "string" || !validId.test(contextId))) return rpcError(-32602, "Invalid conversation");
    const requestHash = digest(JSON.stringify(contextId ? [contextId, message.parts] : message.parts));
    const previous = this.manifest.tasks.find((task) => task.instanceId === instanceId && task.messageId === message.messageId);
    if (previous) return previous.requestHash === requestHash ? this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: this.taskResult(previous) }) : rpcError(-32602, "messageId already belongs to another payload");
    if (this.manifest.tasks.some((task) => task.instanceId === instanceId && unresolved(task))) return rpcError(-32002, "An earlier task is unresolved; inspect the original service. It must not be overwritten or replayed.");
    const task: TaskRecord = { id: `pst_${randomUUID()}`, instanceId, messageId: message.messageId, requestHash, state: "submitted", createdAt: now(), updatedAt: now(), text: [] };
    // A local readiness rejection is known to precede any provider dispatch.
    // Return a durable terminal task so the caller can read it back instead of
    // losing the receipt and classifying this as an uncertain external send.
    if (this.manager!.list().find((entry) => entry.id === instanceId)?.status !== "ready") {
      task.state = "failed"; task.explanation = t("desktopstatus.services.notReadyToSend");
      this.manifest.tasks.push(task); this.save();
      return this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: this.taskResult(task) });
    }
    this.manifest.tasks.push(task); this.save(); // Must be durable before any external send.
    this.sends.set(task.id, { accepted: false, completionReady: false, buffered: [] });
    this.json(res, 200, { jsonrpc: "2.0", id: body.id, result: this.taskResult(task) });
    void this.dispatch(task, text, contextId);
  }
  private async dispatch(task: TaskRecord, text: string, contextId?: string) {
    try {
      await this.manager!.sendDirect(task.instanceId, { session_id: contextId ? `thread:${contextId}` : `personal:${task.id}`, message_id: task.messageId, text, sent_at: task.createdAt });
      const send = this.sends.get(task.id);
      if (!send || this.stopping) return;
      send.accepted = true;
      if (task.state === "submitted") { task.state = "working"; task.updatedAt = now(); this.save(); }
      for (const event of send.buffered.splice(0)) this.event(task.instanceId, event);
    } catch (error) {
      if (this.stopping) return;
      if (error instanceof NotSentError) {
        this.sends.delete(task.id); task.state = "failed"; task.uncertain = false; task.updatedAt = now();
        task.explanation = error.reason === "not_ready" ? t("desktopstatus.services.notReadyToSend") : t("desktopstatus.services.pendingConversation"); this.save(); return;
      }
      this.sends.delete(task.id); task.state = "unknown"; task.uncertain = true; task.updatedAt = now();
      task.explanation = t("desktopstatus.services.sendUnconfirmed"); this.save();
    }
  }
  private event(instanceId: string, raw: DirectConnectorEvent) {
    if (this.stopping) return;
    if (raw.type === "native_approval") {
      const card = this.cleanValue(raw.card);
      const approvals = this.manifest.approvals ??= [];
      const index = approvals.findIndex(item => item.instanceId === instanceId && item.id === card.id);
      // A read-only provider refresh may omit turn metadata. Its established
      // private binding belongs to this card and must survive that refresh.
      const prior = index >= 0 ? approvals[index] : undefined;
      const exactLegacy = prior && !prior.requestGeneration && card.requestGeneration && prior.revision === card.revision;
      if (card.requestGeneration) for (const response of this.manifest.responses || []) {
        if (response.instanceId !== instanceId || response.cardId !== card.id || response.requestGeneration || response.state === "stale") continue;
        if (response.revision === card.revision) response.requestGeneration = card.requestGeneration;
        // Preserve ambiguity without claiming this generation was acknowledged.
        // A subsequent proven generation can proceed; unknown sends still fence all.
        else response.unboundGeneration ??= card.requestGeneration;
      }
      const sameRequest = prior && ((prior.requestGeneration || null) === (card.requestGeneration || null) || exactLegacy);
      if (sameRequest && prior.replyTo) card.replyTo = prior.replyTo;
      // A restored connector infers "original" without its former in-memory
      // cards. Keep a proven local answer only for the same unambiguous choice.
      if (sameRequest && prior.state === "resolved" && prior.source === "agentroom" && card.state === "resolved"
        && card.choiceLabel?.trim() && card.choiceLabel === prior.choiceLabel
        && prior.choices.filter(choice => choice.label === card.choiceLabel).length === 1
        && card.choices.filter(choice => choice.label === card.choiceLabel).length === 1
        && this.manifest.responses?.some(response => response.instanceId === instanceId && response.cardId === card.id && response.state === "accepted"
          && (response.requestGeneration || null) === (card.requestGeneration || null))) card.source = "agentroom";
      if (index < 0) approvals.push({ ...card, instanceId }); else approvals[index] = { ...card, instanceId };
      const newRequest = !sameRequest;
      const related = this.manifest.tasks.find(item => item.instanceId === instanceId && item.messageId === card.replyTo && (unresolved(item) || newRequest && item.state === "completed"));
      if (related?.state === "completed" && newRequest) {
        this.sends.set(related.id, { accepted: true, completionReady: false, buffered: [] }); related.state = "working";
      }
      const relatedSend = related && this.sends.get(related.id);
      if (relatedSend && !relatedSend.accepted) { relatedSend.buffered.push(raw); this.save(); return; }
      if (related && card.state === "pending" && relatedSend?.accepted) {
        related.approvalWait = true; related.state = "input-required"; related.explanation = t("desktopstatus.services.grokWaitingForChoice");
        this.sends.get(related.id)!.completionReady = false;
      }
      this.save(); return;
    }
    const task = this.manifest.tasks.find((entry) => entry.instanceId === instanceId && unresolved(entry));
    if (!task || task.state === "unknown") return;
    const send = this.sends.get(task.id);
    if (!send) return;
    if (!send.accepted) { if (send.buffered.length < 100) send.buffered.push(raw); return; }
    const event = raw.type === "message" ? { ...raw, text: this.clean(raw.text) } : raw;
    if (event.type === "input_required" && event.messageId === task.messageId) {
      send.completionReady = false;
      task.state = "input-required"; task.explanation = t("desktopstatus.services.needsStep");
    } else if (event.type === "uncertain" && event.messageId === task.messageId) {
      task.state = "unknown"; task.uncertain = true; task.explanation = t("desktopstatus.services.replyAttributionUnknown");
    } else if (event.type === "message") {
      if (event.history) return;
      if (event.from_user) {
        task.state = "unknown"; task.uncertain = true; task.explanation = t("desktopstatus.services.anotherUserMessage");
      } else if (event.reply_to === task.messageId && event.text.trim()) {
        task.text.push(event.text);
        if (task.state === "working" && !event.provisional) send.completionReady = true;
      }
      // Uncorrelated replies, history and autonomous provider messages are never results.
    } else if (event.type === "approval_request") {
      send.completionReady = false;
      task.state = "input-required"; task.explanation = t("desktopstatus.services.needsDecision");
    } else if (event.type === "status" && event.state === "working" && task.state === "input-required") {
      task.state = "working"; task.approvalWait = false; task.explanation = undefined;
      // Earlier partial text cannot complete the resumed phase on an idle-only event.
      send.completionReady = false;
    } else if (event.type === "status" && event.state === "idle" && task.state === "working" && send.completionReady && task.text.length) {
      task.state = "completed"; this.sends.delete(task.id);
    } else return;
    task.updatedAt = now(); this.save();
  }
}
