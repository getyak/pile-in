import { t } from "@agentstudio/i18n";

export type InboxPreview = { kind: "text" | "image" | "file"; text: string; mine: boolean; name?: string; at?: number };

export function previewLabel(preview?: InboxPreview | null) {
  if (!preview) return "";
  const body = preview.kind === "image" ? (preview.text ? t("webworkspace.preview.imageWithText", { text: preview.text }) : t("webworkspace.preview.image"))
    : preview.kind === "file" ? t("webworkspace.preview.attachment") : preview.text;
  if (!body.trim()) return "";
  const author = preview.mine ? t("timeline.sender.you") : preview.name;
  return author ? `${author}${t("creation.owner.messageSeparator")}${body}` : body;
}
