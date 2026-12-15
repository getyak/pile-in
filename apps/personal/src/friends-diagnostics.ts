import { activeLocale, t, type Locale } from "@agentstudio/i18n";

type Correlation = { requestId?: string; rayId?: string; serviceOrigin?: string; retryAfter?: number; hint?: string };

export class RequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string;
  readonly rayId?: string;
  readonly serviceOrigin?: string;
  // Seconds the service asked the caller to wait, when it stated one.
  readonly retryAfter?: number;
  // A way out of this error the server names itself, so no client reads its message.
  readonly hint?: string;
  readonly occurredAt = new Date().toISOString();

  constructor(message: string, code: string, status: number, correlation: Correlation = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.requestId = safeIdentifier(correlation.requestId);
    this.rayId = safeIdentifier(correlation.rayId);
    this.serviceOrigin = correlation.serviceOrigin;
    this.retryAfter = safeSeconds(correlation.retryAfter);
    this.hint = correlation.hint;
  }
}

function safeSeconds(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 86_400 ? Math.ceil(value) : undefined;
}

function safeIdentifier(value: unknown) {
  return typeof value === "string" && /^[a-z0-9-]{1,64}$/i.test(value) ? value : undefined;
}

export function friendsTransportError(error: unknown) {
  if (error instanceof RequestError) return error;
  if (error instanceof Error && error.name === "TimeoutError") {
    return new RequestError(t("friendsign.error.timeout"), "friends_timeout", 0);
  }
  return new RequestError(t("friendsign.error.network"), "friends_network", 0);
}

export async function readFriendsResponse<T>(response: Response): Promise<T> {
  const correlation = {
    requestId: response.headers.get("x-request-id") ?? undefined,
    rayId: response.headers.get("cf-ray") ?? undefined,
  };
  const isJSON = response.headers.get("content-type")?.toLowerCase().includes("application/json");
  if (!isJSON) void response.body?.cancel().catch(() => {});
  const result = isJSON ? await response.json().catch(error => {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }) : null;
  const wait = safeSeconds(result?.error?.retryAfter) ?? safeSeconds(Number(response.headers.get("retry-after")));
  if (!response.ok) {
    const code = safeCode(result?.error?.code);
    if (!code && response.status === 408) {
      throw new RequestError(t("friendsign.error.timeout"), "friends_timeout", response.status, correlation);
    }
    const fallback = response.status >= 500 ? t("friendsign.error.serviceUnavailable")
      : response.status === 429 ? t("friendsign.error.rateLimited") : t("friendsign.error.unhandled");
    const message = code && typeof result?.error?.message === "string" ? result.error.message : fallback;
    throw new RequestError(message, code ?? (response.status >= 500 ? "friends_service_unavailable" : "friends_http_error"),
      response.status, { ...correlation, retryAfter: wait });
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new RequestError(t("friendsign.error.invalidResponse"), "friends_invalid_response", response.status, correlation);
  }
  return result as T;
}

function safeCode(value: unknown) {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : undefined;
}

let unconfigured: { locale: Locale; error: RequestError } | undefined;

/**
 * The error shown when the workspace has no friend service. It is built in the
 * active language, and kept for that language so the reported time stays put.
 */
export function friendsUnconfigured() {
  const locale = activeLocale();
  if (!unconfigured || unconfigured.locale !== locale) {
    unconfigured = {
      locale,
      error: new RequestError(t("friendsign.error.notConfigured"), "friends_not_configured", 0),
    };
  }
  return unconfigured.error;
}

export function friendsDiagnostic(error: unknown, step: string, origin?: string) {
  const failure = error instanceof RequestError ? error : undefined;
  let serviceOrigin: string | undefined;
  try {
    const address = failure?.serviceOrigin || origin;
    const service = address && new URL(address);
    if (service && ["https:", "http:"].includes(service.protocol)) serviceOrigin = service.origin;
  } catch { /* Skip unknown origins. */ }
  return [
    "Pile In 好友服务",
    "时间 " + (failure?.code !== "friends_not_configured" && failure?.occurredAt || new Date().toISOString()),
    "步骤 " + step,
    serviceOrigin && "服务 " + serviceOrigin,
    "错误 " + (safeCode(failure?.code) ?? "friends_operation_failed"),
    failure?.status ? "HTTP " + failure.status : undefined,
    failure?.requestId && "请求编号 " + failure.requestId,
    failure?.rayId && "CF-Ray " + failure.rayId,
  ].filter(Boolean).join("\n");
}

// Only connection errors can stand in for each other. A JSON business
// error (including a 503 from sign-in) still needs its own recovery path.
export function friendsConnectionFailure(error: unknown): error is RequestError {
  return error instanceof RequestError && (error.status === 0 || error.status === 408 || error.status >= 500) &&
    ["friends_timeout", "friends_network", "friends_unreachable", "friends_service_unavailable"].includes(error.code);
}

export function sameFriendsFailure(a: unknown, b: unknown) {
  return a instanceof RequestError && b instanceof RequestError &&
    a.status === b.status && a.code === b.code && a.message === b.message;
}

function uncertain(error: unknown) {
  return error instanceof RequestError && (error.status >= 500 ||
    ["friends_timeout", "friends_network", "friends_invalid_response"].includes(error.code));
}

export async function retryFriendsRead<T>(read: () => Promise<T>, active = () => true, retryable = uncertain) {
  try {
    return await read();
  } catch (error) {
    if (!retryable(error) || !active()) throw error;
    await new Promise(resolve => setTimeout(resolve, 400));
    if (!active()) throw error;
    return read();
  }
}

export function friendRequestReceipt<T extends { state: string; version: number }>(relationship: T | undefined, version: number) {
  if (relationship && (relationship.state === "accepted" || relationship.state === "pending")) return relationship;
  if ((relationship?.version ?? 0) !== version) {
    throw new RequestError(t("friendsign.error.requestChanged"), "friends_request_changed", 409);
  }
  return null;
}

export async function sendFriendRequestWithReadback<T>(
  send: () => Promise<T>,
  read: () => Promise<T | null | undefined>,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!uncertain(error) || !(error instanceof RequestError)) throw error;
    const receipt = await read();
    if (receipt) return receipt;
    throw new RequestError(
      receipt === undefined
        ? t("friendsign.error.requestUnconfirmed")
        : t("friendsign.error.requestNotObserved"),
      receipt === undefined ? "friends_request_unconfirmed" : "friends_request_not_observed",
      error.status,
      error,
    );
  }
}
