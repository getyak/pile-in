import { readMatrixGroupRunScope, type MatrixGroupReply, type MatrixGroupRunScope, type MatrixGroupTrigger } from "../../../personal/src/matrix-group-contract";
import { mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, readFileSync, unlinkSync } from "node:fs";
import { basename, dirname, join, isAbsolute } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { UtilityProcess } from "electron";
import { isArtifactId, readPersonalRequest, type ExecutionProjectChoice, type PersonalChange, type PersonalRequest, type PersonalResponse, type PersonalSaveResult } from "../shared/personal-api";
import { WorkspaceDiagnostics, type WorkspaceFailure } from "./workspace-diagnostics";
import { desktopLocale, t } from "../shared/locale";
import type { readReceivedAgentCard } from "./received-agent-card";

import type { NativeIntegrationReply } from "@agentstudio/personal/desktop-contract";
import type { WorkspaceReference } from "../../../personal/src/conversation-state";
import type { AgentCallDuration, AgentIdentityProposalInput, AgentIdentityState, AgentTemplateImport, CallerProjectSave, FederatedAgentCandidate, FederatedAgentConversation, FederatedAgentDirectorySnapshot, FederatedAgentSelection,
  FederatedApproval, FederatedArtifactDraft, FederatedFriendScope, FederatedGroupAgents, FederatedInvitationSelection, FederatedOwnerGrant, FederatedOwnerRequest, FederatedRoomAgents, FederatedWorkspaceEdit, ImportedAgent, OwnerAgentActivity, OwnerAgentActivityHistory } from "../../../personal/src/federated-agent-contract";
import type { AgentDeviceAck, AgentDeviceIncoming, AgentDeviceReceipt, AgentDeviceSend } from "../shared/matrix-agent-device";
import type { FederatedAuthoritySnapshot, FederatedSourceOwner } from "../shared/matrix-agent-authority";
import type { ManagedMatrixAccount, ManagedMatrixSession, MatrixOwnAgentReceipt } from "../shared/federated-matrix";

export type { FederatedAuthoritySnapshot, FederatedSourceOwner } from "../shared/matrix-agent-authority";
export type FederatedInvocation = {
  owner: FederatedSourceOwner; caller: { mxid: string; identityKey: string }; eventRoomId: string; eventTimestamp: number;
  eventId: string; senderDeviceId: string; membershipGeneration: string; channelGeneration: string;
  input: { version: 1; requestId: string; publicationId: string; roomId: string; channelRoomId: string; purpose: string; inputRefs: { roomId: string; eventId: string }[] };
};
export type FederatedReceipt = AgentDeviceReceipt;
export type FederatedReceiptAck = AgentDeviceAck;
export type MatrixOwnAgentScope = { roomId: string; ownerMxid: string; peerMxid: string; deviceId: string; membership: string };
export type MatrixOwnAgentReply = { scope: MatrixOwnAgentScope; requestId: string; name: string; runtime: "codex" | "claude" | "pi"; text: string };
type FederatedDecision = { version: number; action: "deny" }
  | { version: number; action: "allow"; duration?: AgentCallDuration; maxUses?: number; maxConcurrent?: number; maxCostUnits?: number; workspaceFiles?: WorkspaceReference[] };

