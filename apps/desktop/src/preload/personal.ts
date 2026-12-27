import type { DesktopUpdate, PersonalNotificationTarget } from "@agentstudio/personal/desktop-contract";
import { contextBridge, ipcRenderer } from "electron";
import type { FriendShareTarget } from "@agentstudio/personal/friend-share-links";
import { PERSONAL_IPC, type AgentStudioPersonal, type PersonalCommand } from "../shared/personal-api";
import { MATRIX_IPC } from "../shared/federated-matrix";

const info = ipcRenderer.sendSync(PERSONAL_IPC.info) as { platform: string; version: string; testMode: boolean } | null;
if (!info) throw new Error("Personal preload was loaded outside its trusted document");

// did-finish-load can precede React mounting its command handler.
let pendingSetup = false;
let receiveCommand: ((command: PersonalCommand) => void) | undefined;
ipcRenderer.on(PERSONAL_IPC.command, (_event, command: PersonalCommand) => {
  if (receiveCommand) receiveCommand(command);
  else if (command === "connect-computer") pendingSetup = true;
});

let queuedFriendShare: FriendShareTarget | null = null;
let receiveFriendShare: ((target: FriendShareTarget) => void) | undefined;
ipcRenderer.on(PERSONAL_IPC.friendShare, (_event, target: FriendShareTarget) => {
  if (receiveFriendShare) receiveFriendShare(target);
  else queuedFriendShare = target;
});

let receiveNotification: ((target: PersonalNotificationTarget) => void) | undefined;
let lastNotificationToken: string | undefined;
const deliverNotification = () => {
  if (!receiveNotification) return;
  void (ipcRenderer.invoke(PERSONAL_IPC.notificationPeekClick) as Promise<{ token: string; target: PersonalNotificationTarget } | null>)
    .then(envelope => {
      if (!envelope || !receiveNotification || envelope.token === lastNotificationToken) return;
      receiveNotification(envelope.target);
      lastNotificationToken = envelope.token;
      ipcRenderer.send(PERSONAL_IPC.notificationAckClick, envelope.token);
    }).catch(() => {});
};
ipcRenderer.on(PERSONAL_IPC.notificationClicked, deliverNotification);

// Always answer, including during React startup or when a draft cannot be saved.
// Freeze user input in the same turn as the final successful check.
declare const document: { body: { inert: boolean } };
let canRestart: (() => boolean) | undefined;
let frozenFor: string | undefined;
ipcRenderer.on(PERSONAL_IPC.prepareUpdate, (_event, token: string) => {
  let ready = false;
  try {
    if (document.body && !document.body.inert && canRestart?.() === true) {
      document.body.inert = true;
      frozenFor = token;
      ready = true;
    }
  } catch { /* Treat unavailable draft storage as busy. */ }
  ipcRenderer.send(PERSONAL_IPC.updateReady, token, ready);
});
ipcRenderer.on(PERSONAL_IPC.cancelPrepareUpdate, (_event, token: string) => {
  if (frozenFor === token) {
    frozenFor = undefined;
    document.body.inert = false;
  }
});

const api: AgentStudioPersonal = {
  onBeforeUpdate: callback => {
    canRestart = callback;
    return () => { if (canRestart === callback) canRestart = undefined; };
  },
  platform: info.platform,
  version: info.version,
  testMode: info.testMode,
  update: command => ipcRenderer.invoke(PERSONAL_IPC.update, command),
  onUpdate: callback => {
    const listener = (_event: Electron.IpcRendererEvent, state: DesktopUpdate) => callback(state);
    ipcRenderer.on(PERSONAL_IPC.updateChanged, listener);
    return () => ipcRenderer.removeListener(PERSONAL_IPC.updateChanged, listener);
  },
  chooseProject: () => ipcRenderer.invoke(PERSONAL_IPC.chooseProject),
  chooseExecutionProject: () => ipcRenderer.invoke(PERSONAL_IPC.chooseExecutionProject),
  testWorkspace: (action) => ipcRenderer.invoke(PERSONAL_IPC.testWorkspace, action),
  request: (input) => ipcRenderer.invoke(PERSONAL_IPC.request, input),
  matrix: (command) => ipcRenderer.invoke(MATRIX_IPC.action, command),
  onMatrixChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(MATRIX_IPC.changed, listener);
    return () => ipcRenderer.removeListener(MATRIX_IPC.changed, listener);
  },
  saveArtifact: (id) => ipcRenderer.invoke(PERSONAL_IPC.saveArtifact, id),
  artifactAction: input => ipcRenderer.invoke(PERSONAL_IPC.artifactAction, input),
  copyDeviceInvitation: grantId => ipcRenderer.invoke(PERSONAL_IPC.copyDeviceInvitation, grantId),
  copyMatrixAccount: mxid => ipcRenderer.invoke(PERSONAL_IPC.copyMatrixAccount, mxid),
  copyPlayInvitation: input => ipcRenderer.invoke(PERSONAL_IPC.copyPlayInvitation, input),
  restart: () => ipcRenderer.invoke(PERSONAL_IPC.restart),
  nativeIntegration: (request) => ipcRenderer.invoke(PERSONAL_IPC.integration, request),
  openExternal: (url) => ipcRenderer.invoke(PERSONAL_IPC.openExternal, url),
  locale: command => ipcRenderer.invoke(PERSONAL_IPC.locale, command),
  onChanged: (callback) => {
    const listener = (_event: unknown, change?: { threadId?: string; progressOnly?: boolean; agentCardInbox?: boolean; friendsAccountChanged?: boolean; openAgentCardApprovals?: boolean }) => callback(change && {
      ...(typeof change.threadId === "string" && { threadId: change.threadId }),
      ...(change.progressOnly === true && { progressOnly: true }),
      agentCardInbox: change.agentCardInbox === true, friendsAccountChanged: change.friendsAccountChanged === true, openAgentCardApprovals: change.openAgentCardApprovals === true,
    });
    ipcRenderer.on(PERSONAL_IPC.changed, listener);
    return () => ipcRenderer.removeListener(PERSONAL_IPC.changed, listener);
  },
  notifications: command => ipcRenderer.invoke(PERSONAL_IPC.notifications, command),
  onNotificationOpen: callback => {
    receiveNotification = callback;
    deliverNotification();
    return () => { if (receiveNotification === callback) receiveNotification = undefined; };
  },
  openFriendsSignIn: state => ipcRenderer.invoke(PERSONAL_IPC.friendsSignIn, state),
  cancelFriendsSignIn: state => ipcRenderer.invoke(PERSONAL_IPC.friendsSignInCancel, state),
  openReceivedAgentCard: input => ipcRenderer.invoke(PERSONAL_IPC.openReceivedAgentCard, input),
  onFriendShare: (callback) => {
    receiveFriendShare = callback;
    if (queuedFriendShare) {
      const target = queuedFriendShare;
      queuedFriendShare = null;
      callback(target);
    }
    return () => { if (receiveFriendShare === callback) receiveFriendShare = undefined; };
  },
  onCommand: (callback) => {
    receiveCommand = callback;
    if (pendingSetup) {
      pendingSetup = false;
      callback("connect-computer");
    }
    return () => { if (receiveCommand === callback) receiveCommand = undefined; };
  },
};

contextBridge.exposeInMainWorld("agentStudioPersonal", api);
