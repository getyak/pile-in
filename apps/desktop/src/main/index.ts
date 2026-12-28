import type { FriendsProviderResult } from "@agentstudio/personal/desktop-contract";
// Electron main process for Pile In Desktop (macOS first).
//
// Security: the renderer runs with contextIsolation, sandbox and no Node
// integration; it reaches the OS only through the preload's narrow API. The
// renderer is bundled locally and served from file:// (dev: the Vite server).
// A strict CSP limits network access to the configured server origin.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BrowserWindow,
  clipboard,
  app,
  autoUpdater,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  net,
  protocol,
  powerMonitor,
  session,
  shell,
  systemPreferences,
  type WebContents,
  utilityProcess,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import { buildCsp, isExternalUrlAllowed, normalizeServerUrl, resolveServerUrl } from "../shared/config";
import { IPC, type DesktopInfo } from "../shared/desktop-api";
import { isAgentNotifyMode } from "../shared/notifications";
import { DesktopNotifier } from "./notifications";
import { PersonalNotifications } from "./personal-notifications";
import { DesktopStorage } from "./storage";
import { ConnectorManager, connectorsEnvFromProcess, nativeConnectorsEnabled } from "./connectors/manager";
import { buildDiagnostics, writeDiagnostics } from "./diagnostics";
import { FederatedAgentBridgeError, PersonalHost, type MobilePairingPrompt } from "./personal-host";
import { CredentialStorageUnavailable, PersonalServices } from "./personal-services";
import { LocalLoginHost, localExecutionEnv } from "./local-login";
import { systemProxyEnv } from "./system-proxy";
import { coreProfile, resolveWorkspaceProfile, testWorkspaceArgs, type TestWorkspaceAction } from "./workspace-profile";
import { resolveAutomation } from "./automation";
import type { NativeIntegrationReply } from "@agentstudio/personal/desktop-contract";
import { defaultFriendsOrigin, friendShareUrl, readDesktopFriendShareUrl, type AgentCardShareTarget, type FriendShareTarget } from "@agentstudio/personal/friend-share-links";
import { PERSONAL_IPC, isTrustedDocument, personalCsp, readNativeIntegration, readPersonalRequest, type PersonalCommand } from "../shared/personal-api";
import { readReceivedAgentCard } from "./received-agent-card";
import { ArtifactPreviewChecker } from "./artifact-preview-check";
import { artifactFileAction, readArtifactFileAction } from "./artifact-files";
import { artifactPreviewResponse } from "./artifact-preview";
import { MatrixHost } from "./matrix-host";
// The shared personal modules read the active language, so the main process owns it before anything else runs.
import { defaultDesktopLocale, desktopLocale, ownDesktopLocale, readDesktopLocalePreference, resolveDesktopSystemLocale, setDesktopLocalePreference, subscribeDesktopLocale, t } from "../shared/locale";
import { MATRIX_IPC, readMxid } from "../shared/federated-matrix";
import { readOfficialWelcomeRoom } from "../shared/official-welcome";
import { DesktopUpdater } from "./desktop-updater";
import { checkWritableBundle, fetchMacUpdate, saveMacUpdate, stageMacUpdate, supportsMacUpdate } from "./macos-update";
import { findUpdate } from "./update-release";
import { localMacUpdate } from "./local-mac-update";

declare const __APP_VERSION__: string;
declare const __APP_REVISION__: string;
declare const __AGENTROOM_FRIENDS_URL__: string;
declare const __AGENTROOM_MATRIX_DISCOVERY_ORIGIN__: string;
declare const __AGENTROOM_WELCOME_ROOM_ID__: string;
declare const __AGENTROOM_WELCOME_ROOM_VIA__: string;

