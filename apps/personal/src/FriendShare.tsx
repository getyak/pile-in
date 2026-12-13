import { Avatar, syncedAgentPortrait } from "./ContactAvatar";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowUpRight, Bot, Check, Copy, Download, LockKeyhole, MessageCircle, ShieldCheck, UserPlus } from "lucide-react";
import "./friend-share.css";
import { defaultFriendsOrigin, friendShareUrl, officialFriendsWebOrigin, webToDesktopFriendShareUrl, type FriendShareTarget } from "./friend-share-links";

const macReleases = "https://github.com/getyak/pile-in/releases";

export function ShareField({ label, value, testId, onCopied, copyOnClick = false }: {
  label: string; value: string; testId: string; onCopied: (message: string) => void; copyOnClick?: boolean;
}) {
  useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [copiedValue, setCopiedValue] = useState<string>();
  const copied = copiedValue === value;
  const copy = (event: MouseEvent<HTMLButtonElement | HTMLInputElement>) => {
    const button = event.currentTarget;
    const confirm = () => {
      setCopiedValue(value);
      onCopied(t("social.share.copied"));
      if (document.activeElement === input.current) button.focus();
    };
    setCopiedValue(undefined);
    input.current?.focus();
    input.current?.select();
    try {
      if (document.execCommand("copy")) { confirm(); return; }
    } catch { /* Some browsers require the Clipboard API. */ }
    if (navigator.clipboard) void navigator.clipboard.writeText(value).then(confirm, () => onCopied(t("social.share.copiedManual")));
    else onCopied(t("social.share.copiedManual"));
  };
  return <div className="friends-field"><label htmlFor={testId}>{label}</label><div className="friends-row">
    <input ref={input} id={testId} readOnly value={value} data-testid={testId} onFocus={event => event.currentTarget.select()}
      className={copyOnClick ? "friends-copy-value" : undefined} onClick={copyOnClick ? copy : undefined} />
    <button type="button" className="friends-button" onClick={copy} aria-label={t("social.share.copyOf", { label })} data-testid={`${testId}-copy`}>
      {copied ? <Check size={15} className="friends-copy-check" aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{t(copied ? "social.share.copied" : "social.share.copy")}
    </button>
  </div></div>;
}

export function SharedAgentIdentity({ name, owner, portrait, children }: { name: string; owner?: string; portrait?: ReactNode; children?: ReactNode }) {
  useI18n();
  return <div className="friends-agent-identity" data-testid="friends-agent-identity">
    {portrait ?? <Avatar contact={syncedAgentPortrait(name)} size="large" />}
    <div className="friends-agent-identity-copy">
      <strong>{name}</strong>
      {owner && <small>{t("social.share.sharedBy", { owner })}</small>}
      <div className="friends-share-facts">
        <span><MessageCircle size={13} aria-hidden="true" />{t("social.share.textChat")}</span>
        <span><LockKeyhole size={13} aria-hidden="true" />{t("social.share.authorizedFriends")}</span>
      </div>
      {children}
    </div>
  </div>;
}

export function FriendShareEntry({ target, inviter, macDownloadUrl, onContinue, profile }: {
  target: FriendShareTarget; inviter?: string; macDownloadUrl?: string; onContinue: () => void; profile?: ReactNode;
}) {
  useI18n();
  const [notice, setNotice] = useState("");
  const mac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  const agent = target.kind === "agent";
  const continueWeb = <button type="button" className={`friends-button${mac ? "" : " primary"}`} data-testid="friends-share-continue" onClick={onContinue}>{t("social.entry.continueWeb")}</button>;
  return <section className={`friends-card friends-share-entry${profile ? " friends-share-profile" : ""}`} data-testid="friends-share-entry">
    {profile ?? <header className="friends-share-hero">
      <span className="friends-share-mark" aria-hidden="true">{agent ? <Bot size={30} strokeWidth={1.6} /> : <UserPlus size={27} strokeWidth={1.6} />}</span>
      <div>
        <h2>{agent ? t("social.entry.openAgent") : inviter ? t("social.entry.invitedBy", { inviter }) : t("social.entry.openInvite")}</h2>
        {agent && <p><ShieldCheck size={15} aria-hidden="true" />{t("social.entry.authorizedAccount")}</p>}
      </div>
    </header>}
    <div className="friends-actions">
      {mac && <a className="friends-button primary" data-testid="friends-share-desktop" href={webToDesktopFriendShareUrl(location.origin, target)}><ArrowUpRight size={16} />{t("social.entry.openApp")}</a>}
      {continueWeb}
      <a className="friends-button" href={macDownloadUrl || macReleases} target="_blank" rel="noopener noreferrer" data-testid="friends-share-download"><Download size={16} />{t("social.entry.downloadMac")}</a>
    </div>
    <small>{macDownloadUrl
      ? t(mac ? "social.entry.afterInstall" : "social.entry.copyLink")
      : location.origin === defaultFriendsOrigin || location.origin === officialFriendsWebOrigin
        ? t("social.entry.appleSilicon")
        : t("social.entry.selfHosted")}</small>
    <ShareField label={t("social.entry.shareLink")} value={friendShareUrl(location.origin, target)} testId="friends-share-url" onCopied={setNotice} />
    <span className="friends-copy-notice" role="status">{notice}</span>
  </section>;
}
