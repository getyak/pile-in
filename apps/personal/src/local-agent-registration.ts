import { api, key, RequestError } from "./api";
import type { Contact } from "./types";

type Result = { pending: true } | { contacts: Contact[] };

// The server keeps one receipt per key. Polling and retries after a lost
// receipt must use it. A definitive rejection allows a fresh manual test.
export async function registerLocalAgent(requests: Map<string, string>, agentId: string, recheck = false) {
  const name = "register:" + agentId;
  const clientId = requests.get(name) || key();
  requests.set(name, clientId);
  const input = { agentIds: [agentId], clientId, ...(recheck && { recheck }) };
  try {
    for (;;) {
      const result = await api<Result>("/contacts/local", input);
      if ("pending" in result) continue;
      requests.delete(name);
      return result.contacts;
    }
  } catch (error) {
    if (error instanceof RequestError && error.status < 500) requests.delete(name);
    throw error;
  }
}

export async function cancelLocalCheck(requests: Map<string, string>, agentId: string, recheck = false) {
  const clientId = requests.get("register:" + agentId);
  if (!clientId) return;
  // The original request owns the final success or rejection shown in the picker.
  await api("/contacts/local", { agentIds: [agentId], clientId, ...(recheck && { recheck }), cancel: true });
}
