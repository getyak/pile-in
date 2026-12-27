import type { ReactNode } from "react";
import { useI18n } from "./use-i18n";
import "./chat-composer.css";

export function ChatComposer({ children, tools, send }: {
  children: ReactNode;
  tools?: ReactNode;
  send: ReactNode;
}) {
  return <div className="chat-composer">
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
