import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@agentstudio/personal/ui";
import { desktopBridge } from "@agentstudio/personal/native";
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "@agentstudio/personal/styles.css";
import "./styles.css";
import { personalEntryAllowed } from "./entry-policy";
// This renderer hosts the personal workspace, which owns its own language; the desktop's
// shared locale module would pin the shipped one over that choice.
import { t } from "../../../../personal/src/i18n";

const entryAllowed = personalEntryAllowed({ hasBridge: Boolean(desktopBridge()), protocol: location.protocol, hostname: location.hostname });

const root = createRoot(document.getElementById("root")!);
root.render(
  <StrictMode>
    {entryAllowed ? (
      <App />
    ) : (
      <div className="native-startup-error" role="alert">
        <h1>{t("desktopstatus.renderer.workspaceNotStarted")}</h1>
        <p>{t("desktopstatus.renderer.reopenHint")}</p>
      </div>
    )}
  </StrictMode>,
);
