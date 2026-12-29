import { useState, type ReactNode } from "react";
import { ImagePlus } from "lucide-react";
import { transferredFiles } from "./composer-files";
import { useI18n } from "./use-i18n";
import "./chat-composer.css";

export function ComposerImagePicker({ testId, onFiles, disabled, multiple = true }: {
  testId: string; onFiles(files: File[]): void; disabled?: boolean; multiple?: boolean;
}) {
  const { t } = useI18n();
  return <label className="im-icon im-file-button" title={t("composer.images")}>
    <ImagePlus size={18} aria-hidden="true" />
    <input type="file" multiple={multiple} accept="image/*" aria-label={t("composer.images")} data-testid={testId}
      disabled={disabled} onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        if (files.length) onFiles(files);
      }} />
  </label>;
}

export function ChatComposer({ children, tools, send, onFiles }: {
  onFiles?(files: File[]): void;
  children: ReactNode;
  tools?: ReactNode;
  send: ReactNode;
}) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  function receive(data: DataTransfer) {
    const files = transferredFiles(data);
    if (!files.length || !onFiles) { setUnavailable(true); return; }
    setUnavailable(false);
    onFiles(files);
  }
  return <div className="chat-composer" data-dragging={dragging || undefined}
    onInputCapture={() => setUnavailable(false)}
    onMouseDown={event => {
      // Keep the editor (and the software keyboard) active through a pointer send.
      if (event.button === 0 && event.target instanceof Element && event.target.closest('button[type="submit"]') &&
          event.currentTarget.querySelector("textarea") === document.activeElement) event.preventDefault();
    }}
    onClickCapture={event => {
      setUnavailable(false);
      if (!(event.target instanceof Element) || !event.target.closest('button[type="submit"]:enabled')) return;
      // Keyboard activation also disables or replaces the submit button. Restore
      // focus now, never after a receipt that could arrive in another chat.
      event.currentTarget.querySelector<HTMLTextAreaElement>("textarea:enabled:not([readonly])")?.focus({ preventScroll: true });
    }}
    onPasteCapture={event => {
      const data = event.clipboardData;
      if (!data?.types.includes("Files") && !data?.files?.length && !Array.from(data?.items ?? []).some(item => item.kind === "file")) return;
      event.preventDefault();
      event.stopPropagation();
      receive(data);
    }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = onFiles ? "copy" : "none";
      setDragging(!!onFiles);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }}
    onDrop={event => {
      setDragging(false);
      if (!event.dataTransfer.types.includes("Files") && !event.dataTransfer.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      receive(event.dataTransfer);
      event.currentTarget.querySelector("textarea")?.focus();
    }}>
    {dragging && <div className="chat-composer-drop">{t("composer.drop")}</div>}
    {unavailable && <small className="chat-composer-feedback" role="status" data-testid="composer-files-unavailable">{t("composer.unavailable")}</small>}
    <div className="chat-composer-editor">{children}</div>
    <div className="chat-composer-actions">
      <div className="chat-composer-tools">{tools}</div>
      {send}
    </div>
  </div>;
}

export function ComposerReconnectHint({ connected, disabled, directoryPending, directoryFailed, onCheckDirectory }: {
  connected: boolean;
  disabled: boolean;
  directoryPending: boolean;
  directoryFailed: boolean;
  onCheckDirectory(): void;
}) {
  const { t } = useI18n();
  let message: string;
  if (!connected) message = t("messenger.composer.notSentOffline");
  else if (directoryPending) message = t(directoryFailed ? "messenger.composer.directoryFailed" : "messenger.composer.checkingDirectory");
  else if (!disabled) message = t("messenger.composer.reconnected");
  else return null;
  return <div className="im-composer-reconnect" data-testid="im-composer-reconnect">
    <span role="status">{message}</span>
    {connected && directoryPending && directoryFailed &&
      <button type="button" className="im-text-button" data-testid="im-composer-directory-retry" onClick={onCheckDirectory}>
        {t("common.reload")}
      </button>}
  </div>;
}