protocol.registerSchemesAsPrivileged([
  { scheme: "agentroom-artifact", privileges: { standard: true, secure: true, supportFetchAPI: false, allowServiceWorkers: false } },
  { scheme: "agentroom-matrix", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// ---- profile isolation (must happen before "ready") ----------------------------

const originalProfile = resolveWorkspaceProfile(app.getPath("appData"), process.env, process.argv.slice(1));
const workspaceProfile = nativeConnectorsEnabled ? originalProfile : coreProfile(originalProfile);
const confirmProfile = join(workspaceProfile.userData, "core-profile-accepted");
const automation = resolveAutomation(process.env, __APP_REVISION__);
if (automation.enabled && !automation.visible && process.platform === "darwin") app.setActivationPolicy("accessory");
const userDataDir = process.env.AGENTROOM_USER_DATA_DIR || process.env.AGENTSTUDIO_USER_DATA_DIR;
mkdirSync(workspaceProfile.userData, { recursive: true, mode: 0o700 });
app.setPath("userData", workspaceProfile.userData);
app.setPath("sessionData", workspaceProfile.userData);
// Tests can avoid touching the real login keychain (safeStorage then uses a mock key).
if (process.env.AGENTSTUDIO_MOCK_KEYCHAIN === "1") app.commandLine.appendSwitch("use-mock-keychain");

// Keep the existing keychain identity; all visible product names are Pile In.
app.setName("AgentStudio");

const personalMode = workspaceProfile.testMode || process.env.AGENTSTUDIO_WORKSPACE !== "matrix";
const appIcon = join(__dirname, "app-icon.png");
const friendsServiceUrl = process.env.AGENTROOM_FRIENDS_URL?.trim() ||
  __AGENTROOM_FRIENDS_URL__ || defaultFriendsOrigin;
const matrixDiscoveryOrigin = process.env.AGENTROOM_MATRIX_DISCOVERY_ORIGIN?.trim() ||
  __AGENTROOM_MATRIX_DISCOVERY_ORIGIN__;
const welcomeRoom = readOfficialWelcomeRoom(
  process.env.AGENTROOM_WELCOME_ROOM_ID ?? (workspaceProfile.testMode || automation.enabled ? "" : __AGENTROOM_WELCOME_ROOM_ID__),
  process.env.AGENTROOM_WELCOME_ROOM_VIA ?? __AGENTROOM_WELCOME_ROOM_VIA__,
);
const devServerUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
const rendererHtml = join(__dirname, personalMode ? "../renderer/personal/index.html" : "../renderer/index.html");
const rendererFileUrl = pathToFileURL(rendererHtml).href;
const rendererDocumentUrl = devServerUrl ? new URL(personalMode ? "personal/index.html" : "index.html", `${devServerUrl.replace(/\/+$/, "")}/`).href : rendererFileUrl;

let storage: DesktopStorage;
let localeStore: DesktopStorage | undefined;
let connectors: ConnectorManager;
let notifier: DesktopNotifier;
let personalNotifications: PersonalNotifications | undefined;
let mobilePairingDialog: AbortController | undefined;
let mainWindow: BrowserWindow | null = null;
let agentCardWindow: BrowserWindow | null = null;
let receivedAgentCardWindow: BrowserWindow | null = null;
let receivedAgentCardSession = 0;
let waitingAgentCard: AgentCardShareTarget | null = null;
let windowShown = false;
let rendererReady = false;
let pendingComputerSetup = false;
function deliverComputerSetup() {
  if (!pendingComputerSetup || !rendererReady || !mainWindow || mainWindow.isDestroyed()) return;
  if (!isOwnUrl(mainWindow.webContents.getURL())) return;
  pendingComputerSetup = false;
  mainWindow.webContents.send(PERSONAL_IPC.command, "connect-computer");
}
let queuedFriendShare: FriendShareTarget | null = null;
let quitting = false;
let personalHost: PersonalHost | undefined;
let matrixHost: MatrixHost | undefined;
let personalServices: PersonalServices | undefined;
let localLogin: LocalLoginHost | undefined;
let artifactPreviewChecker: ArtifactPreviewChecker | undefined;
let personalStartup = Promise.resolve();
let personalStartupFailed: false | "credentials_unavailable" | "restore_failed" = false;
const nativeConnections = new Map<string, string>();
let personalRecovery: Promise<void> | undefined;
const nativeRegistrations = new Map<string, Promise<string>>();
const nativeInstanceRegistration = new Map<string, Promise<string>>();
// Keep the original idempotent registration until removal is confirmed. A lost
// POST receipt must be recovered before deleting its provider instance.
const nativeRegistrationInputs = new Map<string, { instanceId: string; name: string; url: string; token: string }>();
const nativeRemovals = new Set<string>();
let shutdownPromise: Promise<void> | undefined;
let shutdownComplete = false;
let switchingWorkspace = false;
let updatePreparing = false;
let quitRequestedDuringUpdate = false;
let updater: DesktopUpdater | undefined;
const updateResume = join(workspaceProfile.userData, "update-resume.json");
const resumableThread = /^(?:new|thr_[A-Za-z0-9_-]{1,160})$/;
let nativeOperations = 0;

function serverUrl(): string {
  return resolveServerUrl(process.env.AGENTSTUDIO_SERVER_URL, storage.readSettings().serverUrl);
}

/** Only our own renderer document may use the IPC API. */
function fromRenderer(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return !personalMode && fromOwnFrame(e);
}

function fromOwnFrame(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return !quitting && !!mainWindow && e.sender === mainWindow.webContents && e.senderFrame === mainWindow.webContents.mainFrame &&
    isTrustedDocument(e.senderFrame.url, rendererDocumentUrl);
}

function fromPersonal(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return personalMode && fromOwnFrame(e);
}

function isOwnUrl(url: string): boolean {
  return isTrustedDocument(url, rendererDocumentUrl);
}

function documentCsp(): string { return personalMode ? personalCsp(devServerUrl) : buildCsp(serverUrl(), devServerUrl); }

// ---- CSP ---------------------------------------------------------------------------

function installCsp() {
  protocol.handle("agentroom-artifact", request => {
    if (!personalMode || !personalHost || switchingWorkspace || request.method !== "GET") return new Response("Preview unavailable", { status: 404 });
    return artifactPreviewResponse(request.url, input => personalHost!.request(input));
  });
  if (devServerUrl) {
    // Dev: the renderer comes from the Vite server over http; add the header there.
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const headers = { ...details.responseHeaders };
      if (isOwnUrl(details.url) && details.resourceType === "mainFrame") {
        headers["Content-Security-Policy"] = [documentCsp()];
      }
      callback({ responseHeaders: headers });
    });
    return;
  }
  // Production: intercept file:// so the HTML document carries a CSP header.
  // Only files inside the bundled renderer directory are served.
  const rendererDir = resolve(__dirname, "../renderer");
  protocol.handle("file", async (request) => {
    let filename: string;
    try { filename = resolve(fileURLToPath(request.url)); } catch { return new Response("Not found", { status: 404 }); }
    if (!filename.startsWith(`${rendererDir}${sep}`)) return new Response("Not found", { status: 404 });
    const res = await net.fetch(request, { bypassCustomProtocolHandlers: true });
    const headers = new Headers(res.headers);
    if (request.url.split(/[?#]/)[0]!.endsWith(".html")) {
      headers.set("Content-Security-Policy", documentCsp());
      headers.set("Content-Type", "text/html; charset=utf-8");
    }
    return new Response(res.body, { status: res.status, headers });
  });
}

// ---- window -------------------------------------------------------------------------

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: automation.title || (workspaceProfile.testMode ? t("desktopstatus.window.testModeTitle") : "Pile In"),
    ...(automation.enabled && !automation.visible ? { focusable: false, skipTaskbar: true } : {}),
    icon: appIcon, // Windows and Linux; macOS uses the Dock icon below
    titleBarStyle: "hiddenInset",
    trafficLightPosition: personalMode ? { x: 18, y: 14 } : { x: 16, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1c1e" : "#f5f5f7",
    ...(personalMode && process.platform === "darwin" ? {
      vibrancy: "sidebar" as const,
      visualEffectState: "followWindow" as const,
      backgroundColor: "#00000000",
    } : {}),
    webPreferences: {
      preload: join(__dirname, personalMode ? "../preload/personal.js" : "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: true,
      ...(automation.enabled ? { backgroundThrottling: false } : {}),
    },
  });
  mainWindow = win;
  rendererReady = false;
  // In-page chat navigation has no corresponding did-finish-load.
  win.webContents.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument) rendererReady = false;
  });
  win.webContents.on("did-finish-load", () => {
    rendererReady = true;
    deliverComputerSetup();
    deliverFriendShare();
  });
  if (automation.title) win.on("page-title-updated", event => { event.preventDefault(); win.setTitle(automation.title!); });
  if (workspaceProfile.testMode && !automation.enabled) win.on("page-title-updated", event => { event.preventDefault(); win.setTitle(t("desktopstatus.window.testModeTitle")); });

  windowShown = false;
  win.once("ready-to-show", () => {
    windowShown = true;
    if (automation.visible && !quitting) win.show();
  });
  // On macOS closing the window only hides it: the app keeps syncing in the
  // background, so notifications and the Dock badge keep working.
  win.on("close", (e) => {
    if (process.platform !== "darwin" || quitting) return;
    e.preventDefault();
    // A full-screen window would leave an empty Space behind; leave full screen first.
    if (win.isFullScreen()) {
      win.once("leave-full-screen", () => win.hide());
      win.setFullScreen(false);
    } else win.hide();
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  // No in-app popups: external links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (automation.visible && isExternalUrlAllowed(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (isOwnUrl(url)) return;
    e.preventDefault();
    if (automation.visible && isExternalUrlAllowed(url)) void shell.openExternal(url);
  });
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());

  if (devServerUrl) void win.loadURL(rendererDocumentUrl);
  else void win.loadFile(rendererHtml, { query: personalMode ? updateResumeQuery() : undefined });
}

function closeReceivedAgentCardWindow() {
  receivedAgentCardSession++;
  if (receivedAgentCardWindow && !receivedAgentCardWindow.isDestroyed()) receivedAgentCardWindow.destroy();
}

function openAgentCardWindow(target: AgentCardShareTarget, received = false) {
  if (!app.isReady()) { waitingAgentCard = target; return; }
  const origin = new URL(friendsServiceUrl).origin;
  const link = friendShareUrl(origin, target);
  let win = agentCardWindow;
  if ((target.handoff || Boolean(receivedAgentCardWindow) !== received) && win && !win.isDestroyed()) {
    win.destroy();
    win = null;
  }
  if (!win || win.isDestroyed()) {
    const webSession = session.fromPartition(received ? `agentroom-received-agent-card-${receivedAgentCardSession}` : "persist:agentroom-agent-card");
    webSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    webSession.setPermissionCheckHandler(() => false);
    webSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: new URL(details.url).origin !== origin });
    });
    win = new BrowserWindow({
      width: 760, height: 780, minWidth: 400, minHeight: 520, show: false, title: "Pile In",
      webPreferences: { session: webSession, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
    });
    agentCardWindow = win;
    if (received) receivedAgentCardWindow = win;
    win.webContents.setUserAgent(`${win.webContents.getUserAgent()} AgentRoomCardWindow/1`);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const allowCardPage = (event: Electron.Event, url: string) => {
      const page = new URL(url);
      if (page.origin !== origin || page.pathname !== "/friends" || page.search) event.preventDefault();
    };
    win.webContents.on("will-navigate", allowCardPage);
    win.webContents.on("will-redirect", allowCardPage);
    win.webContents.on("will-attach-webview", event => event.preventDefault());
    const cardWindow = win;
    cardWindow.once("ready-to-show", () => { if (automation.visible && !cardWindow.isDestroyed()) cardWindow.show(); });
    win.once("closed", () => {
      if (agentCardWindow === cardWindow) agentCardWindow = null;
      if (receivedAgentCardWindow === cardWindow) receivedAgentCardWindow = null;
    });
  } else if (automation.visible) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  void win.loadURL(link).catch(() => {});
}

function deliverFriendShare() {
  if (!queuedFriendShare || !rendererReady || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(PERSONAL_IPC.friendShare, queuedFriendShare);
  queuedFriendShare = null;
}

const friendsSignInToken = /^[A-Za-z0-9_-]{43}$/;
let friendsSignIn: { state: string; finish: (result: FriendsProviderResult | null) => void } | undefined;

function handleFriendsSignInLink(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "agentroom:" || url.host !== "friends-auth") return false;
  const state = url.searchParams.get("state");
  if (!friendsSignIn || state !== friendsSignIn.state || url.username || url.password || url.pathname || url.hash ||
      url.searchParams.getAll("state").length !== 1) return true;
  const receipt = url.searchParams.get("receipt");
  const status = url.searchParams.get("status");
  const fields = Array.from(url.searchParams).length;
  if (receipt && friendsSignInToken.test(receipt) && (fields === 2 && !status || fields === 3 && status === "email-required")) {
    friendsSignIn.finish({ state, receipt, ...(status === "email-required" && { status }) });
  } else if (fields === 2 && (status === "cancelled" || status === "email-required" || status === "failed")) {
    friendsSignIn.finish({ state, status });
  }
  else return true;
  focusWindow();
  return true;
}

