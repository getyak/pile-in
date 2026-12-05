import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./ErrorBoundary";
import { FriendsAccountProvider } from "./FriendsAccount";
import { WebWorkspace } from "./WebWorkspace";
import "./friends.css";
import "./web-workspace.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode><ErrorBoundary className="web-entry" testId="web-load-error"
    message="工作区没有加载成功。重新加载后仍无法打开，请稍后再试。"><FriendsAccountProvider liveBrowser><WebWorkspace /></FriendsAccountProvider></ErrorBoundary></StrictMode>,
);
