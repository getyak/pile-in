import { ChevronRight } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import { readContactLink } from "./friend-share-links";
import "./contact-identity.css";

// The original text remains the copy/reply payload. No lookup runs on receipt.
export function contactLinkMessage(text: string, origin?: string) {
  if (!text.includes("/friends#contact=")) return;
  const href = text.trimEnd().split(/\s+/).at(-1);
  const code = href && origin && readContactLink(href, origin);
  if (!code || !href) return;
  const label = t("matrixagentcard.heading.contactCard");
  return {
    prefix: text.slice(0, text.lastIndexOf(href)).trimEnd(),
    card: <a className="contact-link" href={href} target="_blank" rel="noreferrer noopener"
      data-testid="friend-contact-link" title={href}>
      <Avatar contact={friendPersonPortrait(code, label)} size="small" />
      <span className="contact-link-label"><strong>{label}</strong><small dir="ltr">{code}</small></span>
      <ChevronRight size={16} aria-hidden="true" />
    </a>,
  };
}
