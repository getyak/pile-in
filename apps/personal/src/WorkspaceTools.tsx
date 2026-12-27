import { noticeText } from "./workspace-feedback";
import { useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowRight, FlaskConical, MessageCircle, RotateCcw, Settings2, Sparkles, UserRound } from "lucide-react";
import { api, key } from "./api";
import { desktopBridge } from "./native";
import { Avatar } from "./ContactAvatar";
import { agentDirectoryGroup, compareDirectoryContacts, contactDisplayName } from "./contact-directory.mjs";
import type { FriendsState } from "./Friends";
import { getProfileAccountStatus } from "./profile-home";
import type { Bootstrap, Contact } from "./types";

type WelcomeDestination = "workspace" | "chat" | "agents" | "connect" | "local" | "account";

export function WorkspaceWelcome({ data, contacts, friends, friendsOffline, onContinue, onStartContact }: {
  data: Bootstrap; contacts: Contact[]; friends?: FriendsState; friendsOffline?: boolean;
  onContinue: (next: WelcomeDestination) => Promise<void>; onStartContact: (contact: Contact) => Promise<void>;
}) {
  useI18n();
  const [name, setName] = useState(data.workspace?.displayName === "你" ? "" : data.workspace?.displayName || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const quickContacts = contacts.filter(contact => contact.kind === "agent" && agentDirectoryGroup(contact) === "ready").sort(compareDirectoryContacts).slice(0, 3);
  const pending = useRef<{ name: string; clientId: string } | null>(null);
  const accountStatus = getProfileAccountStatus(friends, friendsOffline);
  const complete = async (next: WelcomeDestination, contact?: Contact) => {
    if (busy) return;
    setBusy(true); setError("");
    const displayName = name.trim() || "你";
    if (pending.current?.name !== displayName) pending.current = { name: displayName, clientId: key() };
    try { await api("/workspace/onboarding", { action: "complete", ...pending.current }); if (contact) await onStartContact(contact); else await onContinue(next); }
    catch (e) { setError(noticeText(e, t("workdirs.onboarding.saveFailed"))); }
    finally { setBusy(false); }
  };
  return <section className="workspace-welcome" data-testid="workspace-welcome">
    <div className="workspace-mark" aria-hidden="true"><MessageCircle size={32} strokeWidth={1.5} /></div>
    <span className="im-welcome-brand">Pile In</span>
    <h2>{t("workdirs.welcome.heading")}</h2>
    <p>{t("workdirs.welcome.lead")}</p>
    <form onSubmit={event => { event.preventDefault(); void complete("workspace"); }}>
      <label htmlFor="workspace-owner-name">{t("workdirs.owner.nameLabel")}<input id="workspace-owner-name" data-testid="workspace-owner-name" value={name} maxLength={80} placeholder={t("workdirs.owner.namePlaceholder")} autoComplete="nickname" onChange={event => setName(event.target.value)} disabled={busy} /></label>
      <section className="workspace-welcome-account" data-testid="workspace-welcome-account" data-status={accountStatus} aria-label={t("profile.home.accountTitle")}>
        <strong><UserRound size={16} />{t("profile.home.accountTitle")}</strong>
        {accountStatus === "signed-in" ? <p>{t("workdirs.welcome.signedIn", { name: friends?.profile?.name ?? "" })}</p>
          : accountStatus === "loading" ? <p role="status">{t("workdirs.welcome.checkingSession")}</p>
          : accountStatus === "offline" ? <p>{t("workdirs.welcome.friendsOffline")}</p>
          : accountStatus === "login-unavailable" ? <p>{t("workdirs.welcome.codeUnavailable")}</p>
          : accountStatus === "signed-out" || accountStatus === "expired" ? <>
            <p>{t("workdirs.welcome.signInHint")}</p>
            <button type="button" className="im-text-button" data-testid="workspace-welcome-sign-in" disabled={busy} onClick={() => void complete("account")}>
              {accountStatus === "expired" ? t("profile.home.signInAgain") : t("profile.home.signIn")}<ArrowRight size={16} />
            </button></>
          : <p>{t("workdirs.welcome.localFirst")}</p>}
      </section>
      <button type="button" className="im-primary" data-testid="workspace-welcome-local" disabled={busy} onClick={() => void complete("local")}>{t("workdirs.welcome.pickLocal")}<ArrowRight size={17} /></button>
      <button type="submit" className="im-text-button" data-testid="im-welcome-start" disabled={busy}>{busy ? t("mcp.saving") : <>{t("workdirs.welcome.enterWorkspace")}<ArrowRight size={17} /></>}</button>
    </form>
    <div className="workspace-welcome-options">
      <button type="button" disabled={busy} data-testid="workspace-welcome-agents" onClick={() => void complete("agents")}><Sparkles size={17} />{t("workdirs.welcome.suggestRoles")}</button>
      <button type="button" disabled={busy} data-testid="workspace-welcome-connect" onClick={() => void complete("connect")}><Settings2 size={17} />{t("workdirs.welcome.connectFirst")}</button>
    </div>
    {quickContacts.length > 0 && <div className="workspace-quick"><span>{t("workdirs.welcome.quickPartners")}</span><div>{quickContacts.map(contact => <button type="button" disabled={busy} key={contact.id} data-testid={`im-quick-${contact.id}`} onClick={() => void complete("chat", contact)}><Avatar contact={contact} size="small" />{contactDisplayName(contact)}</button>)}</div></div>}
    <small>{t("workdirs.welcome.storageNote")}</small>
    {error && <p className="im-error" role="alert">{error}</p>}
  </section>;
}

export function WorkspaceTools({ onRefresh, onWelcome }: { onRefresh: () => Promise<void>; onWelcome?: () => void }) {
  useI18n();
  const desktop = desktopBridge();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const perform = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(noticeText(e, t("workdirs.tools.actionFailed"))); }
    finally { setBusy(false); }
  };
  return <div className="workspace-tools" data-testid="workspace-tools">
    <h3><RotateCcw size={18} />{t("workdirs.tools.reopenGuide")}</h3>
    <p>{t("workdirs.tools.reopenGuideHint")}</p>
    <button type="button" className="secondary-button" data-testid="workspace-reopen-welcome" disabled={busy} onClick={() => void perform(async () => { await api("/workspace/onboarding", { action: "restart", clientId: key() }); await onRefresh(); onWelcome?.(); })}>{t("workdirs.tools.reopenGuide")}</button>
    <hr />
    <h3><FlaskConical size={18} />{desktop?.testMode ? t("workdirs.tools.testModeActive") : t("workdirs.tools.testMode")}</h3>
    <p>{t("workdirs.tools.testModeHint")}</p>
    <p>{t("workdirs.tools.testModeResetHint")}</p>
    {desktop?.testWorkspace ? <div className="workspace-tool-actions">
      {desktop.testMode ? <>
        <button type="button" className="primary-button" data-testid="workspace-reset-test" disabled={busy} onClick={() => void perform(() => desktop.testWorkspace!("reset"))}>{t("workdirs.tools.resetTest")}</button>
        <button type="button" className="secondary-button" data-testid="workspace-leave-test" disabled={busy} onClick={() => void perform(() => desktop.testWorkspace!("leave"))}>{t("workdirs.tools.leaveTest")}</button>
      </> : <button type="button" className="primary-button" data-testid="workspace-enter-test" disabled={busy} onClick={() => void perform(() => desktop.testWorkspace!("enter"))}>{t("workdirs.tools.enterTest")}</button>}
    </div> : <p className="integration-note">{t("workdirs.tools.testModeUnavailable")}</p>}
    {busy && <p role="status">{t("workdirs.tools.busy")}</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
  </div>;
}