export type FederatedAgentCommand =
  | { action: "replace-authority"; snapshot: FederatedAuthoritySnapshot }
  | { action: "receive"; invocation: FederatedInvocation }
  | { action: "receive-device"; packet: AgentDeviceIncoming }
  | { action: "matrix-group-consent-set"; roomId: string; ownerMxid: string; deviceId: string; agentId: string; grant?: { id: string; proactive: boolean } }
  | { action: "matrix-group-consent-check"; scope: MatrixGroupRunScope }
  | { action: "matrix-group-dispatch"; trigger: MatrixGroupTrigger }
  | { action: "matrix-group-replies"; ownerMxid: string; deviceId: string }
  | { action: "matrix-group-finish"; scope: MatrixGroupRunScope }
  | { action: "matrix-dm-prepare"; scope: MatrixOwnAgentScope; requestId: string; agentId: string; text: string; includeHistory?: boolean }
  | { action: "matrix-dm-dispatch"; scope: MatrixOwnAgentScope; requestId: string; receipt: MatrixOwnAgentReceipt }
  | { action: "matrix-dm-finish"; scope: MatrixOwnAgentScope; requestId: string }
  | { action: "matrix-dm-replies"; ownerMxid: string; deviceId: string }
  | { action: "profile-list"; ownerMxid: string }
  | { action: "profile-visibility"; ownerMxid: string; contactId: string; visible: boolean }
  | ({ owner: FederatedSourceOwner } & (
    { action: "candidates" | "requests" | "device-conversations" | "delegation-outbox" | "approval-inbox" }
    | { action: "owner-activity" }
    | { action: "owner-activity-history"; conversationId: string; beforeId?: string }
    | { action: "directory"; scope: FederatedFriendScope; includeDefaults?: boolean; withFolderSupport?: boolean }
    | { action: "profile-shared"; scope: FederatedFriendScope }
    | { action: "set-agent-sharing"; scope: FederatedFriendScope; input: { expectedVersion: number; agentId: string; enabled: boolean } }
    | { action: "save-directory"; scope: FederatedFriendScope; input: { expectedVersion: number; selections?: FederatedAgentSelection[]; showAllFriendProfiles?: boolean } }
    | { action: "apply-invitation-directory"; scope: FederatedFriendScope; receiptId: string; selections: FederatedInvitationSelection[]; showAllFriendProfiles?: true }
    | { action: "device-view"; scope: FederatedFriendScope; targetKey?: string; groupRoomId?: string }
    | { action: "group-agent-view"; roomId: string }
    | { action: "import-agent-template"; scope: FederatedFriendScope; input: AgentTemplateImport }
    | { action: "prepare-device-call"; scope: FederatedFriendScope; input: { requestId: string; publicationId: string; targetKey: string; purpose: string; folderToken?: string; groupRoomId?: string; ownerReadable?: true; roomEventId?: string; roomTransactionId?: string } }
    | { action: "device-folder-offer"; scope: FederatedFriendScope; targetKey: string; projectId: string }
    | { action: "device-folder-review"; scope: FederatedFriendScope; targetKey: string; requestId: string; choice: "apply" | "dismiss" | "stop"; draftId?: string }
    | { action: "register-caller-project"; directory: string }
    | { action: "device-project-save"; scope: FederatedFriendScope; requestId: string; targetKey: string; directory: string; expectedResultHash: string }
    | { action: "device-call-sent"; scope: FederatedFriendScope; requestId: string }
    | { action: "prepare-device-identity"; scope: FederatedFriendScope; input: { targetKey: string; proposal: AgentIdentityProposalInput } }
    | { action: "device-identity-sent"; scope: FederatedFriendScope; proposalId: string }
    | { action: "device-identity-review"; scope: FederatedFriendScope; proposalId: string; version: number; choice: "approve" | "reject" }
    | { action: "device-artifact-review"; scope: FederatedFriendScope; groupRoomId?: string; draftId: string; version: number; decision: "save" | "dismiss" }
    | { action: "device-workspace-edit-preview"; scope: FederatedFriendScope; groupRoomId?: string; draftId: string }
    | { action: "device-workspace-edit-review"; scope: FederatedFriendScope; groupRoomId?: string; draftId: string; version: number; decision: "apply" | "dismiss" }
    | { action: "grant"; grantId: string }
    | { action: "decide"; requestKey: string; decision: FederatedDecision }
    | { action: "revoke"; grantId: string; version: number }
    | { action: "reconcile"; requestKey: string; version: number }
  ));

export type FederatedReply = {
  "profile-list": { epoch?: string; revision: number; cards: { id: string; name: string }[] };
  "profile-visibility": FederatedReply["profile-list"];
  "profile-shared": FederatedReply["profile-list"];
  "replace-authority": { sequence: number }; receive: FederatedOwnerRequest; candidates: FederatedAgentCandidate[];
  "set-agent-sharing": FederatedAgentDirectorySnapshot;
  directory: (FederatedAgentDirectorySnapshot & { folderAgents?: string[] }) | null; "save-directory": FederatedAgentDirectorySnapshot; requests: FederatedOwnerRequest[];
  grant: FederatedOwnerGrant; decide: FederatedOwnerRequest; revoke: FederatedOwnerGrant; reconcile: FederatedOwnerRequest;
  "receive-device": FederatedOwnerRequest | { accepted: true }; "device-view": FederatedRoomAgents;
  "group-agent-view": FederatedGroupAgents;
  "import-agent-template": ImportedAgent;
  "apply-invitation-directory": FederatedAgentDirectorySnapshot;
  "device-folder-offer": { token: string; root: string; count: number; truncated: boolean };
  "device-folder-review": { accepted: true };
  "register-caller-project": { accepted: true };
  "device-project-save": CallerProjectSave;
  "delegation-outbox": AgentDeviceSend[];
  "prepare-device-call": AgentDeviceSend | null; "device-call-sent": { accepted: true };
  "prepare-device-identity": AgentDeviceSend | null; "device-identity-sent": { accepted: true };
  "device-identity-review": { state: AgentIdentityState };
  "device-artifact-review": FederatedArtifactDraft;
  "device-workspace-edit-preview": FederatedWorkspaceEdit; "device-workspace-edit-review": FederatedWorkspaceEdit;
  "device-conversations": FederatedAgentConversation[];
  "owner-activity": OwnerAgentActivity;
  "owner-activity-history": OwnerAgentActivityHistory;
  "matrix-group-consent-set": { accepted: true };
  "matrix-group-consent-check": { current: boolean };
  "matrix-group-dispatch": { accepted: true };
  "matrix-group-replies": { pending: boolean; replies: MatrixGroupReply[] };
  "matrix-group-finish": { accepted: true };
  "matrix-dm-prepare": { humanText: string };
  "matrix-dm-dispatch": { accepted: true };
  "matrix-dm-replies": { pending: boolean; replies: MatrixOwnAgentReply[];
    prepared: { scope: MatrixOwnAgentScope; requestId: string; humanTextHash: string }[];
    failures: { scope: MatrixOwnAgentScope; requestId: string; name: string }[] };
  "matrix-dm-finish": { accepted: true };
  "approval-inbox": FederatedApproval[];
};

export class FederatedAgentBridgeError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code === "folder_changed" ? t("desktopstatus.artifact.folderChanged") :
      code === "folder_empty" ? t("desktopstatus.artifact.folderEmpty") :
      code === "folder_unavailable" ? t("desktopstatus.artifact.folderUnavailable") :
      code === "project_scope" ? t("desktopstatus.project.scope") :
      code === "project_export_changed" ? t("desktopstatus.project.exportChanged") : t("desktopstatus.federated.unconfirmed"));
  }
}

