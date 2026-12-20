import { useCallback, useEffect, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { useI18n } from "./use-i18n";
import { usePendingAction } from "./use-pending-action";
import { api } from "./api";
import { friendError } from "./friend-api";
import type { ReceivedAgentCursor } from "./received-agent-api";

type ContactAgentShare = { agentId: string; name: string; expiresAt?: number };
type ContactAgentSharePage = { shares: ContactAgentShare[]; revision: number; nextCursor?: ReceivedAgentCursor };

export function ContactAgentNames({ names, testId }: { names: readonly string[]; testId: string }) {
  if (!names.length) return null;
  return <ul className="friends-profile-agent-names" role="list">
    {names.map((name, index) => <li key={`${name}-${index}`} data-testid={testId}>
      <Bot size={16} aria-hidden="true" /><span dir="auto">{name}</span>
    </li>)}
  </ul>;
}

export function ContactSharedAgents({ actorCode, recipientCode, revision, hasProfileAgentNames, landingId }: {
  actorCode: string; recipientCode: string; revision?: number; hasProfileAgentNames: boolean; landingId?: string;
}) {
  const { t } = useI18n();
  const [shares, setShares] = useState<ContactAgentShare[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  // One read at a time. The retry reports progress until no read is open, and a second
  // activation while it is busy never restarts the read it is waiting for.
  const reads = useRef(0);
  const readDone = useRef<(() => void) | undefined>(undefined);
  const handover = useRef(false);
  const [retrying, startRetry] = usePendingAction();
  const endRead = useCallback(() => {
    reads.current = Math.max(0, reads.current - 1);
    if (reads.current > 0) return;
    const done = readDone.current;
    readDone.current = undefined;
    done?.();
  }, []);
  const retry = () => startRetry(() => new Promise<void>(resolve => {
    readDone.current = resolve;
    setAttempt(value => value + 1);
  }));
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const refresh = async () => {
      if (loading || controller.signal.aborted) return;
      loading = true;
      reads.current += 1;
      try {
        const read = (before?: ReceivedAgentCursor) => api<ContactAgentSharePage>("/friends", {
          action: "card-owned-shares", actorCode, recipientCode, ...(before && { before }),
        }, "POST", controller.signal);
        const first = await read();
        const all = [...first.shares];
        let cursor = first.nextCursor;
        while (cursor) {
          const next = await read(cursor);
          if (next.revision !== first.revision) { if (!controller.signal.aborted) setShares(undefined); return; }
          all.push(...next.shares);
          cursor = next.nextCursor;
        }
        // The retry control leaves with the error, so ask for the handover once this result
        // is committed instead of focusing a heading that may not be there yet.
        if (!controller.signal.aborted) { setShares(all); setError(""); if (readDone.current) handover.current = true; }
      } catch (failure) {
        if (!controller.signal.aborted) { setShares(undefined); setError(friendError(failure)); }
      } finally { loading = false; endRead(); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [actorCode, recipientCode, revision, attempt, endRead]);
  // The retry control leaves with its error, so the keyboard user needs a place to stand. Hand
  // the section heading over once the result is on screen, and only when the user is still
  // standing on the control that left: someone who moved on keeps their own focus.
  useEffect(() => {
    if (!handover.current) return;
    handover.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (landingId) document.getElementById(landingId)?.focus();
  }, [shares, error, landingId]);
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(...(shares ?? []).flatMap(share => share.expiresAt && share.expiresAt > now ? [share.expiresAt] : []));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => {
      setShares(current => current?.filter(share => !share.expiresAt || share.expiresAt > Date.now()));
    }, Math.min(next - now, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [shares]);

  const names = new Map<string, string>();
  for (const share of shares ?? []) {
    if (!names.has(share.agentId) && (!share.expiresAt || share.expiresAt > Date.now())) names.set(share.agentId, share.name);
  }
  if (error) return <div className="friends-actions"><p role="alert" className="friends-error">{error}</p>
    <button type="button" className="friends-text" data-testid="friends-profile-shared-retry"
      aria-disabled={retrying || undefined} aria-busy={retrying || undefined} onClick={retry}>{t("common.retry")}</button></div>;
  if (!names.size && !hasProfileAgentNames) return <p className="friends-muted" role="status">
    {shares ? t("friends.profile.noSharedAgentByMe") : t("requests.loading.shared")}
  </p>;
  return <ContactAgentNames names={[...names.values()]} testId="friends-profile-targeted-shared-agent" />;
}
