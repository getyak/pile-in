import { t } from '@agentstudio/i18n';
import { useI18n } from './use-i18n';

export type GroupInviteFriend = { id: string; name: string; account: string } & (
  | { kind: "friend" }
  | { kind: "matrix"; roomId: string }
);

export function groupInvitationUrl(value: string, roomId?: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.search &&
        /^\/g\/pr_[A-Za-z0-9_-]+$/.test(url.pathname) && /^#[A-Za-z0-9_-]{43}$/.test(url.hash) &&
        (!roomId || url.pathname === `/g/${roomId}`)) return url;
  } catch { /* Ordinary chat text is not an invitation. */ }
}

export function GroupInvitationMessage({ text, ownMessage = false }: { text: string; ownMessage?: boolean }) {
  useI18n();
  const newline = text.lastIndexOf("\n");
  const link = text.slice(newline + 1);
  const url = groupInvitationUrl(link);
  // The sender's workspace redacts its own invitation token from the Friends readback. The body is
  // written in the sender's language, so the redacted link is what identifies an invitation.
  if (ownMessage && link.endsWith("#[REDACTED]") &&
      groupInvitationUrl(link.replace("[REDACTED]", "x".repeat(43)))) {
    return <>{text.slice(0, newline + 1)}<span>{t('groupchat.invitation.sentBadge')}</span></>;
  }
  if (!url) return text;
  return <>{text.slice(0, newline + 1)}<a href={url.href} target="_blank" rel="noreferrer noopener"
    data-testid="group-invitation-link">{t('groupchat.invitation.openLink', { host: url.hostname })}</a></>;
}
