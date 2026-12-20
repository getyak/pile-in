import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CornerUpLeft, Download, FilePlus2, FolderOpen, Loader2, Star } from "lucide-react";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api } from "./api";
import type { LibraryMaterial } from "./ArtifactLibrary";
import { ChatAttachmentContent } from "./ChatAttachmentContent";
import { RichText } from "./Markdown";
import type { Artifact, Attachment } from "./types";

type DocumentSource = NonNullable<LibraryMaterial["source"]>;
type MaterialOpen = { item: LibraryMaterial; attachment?: Attachment; report?: Artifact };
type MaterialActionsProps = {
  item: LibraryMaterial;
  onOpenArtifact: (id: string, revision?: string) => void;
  onChanged: () => void;
  inHeader?: boolean;
};

function openMaterial(id: string, signal: AbortSignal) {
  return api<MaterialOpen>("/library/materials/open", { id }, "POST", signal);
}

function InlineFile({ attachment }: { attachment: Attachment }) {
  useI18n();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const download = URL.createObjectURL(new Blob([attachment.text], { type: "application/octet-stream" }));
    setUrl(download);
    return () => URL.revokeObjectURL(download);
  }, [attachment.text]);
  return <div className="artifact-document">
    <div className="library-attachment-text">
      {/\.m(?:d|arkdown)$/i.test(attachment.name) ? <RichText text={attachment.text} reading /> : <pre>{attachment.text}</pre>}
    </div>
    {url && <a className="im-secondary" data-testid="im-attachment-save" href={url} download={attachment.name}>
      <Download size={16} /> {t("library.action.saveFile")}
    </a>}
  </div>;
}

function MaterialActions({ item, onOpenArtifact, onChanged, inHeader }: MaterialActionsProps) {
  useI18n();
  const [favorite, setFavorite] = useState(item.favorite);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => setFavorite(item.favorite), [item.favorite]);

  const action = async (intent: "favorite" | "promote") => {
    setBusy(intent);
    setError("");
    try {
      if (intent === "favorite") {
        const result = await api<{ favorite: boolean }>("/library/materials/favorite", { id: item.id, favorite: !favorite });
        if (live.current) setFavorite(result.favorite);
        onChanged();
      } else if (item.promotedArtifactId) {
        onOpenArtifact(item.promotedArtifactId);
      } else {
        const result = await api<{ artifactId: string; revisionId: string }>("/library/materials/promote", { id: item.id });
        onChanged();
        if (live.current) onOpenArtifact(result.artifactId, result.revisionId);
      }
    } catch (failure) {
      if (live.current) setError(failure instanceof Error ? failure.message : t("library.error.generic"));
    } finally {
      if (live.current) setBusy("");
    }
  };

  const actionClass = inHeader ? "library-view-action" : "im-secondary";
  return <>
    <div className={inHeader ? "library-view-actions library-material-actions" : "library-material-actions"}>
      <button type="button" className={actionClass} aria-label={t("library.action.favorite")} title={t("library.action.favorite")} aria-pressed={favorite} disabled={Boolean(busy)}
        data-testid="library-preview-favorite" onClick={() => void action("favorite")}>
        <Star size={16} aria-hidden="true" fill={favorite ? "currentColor" : "none"} /><span>{favorite ? t("library.action.favorited") : t("library.action.favorite")}</span>
      </button>
      {(item.canPromote || item.promotedArtifactId) && <button type="button" className={actionClass} aria-label={t(item.promotedArtifactId ? "library.action.openWork" : "library.action.saveAsWork")}
        title={t(item.promotedArtifactId ? "library.action.openWork" : "library.action.saveAsWork")} disabled={Boolean(busy)}
        data-testid="library-preview-promote" onClick={() => void action("promote")}>
        <FilePlus2 size={16} aria-hidden="true" /><span>{item.promotedArtifactId ? t("library.action.openWork") : busy === "promote" ? t("library.action.storing") : t("library.action.saveAsWork")}</span>
      </button>}
    </div>
    {error && <p className={inHeader ? "im-error library-action-error" : "im-error"} role="alert">{error}</p>}
  </>;
}

