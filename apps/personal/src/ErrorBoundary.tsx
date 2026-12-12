import { Component, type ReactNode } from "react";
import { useI18n } from "./use-i18n";

/** The one recovery action, in the language the reader picked. */
function ReloadButton({ testId }: { testId: string }) {
  const { t } = useI18n();
  return <button type="button" className="web-button web-primary" data-testid={`${testId}-reload`}
    onClick={() => location.reload()}>{t("common.reloadPage")}</button>;
}

// A failed lazy import or a render error must not blank the workspace: the surrounding shell stays usable and
// the reader gets one clear recovery action. Nothing from the failure is rendered or logged.
export class ErrorBoundary extends Component<
  { children: ReactNode; className?: string; message: string; testId: string },
  { failed: boolean }
> {
  state: { failed: boolean } = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <div className={this.props.className} role="alert" data-testid={this.props.testId}>
      <p>{this.props.message}</p>
      <ReloadButton testId={this.props.testId} />
    </div>;
  }
}
