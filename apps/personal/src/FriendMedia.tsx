import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Paperclip, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { ComposerImagePicker } from "./ChatComposer";
import { FileLabel, MessageMedia, mediaKind } from "./MessageMedia";
import { admitMediaPreview, friendMediaFile, maxBytes, newFriendMediaID, readFriendMedia, uploadedFile, type FriendMediaFile, type FriendMediaTarget } from "./friend-media";
import type { FriendMessageBody } from "./friend-message-content";
import { useI18n } from "./use-i18n";

export type DraftFile = { file: File; id: string };

export function useFriendMediaDraft() {
  const [files, setFiles] = useState<DraftFile[]>([]);
  const [error, setError] = useState("");
  const select = (selected: FileList | File[]) => {
    if (files.length + selected.length > 10) {
      setError(t("composer.tooMany", { count: 10 }));
      return;
    }
    const additions = Array.from(selected, file => ({ file, id: newFriendMediaID() }));
    if (additions.some(({ file }) => file.size < 1 || file.size > maxBytes)) {
      setError(t("friendmedia.media.tooLarge"));
      return;
    }
    setError("");
    setFiles(previous => [...previous, ...additions]);
  };
  const remove = (id: string) => { setFiles(previous => previous.filter(item => item.id !== id)); setError(""); };
  const clear = () => { setFiles([]); setError(""); };
  return { files, error, select, remove, clear };
}

export function localMedia(files: DraftFile[]) {
  return files.length ? { media: files.map(({ id, file }) => ({ id, name: file.name })), localFiles: files, uploading: true as const } : {};
}

export function LocalMedia({ files }: { files: DraftFile[] }) {
  return <div className={albumClass(files.map(({ file }) => mediaKind(file.type)))}>
    {files.map(({ file, id }) => <MessageMedia key={id} file={{ name: file.name, bytes: file.size, mime: file.type }} load={async () => file} />)}
  </div>;
}

function albumClass(kinds: string[]) {
  return "friends-media-cards" + (kinds.length > 1 && kinds.every(kind => kind === "image") ? " friends-media-album" : "");
}

