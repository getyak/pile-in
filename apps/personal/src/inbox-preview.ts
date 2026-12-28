import { readContactLink } from "./friend-share-links";
import { t } from "@agentstudio/i18n";

export type InboxPreview = { kind: "text" | "image" | "file"; text: string; mine: boolean; name?: string; at?: number };

// The account log omits attachment metadata. A committed outgoing message
// with no text has an attachment, even when this device cannot open it.
export function ownedPreview(preview?: InboxPreview | null): InboxPreview | null | undefined {
  return preview?.mine && preview.kind === "text" && preview.text === "" ? { ...preview, kind: "file" } : preview;
}

export function previewLabel(preview?: InboxPreview | null, contactOrigin?: string) {
  if (!preview) return "";
  const body = preview.kind === "image" ? (preview.text ? t("webworkspace.preview.imageWithText", { text: preview.text }) : t("webworkspace.preview.image"))
    : preview.kind === "file" ? t("webworkspace.preview.attachment") :
      contactOrigin && preview.text.includes("/friends#contact=") && readContactLink(preview.text, contactOrigin)
        ? t("matrixagentcard.heading.contactCard") : preview.text;
  if (!body.trim()) return "";
  const author = preview.mine ? t("timeline.sender.you") : preview.name;
  return author ? `${author}${t("creation.owner.messageSeparator")}${body}` : body;
}
