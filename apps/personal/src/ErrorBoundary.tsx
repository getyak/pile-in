import { Component, type ReactNode } from "react";
import { useI18n } from "./use-i18n";

/** The one recovery action, in the language the reader picked. */
function ReloadButton({ testId }: { testId: string }) {
  const { t } = useI18n();
  return <button type="button" className="web-button web-primary" data-testid={`${testId}-reload`}
    onClick={() => location.reload()}>{t("common.reloadPage")}</button>;
}

type Props = {
  children: ReactNode;
  testId: string;
  resetKey?: string;
} & (
  | { fallback: (retry: () => void) => ReactNode }
  | { className?: string; message: string }
);

// A failed lazy import or a render error must not blank the workspace: the surrounding shell stays usable and
// the reader gets one clear recovery action. Nothing from the failure is rendered or logged.
export class ErrorBoundary extends Component<
  Props,
  { failed: boolean }
> {
  state: { failed: boolean } = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  // Keep healthy subtrees mounted across navigation (focus, scroll and drafts).
  // Only reset a previous failure, never one thrown by the newly selected view.
  componentDidUpdate(previous: Props, state: { failed: boolean }) {
    if (state.failed && this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.retry();
    }
  }

  private retry = () => this.setState({ failed: false });

  render() {
    if (!this.state.failed) return this.props.children;
    if ("fallback" in this.props) return this.props.fallback(this.retry);
    return <div className={this.props.className} role="alert" data-testid={this.props.testId}>
      <p>{this.props.message}</p>
      <ReloadButton testId={this.props.testId} />
    </div>;
  }
}

// Render inline list and conversation expressions inside the boundary too.
function PanelContent({ children }: { children: () => ReactNode }) {
  return children();
}

export function PanelBoundary({ testId, resetKey, children, onShowList, message }: {
  testId: string;
  resetKey?: string;
  children: ReactNode | (() => ReactNode);
  onShowList?: () => void;
  message?: string;
}) {
  const { t } = useI18n();
  return <ErrorBoundary testId={testId} resetKey={resetKey} fallback={retry =>
    <div className="im-recovery" role="alert" data-testid={testId}>
      <p>{message ?? t("webworkspace.error.view")}</p>
      <button type="button" data-testid={`${testId}-retry`} onClick={retry}>{t("common.retry")}</button>
      {onShowList && <button type="button" data-testid={`${testId}-list`} onClick={onShowList}>{t("messenger.focus.showList")}</button>}
    </div>
  }>
    {typeof children === "function" ? <PanelContent>{children}</PanelContent> : children}
  </ErrorBoundary>;
}
