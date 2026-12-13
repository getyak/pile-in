import { useEffect, useRef, useState } from "react";
import { Download, Image as ImageIcon } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import { friendError } from "./friend-api";
import { friendImageLimit, type FriendImageDescriptor } from "./friend-image-contract";
import { friendImageDimensions } from "./friend-image-dimensions";
import { useI18n } from "./use-i18n";

export const friendImagePreviewSource = (base64: string) => `data:image/jpeg;base64,${base64}`;

function jpegBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const prefix = "data:image/jpeg;base64,";
      if (typeof reader.result === "string" && reader.result.startsWith(prefix)) resolve(reader.result.slice(prefix.length));
      else reject(new Error(t("friendmedia.image.processFailed")));
    });
    reader.addEventListener("error", () => reject(new Error(t("friendmedia.image.readFailed"))));
    reader.readAsDataURL(blob);
  });
}

export async function prepareFriendImage(file: File): Promise<string> {
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error(t("friendmedia.image.tooLarge"));
  }
  const dimensions = await friendImageDimensions(file);
  if (!dimensions?.width || !dimensions.height) throw new Error(t("friendmedia.image.openFailed"));
  if (dimensions.width * dimensions.height > 24_000_000) throw new Error(t("friendmedia.image.tooManyPixels"));
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t("friendmedia.image.openFailed")); });
  try {
    if (bitmap.width * bitmap.height > 24_000_000) throw new Error(t("friendmedia.image.tooManyPixels"));
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error(t("friendmedia.image.processFailed"));
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.86, .73, .60]) {
      const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
      if (image && image.size <= friendImageLimit) return jpegBase64(image);
    }
    throw new Error(t("friendmedia.image.compressTooLarge"));
  } finally { bitmap.close(); }
}

export function FriendImageDraft({ base64, disabled, onRemove }: { base64: string; disabled: boolean; onRemove: () => void }) {
  useI18n();
  return <div className="friends-image-draft" data-testid="friends-image-draft">
    <img src={friendImagePreviewSource(base64)} alt={t("friendmedia.image.altPending")} />
    <button type="button" className="friends-text" data-testid="friends-image-draft-remove" disabled={disabled} onClick={onRemove}>{t("friendmedia.image.remove")}</button>
  </div>;
}

export function FriendMessageImage({ image, messageId, actorCode, code, isCurrent, verifyAccess }: {
  image: FriendImageDescriptor; messageId: string; actorCode: string; code: string;
  isCurrent: () => boolean; verifyAccess: (signal: AbortSignal) => Promise<boolean>;
}) {
  const [base64, setBase64] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useI18n();
  const pending = useRef<AbortController | null>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const download = useRef<HTMLAnchorElement>(null);
  const focusOnChange = useRef(false);
  useEffect(() => {
    const clearHiddenImage = () => {
      if (!document.hidden) return;
      pending.current?.abort();
      pending.current = null;
      setBusy(false);
      setBase64(undefined);
      setError("");
    };
    document.addEventListener("visibilitychange", clearHiddenImage);
    return () => {
      pending.current?.abort();
      document.removeEventListener("visibilitychange", clearHiddenImage);
    };
  }, []);
  useEffect(() => {
    if (!focusOnChange.current) return;
    focusOnChange.current = false;
    (base64 ? download.current : openButton.current)?.focus({ preventScroll: true });
  }, [base64]);

  if (image.contentType !== "image/jpeg" || !Number.isSafeInteger(image.bytes) || image.bytes < 1 || image.bytes > friendImageLimit) return null;
  const open = async () => {
    if (document.hidden || !isCurrent() || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ base64: string; image: FriendImageDescriptor }>("/friends/direct-image",
        { action: "read-direct-image", actorCode, code, messageId }, "POST", controller.signal);
      if (controller.signal.aborted || !isCurrent()) return;
      if (typeof result.base64 !== "string" || result.image?.contentType !== "image/jpeg" || result.image.bytes !== image.bytes ||
          result.base64.length !== Math.ceil(image.bytes / 3) * 4 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(result.base64) ||
          atob(result.base64).length !== image.bytes) throw new Error(t("friendmedia.image.openThisFailed"));
      if (!await verifyAccess(controller.signal)) throw new Error(t("friendmedia.image.accessChanged"));
      if (controller.signal.aborted || document.hidden || !isCurrent()) return;
      focusOnChange.current = document.activeElement === openButton.current;
      setBase64(result.base64);
    } catch (failure) {
      if (!controller.signal.aborted && !document.hidden && isCurrent()) setError(friendError(failure));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  return <div className="friends-image-message">
    {base64 ? <>
      <img className="friends-image-preview" data-testid="friends-image-preview" src={friendImagePreviewSource(base64)} alt={t("friendmedia.image.altFriend")} />
      <div className="friends-actions">
        <a ref={download} className="friends-button" data-testid="friends-image-download" href={friendImagePreviewSource(base64)} download={`Pile In-${messageId}.jpg`}>
          <Download size={14} />{t("friendmedia.image.save")}
        </a>
        <button type="button" className="friends-text" onClick={() => { focusOnChange.current = true; setBase64(undefined); }}>{t("friendmedia.image.collapse")}</button>
      </div>
    </> : <button ref={openButton} type="button" className="friends-button" data-testid={`friends-image-open-${messageId}`} aria-disabled={busy} onClick={() => void open()}>
      <ImageIcon size={15} />{busy ? t("friendmedia.image.opening") : t("friendmedia.image.open")}
    </button>}
    {error && <small role="alert" className="friends-error">{error}</small>}
  </div>;
}
