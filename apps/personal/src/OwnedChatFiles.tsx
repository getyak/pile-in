import { useState, useSyncExternalStore, type RefObject } from "react";
import { t } from "@agentstudio/i18n";
import { api, RequestError } from "./api";
import { attachmentPath, readChatMedia } from "./ChatAttachmentContent";
import { ChatFilePickers, prepareChatFiles } from "./ChatFiles";
import { createDraftStore, emptyDraft, type ConversationDraft } from "./conversation-state";
import { DraftAttachments } from "./DraftAttachments";
import { groupMediaCards, MessageMedia } from "./MessageMedia";
import { VoiceRecording } from "./VoiceRecording";
import type { useAccountConversationDraft } from "./account-conversation-draft";
import type { Attachment, Thread } from "./types";
import type { OwnedWorkspaceThread } from "./web-agent-api";

export type LocalChatFiles = {
  id: string; sourceId: string; thread?: Thread; preview(attachment: Attachment): void;
  mediaEnabled: boolean; remoteProjectMaterials: boolean;
};

// Changing rooms while a file is being read must neither retarget the upload
// nor lose it when the original room is opened again.
const drafts = createDraftStore(() => localStorage);
const busy = new Map<string, "upload" | "send">();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const notify = () => listeners.forEach(listener => listener());
export const hasOwnedFileWork = () => busy.size > 0;
type Row = OwnedWorkspaceThread["messages"][number];