export function CommittedMaterialActions({ id, ...actions }: Omit<MaterialActionsProps, "item"> & { id: string }) {
  const [item, setItem] = useState<LibraryMaterial>();
  useEffect(() => {
    const controller = new AbortController();
    void openMaterial(id, controller.signal).then(result => {
      if (!controller.signal.aborted) setItem(result.item);
    }).catch(() => { /* The source preview still serves files outside the owner library. */ });
    return () => controller.abort();
  }, [id]);
  return item && <MaterialActions key={item.id} item={item} {...actions} />;
}

export function LibraryMaterialView({ id, refreshKey, toolbar, onBack, onOpenSource, onReadReport, ...actions }: Omit<MaterialActionsProps, "item"> & {
  id: string;
  refreshKey: number;
  toolbar: ReactNode;
  onBack: () => void;
  onOpenSource: (source: DocumentSource) => void;
  onReadReport: (report: Artifact) => void;
}) {
  useI18n();
  const [result, setResult] = useState<MaterialOpen>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void openMaterial(id, controller.signal).then(value => {
      if (!controller.signal.aborted) { setResult(value); setError(""); }
    }).catch(failure => {
      if (!controller.signal.aborted) {
        setResult(undefined);
        setError(failure instanceof Error ? failure.message : t("library.error.open"));
      }
    });
    return () => controller.abort();
  }, [id, attempt, refreshKey]);
  const item = result?.item;
  const origin = item?.source;
  const createdAt = item && new Date(item.createdAt);
  const attachment = result?.attachment;
  const report = result?.report;

  return <section className="artifact-workspace" data-testid="library-material-preview">
    <header className="im-header library-view-header">
      <button type="button" className="im-icon" aria-label={t("library.aria.back")} title={t("library.aria.back")} onClick={onBack}><ArrowLeft size={20} /></button>
      {toolbar}
      <div className="library-view-identity">
        <h1 title={item?.title} dir="auto">{item?.title || t("library.title.preview")}</h1>
        {item && <div className="library-view-meta">
          {createdAt && <time dateTime={item.createdAt} title={dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" }).format(createdAt)}>
            {dateTimeFormat(activeLocale(), { dateStyle: "medium" }).format(createdAt)}
          </time>}
          {origin && <button type="button" className="library-origin" data-testid="library-preview-source"
            title={t("library.title.originalMessage", { title: origin.threadTitle })} onClick={() => onOpenSource(origin)}>
            <CornerUpLeft size={13} aria-hidden="true" /><span className="library-origin-title" dir="auto">{origin.threadTitle}</span><span>{t("library.action.originalMessage")}</span>
          </button>}
        </div>}
      </div>
      {item && <MaterialActions key={item.id} item={item} {...actions} inHeader />}
    </header>
    <div className="artifact-content library-preview-content">
      {error && <div className="artifact-notice">
        <p className="im-error" role="alert">{error}</p>
        <button type="button" className="im-secondary" onClick={() => { setError(""); setAttempt(value => value + 1); }}>{t("common.retry")}</button>
      </div>}
      {!error && !result && <p className="artifact-notice" role="status"><Loader2 size={16} className="working" /> {t("library.loading.open")}</p>}
      {attachment?.media && <ChatAttachmentContent attachment={{ ...attachment, media: attachment.media }} />}
      {attachment && !attachment.media && <InlineFile attachment={attachment} />}
      {report && <div className="artifact-document">
        <button type="button" className="im-secondary" data-testid="library-open-report" onClick={() => onReadReport(report)}><FolderOpen size={16} />{t("library.action.openReport")}</button>
        {report.body && <RichText text={report.body} reading />}
      </div>}
    </div>
  </section>;
}
