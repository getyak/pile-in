import { noticeText } from "./workspace-feedback";
import { activeLocale, t } from "@agentstudio/i18n";
import { desktopBridge } from "./native";
import type { DesktopMethod } from "./desktop-contract";
import { beginBrowserFriendsAuth } from "./friends-browser-auth";

import { friendsTransportError, readFriendsResponse, RequestError } from "./friends-diagnostics";

export { RequestError };

export async function api<T>(
  path: string,
  body?: unknown,
  method?: string,
  signal?: AbortSignal,
): Promise<T> {
  const desktop = desktopBridge();
  if (desktop) {
    const response = await desktop.request({
      path: `/api${path}`,
      method: (method ?? (body === undefined ? "GET" : "POST")) as DesktopMethod,
      ...(body === undefined ? {} : { body }),
    }).catch((error: unknown) => {
      if (path === "/friends") throw friendsTransportError(error);
      if ((path === "/health" || path === "/bootstrap?discover=0") && !(error instanceof RequestError)) {
        throw new RequestError(t("messenger.connection.bridge"), "personal_runtime_unavailable", 503, { hint: "workspace_ipc" });
      }
      // Preserve the transport failure type. A rejected IPC call has no HTTP receipt.
      if (error instanceof Error && !(error instanceof RequestError)) {
        const message = noticeText(error.message, t("common.error.workspaceUnreachable"));
        if (message !== error.message) throw new Error(message);
      }
      throw error;
    });
    const result = response.body as { error?: { message?: string; code?: string; requestId?: string; rayId?: string; serviceOrigin?: string; retryAfter?: number; hint?: string } } | null;
    if (response.status < 200 || response.status >= 300)
      throw new RequestError(
        result?.error?.message ?? t("common.error.workspaceUnreachable"),
        result?.error?.code ?? "request_failed",
        response.status,
        { ...(path === "/friends" ? result?.error : undefined), ...(result?.error?.hint ? { hint: result.error.hint } : {}) },
      );
    return response.body as T;
  }
  const auth = path === "/friends" && body && typeof body === "object" && "action" in body &&
    (body.action === "auth-logout" || body.action === "auth-verify" || body.action === "auth-provider-finish");
  const settle = auth && !signal?.aborted ? beginBrowserFriendsAuth() : undefined;
  let timeout: AbortSignal | undefined;
  try {
    timeout = AbortSignal.timeout(15000);
    const response = await fetch(`/api${path}`, {
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Accept-Language": activeLocale(), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (path === "/friends") return await readFriendsResponse<T>(response);
    const result = response.status === 204 ? null : await response.json();
    if (!response.ok)
      throw new RequestError(
        result?.error?.message ?? t("common.error.cannotComplete"),
        result?.error?.code ?? "request_failed",
        response.status,
        { ...(result?.error?.hint ? { hint: result.error.hint } : {}) },
      );
    return result as T;
  } catch (error) {
    if (path === "/friends" && !signal?.aborted) throw friendsTransportError(timeout?.aborted ? timeout.reason : error);
    throw error;
  } finally {
    settle?.();
  }
}

export const key = () => crypto.randomUUID();