type OwnedChild = Pick<UtilityProcess, "on" | "once" | "removeListener" | "postMessage" | "kill" | "pid">;
type Fork = (path: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: "ignore"; serviceName: string }) => OwnedChild;
type RuntimeInfo = { electron?: string; node: string; sqlite: string };
type UtilityIdentity = { pid: number; creationTime: number; type: string; name: string };
export type MobilePairingPrompt = { code: string; deviceName: string; expiresAt: number };
type HostOptions = {
  connectorFree?: boolean;
  dataDir: string;
  workerPath: string;
  staticDir: string;
  fork: Fork;
  chooseSavePath(defaultName: string): Promise<string | null>;
  onChanged(event: PersonalChange): void;
  onMobilePairingPrompt?(prompt: MobilePairingPrompt | null): void;
  prepareContactPortrait?(png: Buffer): string | undefined;
  publishFederatedAgentReceipt?(receipt: FederatedReceipt, signal: AbortSignal): Promise<FederatedReceiptAck>;
  checkMatrixGroupDispatch?(scope: MatrixGroupRunScope, signal: AbortSignal): Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  buildRef?: string;
  codexCommand?: string;
  dshAutoReviewDefault?: boolean;
  testExportDir?: string;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
  processIdentity?(pid: number): UtilityIdentity | null;
  onFederatedReady?(): void;
  onUnavailable?(): void;
  forceKill?(pid: number): void;
};

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const unavailable = (message: string, hint?: WorkspaceFailure): PersonalResponse => ({
  status: 503, body: { error: { code: "personal_runtime_unavailable", message, ...(hint && { hint }) } },
});

// Check the shape the inbox consumes before replacing its cached snapshot.
function isWorkspaceBootstrap(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const b = value as Record<string, unknown>;
  return !!b.workspace && typeof b.workspace === "object" && !Array.isArray(b.workspace)
    && !!b.settings && typeof b.settings === "object" && !Array.isArray(b.settings)
    && Array.isArray(b.connections) && Array.isArray(b.memories)
    && Array.isArray(b.threads) && b.threads.every(thread => typeof thread?.id === "string" && typeof thread.title === "string");
}

/** Owns exactly one utility and one profile. It never attaches to a discovered port. */
export class PersonalHost {
  private child: OwnedChild | null = null;
  private origin: string | null = null;
  private state: "idle" | "starting" | "ready" | "failed" | "stopping" = "idle";
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private restartPromise: Promise<void> | null = null;
  private generation = 0;
  private restartGeneration = -1;
  private shutdownRequested = false;
  private identities = new WeakMap<object, UtilityIdentity>();
  private autoRestarts = 0;
  private expected = new WeakSet<object>();
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private error: string | undefined;
  private runtime: RuntimeInfo | null = null;
  private ownerId: string | null = null;
  private friendsAccountGeneration = 0;
  private nativeSources = new Map<string, { connectionId: string; instanceId: string; service?: string }>();
  private federatedPublishes = new Map<string, AbortController>();

  /** The last failure, rendered in the language the main process owns. */
  private get errorText(): string { return this.error ?? t("desktopstatus.host.notStarted"); }

  readonly diagnostics: WorkspaceDiagnostics;

  constructor(private readonly options: HostOptions) {
    this.diagnostics = new WorkspaceDiagnostics(options.dataDir);
  }

  private readIdentity(child: OwnedChild): UtilityIdentity | null {
    if (!child.pid) return null;
    let identity: UtilityIdentity | null | undefined;
    try { identity = this.options.processIdentity?.(child.pid); } catch { return null; }
    if (!identity || identity.pid !== child.pid || identity.type !== "Utility" || identity.name !== "AgentRoom Personal Runtime" || !Number.isFinite(identity.creationTime) || identity.creationTime <= 0) return null;
    return { ...identity };
  }

  private captureIdentity(child: OwnedChild) {
    if (this.identities.has(child)) return;
    const identity = this.readIdentity(child);
    if (identity) this.identities.set(child, identity);
  }

  private forceOwnedChild(child: OwnedChild) {
    const original = this.identities.get(child), current = this.readIdentity(child);
    if (this.child !== child || !original || !current || original.pid !== current.pid || original.creationTime !== current.creationTime || original.name !== current.name || original.type !== current.type) return;
    try { if (this.options.forceKill) this.options.forceKill(current.pid); else process.kill(current.pid, "SIGKILL"); }
    catch { /* already reaped; never search for another process */ }
  }

