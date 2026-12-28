import { describe, expect, it } from "vitest";
import { setActiveLocale, t } from "../../personal/src/i18n";
import { RequestError } from "../../personal/src/friends-diagnostics";
import { noticeText, workspaceIssue } from "../../personal/src/workspace-feedback";

describe("workspace feedback", () => {
  it("distinguishes lost connectivity from service recovery and normal request errors", () => {
    expect(workspaceIssue(new TypeError("Failed to fetch"))).toBe("offline");
    expect(workspaceIssue(new RequestError("", "personal_runtime_unavailable", 503))).toBe("offline");
    expect(workspaceIssue(new RequestError("", "native_restore_failed", 503))).toBe("restoreFailed");
    expect(workspaceIssue(new RequestError("", "native_restore_failed", 503, { hint: "credentials_unavailable" }))).toBe("credentials");
    expect(workspaceIssue(new RequestError("", "permission_denied", 403))).toBeUndefined();
  });

  it.each([
    ["workspace_timeout", "timeout"], ["workspace_ipc", "bridge"], ["workspace_stopped", "stopped"],
    ["workspace_invalid_response", "invalidResponse"], ["unknown", "offline"],
  ])("only uses a recognized workspace hint for %s", (hint, issue) => {
    expect(workspaceIssue(new RequestError("", "personal_runtime_unavailable", 503, { hint }))).toBe(issue);
    expect(workspaceIssue(new RequestError("", "permission_denied", 403, { hint }))).toBeUndefined();
  });

  it.each(["en", "zh-Hans", "zh-Hant", "ja"] as const)("keeps recovery copy local and hides diagnostic wrappers in %s", locale => {
    setActiveLocale(locale);
    const prefix = "Error invoking remote method 'agentstudio:personal:restart': Error: ";
    expect(noticeText(prefix + t("desktopstatus.services.keychainUnavailable"))).toBe(t("messenger.connection.credentials"));
    expect(noticeText(prefix + "private diagnostic")).toBe(t("common.error.cannotComplete"));
    expect(noticeText("EACCES: /private/example")).toBe(t("common.error.cannotComplete"));
    expect(noticeText("TypeError: internal")).toBe(t("common.error.cannotComplete"));
    expect(noticeText("Keep this explanation")).toBe("Keep this explanation");
  });
});
