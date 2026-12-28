import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowLeft, Eye, Link2, Pencil, Settings2, UserPlus } from "lucide-react";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import type { FriendsState } from "./Friends";
import { ShareField } from "./FriendShare";
import { getProfileAccountStatus, previewSocialProfile } from "./profile-home";
import { SocialProfileCard, SocialProfileEditor, type SocialProfileInput } from "./SocialProfile";
import type { Contact } from "./types";

type Section = "home" | "login" | "share" | "preview" | "edit" | "account";
type Selection = { section: Section; profileCode?: string; focus?: Section };
type Props = {
  owner: Contact;
  state: FriendsState | null;
  offline: boolean;
  startSignIn?: boolean;
  hasMatrix?: boolean;
  origin: string;
  busy: boolean;
  signIn: ReactNode;
  inviteControls: ReactNode;
  accountPrivacy?: ReactNode;
  diagnostic?: ReactNode;
  onRetry: () => void;
  onAddFriend: () => void;
  onSave: (input: SocialProfileInput) => Promise<boolean>;
  onSignOut: () => Promise<boolean>;
  onNotice: (message: string) => void;
};

/** The label and the description of an account status in the active language. */
const accountCopy = (status: ReturnType<typeof getProfileAccountStatus>) => ({
  label: t(`profile.status.${status}.label`),
  // A signed-in account shows no description, and an empty catalog value would fall back to another language.
  description: status === "signed-in" ? "" : t(`profile.status.${status}.description`),
});