export function FriendMediaPicker({ draft, disabled, images = true }: { images?: boolean; draft: ReturnType<typeof useFriendMediaDraft>; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useI18n();
  return <>
    {images && <ComposerImagePicker testId="friends-photo-input" onFiles={draft.select} disabled={disabled || draft.files.length >= 10} />}
    <button type="button" className="friends-button" title={t("composer.files")} aria-label={t("friendmedia.media.ariaAdd")} data-testid="friends-media-pick"
      disabled={disabled || draft.files.length >= 10} onClick={() => input.current?.click()}>
      <Paperclip size={17} aria-hidden="true" />
    </button>
    <input ref={input} type="file" multiple hidden onChange={event => {
      if (event.currentTarget.files) draft.select(event.currentTarget.files);
      event.currentTarget.value = "";
    }} data-testid="friends-media-input" />
  </>;
}

export function FriendMediaDraftList({ draft, disabled }: { draft: ReturnType<typeof useFriendMediaDraft>; disabled?: boolean }) {
  useI18n();
  if (!draft.files.length && !draft.error) return null;
  return <div className="friends-media-draft">
    {draft.files.map(item => <div className="friends-media-draft-file" key={item.id}>
      {mediaKind(item.file.type) === "image" && <MessageMedia compact file={{ name: item.file.name, mime: item.file.type, bytes: item.file.size }}
        load={async () => item.file} />}
      <span>{item.file.name}</span>

      <button type="button" disabled={disabled} onClick={() => draft.remove(item.id)} aria-label={t("friendmedia.media.ariaRemove", { name: item.file.name })}><X size={15} /></button>
    </div>)}
    {draft.error && <p role="alert">{draft.error}</p>}
  </div>;
}


export function friendMediaParts(message: FriendMessageBody) {
  return message.content?.version === 1 && Array.isArray(message.content.parts)
    ? message.content.parts.filter(friendMediaFile) : [];
}

export function useSentMedia() {
  const last = useRef<{ id: string; files: DraftFile[] } | null>(null);
  useEffect(() => {
    const clear = () => { if (document.hidden) last.current = null; };
    document.addEventListener("visibilitychange", clear);
    return () => document.removeEventListener("visibilitychange", clear);
  }, []);
  return {
    remember(id: string, files?: DraftFile[]) { if (files && !document.hidden) last.current = { id, files }; },
    forMessage(id: string) { return last.current?.id === id ? last.current.files : undefined; },
  };
}

export function FriendMediaCards({ files, messageId, actorCode, target, local, verifyAccess }: {
  verifyAccess: (signal: AbortSignal) => Promise<boolean>;
  local?: DraftFile[];
  files: FriendMediaFile[]; messageId: string; actorCode: string; target: FriendMediaTarget;
}) {
  const [selection, setSelection] = useState<{ index: number; blob?: Blob }>();
  const index = selection?.index ?? null;
  const [preview, setPreview] = useState<{ id: string; url: string; text?: string } | null>(null);
  const [error, setError] = useState("");
  useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = index === null ? undefined : files[index];
  const scope = "code" in target ? target.code : target.groupId;
  const direct = "code" in target;
  const [revoked, setRevoked] = useState(false);
  const authorize = async (signal: AbortSignal) => {
    signal.throwIfAborted();
    const allowed = await verifyAccess(signal);
    signal.throwIfAborted();
    if (!allowed || document.hidden) {
      if (!allowed) setRevoked(true);
      throw new Error(t("friendmedia.image.accessChanged"));
    }
  };
  const inline = async (file: FriendMediaFile, signal: AbortSignal) => {
    const own = uploadedFile(local, file);
    if (!own && !admitMediaPreview(actorCode, file.bytes)) throw new Error(t("friendmedia.media.openFailed"));
    const blob = own ?? await readFriendMedia(file, messageId, actorCode, target, signal);
    await authorize(signal);
    return blob;
  };

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    let url: string | undefined;
    setError("");
    setPreview(null);
    const closeOnHide = () => { if (document.hidden) dialog.current?.close(); };
    document.addEventListener("visibilitychange", closeOnHide);
    const cached = selection?.blob ?? uploadedFile(local, selected);
    const bytes = cached ? Promise.resolve(cached)
      : readFriendMedia(selected, messageId, actorCode, direct ? { code: scope } : { groupId: scope }, controller.signal);
    void bytes.then(async blob => {
      let text: string | undefined;
      if (selected.type === "file" && blob.size <= 500_000 && /\.(txt|md|csv|json|log|jsx?|tsx?|swift|go|py|css|xml|html)$/i.test(selected.name)) {
        try {
          const decoded = new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer());
          if (!decoded.includes("\0")) text = decoded;
        } catch { /* Keep the original available for other encodings. */ }
      }
      await authorize(controller.signal);
      url = URL.createObjectURL(blob);
      setPreview({ id: selected.id, url, text });
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : t("friendmedia.media.openFailed"));
    });
    return () => {
      document.removeEventListener("visibilitychange", closeOnHide);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [selection, selected?.id, messageId, actorCode, direct, scope]);

  const open = (next: number, blob?: Blob) => {
    setSelection({ index: next, blob });
    if (!dialog.current?.open) dialog.current?.showModal();
  };
  if (revoked) return <small role="alert">{t("friendmedia.image.accessChanged")}</small>;
  const url = preview && preview.id === selected?.id ? preview.url : undefined;

  return <>
    <div className={albumClass(files.map(file => file.type))}>
      {files.map((file, position) => <MessageMedia key={JSON.stringify([actorCode, direct, scope, messageId, file.id, file.sha256])}
        file={mediaKind(file.mime) === file.type ? file : { ...file, mime: "" }} testId="friends-media-open"
        load={signal => inline(file, signal)} open={blob => open(position, blob)} />)}
    </div>
    <dialog ref={dialog} data-testid="friends-media-viewer" className="friends-media-viewer" onClose={() => setSelection(undefined)}
      aria-label={selected?.name ?? t("webworkspace.preview.attachment")} onKeyDown={event => {
        if (event.key === "ArrowLeft" && index !== null && index > 0) open(index - 1);
        if (event.key === "ArrowRight" && index !== null && index + 1 < files.length) open(index + 1);
      }}>
      <header>
        <strong>{selected?.name}</strong>
        <button type="button" aria-label={t("friendmedia.media.ariaClose")} onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      {error ? <p role="alert">{error}</p> : !url ? <p role="status">{t("friendmedia.media.opening")}</p> : <>
        {selected?.type === "image" && <img src={url} alt={selected.name} />}
        {selected?.type === "video" && <video src={url} controls />}
        {selected?.type === "audio" && <audio src={url} controls />}
        {selected?.type === "file" && (preview?.text
          ? <pre dir="auto" data-testid="friends-file-text">{preview.text}</pre>
          : <FileLabel {...selected} />)}
        <a href={url} download={selected?.name}><Download size={16} />{t("friendmedia.media.saveOriginal")}</a>
      </>}
      {files.length > 1 && <footer>
        <button type="button" aria-label={t("friendmedia.media.ariaPrevious")} disabled={index === null || index === 0} onClick={() => index !== null && open(index - 1)}><ChevronLeft size={18} /></button>
        <span>{(index ?? 0) + 1} / {files.length}</span>
        <button type="button" aria-label={t("friendmedia.media.ariaNext")} disabled={index === null || index + 1 >= files.length} onClick={() => index !== null && open(index + 1)}><ChevronRight size={18} /></button>
      </footer>}
    </dialog>
  </>;
}
