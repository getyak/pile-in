import { useRef, useState } from "react";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { api, key, RequestError } from "./api";
import type { Contact } from "./types";

export function lastLocalReply(contact?: Contact | null) {
  if (!contact?.lastReplyAt || !contact.discovered || contact.binding?.type !== "local") return "";
  const date = new Date(contact.lastReplyAt);
  if (!Number.isFinite(date.getTime())) return "";
  const when = dateTimeFormat(activeLocale(), {
    ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
  return t("localagents.check.lastReply", { when });
}

type Result = { pending: true } | { contacts: Contact[] };
type Input = { agentIds: string[]; clientId: string; recheck?: true };
type Activity = { started: number; stopping?: boolean; cancelError?: boolean };

// Owned by the current Messenger, so a check can outlive its picker. Discovery
// and the picker share one request and one cancellation handle per assistant.
export function useLocalReplyChecks() {
  const requests = useRef(new Map<string, Input>());
  const running = useRef(new Map<string, Activity>());
  const [active, setActive] = useState(new Map<string, Activity>());
  const [revision, setRevision] = useState(0);
  const update = (id: string, state?: Activity) => {
    if (state) running.current.set(id, state);
    else running.current.delete(id);
    setActive(new Map(running.current));
  };
  const verify = async (id: string, recheck = false) => {
    if (running.current.has(id)) throw new Error(t("localagents.check.busy"));
    // An interrupted POST may already have succeeded. Ask for the receipt with
    // the exact same body, even if a refresh now shows an adopted contact.
    const input: Input = requests.current.get(id) ?? { agentIds: [id], clientId: key(), ...(recheck && { recheck: true }) };
    requests.current.set(id, input);
    update(id, { started: Date.now() });
    try {
      for (;;) {
        const result = await api<Result>("/contacts/local", input);
        if ("pending" in result) continue;
        requests.current.delete(id);
        return result.contacts;
      }
    } catch (error) {
      if (error instanceof RequestError && error.status >= 400 && error.status < 500) requests.current.delete(id);
      throw error;
    } finally {
      update(id);
      setRevision(n => n + 1);
    }
  };
  const cancel = async (id: string) => {
    const input = requests.current.get(id);
    const state = running.current.get(id);
    if (!input || !state || state.stopping) return;
    update(id, { started: state.started, stopping: true });
    try {
      await api("/contacts/local", { ...input, cancel: true });
    } catch (error) {
      // The original poll owns the final result, including a confirmed stop.
      if (error instanceof RequestError && error.code === "local_check_cancelled") return;
      if (requests.current.get(id) === input && running.current.has(id)) {
        update(id, { started: state.started, cancelError: true });
      }
    }
  };
  return { active, revision, verify, cancel, unconfirmed: (id: string) => !active.has(id) && requests.current.has(id) };
}
export type LocalReplyChecks = ReturnType<typeof useLocalReplyChecks>;
