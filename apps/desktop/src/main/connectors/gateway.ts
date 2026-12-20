import { createHash } from "node:crypto";
import { PROTOCOL_VERSION, type AgentInfo, type InboundMessage } from "./protocol";
import { NotSentError, UnknownApprovalError, type Connector, type Emitter, type GatewayService } from "./types";
import { isLoopbackHost } from "../../../../personal/src/loopback.mjs";

export type GatewayInput = { endpoint: string; value: string };
export type GatewayData = { base: string; key: string; model: string };

function normalize(input: GatewayInput) {
  const raw = input.endpoint.trim();
  const key = input.value.trim();
  // Never interpret credentials in a URL or send a bearer over plaintext off this Mac.
  if (!/^[\x21-\x7e]{1,8000}$/.test(key) || raw.length > 2048 ||
      !/^https?:\/\/[^/?#\\@\s]+(?:\/[A-Za-z0-9._~-]+)*\/?$/i.test(raw) || /\/\.{1,2}(?:\/|$)/.test(raw)) throw Error("gateway.address");
  let url: URL;
  try { url = new URL(raw); } catch { throw Error("gateway.address"); }
  if (url.protocol !== "https:" && !isLoopbackHost(url.hostname)) throw Error("gateway.address");
  const base = url.href.replace(/\/$/, "").replace(/\/v1$/, "");
  return { base, key };
}

async function body(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("gateway.response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2_000_000) {
      await reader.cancel();
      throw Error("gateway.response");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

// Read only the virtual agent targets. Hermes routes with a parent are backend
// model overrides, not separate assistants. OpenClaw's bare alias duplicates /default.
export async function discoverGateway(service: GatewayService, input: GatewayInput, signal: AbortSignal) {
  const { base, key } = normalize(input);
  try {
    const response = await fetch(base + "/v1/models", {
      headers: { Authorization: "Bearer " + key }, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error([401, 403].includes(response.status) ? "gateway.auth" : "gateway.unavailable");
    }
    const { data } = await body(response);
    const models = new Set<string>();
    if (Array.isArray(data)) for (const item of data) {
      if (typeof item?.id !== "string" || item.id.includes(key)) continue;
      if (service === "openclaw" ? /^openclaw\/[a-zA-Z0-9_-]+$/.test(item.id)
        : item.owned_by === "hermes" && !item.parent && /^[\w.-]+$/.test(item.id)) models.add(item.id);
    }
    if (!models.size) throw Error("gateway.unavailable");
    return { base, key, models: [...models] };
  } catch (error) {
    throw Error(error instanceof Error && error.message === "gateway.auth" ? "gateway.auth" : "gateway.unavailable");
  }
}

export class GatewayConnector implements Connector {
  private emitter?: Emitter;
  private readonly abort = new AbortController();
  constructor(private readonly service: GatewayService, private readonly id: string,
    private readonly name: string, private readonly data: GatewayData) {}
  info(): AgentInfo { return { name: this.name, protocol: PROTOCOL_VERSION, capabilities: ["chat"] }; }
  async start(emitter: Emitter) { this.emitter = emitter; }
  async stop() { this.abort.abort(); this.emitter = undefined; }
  state() { return { status: this.emitter ? "ready" as const : "starting" as const }; }
  serialize() { return this.data; }
  async decide(): Promise<void> { throw new UnknownApprovalError(); }

  async send(msg: InboundMessage) {
    if (!this.emitter) throw new NotSentError("Gateway stopped", "not_ready");
    const { base, key, model } = this.data;
    // Address even the first Hermes turn explicitly. Its implicit session id
    // can be derived from the first message, which collides for identical greetings.
    const session = "pile-" + createHash("sha256").update(this.id + ":" + msg.session_id).digest("hex");
    const headers: Record<string, string> = { Authorization: "Bearer " + key, "Content-Type": "application/json" };
    if (this.service === "hermes") {
      headers["X-Hermes-Session-Id"] = session;
      headers["X-Hermes-Session-Key"] = session;
    }
    let text: string;
    try {
      const response = await fetch(base + "/v1/chat/completions", {
        method: "POST", headers, redirect: "error",
        signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(300_000)]),
        body: JSON.stringify({ model, stream: false, messages: [{ role: "user", content: msg.text }],
          ...(this.service === "openclaw" ? { user: session } : {}) }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if ([401, 403, 404, 405, 409, 429].includes(response.status)) throw new NotSentError("Gateway rejected request", "not_ready");
        throw Error("gateway.response");
      }
      const result = await body(response);
      const choice = result?.choices?.[0];
      const message = choice?.message;
      if (result?.error || result?.hermes?.completed === false || response.headers.get("X-Hermes-Completed") === "false" ||
          choice?.finish_reason !== "stop" || message?.role !== "assistant" ||
          message.tool_calls?.length || message.function_call || typeof message.content !== "string" ||
          !message.content.trim() || message.content.includes(key)) throw Error("gateway.response");
      text = message.content;
    } catch (error) {
      if (error instanceof NotSentError) throw error;
      const cause = error instanceof TypeError ? error.cause as NodeJS.ErrnoException | undefined : undefined;
      if (cause?.code && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(cause.code)) {
        throw new NotSentError("Gateway unreachable", "not_ready");
      }
      // Never replay an ambiguous turn or expose provider errors, URLs or request details.
      throw Error("Unconfirmed gateway response");
    }
    if (this.abort.signal.aborted) return;
    this.emitter.emit({ type: "message", reply_to: msg.message_id, text });
    this.emitter.emit({ type: "status", state: "idle" });
  }
}