export function ProfileHomeAccount({ owner, state, offline, startSignIn, hasMatrix, origin, busy, signIn, inviteControls, accountPrivacy, diagnostic, onRetry, onAddFriend, onSave, onSignOut, onNotice }: Props) {
  useI18n();
  const [selection, setSelection] = useState<Selection>({ section: startSignIn ? "login" : "home" });
  const [audience, setAudience] = useState<"visitor" | "friend">("visitor");
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const status = getProfileAccountStatus(state, offline);
  const { label, description } = accountCopy(status);
  const person = state?.profile;
  const profile = state?.socialProfile;
  const signedIn = status === "signed-in" && !!person;
  const canSignIn = status === "signed-out" || status === "expired";
  const navigation = useRef<Partial<Record<Section, HTMLButtonElement | null>>>({});
  const handledNavigation = useRef<Selection | null>(null);
  const link = (section: Section) => (button: HTMLButtonElement | null) => { navigation.current[section] = button; };
  useLayoutEffect(() => {
    if (!selection.focus || handledNavigation.current === selection) return;
    // Native sign-out can briefly clear the snapshot before Sign In is mounted.
    if (selection.focus === "login" && status === "loading") return;
    handledNavigation.current = selection;
    if (selection.focus === "login" && document.activeElement !== document.body) return;
    navigation.current[selection.focus]?.focus();
  }, [selection, status]);
  const setSection = (section: Section) => {
    setSelection({ section, profileCode: signedIn ? person?.code : undefined, focus: "home" });
    setConfirmSignOut(false);
  };
  const returnToCard = (focus: Section) => {
    // A save can finish after the user has left and reopened the same section.
    setSelection(active => active === selection ? { section: "home", focus } : active);
  };
  const goHome = () => returnToCard(selection.section);
  const section = selection.profileCode && selection.profileCode !== person?.code ? "home" : selection.section;
  const waiting = (section === "login" || section === "share") && canSignIn;
  const current = section === "login" && !waiting ? "home" : section;
  const published = profile?.options ?? state?.profileAgents ?? [...(state?.localProfileAgents || []), ...(state?.otherProfileAgents || [])];
  const preview = current === "preview" && signedIn && profile && previewSocialProfile(profile, published, audience);
  // "你" is the stored name of the local owner, so the comparison stays on the raw value.
  const displayName = signedIn ? person.name : owner.name === "你" ? t("profile.home.workspaceName") : owner.name;

  return <div className="im-my-account" data-testid="im-me-account" data-status={status}>
    {current !== "home" && <button type="button" className="im-text-button" ref={link("home")} data-testid="im-me-home" onClick={goHome}><ArrowLeft size={16} />{t("profile.back")}</button>}
    {waiting ? signIn : current === "share" && signedIn ? <section className="friends-card">
      <h3>{t("profile.share.title")}</h3>
      <p className="im-my-description">{t("profile.share.hint")}</p>
      <ShareField label={t("profile.share.myCode")} value={person.code} testId="friends-my-code" onCopied={onNotice} copyOnClick />
      {inviteControls}
    </section> : current === "preview" && preview ? <section className="friends-card" data-testid="im-me-preview">
      <div className="friends-actions" aria-label={t("profile.preview.perspective")}>
        <button type="button" className="friends-button" aria-pressed={audience === "visitor"} data-testid="im-me-preview-visitor" onClick={() => setAudience("visitor")}>{t("profile.preview.visitor")}</button>
        <button type="button" className="friends-button" aria-pressed={audience === "friend"} data-testid="im-me-preview-friend" onClick={() => setAudience("friend")}>{t("contacts.group.pileInFriend")}</button>
      </div>
      <SocialProfileCard profile={preview} origin={origin} preview actions={<button type="button" className="friends-button primary" disabled>
        {t(audience === "visitor" ? "profile.preview.sendRequest" : "profile.preview.message")}</button>} />
      {!!preview.friendAgents?.length && <div><h3>{t("profile.preview.friendAgents")}</h3><ul className="friends-profile-agents">
        {preview.friendAgents.map((name, index) => <li key={index}>{name}</li>)}</ul></div>}
    </section> : current === "edit" && signedIn && profile ? <SocialProfileEditor key={person.code} profile={profile} origin={origin} busy={busy} allowNameEdit={state?.profileNameEditing}
      onSave={async input => { if (await onSave(input)) goHome(); }} onCancel={goHome} /> :
    current === "account" && signedIn ? <section className="friends-card">
      <h3>{t("profile.account.title")}</h3><p>{person.name}</p>
      <ShareField label={t("profile.account.code")} value={person.code} testId="friends-my-code" onCopied={onNotice} copyOnClick />
      {accountPrivacy}
      {confirmSignOut ? <><p className="im-my-description">{t("profile.account.signOutHint")}</p>
        <div className="friends-actions">
          <button type="button" className="friends-button primary" disabled={busy} data-testid="im-me-confirm-sign-out" onClick={() => void onSignOut().then(ok => { if (ok) returnToCard("login"); })}>{t("profile.account.confirmSignOut")}</button>
          <button type="button" className="friends-button" disabled={busy} onClick={() => setConfirmSignOut(false)}>{t("common.cancel")}</button>
        </div></> : <button type="button" className="friends-button" disabled={busy} data-testid="friends-account-logout" onClick={() => setConfirmSignOut(true)}>{t("profile.account.signOut")}</button>}
    </section> : <>
      <section className="im-my-owner" aria-label={t("profile.home.identity")} data-testid="im-me-identity">
        <Avatar contact={signedIn ? friendPersonPortrait(person.code, displayName) : { ...owner, name: displayName }} size="large" />
        <div><h3>{displayName}</h3><small>{signedIn ? profile?.bio || t("profile.home.myCard") : t("profile.home.localWorkspace")}</small></div>
      </section>
      <section className="friends-card im-my-account-status" data-testid={signedIn ? "friends-account-signed-in" : undefined}>
        <div className="im-my-account-heading">
          <div><h3>{t("profile.home.accountTitle")}</h3><span className="im-my-account-state" role="status">{label}</span></div>
          {signedIn && <button type="button" className="im-text-button" ref={link("account")} data-testid="im-me-account-settings" onClick={() => setSection("account")}><Settings2 size={15} />{t("profile.home.manage")}</button>}
          {canSignIn && <button type="button" className="friends-button primary" ref={link("login")} data-testid="im-me-sign-in" onClick={() => setSection("login")}>{t(status === "expired" ? "profile.home.signInAgain" : "profile.home.signIn")}</button>}
          {status === "offline" && <button type="button" className="friends-button" data-testid="im-me-account-retry" onClick={onRetry}>{t("common.retry")}</button>}
        </div>
        {description && <p className="im-my-description">{description}</p>}
        {status === "offline" && diagnostic}
        {signedIn && <ShareField label={t("profile.share.myCode")} value={person.code} testId="friends-my-code" onCopied={onNotice} copyOnClick />}
      </section>
      {(signedIn || canSignIn || hasMatrix || status === "legacy" && state?.profile) && <div className="friends-actions im-my-account-actions">
        {(signedIn || canSignIn) && <button type="button" className="friends-button primary" ref={link("share")} data-testid="im-me-share" onClick={() => setSection("share")}><Link2 size={16} />{t("profile.share.title")}</button>}
        <button type="button" className="friends-button" data-testid="im-me-add-friend" onClick={onAddFriend}><UserPlus size={16} />{t("profile.home.addFriend")}</button>
        {signedIn && profile && <>
          <button type="button" className="friends-button" ref={link("preview")} data-testid="im-me-preview-open" onClick={() => { setAudience("visitor"); setSection("preview"); }}><Eye size={16} />{t("profile.home.preview")}</button>
          <button type="button" className="im-text-button" ref={link("edit")} data-testid="friends-profile-edit" onClick={() => setSection("edit")}><Pencil size={15} />{t("profile.home.edit")}</button>
        </>}
      </div>}
    </>}
  </div>;
}