export function useOwnedChatFiles(local: LocalChatFiles | undefined, actorCode: string, origin: string | undefined,
  agentId: string, sourceId: string, threadId: string | undefined, input: RefObject<HTMLTextAreaElement | null>,
  draftSync: ReturnType<typeof useAccountConversationDraft>, blocked: boolean) {
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [accepted, setAccepted] = useState<Thread & { accountAttachmentMessageId?: string }>();
  const scope = local?.thread?.accountAttachment;
  const scout = sourceId === "pile-in-account" && agentId === "pile-in-scout" && threadId === "scout";
  const linked = local && scope && scope.actorCode === actorCode && scope.sourceId === local.sourceId &&
    scope.threadId === local.id && scope.agentId === agentId && (scout || (sourceId === local.sourceId && threadId === local.id));
  const key = local && origin && JSON.stringify(["owned-files", origin, actorCode, local.sourceId, local.id, agentId]);
  const draft = useSyncExternalStore(subscribe, () => key ? drafts.read(key) : undefined);
  const activity = useSyncExternalStore(subscribe, () => key ? busy.get(key) : undefined);
  const hasFiles = Boolean(draft?.attachments.length);
  const changed = hasFiles && (!linked || draft?.audience !== scope.audience);
  // A pending command is immutable. Replay it even after an audience change:
  // the server returns its original receipt or rejects an uncommitted send.
  const disabled = Boolean(activity || recording || (hasFiles && (blocked || !linked || (changed && !draft?.pending))));
  const canAdd = key && linked && !blocked && !activity && !changed && !draft?.pending;
  const save = (value: ConversationDraft) => {
    if (!key || !drafts.save(key, value, true)) throw new Error(t("friends.group.draftSaveFailed"));
    notify();
  };
  function failure(reason: unknown) {
    setError(reason instanceof Error ? reason.message : t("chatmedia.media.error.read"));
  }
  async function add(files: File[]) {
    if (!key || !local || !draft || !canAdd || !scope || busy.has(key) || drafts.read(key) !== draft) return;
    busy.set(key, "upload");
    notify();
    setError("");
    try {
      await prepareChatFiles(local.id, files, draft.attachments, { ...local, accountAttachment: scope }, added =>
        save({ ...draft, audience: scope.audience, attachments: [...draft.attachments, ...added] }));
    } catch (reason) { failure(reason); }
    finally { busy.delete(key); notify(); }
  }
  function remove(index: number) {
    if (!key || !draft || busy.has(key) || draft.pending) return;
    const media = draft.attachments[index]?.media;
    try {
      save({ ...draft, attachments: draft.attachments.filter((_, i) => i !== index) });
      if (media && media.threadId === local?.id) void api(attachmentPath(media), undefined, "DELETE").catch(() => {});
      setError("");
      input.current?.focus();
    } catch (reason) { failure(reason); }
  }
  async function send(text: string, replyTo?: string) {
    if (!key || !local || !draft || !hasFiles || disabled || !linked || busy.has(key) || drafts.read(key) !== draft) return false;
    const delivery = draftSync.captureDelivery();
    const pending = draft.pending ?? { body: { text, clientId: crypto.randomUUID(), accountAttachment: scope, ...(replyTo && { replyTo }),
      attachments: draft.attachments.map(file => file.media ? { mediaId: file.media.id } : { name: file.name, text: file.text }) },
      revision: draft.revision, accountDraft: delivery.receipt };
    busy.set(key, "send");
    notify();
    setError("");
    try {
      save({ ...draft, pending });
      const result = await api<Thread & { accountAttachmentMessageId?: string }>(`/threads/${local.id}/messages`, pending.body);
      setAccepted(result);
      save(emptyDraft());
      draftSync.clearSent(draft.pending ? { receipt: pending.accountDraft } : delivery);
      return true;
    } catch (reason) {
      // Unknown outcome: retry only the exact request, including the same upload IDs.
      if (reason instanceof RequestError && reason.status < 500 && reason.status !== 408) {
        drafts.save(key, { ...draft, pending: undefined });
      }
      failure(reason);
      return false;
    } finally { busy.delete(key); notify(); }
  }

  // Join against the local account projection by stable ID. Scout IDs are
  // namespaced by the publishing Mac. Never match identical captions.
  const messages = new Map<string, Thread["messages"][number]>();
  if (linked) for (const detail of [accepted, local.thread]) {
    if (!detail || detail.id !== local.id || detail.accountAttachment?.sourceId !== local.sourceId ||
        detail.accountAttachment.actorCode !== actorCode) continue;
    for (const row of detail.messages) {
      if (row.role === "system" || !row.attachments?.length) continue;
      const id = scout ? detail.accountAttachmentIds?.[row.id] : row.id;
      if (id) messages.set(id, row);
    }
  }
  function cards(row: Row) {
    const message = messages.get(row.id);
    if (!local || !message || message.role !== row.role || message.createdAt !== row.createdAt ||
        (message.text !== row.text && !(row.role === "assistant" && row.text.endsWith(" · " + message.text)))) return;
    const attachments = message.attachments ?? [];
    return groupMediaCards(attachments.map((file, index) =>
      <MessageMedia key={file.media?.id ?? file.id ?? index} testId="im-message-attachment"
        file={{ name: file.name, bytes: file.size ?? new TextEncoder().encode(file.text).length, mime: file.media?.mime }}
        load={signal => readChatMedia(file.media!, signal)} open={() => local.preview(file)} />), attachments);
  }
  const id = accepted?.accountAttachmentMessageId;
  const published = scout && id ? accepted?.accountAttachmentIds?.[id] : id;
  return {
    receiptId: published && messages.has(published) ? published : undefined,
    hasMedia: Boolean(draft?.attachments.some(file => file.media)), changed,
    hasFiles, disabled, send, cards, activity, retry: Boolean(draft?.pending),
    onFiles: canAdd && !recording ? add : undefined,
    tools: linked && <><ChatFilePickers options={local} disabled={!canAdd || recording} onFiles={add} />
      {local.mediaEnabled && <VoiceRecording preferAAC testId="im-record" disabled={!canAdd} onActivity={setRecording}
        onFile={file => void add([file])} onError={setError} />}</>,
    preview: local && <>
      {hasFiles && draft && <DraftAttachments attachments={draft.attachments} onPreview={local.preview}
        disabled={!!activity || !!draft.pending} onRemove={remove} />}
      {error && <small role="alert" data-testid="im-file-error">{error}</small>}
      {(hasFiles || activity) && <small className="im-owned-file-status" role="status" data-testid="im-owned-file-status">
        {activity === "upload" ? t("composer.preparing") : draft?.pending && !activity && linked ? t("messenger.composer.retryHint") :
          changed ? t("composer.changed") : local.thread?.kind === "group" ? t("composer.groupFiles") : t("composer.local")}
      </small>}
    </>,
  };
}
