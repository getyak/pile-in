import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./ErrorBoundary";
import { FriendsAccountProvider } from "./FriendsAccount";
import { WebWorkspace } from "./WebWorkspace";
import { useI18n } from "./use-i18n";
import "./friends.css";
import "./web-workspace.css";

function Root() {
  const { t } = useI18n();
  return <StrictMode><ErrorBoundary className="web-entry" testId="web-load-error"
    message={t("webworkspace.error.root")}>
    <FriendsAccountProvider liveBrowser localFirst={false}><WebWorkspace /></FriendsAccountProvider>
  </ErrorBoundary></StrictMode>;
}

createRoot(document.getElementById("root")!).render(<Root />);
