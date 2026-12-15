import { t } from "@agentstudio/i18n";
import { key, RequestError } from "./api";
import { friendAction } from "./friend-api";

export type FriendMediaTarget = { code: string } | { groupId: string; expectedAudience?: string };
export type FriendMediaRef = { id: string; name: string };
export type FriendMediaFile = FriendMediaRef & {
  type: "image" | "video" | "audio" | "file";
  mime: string;
  bytes: number;
  sha256: string;
};

const chunkBytes = 48 * 1024;
export const maxBytes = 16 * 1024 * 1024;

const uploadedDigests = new WeakMap<File, string>();
export function uploadedFile(files: { file: File; id: string }[] | undefined, part: FriendMediaFile) {
  const local = files?.find(item => item.id === part.id)?.file;
  return local && local.size === part.bytes && uploadedDigests.get(local) === part.sha256
    ? local.slice(0, local.size, part.mime) : undefined;
}

async function hash(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

export function friendMediaFile(value: unknown): value is FriendMediaFile {
  if (!value || typeof value !== "object") return false;
  const file = value as Partial<FriendMediaFile>;
  return typeof file.id === "string" && typeof file.name === "string" && typeof file.mime === "string" &&
    ["image", "video", "audio", "file"].includes(file.type ?? "") && typeof file.bytes === "number" &&
    Number.isSafeInteger(file.bytes) && file.bytes > 0 && file.bytes <= maxBytes &&
    typeof file.sha256 === "string" && /^[a-f0-9]{64}$/.test(file.sha256);
}

export async function uploadFriendMedia(
  file: File, id: string, actorCode: string, target: FriendMediaTarget, signal: AbortSignal,
  progress: (sent: number) => void,
): Promise<FriendMediaRef> {
  if (file.size < 1 || file.size > maxBytes) throw new Error(t("friendmedia.media.tooLarge"));
  const bytes = await file.arrayBuffer();
  const sha256 = await hash(bytes);
  signal.throwIfAborted();
  // The service drops a draft it cannot verify, so one more pass over the same file starts from an empty draft
  // instead of leaving the reader to pick the file again.
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await uploadOnce(bytes, file.name, file.type, id, sha256, actorCode, target, signal, progress);
      uploadedDigests.set(file, sha256);
      return result;
    } catch (error) {
      if (attempt > 0 || !(error instanceof RequestError) || error.code !== "friend_media_corrupt") throw error;
      progress(0);
    }
  }
}

async function uploadOnce(
  bytes: ArrayBuffer, name: string, mime: string, id: string, sha256: string, actorCode: string,
  target: FriendMediaTarget, signal: AbortSignal, progress: (sent: number) => void,
): Promise<FriendMediaRef> {
  const opened = await friendAction<{ id: string; offset: number }>("media-start", {
    actorCode, ...target, id, name, mime, bytes: bytes.byteLength, sha256,
  });
  if (opened.id !== id || !Number.isSafeInteger(opened.offset) || opened.offset < 0 || opened.offset > bytes.byteLength ||
      opened.offset !== bytes.byteLength && opened.offset % chunkBytes !== 0) throw new Error(t("friendmedia.media.invalidReceipt"));
  for (let offset = opened.offset; offset < bytes.byteLength; offset += chunkBytes) {
    signal.throwIfAborted();
    const chunk = new Uint8Array(bytes, offset, Math.min(chunkBytes, bytes.byteLength - offset));
    const result = await friendAction<{ id: string; offset: number }>("media-append", { actorCode, id, offset, base64: base64(chunk) });
    if (result.id !== id || result.offset !== offset + chunk.byteLength) throw new Error(t("friendmedia.media.invalidReceipt"));
    progress(result.offset / bytes.byteLength);
  }
  signal.throwIfAborted();
  return { id, name };
}

// Automatic reads share the 900 chunk/minute account limit with sends and manual opens.
// Reserve at least half on this client. Manual opens still work after a long scroll.
const automaticChunks = new Map<string, number[]>();
export function admitMediaPreview(actor: string, bytes: number) {
  const now = Date.now();
  const recent = (automaticChunks.get(actor) ?? []).filter(at => now - at < 60_000);
  const count = Math.ceil(bytes / chunkBytes);
  if (recent.length + count > 450) return false;
  automaticChunks.set(actor, recent.concat(Array<number>(count).fill(now)));
  return true;
}

export async function readFriendMedia(
  file: FriendMediaFile, messageId: string, actorCode: string, target: FriendMediaTarget, signal: AbortSignal,
) {
  const data = new Uint8Array(file.bytes);
  const read = async (offset: number) => {
    signal.throwIfAborted();
    const response = await friendAction<{ file: FriendMediaFile; offset: number; base64: string }>("media-read", {
      actorCode, ...target, id: file.id, messageId, offset,
    });
    if (response.file?.id !== file.id || response.file.sha256 !== file.sha256 || response.offset !== offset) {
      throw new Error(t("friendmedia.media.changed"));
    }
    const decoded = atob(response.base64);
    if (decoded.length !== Math.min(chunkBytes, data.byteLength - offset)) throw new Error(t("friendmedia.media.sizeMismatch"));
    data.set(Uint8Array.from(decoded, value => value.charCodeAt(0)), offset);
  }
  // Each read is independently authorized and checked. Overlap round trips within a small window.
  for (let start = 0; start < data.byteLength; start += chunkBytes * 4) {
    const count = Math.min(4, Math.ceil((data.byteLength - start) / chunkBytes));
    await Promise.all(Array.from({ length: count }, (_, i) => read(start + i * chunkBytes)));
  }
  if (await hash(data.buffer) !== file.sha256) throw new Error(t("friendmedia.media.verifyFailed"));
  signal.throwIfAborted();
  return new Blob([data], { type: file.mime });
}

export const newFriendMediaID = key;

export function abandonFriendMedia(actorCode: string, files: FriendMediaRef[] | undefined) {
  for (const file of files ?? []) void friendAction("media-abandon", { actorCode, id: file.id }).catch(() => {});
}

export function friendMediaNeedsReselection(error: unknown) {
  return error instanceof RequestError &&
    ["friend_media_expired", "friend_media_audience_changed", "friend_media_corrupt", "friend_media_incomplete"].includes(error.code);
}


export async function stageLocalMedia(files: { file: File; id: string }[], actorCode: string, target: FriendMediaTarget,
  signal: AbortSignal, report: (progress: number) => void) {
  const total = files.reduce((sum, { file }) => sum + file.size, 0);
  let done = 0;
  for (const { file, id } of files) {
    await uploadFriendMedia(file, id, actorCode, target, signal, ratio => report((done + ratio * file.size) / total));
    done += file.size;
  }
}
