import { useEffect, useRef, useState, type RefObject } from "react";
import { Bot } from "lucide-react";
import { useI18n } from "./use-i18n";
import { usePendingRefresh } from "./use-pending-action";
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

export function ContactSharedAgents({ actorCode, recipientCode, revision, hasProfileAgentNames, heading }: {
  actorCode: string; recipientCode: string; revision?: number; hasProfileAgentNames: boolean; heading: RefObject<HTMLHeadingElement | null>;
}) {
  const { t } = useI18n();
  const [shares, setShares] = useState<ContactAgentShare[]>();
  const [error, setError] = useState("");
  const retryButton = useRef<HTMLButtonElement>(null);
  const handover = useRef(false);
  const { pending: retrying, refresh: retry, request } = usePendingRefresh();
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const refresh = async () => {
      if (loading || controller.signal.aborted) return;
      loading = true;
      try {
        const read = (before?: ReceivedAgentCursor) => api<ContactAgentSharePage>("/friends", {
          action: "card-owned-shares", actorCode, recipientCode, ...(before && { before }),
        }, "POST", controller.signal);
        const first = await read();
        if (controller.signal.aborted) return;
        const all = [...first.shares];
        let cursor = first.nextCursor;
        while (cursor) {
          const next = await read(cursor);
          if (controller.signal.aborted) return;
          if (next.revision !== first.revision) { setShares(undefined); return; }
          all.push(...next.shares);
          cursor = next.nextCursor;
        }
        // Check before React removes the button. Once it is gone, a deliberate
        // blur and a lost focus would both leave document.body active.
        handover.current = Boolean(retryButton.current && document.activeElement === retryButton.current);
        setShares(all);
        setError("");
      } catch (failure) {
        if (!controller.signal.aborted) { setShares(undefined); setError(friendError(failure)); }
      } finally {
        loading = false;
        if (!controller.signal.aborted) request?.complete();
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [actorCode, recipientCode, revision, request]);
  useEffect(() => {
    if (!handover.current) return;
    handover.current = false;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [shares, error, heading]);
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
    <button type="button" className="friends-text" ref={retryButton} data-testid="friends-profile-shared-retry"
      aria-disabled={retrying || undefined} aria-busy={retrying || undefined} onClick={retry}>{t("common.retry")}</button></div>;
  if (!names.size && !hasProfileAgentNames) return <p className="friends-muted" role="status">
    {shares ? t("friends.profile.noSharedAgentByMe") : t("requests.loading.shared")}
  </p>;
  return <ContactAgentNames names={[...names.values()]} testId="friends-profile-targeted-shared-agent" />;
}