  async start(): Promise<void> {
    if (this.shutdownRequested) throw new Error(t("desktopstatus.host.closing"));
    if (this.state === "ready") return;
    if (this.startPromise) return this.startPromise;
    if (this.state === "failed" || this.state === "stopping") throw new Error(this.errorText);
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    this.state = "starting";
    mkdirSync(this.options.dataDir, { recursive: true, mode: 0o700 });
    const env = { ...(this.options.env || process.env) }; delete env.ELECTRON_RUN_AS_NODE;
    const ownerId = randomUUID(); this.ownerId = ownerId;
    let child: OwnedChild;
    try { child = this.options.fork(this.options.workerPath, [], { cwd: this.options.dataDir, env, stdio: "ignore", serviceName: "AgentRoom Personal Runtime" }); }
    catch { this.state = "failed"; this.error = t("desktopstatus.host.startFailed"); throw new Error(this.errorText); }
    this.child = child;
    child.once("spawn", () => this.captureIdentity(child));
    const pending = new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (message: string) => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.origin = null; this.state = "failed"; this.error = message;
        this.expected.add(child); child.kill(); reject(new Error(message));
      };
      const timer = setTimeout(() => fail(t("desktopstatus.host.startTimeout")), this.options.startTimeoutMs || 15_000);
      timer.unref();
      child.on("message", (message: unknown) => {
        if (this.child !== child || !message || typeof message !== "object") return;
        const data = message as Record<string, unknown>;
        if (data.ownerId !== ownerId) return;
        if (data.type === "ready" && !settled && this.state === "starting") {
          if (data.workspace !== this.options.dataDir || !Number.isInteger(data.port) || Number(data.port) < 1 || Number(data.port) > 65535) { fail(t("desktopstatus.host.invalidWorkspace")); return; }
          this.captureIdentity(child);
          settled = true; clearTimeout(timer); this.origin = `http://127.0.0.1:${data.port}`; this.state = "ready";
          this.friendsAccountGeneration = typeof data.friendsAccountGeneration === "number" ? data.friendsAccountGeneration : 0;
          this.runtime = data.runtime as RuntimeInfo; resolve();
          this.options.onFederatedReady?.();
          for (const source of this.nativeSources.values()) void this.registerNativeSource(source).catch(() => {}); this.options.onChanged({});
        } else if (data.type === "startup_error") fail(typeof data.message === "string" ? data.message.slice(0, 600) : t("desktopstatus.host.cannotStart"));
        else if (data.type === "changed" && this.state === "ready") {
          const event = data.event && typeof data.event === "object" ? data.event as PersonalChange : {};
          if (event.friendsAccountChanged === true) this.friendsAccountGeneration++;
          const preview = event.previewCheck;
          const valid = preview && [preview.workId, preview.artifactId, preview.revisionId].every(value => typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value));
          this.options.onChanged({ ...(typeof event.threadId === "string" ? { threadId: event.threadId } : {}), ...(valid ? { previewCheck: preview } : {}), ...(event.progressOnly === true ? { progressOnly: true } : {}), ...(event.agentCardInbox === true ? { agentCardInbox: true } : {}), ...(event.friendsAccountChanged === true ? { friendsAccountChanged: true } : {}), ...(event.agentCardPending === true ? { agentCardPending: true } : {}) });
        } else if (data.type === "mobile-pairing-prompt" && this.state === "ready") {
          if (data.prompt === null) this.options.onMobilePairingPrompt?.(null);
          else if (data.prompt && typeof data.prompt === "object") {
            const { code, deviceName, expiresAt } = data.prompt as Record<string, unknown>;
            if (typeof code === "string" && /^\d{6}$/.test(code) && typeof deviceName === "string" && deviceName.length <= 80 &&
                typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > Date.now()) {
              this.options.onMobilePairingPrompt?.({ code, deviceName, expiresAt });
            }
          }
        } else if (data.type === "contact-portrait" && this.state === "ready" &&
            typeof data.requestId === "string" && /^[a-f0-9-]{36}$/.test(data.requestId) &&
            data.png instanceof Uint8Array && data.png.byteLength <= 512_000) {
          const png = Buffer.from(data.png);
          const valid = png.length > 33 && png.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
            png.readUInt32BE(8) === 13 && png.toString("ascii", 12, 16) === "IHDR" &&
            [png.readUInt32BE(16), png.readUInt32BE(20)].every(size => size > 0 && size <= 256);
          let portraitPng: string | undefined;
          try { if (valid) portraitPng = this.options.prepareContactPortrait?.(png); }
          catch { /* An invalid image must not interrupt the workspace. */ }
          try { child.postMessage({ type: "contact-portrait-reply", ownerId, requestId: data.requestId, portraitPng }); }
          catch { /* The worker exited before receiving the reply. */ }
        } else if (data.type === "federated-agent-receipt" && this.state === "ready") {
          void this.publishFederatedReceipt(child, ownerId, data);
        } else if (data.type === "matrix-group-dispatch-check" && this.state === "ready") {
          void this.checkMatrixGroupDispatch(child, ownerId, data);
        } else if ((data.type === "federated-agent-receipt-cancel" || data.type === "matrix-group-dispatch-check-cancel") &&
            typeof data.requestId === "string") {
          this.federatedPublishes.get(data.requestId)?.abort();
        }
      });
      child.once("exit", () => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error(t("desktopstatus.host.exitedDuringStart"))); }
        if (this.child !== child) return;
        this.abortFederatedPublishes();
        this.options.onMobilePairingPrompt?.(null);
        this.child = null; this.origin = null;
        if (this.expected.has(child) || this.state === "stopping" || this.shutdownRequested) return;
        this.diagnostics.record("runtime", "workspace_stopped");
        this.error = t("desktopstatus.host.stopped");
        if (this.autoRestarts < 1) {
          this.autoRestarts++; this.state = "idle";
          this.restartTimer = setTimeout(() => { this.restartTimer = null; void this.start().catch(() => this.options.onChanged({})); }, 250);
          this.restartTimer.unref();
        } else this.state = "failed";
        this.options.onUnavailable?.();
        this.options.onChanged({});
      });
      try { child.postMessage({ type: "start", ownerId, ...(this.options.connectorFree && { connectorFree: true }), dataDir: this.options.dataDir, staticDir: this.options.staticDir,
        buildRef: this.options.buildRef, codexCommand: this.options.codexCommand,
        dshAutoReviewDefault: this.options.dshAutoReviewDefault === true }); }
      catch { fail(t("desktopstatus.host.unreachable")); }
    });
    const tracked = pending.finally(() => { if (this.startPromise === tracked) this.startPromise = null; });
    this.startPromise = tracked;
    return tracked;
  }

  updateWorkspaceMatrixConnection(connection: { origin: string; userId: string } | undefined) {
    if (this.state === "ready" && this.child) this.child.postMessage({
      type: "workspace-matrix-connection", ownerId: this.ownerId, connection,
    });
  }

  reportArtifactPreview(workId: string, revisionId: string, checks: unknown) {
    if (this.state === "ready" && this.child) this.child.postMessage({ type: "artifact-preview-result", workId, revisionId, checks });
  }

  async request(input: PersonalRequest): Promise<PersonalResponse> {
    return this.sendRequest(readPersonalRequest(input));
  }

  async notificationSnapshot(): Promise<PersonalResponse> {
    if (this.state !== "ready") return unavailable(this.errorText);
    return this.sendRequest({ path: "/api/workspace/notification-snapshot", method: "GET" });
  }

  /** Main-process folder chooser only; never exposed through renderer request. */
  async registerProject(path: string): Promise<PersonalResponse> {
    if (!isAbsolute(path) || path.length > 4096 || path.includes("\0")) throw new Error("Invalid project directory");
    return this.sendRequest({ path: "/api/roomie/projects", method: "POST", body: { clientId: randomUUID(), path } });
  }

  /** Persist the native choice using the exact utility and account that opened the picker. */
  async chooseExecutionProject(chooseDirectory: () => Promise<string | null>, workspaceCurrent: () => boolean): Promise<ExecutionProjectChoice> {
    const changed = () => new Error(t("desktopstatus.workspace.directoryChanged"));
    const unavailable = () => new Error(t("desktopstatus.workspace.directoryUnsaveable"));
    const generation = this.generation;
    try { await this.start(); } catch { throw unavailable(); }
    const { child, ownerId, friendsAccountGeneration } = this;
    const sameContext = () => this.child === child && this.ownerId === ownerId && this.state === "ready" &&
      this.generation === generation && this.friendsAccountGeneration === friendsAccountGeneration && workspaceCurrent();
    if (!child || !ownerId || !sameContext()) throw changed();
    const path = await chooseDirectory();
    if (!path) return { cancelled: true };
    if (!sameContext()) throw changed();
    if (!isAbsolute(path) || path.length > 4096 || path.includes("\0")) throw unavailable();
    const requestId = randomUUID();
    return new Promise((resolveProject, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(unavailable()); };
      const received = (value: unknown) => {
        const data = value as { type?: string; ownerId?: string; requestId?: string; error?: string; result?: { id?: unknown } };
        if (data?.type !== "execution-project-registered" || data.ownerId !== ownerId || data.requestId !== requestId) return;
        cleanup();
        if (!sameContext() || data.error === "account_changed") reject(changed());
        else if (data.error || typeof data.result?.id !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(data.result.id)) reject(unavailable());
        else resolveProject({ cancelled: false, projectId: data.result.id });
      };
      const timer = setTimeout(exited, 10_000);
      timer.unref();
      child.on("message", received);
      child.once("exit", exited);
      try { child.postMessage({ type: "register-execution-project", ownerId, requestId, path, friendsAccountGeneration }); }
      catch { exited(); }
    });
  }

  private async sendRequest(request: PersonalRequest): Promise<PersonalResponse> {
    const probe = request.method !== "GET" ? undefined : request.path === "/api/health" ? "health"
      : request.path === "/api/bootstrap?discover=0" ? "bootstrap" : undefined;
    const started = performance.now();
    const failed = (hint: WorkspaceFailure, message = this.errorText) => {
      if (probe && !this.shutdownRequested) this.diagnostics.record(probe, hint, performance.now() - started);
      return unavailable(message, hint);
    };
    try { await this.start(); } catch { return failed("workspace_stopped"); }
    const { origin, child } = this;
    if (!origin || this.state !== "ready") return failed("workspace_stopped");
    const signal = AbortSignal.timeout(probe ? 15_000 : 45_000);
    for (let attempt = 0; ; attempt++) {
      let received = false;
      try {
        const response = await fetch(`${origin}${request.path}`, {
          method: request.method, redirect: "error", signal,
          headers: { Accept: "application/json", "Accept-Language": desktopLocale(), ...(request.body === undefined ? {} : { "Content-Type": "application/json" }) },
          ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        });
        received = true;
        const body = await response.json() as unknown;
        if (probe && (this.child !== child || this.origin !== origin)) return failed("workspace_stopped");
        if (probe === "bootstrap" && response.ok) {
          if (!isWorkspaceBootstrap(body)) return failed("workspace_invalid_response", t("desktopstatus.workspace.responseUnconfirmed"));
          this.diagnostics.record(probe, "recovered", performance.now() - started);
        }
        if (request.path === "/api/health" && body && typeof body === "object") return { status: response.status, body: { ...body, desktopRuntime: this.runtime } };
        return { status: response.status, body };
      } catch (error) {
        const message = t("desktopstatus.workspace.responseUnconfirmed");
        if (signal.aborted) return failed("workspace_timeout", message);
        if (this.child !== child || this.origin !== origin || this.state !== "ready") return failed("workspace_stopped", message);
        if (received) return failed("workspace_invalid_response", message);
        // Allow one fresh read after a dropped socket, within the same deadline
        // and worker. A write may already have been accepted. Never replay it.
        if (!probe || attempt || !(error instanceof TypeError)) return failed("workspace_unreachable", message);
        this.diagnostics.record(probe, "workspace_unreachable", performance.now() - started);
      }
    }
  }

  /** Private owner-bound utility message, deliberately absent from preload/HTTP. */
  async federated<C extends FederatedAgentCommand>(command: C): Promise<FederatedReply[C["action"]]> {
    await this.start();
    const child = this.child, ownerId = this.ownerId, requestId = randomUUID();
    const unavailable = () => new FederatedAgentBridgeError(503, "federated_agent_runtime_unavailable");
    if (!child || !ownerId || this.state !== "ready") throw unavailable();
    return new Promise<FederatedReply[C["action"]]>((resolveResult, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(unavailable()); };
      const received = (value: unknown) => {
        const data = value as { type?: string; ownerId?: string; requestId?: string; error?: { code: string; status: number }; result: FederatedReply[C["action"]] };
        if (data?.type !== "federated-agent-reply" || data.ownerId !== ownerId || data.requestId !== requestId) return;
        cleanup();
        if (this.child !== child || this.state !== "ready") reject(unavailable());
        else if (data.error) reject(new FederatedAgentBridgeError(data.error.status, data.error.code));
        else resolveResult(data.result);
      };
      const timer = setTimeout(exited, 15_000);
      timer.unref();
      child.on("message", received); child.once("exit", exited);
      try { child.postMessage({ type: "federated-agent-command", ownerId, requestId, command }); } catch { exited(); }
    });
  }

  /** Hosted Matrix credentials move only across this private utility channel. */
  managedMatrix(): Promise<ManagedMatrixAccount>;
  managedMatrix(deviceId: string): Promise<ManagedMatrixSession>;
  async managedMatrix(deviceId?: string): Promise<ManagedMatrixAccount | ManagedMatrixSession> {
    const unavailable = () => new Error(t("desktopstatus.matrix.managedUnavailable"));
    try { await this.start(); } catch { throw unavailable(); }
    const child = this.child, ownerId = this.ownerId, requestId = randomUUID();
    if (!child || !ownerId || this.state !== "ready") throw unavailable();
    return new Promise((resolveResult, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(unavailable()); };
      const received = (value: unknown) => {
        const data = value as { type?: string; ownerId?: string; requestId?: string; error?: boolean; result?: ManagedMatrixAccount | ManagedMatrixSession };
        if (data?.type !== "managed-matrix-reply" || data.ownerId !== ownerId || data.requestId !== requestId) return;
        cleanup();
        if (this.child !== child || this.ownerId !== ownerId || this.state !== "ready" || data.error || !data.result) reject(unavailable());
        else resolveResult(data.result);
      };
      const timer = setTimeout(exited, deviceId === undefined ? 5_000 : 30_000);
      timer.unref();
      child.on("message", received);
      child.once("exit", exited);
      try { child.postMessage({ type: "managed-matrix-command", ownerId, requestId, ...(deviceId === undefined ? {} : { deviceId }) }); }
      catch { exited(); }
    });
  }

  /** Mint a card handoff through the owner-bound utility channel. */
  async receivedAgentCardHandoff(input: ReturnType<typeof readReceivedAgentCard>): Promise<string> {
    const unavailable = () => new Error(t("desktopstatus.matrix.conversationUnavailable"));
    try { await this.start(); } catch { throw unavailable(); }
    const child = this.child, ownerId = this.ownerId, requestId = randomUUID();
    if (!child || !ownerId || this.state !== "ready") throw unavailable();
    return new Promise((resolveHandoff, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(unavailable()); };
      const received = (value: unknown) => {
        const data = value as { type?: string; ownerId?: string; requestId?: string; handoff?: unknown };
        if (data?.type !== "received-agent-card-reply" || data.ownerId !== ownerId || data.requestId !== requestId) return;
        cleanup();
        if (this.child !== child || this.ownerId !== ownerId || this.state !== "ready" ||
            typeof data.handoff !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(data.handoff)) reject(unavailable());
        else resolveHandoff(data.handoff);
      };
      const timer = setTimeout(exited, 10_000);
      timer.unref();
      child.on("message", received);
      child.once("exit", exited);
      try { child.postMessage({ type: "received-agent-card-command", ownerId, requestId, input }); }
      catch { exited(); }
    });
  }

  private async publishFederatedReceipt(child: OwnedChild, ownerId: string, data: Record<string, unknown>) {
    const { requestId } = data;
    if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/.test(requestId) || this.federatedPublishes.has(requestId)) return;
    const receipt = data.receipt as FederatedReceipt | undefined;
    let ack: FederatedReceiptAck | undefined;
    if (receipt && /^[a-f0-9]{64}$/.test(receipt.transactionId) && receipt.event?.version === 1 && this.options.publishFederatedAgentReceipt) {
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(17_000)]);
      this.federatedPublishes.set(requestId, controller);
      try {
        const result = await this.options.publishFederatedAgentReceipt(receipt, signal);
        if (signal.aborted) return;
        if (result?.transactionId === receipt.transactionId && typeof result.eventId === "string" &&
            (result.eventId.startsWith("$") || result.eventId === `olm:${receipt.transactionId}`)) ack = result;
      } catch { /* The source outbox retries the same transaction. */ }
      finally { this.federatedPublishes.delete(requestId); }
    }
    if (this.child !== child || this.ownerId !== ownerId || this.state !== "ready") return;
    try { child.postMessage({ type: "federated-agent-receipt-ack", ownerId, requestId, ack }); }
    catch { /* A closed utility retains its durable outbox. */ }
  }

  private async checkMatrixGroupDispatch(child: OwnedChild, ownerId: string, data: Record<string, unknown>) {
    const { requestId } = data;
    if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/.test(requestId) || this.federatedPublishes.has(requestId)) return;
    const scope = readMatrixGroupRunScope(data.scope);
    let approved = false;
    if (scope && this.options.checkMatrixGroupDispatch && this.federatedPublishes.size < 32) {
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]);
      this.federatedPublishes.set(requestId, controller);
      try {
        approved = await this.options.checkMatrixGroupDispatch(scope, signal) === true && !signal.aborted;
      } catch { /* Any unconfirmed consent denies dispatch. */ }
      finally { this.federatedPublishes.delete(requestId); }
    }
    if (this.child !== child || this.ownerId !== ownerId || this.state !== "ready") return;
    try { child.postMessage({ type: "matrix-group-dispatch-check-reply", ownerId, requestId, approved }); }
    catch { /* The utility exited before dispatch. */ }
  }

  private abortFederatedPublishes() {
    for (const publisher of this.federatedPublishes.values()) publisher.abort();
  }

  /** Private owner-bound utility message, deliberately absent from preload/HTTP. */
  async syncNativeServices(snapshot: unknown): Promise<NativeIntegrationReply["instances"]> {
    await this.start();
    const child = this.child, ownerId = this.ownerId, requestId = randomUUID();
    if (!child || !ownerId) throw new Error("Native service runtime unavailable");
    return new Promise<NativeIntegrationReply["instances"]>((resolveReady, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(new Error("Native service runtime stopped")); };
      const received = (value: unknown) => {
        const data = value as { type?: string; ownerId?: string; requestId?: string; error?: boolean; instances?: NativeIntegrationReply["instances"] };
        if (data?.type !== "native-services-ready" || data.ownerId !== ownerId || data.requestId !== requestId) return;
        cleanup(); if (data.error) reject(new Error("Native service sync failed")); else resolveReady(data.instances);
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error("Native service sync timed out")); }, 10_000);
      child.on("message", received); child.once("exit", exited);
      try { child.postMessage({ type: "sync-native-services", ownerId, requestId, snapshot }); }
      catch { cleanup(); reject(new Error("Native service sync failed")); }
    });
  }

  /** Private owner-bound utility message, deliberately absent from preload/HTTP. */
  async registerNativeSource(source: { connectionId: string; instanceId: string; service?: string }): Promise<void> {
    if (source.service !== "grokbot") return;
    await this.start();
    const child = this.child, ownerId = this.ownerId, requestId = randomUUID();
    if (!child || !ownerId) throw new Error("Native source runtime unavailable");
    await new Promise<void>((resolveReady, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(new Error("Native source runtime stopped")); };
      const received = (value: unknown) => {
        const data = value as { type?: string; ownerId?: string; requestId?: string; error?: boolean };
        if (data?.type !== "native-source-ready" || data.ownerId !== ownerId || data.requestId !== requestId) return;
        cleanup(); if (data.error) reject(new Error("Native source registration failed")); else resolveReady();
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error("Native source registration timed out")); }, 10_000);
      child.on("message", received); child.once("exit", exited);
      try { child.postMessage({ type: "register-native-source", ownerId, requestId, source }); } catch { cleanup(); reject(new Error("Native source registration failed")); }
    });
    this.nativeSources.set(source.connectionId, source);
  }

  async saveArtifact(id: string): Promise<PersonalSaveResult> {
    if (!isArtifactId(id)) throw new Error("Invalid artifact ID");
    const response = await this.request({ path: `/api/artifacts/${id}`, method: "GET" });
    const artifact = response.body as { title?: unknown; body?: unknown; sha256?: unknown } | null;
    if (response.status !== 200 || !artifact || typeof artifact.body !== "string" || typeof artifact.sha256 !== "string" || hash(artifact.body) !== artifact.sha256) throw new Error(t("desktopstatus.artifact.unreadable"));
    const title = typeof artifact.title === "string" ? artifact.title.replace(/[\\/<>:"|?*\x00-\x1f]/g, "-").slice(0, 100) : id;
    const defaultName = `${title || id}.md`;
    let file: string | null;
    if (this.options.testExportDir) { mkdirSync(this.options.testExportDir, { recursive: true, mode: 0o700 }); file = join(this.options.testExportDir, `${id}.md`); }
    else file = await this.options.chooseSavePath(defaultName);
    if (!file) return { cancelled: true };
    const temporary = join(dirname(file), `.agentstudio-${randomUUID()}.tmp`);
    let fd: number | undefined;
    try {
      fd = openSync(temporary, "wx", 0o600); writeFileSync(fd, artifact.body); fsyncSync(fd); closeSync(fd); fd = undefined;
      renameSync(temporary, file);
      if (hash(readFileSync(file)) !== artifact.sha256) throw new Error(t("desktopstatus.artifact.savedVerificationFailed"));
      return { cancelled: false, fileName: basename(file), path: file, sha256: artifact.sha256 };
    } finally {
      if (fd !== undefined) closeSync(fd);
      try { unlinkSync(temporary); } catch { /* renamed successfully or retained for inspection */ }
    }
  }

  private async stopOwned(force = true): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.state = "stopping"; this.origin = null;
    this.abortFederatedPublishes();
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    const child = this.child;
    if (!child) return;
    this.expected.add(child);
    this.stopPromise = new Promise<void>((resolve) => {
      let done = false;
      let reapTimer: ReturnType<typeof setTimeout> | undefined;
      const exited = () => finish(true);
      const finish = (terminated: boolean) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(reapTimer); child.removeListener("exit", exited); if (terminated && this.child === child) this.child = null; resolve(); };
      const timer = setTimeout(() => {
        if (!force) { finish(false); return; }
        child.kill();
        this.forceOwnedChild(child);
        // Without a matching OS identity keep the tracked handle. A restart may
        // not overlap it; app shutdown still owns and reaps its utility handle.
        if (!done) { reapTimer = setTimeout(() => finish(false), 250); reapTimer.unref(); }
      }, this.options.stopTimeoutMs || 5000);
      timer.unref(); child.once("exit", exited);
      try { child.postMessage({ type: "stop" }); } catch { if (force) child.kill(); else finish(false); }
    }).finally(() => { this.stopPromise = null; });
    return this.stopPromise;
  }

  async stop(requireExit = false, mode: "force-after-timeout" | "graceful" = "force-after-timeout"): Promise<void> {
    this.shutdownRequested = true;
    const generation = ++this.generation;
    await this.stopOwned(mode === "force-after-timeout");
    if (!requireExit || !this.child) return;
    if (mode === "graceful") {
      // If an update was refused because shutdown is slow, restore the old
      // workspace after this exact child finishes. A later stop owns its exit.
      this.child.once("exit", () => {
        if (this.generation !== generation || this.child) return;
        void this.restart().catch(() => this.options.onChanged({}));
      });
    }
    throw new Error(t("desktopstatus.workspace.hostNotStopped"));
  }

  async prepareWorkspaceSwitch(): Promise<void> {
    if (!await this.tryPrepareWorkspaceSwitch()) throw new Error(t("desktopstatus.workspace.pendingResults"));
  }

  async tryPrepareWorkspaceSwitch(reason: "switch" | "update" | "check-update" = "switch"): Promise<boolean> {
    if (this.state !== "ready" || !this.child) throw new Error(t("desktopstatus.workspace.switchHostNotReady"));
    const child = this.child, requestId = randomUUID();
    return new Promise<boolean>((resolveReady, reject) => {
      const cleanup = () => { clearTimeout(timer); child.removeListener("message", received); child.removeListener("exit", exited); };
      const exited = () => { cleanup(); reject(new Error(t("desktopstatus.workspace.switchHostStopped"))); };
      const received = (value: unknown) => {
        const data = value as { type?: string; requestId?: string; blockingRuns?: number; error?: boolean };
        if (data?.type !== "switch-ready" || data.requestId !== requestId) return;
        cleanup();
        if (data.error || !Number.isSafeInteger(data.blockingRuns) || data.blockingRuns! < 0) {
          if (reason !== "check-update") this.cancelWorkspaceSwitch();
          reject(new Error(t("desktopstatus.workspace.switchStatusUnknown")));
        } else resolveReady(data.blockingRuns === 0);
      };
      const timer = setTimeout(() => { cleanup(); if (reason !== "check-update") this.cancelWorkspaceSwitch(); reject(new Error(t("desktopstatus.workspace.switchIdleUnconfirmed"))); }, 10_000);
      child.on("message", received); child.once("exit", exited);
      try { child.postMessage({ type: "prepare-switch", requestId, reason }); } catch { cleanup(); reject(new Error(t("desktopstatus.workspace.switchStatusUnknown"))); }
    });
  }

  cancelWorkspaceSwitch() { try { this.child?.postMessage({ type: "cancel-switch" }); } catch { /* A closed child cannot accept work or be switched. */ } }

  restart(): Promise<void> {
    if (this.restartPromise && this.restartGeneration === this.generation && !this.shutdownRequested) return this.restartPromise;
    const generation = ++this.generation;
    this.restartGeneration = generation; this.shutdownRequested = false;
    const pending = (async () => {
      await this.stopOwned();
      if (this.shutdownRequested || generation !== this.generation) throw new Error(t("desktopstatus.workspace.restartCancelled"));
      if (this.child) throw new Error(t("desktopstatus.workspace.hostStillClosing"));
      this.autoRestarts = 0; this.state = "idle";
      await this.start();
      if (this.shutdownRequested || generation !== this.generation) throw new Error(t("desktopstatus.workspace.restartCancelled"));
      this.options.onChanged({});
    })();
    const tracked = pending.finally(() => { if (this.restartPromise === tracked) this.restartPromise = null; });
    this.restartPromise = tracked;
    return tracked;
  }
}
