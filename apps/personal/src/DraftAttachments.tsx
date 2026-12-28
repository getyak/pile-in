import { readChatMedia } from "./ChatAttachmentContent";
import { MessageMedia } from "./MessageMedia";
import { FileText, Film, Mic, X } from "lucide-react";
import { useI18n } from "./use-i18n";
import type { Attachment } from "./types";

export function DraftAttachments({ attachments, onPreview, onRemove, disabled }: { disabled?: boolean; attachments: Attachment[]; onPreview: (attachment: Attachment) => void; onRemove: (index: number) => void }) {
  const { t } = useI18n();
  return <div className="im-draft-files" data-testid="im-draft-files">{attachments.map((attachment, index) => {
    const bytes = typeof attachment.size === "number" ? attachment.size : new TextEncoder().encode(attachment.text).length;
    const size = bytes < 1024 ? bytes + " B" : bytes < 1048576 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1048576).toFixed(1) + " MB";
    const Icon = attachment.media?.kind === "audio" ? Mic : attachment.media?.mime.startsWith("video/") ? Film : FileText;
    return <div className="im-draft-file" key={attachment.media?.id ?? index} data-testid="im-draft-file">
      <button type="button" className="im-draft-open" data-testid={`im-draft-preview-${index}`} aria-label={t("chatmedia.media.ariaPreview", { n: index + 1, name: attachment.name })} title={attachment.name} onClick={() => onPreview(attachment)}>
        {attachment.media?.kind === "image" ? <MessageMedia compact key={attachment.media.id}
          file={{ name: attachment.name, bytes, mime: attachment.media.mime }} load={signal => readChatMedia(attachment.media!, signal)} />
          : <Icon size={16} aria-hidden="true" />}
        <span><strong>{attachment.name}</strong><small>{size}</small></span></button>
      <button type="button" className="im-icon" disabled={disabled} data-testid={`im-draft-remove-${index}`} aria-label={t("chatmedia.media.ariaRemove", { n: index + 1, name: attachment.name })} title={t("chatmedia.media.ariaRemove", { n: index + 1, name: attachment.name })} onClick={() => onRemove(index)}><X size={14} /></button>
    </div>;
  })}</div>;
}
