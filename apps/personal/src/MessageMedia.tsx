import { useEffect, useRef, useState, type ReactElement } from "react";
import { ArrowDownToLine, FileArchive, FileCode2, FileSpreadsheet, FileText, Film, Image, Music2 } from "lucide-react";
import { t } from "@agentstudio/i18n";
import "./message-media.css";

export function mediaKind(mime = "") {
  if (/^image\/(jpeg|png|gif|webp)$/.test(mime)) return "image";
  if (/^video\/(mp4|quicktime|webm)$/.test(mime)) return "video";
  if (/^audio\/(webm|mpeg|mp4|ogg|wav|x-wav|x-m4a|aac|flac)$/.test(mime)) return "audio";
  return "file";
}

// Preserve the order of mixed batches. A file, recording or video ends an album.
export function groupMediaCards<T extends ReactElement>(items: T[], attachments: { media?: { mime: string } }[]) {
  const result: ReactElement[] = [];
  for (let start = 0; start < items.length;) {
    let end = start;
    while (end < items.length && mediaKind(attachments[end]?.media?.mime) === "image") end++;
    if (end - start < 2) result.push(items[start++]!);
    else {
      result.push(<div key={items[start]!.key} className="chat-album" data-testid="chat-album" data-size={end - start}>
        {items.slice(start, end)}
      </div>);
      start = end;
    }
  }
  return result;
}

export function standaloneEmoji(text: string) {
  const value = text.trim();
  if (!value || value.length > 96) return false;
  const clusters = [...new Intl.Segmenter().segment(value)].filter(({ segment }) => segment.trim());
  return clusters.length <= 3 && clusters.every(({ segment }) =>
    /\p{Emoji_Presentation}|\p{Extended_Pictographic}|\u20e3/u.test(segment));
}

type Media = { name: string; bytes: number; mime?: string };
export function FileLabel({ name, bytes, mime }: Media) {
  const ext = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  const format = ext ?? mime?.split("/")[1]?.toUpperCase();
  const file = /^(TSX?|JSX?|SWIFT|GO|PY|JSON|HTML|CSS|XML)$/.test(ext ?? "") ? "code"
    : /^(XLSX?|CSV|NUMBERS)$/.test(ext ?? "") ? "sheet"
    : /^(ZIP|RAR|GZ|7Z|TAR)$/.test(ext ?? "") ? "archive" : ext === "PDF" ? "pdf" : mediaKind(mime);
  const Icon = { code: FileCode2, sheet: FileSpreadsheet, archive: FileArchive, pdf: FileText, file: FileText,
    image: Image, audio: Music2, video: Film }[file];
  const size = bytes < 1024 ? bytes + " B" : bytes < 1048576 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1048576).toFixed(1) + " MB";
  return <span className="chat-file">
    <span className="chat-file-icon" data-format={file}><Icon size={22} aria-hidden="true" /></span>
    <span className="chat-file-copy"><strong dir="auto" title={name}>{name}</strong><small>{format && format + " · "}{size}</small></span>
    <ArrowDownToLine size={17} aria-hidden="true" />
  </span>;
}

// Wait for the actual conversation to enter the viewport. Never fetch an offscreen history on mount.
export function useMediaVisible<T extends HTMLElement>(loaded = false) {
  const keep = useRef(loaded);
  keep.current = loaded;
  const node = useRef<T>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const target = node.current;
    if (!target) return;
    let intersecting = false;
    const update = () => setVisible(intersecting && !document.hidden);
    // Keep a loaded image stable while scrolling, but resume only the current viewport on tab return.
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = !!entry?.isIntersecting;
      if (intersecting || !keep.current) update();
    });
    observer.observe(target);
    document.addEventListener("visibilitychange", update);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", update); };
  }, []);
  return { node, visible };
}

// The key supplied by the caller includes the conversation and the immutable file identity.
// A viewer can reuse this verified Blob without reading or decoding the transfer again.
export function MessageMedia({ file, load, open, testId, compact = false }: {
  file: Media; load: (signal: AbortSignal) => Promise<Blob>; open?: (blob?: Blob) => void; testId?: string; compact?: boolean;
}) {
  const [preview, setPreview] = useState<{ url: string; blob: Blob }>();
  const { node, visible } = useMediaVisible<HTMLDivElement>(!!preview);
  const [failed, setFailed] = useState(false);
  const kind = mediaKind(file.mime);
  const loader = useRef(load);
  loader.current = load;
  // Large video and audio have no server poster or stream. Avoid speculative downloads.
  const automatic = kind === "image" || (kind !== "file" && file.bytes <= 4 * 1024 * 1024);
  useEffect(() => {
    if (!visible || !automatic || failed) return;
    const controller = new AbortController();
    let url: string | undefined;
    void loader.current(controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPreview({ url, blob });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) { URL.revokeObjectURL(url); setPreview(undefined); }
    };
  }, [visible, automatic, failed]);
  const visual = automatic && !failed;
  const player = visual && preview && kind !== "image";
  const label = player && kind === "audio" ? <>
    <Music2 size={16} aria-hidden="true" />
    <span dir="auto" title={file.name}>{file.name}</span>
    <ArrowDownToLine size={16} aria-hidden="true" />
  </> : (visual && kind === "image") ? <>
    <span className="chat-media-name">{file.name}</span>
    {preview ? <img data-testid="chat-inline-image" src={preview.url} alt={file.name} onError={() => setFailed(true)} />
      : <span className="chat-media-loading" role="status" aria-label={t("friendmedia.media.opening")} />}
  </> : <FileLabel {...file} />;
  return <div ref={node} className="chat-media" data-kind={visual ? kind : "file"} data-compact={compact || undefined}>
    {player && (kind === "video"
      ? <video data-testid="chat-inline-video" src={preview.url} aria-label={file.name} playsInline controls preload="metadata" onError={() => setFailed(true)} />
      : <audio data-testid="chat-inline-audio" src={preview.url} aria-label={file.name} controls preload="metadata" onError={() => setFailed(true)} />)}
    {open ? <button className="chat-media-open" type="button" data-testid={testId} aria-label={file.name}
      onClick={() => open(preview?.blob)}>{label}</button> : label}
  </div>;
}