function showMobilePairingPrompt(prompt: MobilePairingPrompt | null) {
  mobilePairingDialog?.abort();
  if (!prompt || !mainWindow || mainWindow.isDestroyed() || quitting || switchingWorkspace) return;
  if (!automation.enabled) focusWindow();
  const dialogRequest = new AbortController();
  mobilePairingDialog = dialogRequest;
  const device = prompt.deviceName.replace(/\s+/g, " ").trim();
  void dialog.showMessageBox(mainWindow, {
    title: "Pile In", type: "info", message: t("desktopdialog.pairing.request", { device }),
    detail: t("desktopdialog.pairing.code", { code: prompt.code }),
    buttons: [t("common.close")], signal: dialogRequest.signal,
  }).catch(() => {}).finally(() => {
    if (mobilePairingDialog === dialogRequest) mobilePairingDialog = undefined;
  });
}

function focusWindow() {
  if (quitting || !automation.visible) return;
  if (!mainWindow) createWindow();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

// ---- IPC ----------------------------------------------------------------------------

function registerIpc() {
  ipcMain.on(IPC.info, (e) => {
    if (!fromRenderer(e)) {
      e.returnValue = null;
      return;
    }
    const info: DesktopInfo = {
      version: __APP_VERSION__,
      platform: process.platform,
      serverUrl: serverUrl(),
      serverUrlFromEnv: !!process.env.AGENTSTUDIO_SERVER_URL,
      emailSignInOnly: process.env.AGENTSTUDIO_EMAIL_SIGNIN === "1",
    };
    e.returnValue = info;
  });

  ipcMain.handle(IPC.setServerUrl, (e, url: unknown) => {
    if (!fromRenderer(e) || typeof url !== "string") throw new Error("forbidden");
    const normalized = normalizeServerUrl(url);
    storage.writeSettings({ ...storage.readSettings(), serverUrl: normalized });
    // The CSP is computed per document load, so reload to apply the new origin.
    setTimeout(() => mainWindow?.webContents.reload(), 50);
  });

  ipcMain.handle(IPC.sessionLoad, (e) => {
    if (!fromRenderer(e)) throw new Error("forbidden");
    return storage.loadSession();
  });
  ipcMain.handle(IPC.sessionSave, (e, s: unknown) => {
    if (!fromRenderer(e) || !s || typeof s !== "object") throw new Error("forbidden");
    storage.saveSession(s);
  });
  ipcMain.handle(IPC.sessionClear, (e) => {
    if (!fromRenderer(e)) throw new Error("forbidden");
    storage.clearSession();
  });

  ipcMain.on(IPC.notify, (e, input: unknown) => {
    if (fromRenderer(e)) notifier.show(input);
  });
  ipcMain.on(IPC.badge, (e, count: unknown) => {
    if (fromRenderer(e)) notifier.setBadge(count);
  });
  ipcMain.handle(IPC.notifyTakeClick, (e) => (fromRenderer(e) ? notifier.takeClick() : null));
  ipcMain.handle(IPC.notifyPrefs, async (e, op: unknown, a?: unknown, b?: unknown) => {
    if (!fromRenderer(e)) throw new Error("forbidden");
    switch (op) {
      case "get":
        return notifier.prefs();
      case "enabled":
        if (typeof a !== "boolean") throw new Error("bad argument");
        return notifier.setEnabled(a);
      case "agent":
        if (typeof a !== "string" || !a || a.length > 200 || !isAgentNotifyMode(b)) throw new Error("bad argument");
        return notifier.setAgentMode(a, b);
      case "system-settings":
        return notifier.openSystemSettings();
    }
    throw new Error("unknown operation");
  });

  ipcMain.handle(IPC.exportDiagnostics, async (e) => {
    if (!fromRenderer(e)) throw new Error("forbidden");
    const text = buildDiagnostics({ userData: app.getPath("userData"), appVersion: __APP_VERSION__, connectors: connectors?.list() ?? [] });
    const name = `agentstudio-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
    // Tests write straight to a folder instead of asking.
    const testDir = process.env.AGENTSTUDIO_TEST_DIAGNOSTICS_DIR;
    let file: string | undefined;
    if (testDir) file = join(testDir, name);
    else {
      const res = await dialog.showSaveDialog({ defaultPath: join(app.getPath("downloads"), name), filters: [{ name: "JSON", extensions: ["json"] }] });
      file = res.canceled ? undefined : res.filePath;
    }
    if (!file) return null;
    writeDiagnostics(file, text);
    return file;
  });

  ipcMain.handle(IPC.openExternal, async (e, url: unknown) => {
    if (!fromRenderer(e) || typeof url !== "string" || !isExternalUrlAllowed(url)) throw new Error("forbidden");
    if (automation.visible) await shell.openExternal(url);
  });

  ipcMain.handle(IPC.connectors, async (e, op: unknown, a?: unknown, b?: unknown) => {
    if (!fromRenderer(e)) throw new Error("forbidden");
    if (!nativeConnectorsEnabled) {
      if (op === "services" || op === "list") return [];
      throw new Error("Native connectors are unavailable in Core");
    }
    const str = (v: unknown) => {
      if (typeof v !== "string" || v.length > 200) throw new Error("bad argument");
      return v;
    };
    switch (op) {
      case "services":
        return connectors.services();
      case "list":
        return connectors.list();
      case "begin": {
        const service = str(a);
        if (service !== "grokbot" && service !== "muse" && service !== "dots" && service !== "cue") throw new Error("unknown service");
        return connectors.begin(service);
      }
      case "progress":
        return connectors.progress(str(a));
      case "choose":
        return connectors.choose(str(a), str(b));
      case "submit": {
        if (typeof b !== "string" || b.length > 1000) throw new Error("bad argument");
        return connectors.submit(str(a), b);
      }
      case "cancel":
        return connectors.cancel(str(a));
      case "remove":
        return connectors.remove(str(a));
      case "open":
        return connectors.open(str(a));
      case "attach":
        return connectors.attach(str(a), str(b));
    }
    throw new Error("unknown operation");
  });
}

function registerPersonalIpc() {
  ipcMain.handle(PERSONAL_IPC.friendsSignIn, async (event, state: unknown) => {
    if (!fromPersonal(event) || switchingWorkspace || typeof state !== "string" || !friendsSignInToken.test(state)) throw new Error("forbidden");
    const origin = new URL(friendsServiceUrl);
    if (origin.protocol !== "https:" || origin.username || origin.password || !automation.visible) return null;
    friendsSignIn?.finish(null);
    return new Promise<FriendsProviderResult | null>(resolve => {
      const finish = (result: FriendsProviderResult | null) => {
        clearTimeout(timer);
        if (friendsSignIn?.finish === finish) friendsSignIn = undefined;
        resolve(result);
      };
      const timer = setTimeout(() => finish(null), 10 * 60_000);
      friendsSignIn = { state, finish };
      void shell.openExternal(new URL(`/auth/friends/start/${state}`, origin).href).catch(() => finish({ state, status: "failed" }));
    });
  });
  ipcMain.handle(PERSONAL_IPC.friendsSignInCancel, (event, state: unknown) => {
    if (fromPersonal(event) && friendsSignIn && friendsSignIn.state === state) friendsSignIn.finish(null);
  });
  ipcMain.handle(PERSONAL_IPC.openReceivedAgentCard, async (event, input: unknown) => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace) throw new Error("forbidden");
    const { openReadVersion, ...command } = readReceivedAgentCard(input, friendsServiceUrl);
    const activeSession = receivedAgentCardSession;
    const handoff = await personalHost.receivedAgentCardHandoff(command);
    if (!fromPersonal(event) || switchingWorkspace || activeSession !== receivedAgentCardSession) {
      throw new Error(t("desktopstatus.invitation.signInChanged"));
    }
    openAgentCardWindow({ kind: "card", token: command.token, handoff, openReadVersion }, true);
  });
  ipcMain.handle(PERSONAL_IPC.notifications, (event, command: unknown) => {
    if (!fromPersonal(event) || !personalNotifications || switchingWorkspace || quitting) throw new Error("forbidden");
    return personalNotifications.command(command);
  });
  ipcMain.handle(PERSONAL_IPC.notificationPeekClick, event =>
    fromPersonal(event) && !switchingWorkspace && !quitting ? personalNotifications?.peekClick() ?? null : null);
  ipcMain.on(PERSONAL_IPC.notificationAckClick, (event, token: unknown) => {
    if (fromPersonal(event) && !switchingWorkspace && !quitting) personalNotifications?.ackClick(token);
  });

  ipcMain.handle(PERSONAL_IPC.locale, (event, command: unknown) => {
    if (!fromPersonal(event) || !localeStore || !command || typeof command !== "object") throw new Error("forbidden");
    const { kind, preference } = command as { kind?: unknown; preference?: unknown };
    if (kind === "state") return readDesktopLocalePreference(localeStore.readSettings().locale) ?? null;
    const next = kind === "set" ? readDesktopLocalePreference(preference) : undefined;
    if (!next) throw new Error("forbidden");
    localeStore.writeSettings({ ...localeStore.readSettings(), locale: next });
    setDesktopLocalePreference(next);
    return next;
  });

  ipcMain.handle(PERSONAL_IPC.update, async (event, input: unknown) => {
    if (!fromPersonal(event) || !updater || !input || typeof input !== "object") throw new Error("forbidden");
    const { kind, version } = input as { kind?: unknown; version?: unknown };
    if (kind !== "state") {
      if (typeof version !== "string" || version.length > 48) throw new Error("forbidden");
      if (kind === "apply" && !switchingWorkspace) updater.action(version);
      else if (kind === "postpone") await updater.postpone(version);
      else throw new Error("forbidden");
    }
    return updater.snapshot();
  });
  ipcMain.handle(MATRIX_IPC.action, async (event, input: unknown) => {
    if (!fromPersonal(event) || !matrixHost || switchingWorkspace) throw new Error("forbidden");
    const action = (input as { action?: unknown } | null)?.action;
    const matrix = matrixHost;
    nativeOperations++;
    try {
      if (action === "welcome-join") {
        const host = personalHost;
        const reply = await host?.request({ method: "GET", path: "/api/bootstrap?discover=0" });
        const workspace = (reply?.body as { workspace?: { guide?: { communityWelcome?: boolean } } } | undefined)?.workspace;
        if (reply?.status !== 200 || workspace?.guide?.communityWelcome !== true || host !== personalHost ||
            matrix !== matrixHost || switchingWorkspace || quitting || !fromPersonal(event)) throw new Error(t("desktopstatus.invitation.noWelcomeEligibility"));
      }
      const parent = action === "connect-managed" || action === "keys-import" || action === "keys-export" || action === "media-save" || (action === "agent-project-save" || action === "agent-call" || action === "agent-folder-review")
        ? BrowserWindow.fromWebContents(event.sender) : null;
      const isTrustedParent = action === "connect-managed" || (action === "agent-project-save" || action === "agent-call" || action === "agent-folder-review")
        ? () => Boolean(parent && !parent.isDestroyed() && !switchingWorkspace && !quitting && fromPersonal(event)) : undefined;
      return await matrix.request(input, parent ?? undefined, isTrustedParent);
    }
    finally { nativeOperations--; }
  });
  ipcMain.handle(PERSONAL_IPC.chooseProject, async event => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace || quitting) throw new Error("forbidden");
    nativeOperations++;
    try {
      const host = personalHost, matrix = matrixHost;
      const projectOwner = matrix?.callerProjectOwner();
      const sameContext = () => fromPersonal(event) && !switchingWorkspace && !quitting && host === personalHost &&
        matrix === matrixHost && Boolean(matrix?.callerProjectOwner(projectOwner)) === Boolean(projectOwner);
      const result = await dialog.showOpenDialog(mainWindow!, { title: t("desktopdialog.project.chooseTitle"), properties: ["openDirectory"] });
      if (result.canceled || !result.filePaths[0]) return { cancelled: true };
      if (!sameContext()) throw new Error(t("desktopstatus.project.contextChanged"));
      const reply = await host.registerProject(result.filePaths[0]);
      if (reply.status >= 400) throw new Error((reply.body as { error?: { message?: string } })?.error?.message || t("desktopstatus.project.notSaved"));
      if (!sameContext()) throw new Error(t("desktopstatus.project.contextChanged"));
      if (projectOwner) await matrix?.bindCallerProject(projectOwner, result.filePaths[0]);
      return { cancelled: false };
    } finally { nativeOperations--; }
  });
  ipcMain.handle(PERSONAL_IPC.chooseExecutionProject, async (event, ...args: unknown[]) => {
    const host = personalHost, window = mainWindow;
    if (args.length || !host || !window || !fromPersonal(event) || switchingWorkspace) throw new Error("forbidden");
    nativeOperations++;
    try {
      await personalStartup;
      if (personalStartupFailed) throw new Error(t("desktopstatus.services.notRestored"));
      return await host.chooseExecutionProject(async () => {
        const result = await dialog.showOpenDialog(window, {
          title: t("desktopdialog.workingDirectory.chooseTitle"),
          message: t("desktopdialog.workingDirectory.message"),
          buttonLabel: t("desktopdialog.workingDirectory.button"),
          properties: ["openDirectory"],
        });
        return result.canceled ? null : result.filePaths[0] ?? null;
      }, () => !switchingWorkspace && host === personalHost && window === mainWindow && fromPersonal(event));
    } finally { nativeOperations--; }
  });
  ipcMain.handle(PERSONAL_IPC.openExternal, async (event, url: unknown) => {
    if (!fromPersonal(event) || typeof url !== "string" || !isExternalUrlAllowed(url)) throw new Error("forbidden");
    if (automation.visible) await shell.openExternal(url);
  });

  ipcMain.on(PERSONAL_IPC.info, (event) => {
    event.returnValue = fromPersonal(event) ? { platform: process.platform, version: __APP_VERSION__, testMode: workspaceProfile.testMode } : null;
  });
  ipcMain.handle(PERSONAL_IPC.request, async (event, input: unknown) => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace) {
      if (!quitting && event.sender === mainWindow?.webContents) personalHost?.diagnostics.record("ipc", "rejected");
      throw new Error("forbidden");
    }
    await personalStartup;
    if (personalStartupFailed) return { status: 503, body: { error: { code: "native_restore_failed",
      hint: personalStartupFailed, message: t(personalStartupFailed === "credentials_unavailable"
        ? "messenger.connection.credentials" : "desktopstatus.services.savedNotRestored") } } };
    const request = readPersonalRequest(input);
    const host = personalHost;
    const body = request.body;
    if (matrixHost && request.method === "POST" && /^\/api\/contacts\/[A-Za-z0-9_-]+$/.test(request.path) &&
        body && ["federatedVisibility", "binding", "configuration"].some(field => Object.hasOwn(body, field))) {
      return matrixHost.changeAgentVisibility(() => host.request(request));
    }
    return host.request(request);
  });
  ipcMain.handle(PERSONAL_IPC.saveArtifact, (event, id: unknown) => {
    if (!fromPersonal(event) || !personalHost || typeof id !== "string") throw new Error("forbidden");
    return personalHost.saveArtifact(id);
  });
  ipcMain.handle(PERSONAL_IPC.artifactAction, async (event, input: unknown) => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace) throw new Error("forbidden");
    const action = readArtifactFileAction(input); nativeOperations++;
    try {
      return await artifactFileAction(action, { dataDir: workspaceProfile.personalData, request: input => personalHost!.request(input),
        reveal: path => shell.showItemInFolder(path), chooseDirectory: async () => {
          const result = await dialog.showOpenDialog(mainWindow!, { title: t("desktopdialog.artifact.exportTitle"), properties: ["openDirectory", "createDirectory"] });
          return result.canceled ? null : result.filePaths[0] || null;
        } });
    } finally { nativeOperations--; }
  });
  ipcMain.handle(PERSONAL_IPC.copyDeviceInvitation, async (event, grantId: unknown) => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace || quitting ||
      (grantId !== undefined && (typeof grantId !== "string" || !/^device_grant_[a-f0-9-]{36}$/.test(grantId)))) throw new Error("forbidden");
    nativeOperations++;
    try {
      const response = await personalHost.request({ path: "/api/sharing/invite", method: "POST", body: grantId ? { grantId } : {} });
      const invitation = response.body as { url?: string; token?: string };
      if (switchingWorkspace || quitting || !fromPersonal(event) || response.status !== 200 || typeof invitation?.url !== "string" || typeof invitation.token !== "string") throw new Error(t("desktopstatus.connection.unavailable"));
      clipboard.writeText(JSON.stringify({ url: invitation.url, token: invitation.token }));
    } finally { nativeOperations--; }
  });
  ipcMain.handle(PERSONAL_IPC.copyMatrixAccount, (event, mxid: unknown) => {
    if (!fromPersonal(event) || switchingWorkspace) throw new Error("forbidden");
    clipboard.writeText(readMxid(mxid));
  });
  ipcMain.handle(PERSONAL_IPC.copyPlayInvitation, async (event, input: unknown) => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace || quitting || !input || typeof input !== "object" || Array.isArray(input)) throw new Error("forbidden");
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some(key => !["roomId", "local"].includes(key)) || typeof value.roomId !== "string" || !/^pr_[A-Za-z0-9_-]{1,150}$/.test(value.roomId) || typeof value.local !== "boolean") throw new Error("forbidden");
    nativeOperations++;
    try {
      const response = await personalHost.request({ path: `/api/playrooms/${value.roomId}/invite`, method: "POST", body: {} });
      const invitation = response.body as { roomId?: string; url?: string; localUrl?: string };
      const raw = value.local ? invitation.localUrl : invitation.url;
      if (switchingWorkspace || quitting || !fromPersonal(event) || response.status !== 200 || invitation.roomId !== value.roomId || typeof raw !== "string") throw new Error(t("desktopstatus.invitation.unavailable"));
      const url = new URL(raw);
      if (url.username || url.password || url.search || url.pathname !== `/g/${value.roomId}` || !/^#[A-Za-z0-9_-]{43}$/.test(url.hash) || (value.local ? url.protocol !== "http:" || url.hostname !== "127.0.0.1" : url.protocol !== "https:")) throw new Error(t("desktopstatus.invitation.addressMismatch"));
      clipboard.writeText(raw);
    } finally { nativeOperations--; }
  });
  ipcMain.handle(PERSONAL_IPC.restart, async (event) => {
    if (!fromPersonal(event) || !personalHost || switchingWorkspace) throw new Error("forbidden");
    if (personalRecovery) return personalRecovery;
    if (!personalStartupFailed) return personalHost.restart();
    // Keep requests behind the same registration and catalog barrier as startup.
    personalRecovery = startPersonalWorkspace(true).then(() => {
      if (personalStartupFailed) throw new Error(t("desktopstatus.services.notRestored"));
    }).finally(() => { personalRecovery = undefined; });
    personalStartup = personalRecovery.catch(() => {});
    return personalRecovery;
  });
  ipcMain.handle(PERSONAL_IPC.testWorkspace, async (event, action: unknown) => {
    if (!fromPersonal(event)) throw new Error("forbidden");
    return switchTestWorkspace(action);
  });
  ipcMain.handle(PERSONAL_IPC.integration, async (event, input: unknown): Promise<NativeIntegrationReply> => {
    if (!fromPersonal(event) || !personalServices || !personalHost || !localLogin || switchingWorkspace) throw new Error("forbidden");
    const action = readNativeIntegration(input);
    nativeOperations++;
    try {
      await personalStartup;
      if (quitting || switchingWorkspace || !fromPersonal(event)) return { state: "failed", message: t("desktopstatus.connection.quitting") };
      if (action.kind === "local-login") return localLogin.begin(action.agentId);
      if (action.kind === "local-login-status") return localLogin.status(action.flowId);
      if (action.kind === "local-login-cancel") return localLogin.cancel(action.flowId);
      if (personalServices.disabled) {
        if (action.kind === "services") return { state: "catalog", providers: [], instances: [] };
        return { state: "failed", message: t("desktopstatus.connection.incomplete") };
      }
      if (action.kind === "services") {
        if (personalStartupFailed) return { state: "failed", message: t(personalStartupFailed === "credentials_unavailable"
          ? "messenger.connection.credentials" : "desktopstatus.services.savedNotRestored") };
        const instances = await personalServices.list();
        const saved = await personalHost.syncNativeServices(await personalServices.snapshot(instances));
        const live = instances.map(instance => ({ id: instance.id, service: instance.service, name: instance.name, status: instance.status,
          account: personalServices!.accountInfo(instance.id), ...(instance.gatewayReview ? { gatewayReview: instance.gatewayReview } : {}), canOpen: instance.canOpen, avatarDataUrl: instance.avatarDataUrl, hasCredentials: true, connectionId: nativeConnections.get(instance.id) }));
        return { state: "catalog", providers: personalServices.services(), instances: [
          ...live, ...(saved || []).filter(instance => !live.some(item => item.id === instance.id)),
        ] };
      }
      if (action.kind === "review-gateway") {
        await personalServices.reviewGateway(action.instanceId, action.taskId);
        await personalHost.syncNativeServices(await personalServices.snapshot());
        return { state: "ready" };
      }
      if (action.kind === "account-label") {
        await personalServices.setAccountLabel(action.instanceId, action.label);
        return { state: "ready" };
      }
      if (action.kind === "connect-gateway") return { state: "waiting", flowId: await personalServices.begin(action.serviceId,
        { endpoint: action.endpoint, value: action.value }), message: t("desktopstatus.services.checkingAccount") };
      if (action.kind === "connect") return { state: "waiting", flowId: await personalServices.begin(action.serviceId), message: t("desktopstatus.connection.completeSignIn") };
      if (action.kind === "progress") {
        const progress = await personalServices.progress(action.flowId);
        if (progress.state === "ready") {
          const connectionIds = [];
          const instances = progress.instances;
          for (const instance of instances) connectionIds.push(await registerNativeInstance(instance));
          if (instances.some(instance => nativeRemovals.has(instance.instanceId))) return { state: "failed", flowId: action.flowId, message: t("desktopstatus.connection.disconnecting") };
          return { state: "ready", flowId: action.flowId, instances: progress.instances.map(instance => ({ instanceId: instance.instanceId, name: instance.name })), connectionIds };
        }
        return { ...await personalServices.publicProgress(action.flowId), flowId: action.flowId };
      }
      if (action.kind === "choose") await personalServices.choose(action.flowId, action.choiceId);
      if (action.kind === "submit") await personalServices.submit(action.flowId, action.value);
      if (action.kind === "cancel") {
        const latest = await personalServices.progress(action.flowId);
        if (latest.state === "ready") {
          const connectionIds = [];
          for (const instance of latest.instances) connectionIds.push(await registerNativeInstance(instance));
          return { state: "ready", flowId: action.flowId, message: t("desktopstatus.connection.signInComplete"), connectionIds };
        }
        await personalServices.cancel(action.flowId); return { state: "cancelled", flowId: action.flowId };
      }
      if (action.kind === "open") {
        const instance = (await personalServices.list()).find(item => item.id === action.instanceId);
        if (!instance?.canOpen) return { state: "failed", message: t("desktopstatus.connection.handleInOriginalApp") };
        await personalServices.open(action.instanceId); return { state: "ready" };
      }
      if (action.kind === "reconnect") {
        const instance = (await personalServices.registrations()).find(item => item.instanceId === action.instanceId);
        if (!instance) return { state: "failed", message: t("desktopstatus.connection.recordGone") };
        return { state: "ready", connectionIds: [await registerNativeInstance(instance)] };
      }
      if (action.kind === "remove") {
        nativeRemovals.add(action.instanceId);
        let removed = false;
        try {
          try { await nativeInstanceRegistration.get(action.instanceId); } catch { /* Recover the original receipt below. */ }
          let connectionId = nativeConnections.get(action.instanceId);
          const registration = nativeRegistrationInputs.get(action.instanceId);
          if (!connectionId && registration) connectionId = await registerNativeInstance(registration, "remove");
          if (connectionId) {
            const response = await personalHost.request({ path: `/api/connections/${connectionId}`, method: "DELETE" });
            if (response.status >= 300) return { state: "failed", message: t("desktopstatus.connection.pendingWork") };
            nativeConnections.delete(action.instanceId);
          }
          await personalServices.remove(action.instanceId); removed = true; nativeConnections.delete(action.instanceId);
          nativeRegistrationInputs.delete(action.instanceId);
          mainWindow?.webContents.send(PERSONAL_IPC.changed, {}); return { state: "ready" };
        } finally { if (!removed) nativeRemovals.delete(action.instanceId); }
      }
      return { state: "waiting", ...("flowId" in action ? { flowId: action.flowId } : {}) };
    } catch {
      return { state: "failed", ...("flowId" in action ? { flowId: action.flowId } : {}), message: t("desktopstatus.connection.incomplete") };
    } finally { nativeOperations--; }
  });
}

async function startPersonalWorkspace(restart = false) {
  let restored: boolean;
  try { restored = await personalServices!.restore(); }
  catch (error) {
    personalStartupFailed = error instanceof CredentialStorageUnavailable ? "credentials_unavailable" : "restore_failed";
    return;
  }
  if (quitting || switchingWorkspace) throw new Error(t("desktopstatus.workspace.restartCancelled"));
  if (restart) {
    // Credential access succeeded. Do not keep asking for it if the next step fails.
    personalStartupFailed = "restore_failed";
    await personalHost!.restart();
  } else await personalHost!.start();
  personalHost!.updateWorkspaceMatrixConnection(matrixHost?.workspaceMatrixConnection(matrixDiscoveryOrigin));
  if (restored) {
    for (const instance of await personalServices!.registrations()) await registerNativeInstance(instance, "restore");
    await personalHost!.syncNativeServices(await personalServices!.snapshot());
  }
  personalStartupFailed = false;
}

async function registerNativeInstance(instance: { instanceId: string; name: string; url: string; token: string; service?: string }, mode: "connect" | "restore" | "remove" = "connect"): Promise<string> {
  if ((nativeRemovals.has(instance.instanceId) && mode !== "remove") || quitting) throw new Error("Native instance is being removed");
  const registering = nativeInstanceRegistration.get(instance.instanceId);
  if (registering) return registering;
  const identity = createHash("sha256").update(JSON.stringify(instance)).digest("hex");
  nativeRegistrationInputs.set(instance.instanceId, { ...instance });
  const active = nativeRegistrations.get(identity);
  if (active) return active;
  const pending = (async () => {
    const response = await personalHost!.request({ path: "/api/connections", method: "POST", body: {
      name: instance.name, type: "a2a", url: instance.url, token: instance.token, clientId: `native-${identity}`,
    } });
    const connection = response.body as { id?: string };
    if (response.status >= 300 || !connection.id) throw new Error("Native registration failed");
    if (instance.service === "grokbot") await personalHost!.registerNativeSource({ connectionId: connection.id, instanceId: instance.instanceId, service: instance.service });
    // A first DM can arrive before the renderer ever requests the service catalog.
    if (mode === "connect") {
      const catalog = await personalHost!.syncNativeServices(await personalServices!.snapshot());
      if (!catalog?.some(item => item.id === instance.instanceId && item.connectionId === connection.id)) {
        throw new Error("Native registration was not synchronized");
      }
    }
    nativeConnections.set(instance.instanceId, connection.id);
    mainWindow?.webContents.send(PERSONAL_IPC.changed, {});
    return connection.id;
  })();
  nativeRegistrations.set(identity, pending);
  nativeInstanceRegistration.set(instance.instanceId, pending);
  try { return await pending; } finally {
    nativeRegistrations.delete(identity);
    if (nativeInstanceRegistration.get(instance.instanceId) === pending) nativeInstanceRegistration.delete(instance.instanceId);
  }
}

function sendPersonalCommand(command: PersonalCommand) {
  if (!personalMode) return;
  focusWindow();
  mainWindow?.webContents.send(PERSONAL_IPC.command, command);
}

async function switchTestWorkspace(action: unknown) {
  if (!personalMode || !personalHost || !personalServices || !localLogin || switchingWorkspace || quitting) throw new Error(t("desktopstatus.workspace.notReady"));
  if (action !== "enter" && action !== "reset" && action !== "leave") throw new Error(t("desktopstatus.workspace.testActionUnknown"));
  if (action === "enter" ? workspaceProfile.testMode : !workspaceProfile.testMode) throw new Error(t("desktopstatus.workspace.testActionUnsupported"));
  // Reserve before showing a dialog, so repeated requests cannot schedule two relaunches.
  switchingWorkspace = true;
  showMobilePairingPrompt(null);
  try {
    await personalStartup;
    if (personalStartupFailed) throw new Error(t("desktopstatus.services.notRestoredForSwitch"));
    if (nativeOperations || localLogin.hasPendingLogin() || personalServices.hasPendingLogin() || personalServices.hasUnresolvedTasks()) throw new Error(t("desktopstatus.workspace.switchPendingWork"));
    const options: Electron.MessageBoxOptions = {
      type: "question", title: "Pile In",
      message: action === "enter" ? t("desktopdialog.testMode.enterQuestion") : action === "reset" ? t("desktopdialog.testMode.resetQuestion") : t("desktopdialog.testMode.leaveQuestion"),
      detail: action === "leave" ? t("desktopdialog.testMode.leaveDetail") : t("desktopdialog.testMode.resetDetail"),
      buttons: [action === "leave" ? t("workdirs.tools.leaveTest") : action === "reset" ? t("desktopdialog.testMode.resetButton") : t("workdirs.tools.enterTest"), t("common.cancel")], defaultId: 0, cancelId: 1, noLink: true,
    };
    const answer = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
    if (answer.response !== 0) { switchingWorkspace = false; return { restarting: false }; }
    await personalHost.prepareWorkspaceSwitch();
    if (nativeOperations || localLogin.hasPendingLogin() || personalServices.hasPendingLogin() || personalServices.hasUnresolvedTasks()) {
      personalHost.cancelWorkspaceSwitch(); throw new Error(t("desktopstatus.workspace.switchNewWork"));
    }
    await personalHost.stop(true);
    await personalServices.stop();
    app.relaunch({ args: testWorkspaceArgs(process.argv.slice(1), action as TestWorkspaceAction, randomUUID()) });
    app.quit();
    return { restarting: true };
  } catch (error) { switchingWorkspace = false; throw error; }
}

// IPC stops accepting work at this point. Do not leave an interactive inbox
// offering Reconnect while the worker and its connectors finish draining.
function beginQuit() {
  quitting = true;
  if (personalMode && mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
}

function closeOwnedResources() {
  return shutdownPromise ??= (async () => {
    personalNotifications?.stop();
    matrixHost?.stop();
    artifactPreviewChecker?.close();
    localLogin?.stop();
    await personalHost?.stop();
    await personalServices?.stop();
    await connectors?.stop();
  })();
}

function updateResumeQuery() {
  try {
    const saved = readFileSync(updateResume, "utf8");
    rmSync(updateResume);
    const resume = JSON.parse(saved) as { from?: unknown; to?: unknown; thread?: unknown; at?: number };
    if ((resume.from === app.getVersion() || resume.to === app.getVersion()) &&
        typeof resume.thread === "string" && resumableThread.test(resume.thread) &&
        typeof resume.at === "number" && Date.now() - resume.at >= 0 && Date.now() - resume.at < 86_400_000) {
      return { thread: resume.thread };
    }
  } catch { /* An unavailable receipt does not prevent startup. */ }
}

function rememberUpdateConversation(version: string, target: string) {
  const url = mainWindow?.webContents.getURL();
  if (!url || !isOwnUrl(url)) return;
  const location = new URL(url);
  const thread = location.searchParams.get("thread") ?? location.hash.slice(1);
  if (!resumableThread.test(thread)) return;
  try { writeFileSync(updateResume, JSON.stringify({ from: version, to: target, thread, at: Date.now() }), { mode: 0o600 }); }
  catch { /* Conversation drafts already live in the same persistent browser profile. */ }
}

// Downloads and busy retries may take minutes. Ask the current trusted frame
// just before stopping the host, even if the initial click saved the drafts.
function prepareUpdateRenderer(contents: Electron.WebContents, token: string) {
  return new Promise<boolean>(resolve => {
    const finish = (ready: boolean) => {
      clearTimeout(timeout);
      ipcMain.off(PERSONAL_IPC.updateReady, receive);
      resolve(ready);
    };
    const receive = (event: IpcMainEvent, reply: unknown, ready: unknown) => {
      if (reply === token && event.sender === contents && fromPersonal(event)) finish(ready === true);
    };
    const timeout = setTimeout(() => finish(false), 3000);
    ipcMain.on(PERSONAL_IPC.updateReady, receive);
    try { contents.send(PERSONAL_IPC.prepareUpdate, token); }
    catch { finish(false); }
  });
}

function configureUpdates() {
  const enabled = process.platform === "darwin" && app.isPackaged && !workspaceProfile.testMode && !automation.enabled && !userDataDir &&
    !process.env.AGENTSTUDIO_PERSONAL_DATA_DIR && !process.env.AGENTROOM_PERSONAL_DATA_DIR;
  const version = app.isPackaged ? app.getVersion() : __APP_VERSION__;
  const bundle = resolve(process.execPath, "../../..");
  function nativeBusy() {
    return nativeOperations > 0 || Boolean(localLogin?.hasPendingLogin() || personalServices?.hasPendingLogin() || personalServices?.hasUpdateBlockers());
  }

  // Compatibility and Core must never silently switch profiles. Local builds can
  // opt into a private, pre-staged inbox without giving the renderer a file path.
  const inbox = join(app.getPath("userData"), "compatibility-updates");
  const local = enabled && nativeConnectorsEnabled && existsSync(join(inbox, "current.json"));
  updater = new DesktopUpdater({
    version, enabled, local,
    find: async () => {
      if (local) {
        const next = await localMacUpdate(inbox, version, process.arch);
        if (next && !await supportsMacUpdate(bundle, true)) throw new Error("This build cannot install local updates");
        return next;
      }
      return findUpdate(version, process.arch, await supportsMacUpdate(bundle), nativeConnectorsEnabled ? "compatibility" : "core");
    },
    download: (release, signal, progress) => fetchMacUpdate(release, app.getPath("temp"), signal, progress),
    saveDownload: (release, signal, progress) => saveMacUpdate(release, app.getPath("downloads"), signal, progress),
    changed: state => {
      const contents = mainWindow?.webContents;
      if (rendererReady && contents && !contents.isDestroyed() && isOwnUrl(contents.getURL())) contents.send(PERSONAL_IPC.updateChanged, state);
    },
    install: async (release, file, signal, preparing) => {
      await personalStartup;
      const host = personalHost;
      if (!host || personalStartupFailed || quitting) throw new Error(t("desktopstatus.host.notReady"));
      if (signal.aborted || switchingWorkspace || nativeBusy()) return "busy";
      await checkWritableBundle(bundle);
      if (signal.aborted || switchingWorkspace || nativeBusy()) return "busy";
      // Most retries only need a read-only check. Avoid disturbing an active
      // composer every ten seconds while a long job is running.
      if (!await host.tryPrepareWorkspaceSwitch("check-update") || signal.aborted || switchingWorkspace || nativeBusy() || quitting) return "busy";
      const contents = mainWindow?.webContents;
      if (!rendererReady || !contents || contents.isDestroyed() || !isOwnUrl(contents.getURL())) return "busy";
      const token = randomUUID();
      // Ask before blocking attachment IPC. A recording may finish while the
      // host drains, and its File must still be uploadable until input freezes.
      let reserved = false, stopped = false;
      try {
        if (!await prepareUpdateRenderer(contents, token) || signal.aborted || nativeBusy() || switchingWorkspace ||
            quitting || !rendererReady || contents.isDestroyed() || mainWindow?.webContents !== contents) return "busy";
        reserved = switchingWorkspace = updatePreparing = true;
        if (!await host.tryPrepareWorkspaceSwitch("update") || signal.aborted || nativeBusy() ||
            !rendererReady || contents.isDestroyed() || mainWindow?.webContents !== contents) return "busy";
        preparing();
        contents.session.flushStorageData();
        await host.stop(true, "graceful");
        stopped = true;
        await stageMacUpdate(release, file.path);
        rememberUpdateConversation(version, release.version);
        // The updater closes windows before Electron emits before-quit.
        beginQuit();
        await closeOwnedResources().catch(() => {});
        shutdownComplete = true;
        // A native handoff can fail even after it has closed the windows.
        // Relaunch the original app normally if ShipIt cannot restart it.
        const reopen = () => { app.relaunch(); app.quit(); };
        autoUpdater.once("error", reopen);
        try { autoUpdater.quitAndInstall(); }
        catch { autoUpdater.off("error", reopen); reopen(); }
        return "installing";
      } finally {
        if (reserved) {
          if (!quitting) {
            host.cancelWorkspaceSwitch();
            if (stopped) await host.restart().catch(() => {});
          }
          switchingWorkspace = updatePreparing = false;
          if (quitRequestedDuringUpdate && !quitting) app.quit();
          quitRequestedDuringUpdate = false;
        }
        if (!quitting && !contents.isDestroyed()) contents.send(PERSONAL_IPC.cancelPrepareUpdate, token);
      }
    },
  });
  if (enabled) {
    powerMonitor.on("resume", () => void updater?.check());
    app.on("browser-window-focus", (_event, window) => {
      if (window === mainWindow) void updater?.check();
    });
  }
  updater.start();
}

function installMenu() {
  const personalItems: Electron.MenuItemConstructorOptions[] = personalMode ? [
    { label: t("desktopmenu.newChat"), accelerator: "CmdOrCtrl+N", click: () => sendPersonalCommand("new") },
    { label: t("desktopmenu.search"), accelerator: "CmdOrCtrl+K", click: () => sendPersonalCommand("search") },
  ] : [];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Pile In", submenu: [
      { role: "about", label: t("desktopmenu.about") },
      ...(updater && updater.snapshot().phase !== "unsupported" ? [{ label: t("desktopmenu.checkForUpdates"), click: () => { focusWindow(); void updater?.check(true); } }] : []),
      ...(personalMode ? [{ label: t("desktopmenu.settings"), accelerator: "CmdOrCtrl+,", click: () => sendPersonalCommand("settings") }, { type: "separator" as const }] : []),
      { role: "services" }, { type: "separator" }, { role: "hide", label: t("desktopmenu.hideApp") }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit", label: t("desktopmenu.quitApp") },
    ] },
    { label: t("desktopmenu.file"), submenu: [...personalItems, ...(personalItems.length ? [{ type: "separator" as const }] : []), { role: "close" }] },
    { label: t("desktopmenu.edit"), submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: t("desktopmenu.view"), submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { label: t("desktopmenu.window"), submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "front" }] },
  ]));
}

// ---- lifecycle ----------------------------------------------------------------------

const gotLock = userDataDir ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", focusWindow);
  // Share links and provider sign-in callbacks are delivered here on macOS.
  app.on("open-url", (e, url) => {
    e.preventDefault();
    // A navigation intent only. Never accept account, origin or execution data from the browser.
    if (personalMode && (url === "agentroom://connect" || url === "agentroom://connect/")) {
      pendingComputerSetup = true;
      if (mainWindow) focusWindow();
      deliverComputerSetup();
      return;
    }
    if (personalMode && handleFriendsSignInLink(url)) return;
    const share = personalMode && readDesktopFriendShareUrl(url, friendsServiceUrl);
    if (share && share.kind === "card") { openAgentCardWindow(share); return; }
    if (share) {
      queuedFriendShare = share;
      if (mainWindow) focusWindow();
      deliverFriendShare();
      return;
    }
    if (connectors?.handleLink(url) || personalServices?.handleLink(url)) focusWindow();
  });
  app.whenReady().then(async () => {
    if (workspaceProfile !== originalProfile && !automation.enabled && !existsSync(confirmProfile)) {
      const zh = app.getLocale().startsWith("zh");
      const choice = dialog.showMessageBoxSync({
        type: "info", title: "Pile In Core", defaultId: 0, cancelId: 0,
        message: zh ? "要在 Core 中使用独立工作区吗？" : "Use a separate workspace in Core?",
        detail: zh ? "原工作区有实验连接器。原有聊天、账号和待处理任务会保留在原版 Pile In 中。Core 从空白工作区开始。" :
          "This workspace has experimental connectors. Keep using your previous Pile In app for its chats, accounts and pending tasks. Core will start with an empty workspace.",
        buttons: zh ? ["退出", "打开独立工作区"] : ["Quit", "Open separate workspace"],
      });
      if (choice !== 1) { app.quit(); return; }
      writeFileSync(confirmProfile, "1", { mode: 0o600, flag: "wx" });
    }
    // Finder launches inherit no shell proxy variables. Use the OS proxy for
    // Node-based model workers so they follow the same route as Chromium.
    const proxyEnv = personalMode ? await systemProxyEnv(url => session.defaultSession.resolveProxy(url)) : {};
    app.setAboutPanelOptions({ applicationName: "Pile In", applicationVersion: __APP_VERSION__, version: __APP_REVISION__ });
    // Run from source, the app is Electron's own bundle: give it Pile In's icon in the Dock.
    if (process.platform === "darwin" && !app.isPackaged && existsSync(appIcon)) app.dock?.setIcon(appIcon);
    const dir = app.getPath("userData");
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (!personalMode) {
      storage = new DesktopStorage(dir);
      notifier = new DesktopNotifier(storage, () => {
        focusWindow(); mainWindow?.webContents.send(IPC.notifyClicked);
      });
      if (nativeConnectorsEnabled) connectors = new ConnectorManager(connectorsEnvFromProcess(), dir);
    } else {
      if (process.platform === "darwin") {
        personalNotifications = new PersonalNotifications(join(workspaceProfile.personalData, "desktop-notifications.json"),
          () => personalHost!.notificationSnapshot(),
          () => {
            if (quitting || switchingWorkspace) return;
            focusWindow();
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(PERSONAL_IPC.notificationClicked);
          });
      }
      matrixHost = new MatrixHost(dir, devServerUrl, () => {
        personalHost?.updateWorkspaceMatrixConnection(matrixHost?.workspaceMatrixConnection(matrixDiscoveryOrigin));
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(MATRIX_IPC.changed);
      }, snapshot => {
        if (!personalHost || switchingWorkspace) return Promise.reject(new Error(t("desktopstatus.federated.agentSourceUnavailable")));
        return personalHost.federated({ action: "replace-authority", snapshot });
      }, async packet => {
        if (!personalHost || switchingWorkspace) return false;
        try { await personalHost.federated({ action: "receive-device", packet }); return true; }
        catch (error) { return error instanceof FederatedAgentBridgeError && [400, 403, 409].includes(error.status); }
      }, command => {
        if (!personalHost || switchingWorkspace) return Promise.reject(new Error(t("desktopstatus.federated.agentSourceUnavailable")));
        return personalHost.federated(command);
      }, {
        account: () => {
          if (!personalHost || switchingWorkspace || quitting) throw new Error(t("desktopstatus.federated.accountUnavailable"));
          return personalHost.managedMatrix();
        },
        open: deviceId => {
          if (!personalHost || switchingWorkspace || quitting) throw new Error(t("desktopstatus.federated.accountUnavailable"));
          return personalHost.managedMatrix(deviceId);
        },
      }, welcomeRoom);
      personalServices = new PersonalServices({ userData: dir, disabled: !nativeConnectorsEnabled, env: connectorsEnvFromProcess(),
        onAvatarsChanged: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(PERSONAL_IPC.changed, {}); },
      });
      localLogin = new LocalLoginHost({ onChanged: () => { mainWindow?.webContents.send(PERSONAL_IPC.changed, {}); } });
      personalHost = new PersonalHost({
        connectorFree: !nativeConnectorsEnabled,
        dataDir: workspaceProfile.personalData,
        workerPath: join(__dirname, "personal/worker.mjs"), staticDir: join(__dirname, "../renderer/personal"),
        // Finder launches have a minimal PATH. Add ordinary installation paths
        // without sourcing shell startup files or changing the selected account.
        env: { ...localExecutionEnv(), ...proxyEnv, AGENTROOM_FRIENDS_URL: friendsServiceUrl },
        fork: (path, args, options) => utilityProcess.fork(path, args, options),
        processIdentity: (pid) => {
          const metric = app.getAppMetrics().find((entry) => entry.pid === pid && entry.type === "Utility" && entry.name === "AgentRoom Personal Runtime");
          return metric ? { pid: metric.pid, creationTime: metric.creationTime, type: metric.type, name: metric.name || "" } : null;
        },
        buildRef: process.env.PERSONAL_BUILD_REF || __APP_REVISION__, codexCommand: process.env.AGENTSTUDIO_CODEX_BIN,
        dshAutoReviewDefault: process.platform === "darwin" && !workspaceProfile.testMode && !automation.enabled &&
          systemPreferences.getUserDefault("PileInDSHAutoReview", "boolean") === true,
        testExportDir: process.env.AGENTSTUDIO_PERSONAL_EXPORT_DIR,
        onFederatedReady: () => {
          matrixHost?.recheckAgentAuthority();
          void matrixHost?.startSaved().catch(() => {});
        },
        onUnavailable: () => {
          closeReceivedAgentCardWindow();
          matrixHost?.pauseManagedSession();
        },
        onMobilePairingPrompt: showMobilePairingPrompt,
        prepareContactPortrait(png) {
          const image = nativeImage.createFromBuffer(png);
          if (image.isEmpty()) return undefined;
          const { width, height } = image.getSize();
          // Leave room for lossless RGBA and PNG overhead under the mobile wire limit.
          const scale = Math.min(1, 88 / Math.max(width, height));
          const portrait = scale === 1 ? image : image.resize({
            width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)),
          });
          const bytes = portrait.toPNG();
          return bytes.length > 0 && bytes.length <= 32_000 ? bytes.toString("base64") : undefined;
        },
        publishFederatedAgentReceipt: (receipt, signal) => {
          if (!matrixHost || switchingWorkspace) throw new Error(t("desktopstatus.federated.receiptSourceUnavailable"));
          return matrixHost.publishAgentReceipt(receipt, signal);
        },
        checkMatrixGroupDispatch: async (scope, signal) => {
          const source = matrixHost;
          if (!source || switchingWorkspace || quitting) return false;
          const approved = await source.checkGroupAgentDispatch(scope, signal);
          return approved && source === matrixHost && !switchingWorkspace && !quitting;
        },
        onChanged: (event) => {
          if (event.friendsAccountChanged) {
            closeReceivedAgentCardWindow();
            void matrixHost?.friendsAccountChanged().catch(() => {});
          }
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(PERSONAL_IPC.changed, event);
          if (event.previewCheck) artifactPreviewChecker?.enqueue(event.previewCheck);
          if (!event.progressOnly && !quitting && !switchingWorkspace) personalNotifications?.invalidate();
          if (event.agentCardPending && personalNotifications?.enabled && !automation.enabled && !BrowserWindow.getFocusedWindow() && Notification.isSupported()) {
            const request = new Notification({ title: "Pile In", body: t("desktopnotification.visitorCard.body") });
            request.on("click", () => {
              focusWindow();
              const contents = mainWindow?.webContents;
              if (contents && !contents.isDestroyed()) contents.send(PERSONAL_IPC.changed, { openAgentCardApprovals: true });
            });
            request.show();
          }
        },
        chooseSavePath: async (name) => {
          const options = { defaultPath: join(app.getPath("downloads"), name), filters: [{ name: "Markdown", extensions: ["md"] }] };
          const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
          return result.canceled ? null : result.filePath || null;
        },
      });
    }
    if (personalHost) artifactPreviewChecker = new ArtifactPreviewChecker(input => personalHost!.request(input), (target, checks) => personalHost!.reportArtifactPreview(target.workId, target.revisionId, checks));
    const fromChatDocument = (contents: WebContents | null, isMainFrame: boolean, url: string | undefined) =>
      !quitting && !switchingWorkspace && Boolean(mainWindow && contents === mainWindow.webContents &&
        isMainFrame && url && isOwnUrl(url));
    if (personalMode) session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
      fromChatDocument(contents, details.isMainFrame, details.requestingUrl) &&
      (permission === "clipboard-sanitized-write" ||
        (permission === "media" && details.mediaType === "audio" &&
          (process.platform !== "darwin" || systemPreferences.getMediaAccessStatus("microphone") === "granted"))));
    session.defaultSession.setPermissionRequestHandler((contents, permission, respond, details) => {
      if (!personalMode) { respond(permission === "notifications"); return; }
      if (!fromChatDocument(contents, details.isMainFrame, details.requestingUrl)) { respond(false); return; }
      if (permission === "clipboard-sanitized-write") { respond(true); return; }
      if (permission !== "media" || !("mediaTypes" in details) || details.mediaTypes?.length !== 1 ||
          details.mediaTypes[0] !== "audio") {
        respond(false);
        return;
      }
      if (process.platform !== "darwin") { respond(true); return; }
      void systemPreferences.askForMediaAccess("microphone").then(
        allowed => respond(allowed && fromChatDocument(contents, details.isMainFrame, details.requestingUrl)),
        () => respond(false),
      );
    });
    // The main process owns the language its menus, dialogs and notifications use.
    localeStore = storage ?? new DesktopStorage(dir);
    ownDesktopLocale(readDesktopLocalePreference(localeStore.readSettings().locale) ?? defaultDesktopLocale,
      resolveDesktopSystemLocale([...app.getPreferredSystemLanguages(), app.getLocale()]));
    subscribeDesktopLocale(() => { installMenu(); matrixHost?.notifyLocale(desktopLocale()); });
    installCsp();
    registerIpc();
    if (personalMode) configureUpdates();
    registerPersonalIpc(); installMenu();
    if (personalMode) personalStartup = startPersonalWorkspace().catch(() => { /* request() exposes runtime errors without exposing provider diagnostics */ });
    else if (nativeConnectorsEnabled) void connectors.start().catch(() => console.error("[agentstudio] connectors failed to start"));
    createWindow();
    if (waitingAgentCard) { openAgentCardWindow(waitingAgentCard); waitingAgentCard = null; }
    void matrixHost?.startSaved()
      .then(() => personalHost?.updateWorkspaceMatrixConnection(matrixHost?.workspaceMatrixConnection(matrixDiscoveryOrigin)))
      .catch(() => { /* The Matrix view exposes restoration errors. */ });
    app.on("activate", () => {
      if (quitting || !automation.visible) return;
      // Connector windows are hidden but count as windows; check ours. It may
      // be hidden after a close; before its first show, ready-to-show shows it.
      if (!mainWindow) createWindow();
      else if (windowShown && !mainWindow.isVisible()) mainWindow.show();
    });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("will-quit", () => updater?.close());
  app.on("before-quit", (event) => {
    if (shutdownComplete) return;
    event.preventDefault();
    if (updatePreparing) { quitRequestedDuringUpdate = true; return; }
    if (quitting) return;
    beginQuit();
    showMobilePairingPrompt(null);
    updater?.close();
    void closeOwnedResources().catch(() => {}).finally(() => { shutdownComplete = true; app.quit(); });
  });
}
