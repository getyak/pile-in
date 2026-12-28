import { Paperclip } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { api, RequestError } from "./api";
import { attachmentData } from "./ChatAttachmentContent";
import { ComposerImagePicker } from "./ChatComposer";
import { matrixMediaLimit } from "./matrix-contract";
import type { AccountAttachmentScope, Attachment } from "./types";
import { useI18n } from "./use-i18n";

const remoteTextFileLimit = 8 * 1024;
const remoteTextMessageLimit = 16 * 1024;
const remoteTextPayloadLimit = 24 * 1024;

export type ChatFileOptions = { mediaEnabled: boolean; remoteProjectMaterials: boolean; accountAttachment?: AccountAttachmentScope };

export function ChatFilePickers({ options, project, disabled, onFiles }: {
  options: ChatFileOptions; project?: boolean; disabled: boolean; onFiles(files: File[]): void;
}) {
  useI18n();
  const { mediaEnabled, remoteProjectMaterials } = options;
  const label = project ? t("messenger.composer.attachProject") : mediaEnabled ? t("composer.files") : t("messenger.composer.attachText");
  return <>
    {mediaEnabled && <ComposerImagePicker testId="im-attach-image" disabled={disabled} onFiles={onFiles} />}
    <label className={`im-icon im-file-button${project ? " im-project-attach" : ""}`}
      title={project && !mediaEnabled ? t("messenger.composer.attachProjectText") : label}>
      <Paperclip size={18} aria-hidden="true" />{project && <span>{label}</span>}
      <input type="file" multiple disabled={disabled} aria-label={label} data-testid="im-attach"
        accept={mediaEnabled || remoteProjectMaterials ? undefined : ".txt,.md,.markdown,.csv,.json,.log,.yaml,.yml,.js,.ts,.tsx,.jsx,.py,.html,.css,.xml"}
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) onFiles(files);
        }} />
    </label>
  </>;
}

// The whole selection is atomic. If validation or persistence fails, release
// only the new uploads. A later edit to the original draft stays untouched.
export async function prepareChatFiles(id: string, selectedFiles: File[], existing: Attachment[],
  { mediaEnabled, remoteProjectMaterials, accountAttachment }: ChatFileOptions, commit: (added: Attachment[]) => void) {
  const added: Attachment[] = [];
  const uploads: string[] = [];
  try {
    if (existing.length + selectedFiles.length > 5) throw new Error(t("messenger.attachment.limit.count"));
    const textFile = /\.(txt|md|markdown|csv|json|log|ya?ml|js|ts|tsx|jsx|py|html|css|xml)$/i;
    if (selectedFiles.some(file => file.size > matrixMediaLimit)) {
      throw new Error(mediaEnabled ? t("messenger.attachment.limit.size") : remoteProjectMaterials ? t("messenger.attachment.textLimit.size") : t("messenger.attachment.textLimit.pick"));
    }
    if (!mediaEnabled && !remoteProjectMaterials && selectedFiles.some(file => file.size > 500000 || !textFile.test(file.name))) {
      throw new Error(t("messenger.attachment.textLimit.pick"));
    }
    const textFileLimit = remoteProjectMaterials ? remoteTextFileLimit : 500000;
    for (const file of selectedFiles) {
      const textCandidate = textFile.test(file.name) || (remoteProjectMaterials && (!mediaEnabled || file.type.startsWith("text/")));
      if (remoteProjectMaterials && !mediaEnabled && file.size > textFileLimit) throw new Error(t("messenger.attachment.textLimit.size"));
      if (textCandidate && file.size <= textFileLimit) {
        const strictText = mediaEnabled || remoteProjectMaterials;
        const text = strictText
          ? await file.arrayBuffer().then(bytes => new TextDecoder("utf-8", { fatal: true }).decode(bytes)).catch(() => "")
          : await file.text();
        if ((text.trim() && !text.includes("\0")) || !strictText) {
          added.push({ name: file.name, text, size: file.size });
          continue;
        }
        if (!mediaEnabled) throw new Error(t("messenger.attachment.textLimit.empty"));
      }
      const uploadId = crypto.randomUUID();
      const path = `/threads/${id}/attachments`;
      const request = { uploadId, name: file.name, mime: file.type, data: await attachmentData(file), ...(accountAttachment && { accountAttachment }) };
      uploads.push(`${path}/${uploadId}`);
      const attachment = await api<Attachment>(path, request).catch(error => {
        if (error instanceof RequestError && error.status < 500 && error.status !== 408) throw error;
        return api<Attachment>(path, request);
      });
      added.push(attachment);
    }
    const attachments = [...existing, ...added];
    const total = (binary: boolean) => attachments.filter(item => Boolean(item.media) === binary)
      .reduce((bytes, item) => bytes + (item.size ?? new TextEncoder().encode(item.text).length), 0);
    if (remoteProjectMaterials) {
      const sources = attachments.filter(item => !item.media).map(({ name, text }) => ({ name: name.trim(), text }));
      const encoder = new TextEncoder();
      const sizes = sources.map(({ text }) => encoder.encode(text).length);
      if (sizes.some(size => size > remoteTextFileLimit)) throw new Error(t("messenger.attachment.textLimit.size"));
      if (sizes.reduce((sum, size) => sum + size, 0) > remoteTextMessageLimit) throw new Error(t("messenger.attachment.textLimit.messageTotal"));
      if (encoder.encode(JSON.stringify(sources)).length > remoteTextPayloadLimit) throw new Error(t("messenger.attachment.textLimit.converted"));
    } else if (total(false) > 1000000) throw new Error(t("messenger.attachment.textLimit.total"));
    if (total(true) > matrixMediaLimit) throw new Error(t("messenger.attachment.binaryLimit.total"));
    commit(added);
  } catch (error) {
    await Promise.allSettled(uploads.map(path => api(path, undefined, "DELETE")));
    throw error;
  }
}
