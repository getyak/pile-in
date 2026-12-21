import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import { ChatSendButton } from "./ChatMessage";
import { ChatComposer } from "./ChatComposer";
import { submitComposerOnEnter } from "./ComposerEmojiButton";

type Entry = "guide" | "community";
const welcomeEntries: Entry[] = ["guide", "community"];

function readLocalSeen(prefix: string): Record<Entry, boolean> {
  try {
    return { guide: !!localStorage.getItem(prefix + "guide"), community: !!localStorage.getItem(prefix + "community") };
  } catch { return { guide: false, community: false }; }
}

// Only store acknowledgements. These are product introductions, not Matrix read receipts.
// A supporting service keeps them on the account, so another browser or the phone sees the same state.
// Older services and signed-out browsers continue to use this browser's local acknowledgements.
export function useWelcomeRead(actor: string, sync?: { supported?: boolean; seen?: readonly string[] }) {
  const prefix = "pile-in:welcome:" + actor + ":";
  const supported = sync?.supported === true;
  const serverList = welcomeEntries.filter(entry => sync?.seen?.includes(entry));
  const serverKey = serverList.join(",");
  const [localState, setLocalState] = useState(() => ({ prefix, seen: readLocalSeen(prefix) }));
  const local = localState.prefix === prefix ? localState.seen : readLocalSeen(prefix);
  const [pending, setPending] = useState<Set<Entry>>(() => {
    if (!supported) return new Set();
    const stored = readLocalSeen(prefix);
    return new Set(welcomeEntries.filter(entry => stored[entry] && !serverList.includes(entry)));
  });
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const supportedRef = useRef(supported);
  supportedRef.current = supported;
  const inFlight = useRef(new Set<string>());
  const actorRef = useRef(actor);
  actorRef.current = actor;
  const lastPrefix = useRef(prefix);
  useEffect(() => {
    if (lastPrefix.current === prefix) return;
    lastPrefix.current = prefix;
    inFlight.current.clear();
    setLocalState({ prefix, seen: readLocalSeen(prefix) });
    setPending(new Set());
  }, [prefix]);
  const send = useCallback((entry: Entry) => {
    setPending(current => current.has(entry) ? current : new Set(current).add(entry));
    const key = actor + ":" + entry;
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    void (async () => {
      let delay = 1000;
      for (let attempt = 0; attempt < 8; attempt++) {
        if (!supportedRef.current) break;
        try {
          const result = await api<{ welcomeSeen?: string[] }>("/friends", { action: "welcome-ack", actorCode: actor, entry }, "POST");
          if (result.welcomeSeen?.includes(entry)) {
            // The optimistic acknowledgement stays visible until the refreshed account snapshot confirms it.
            inFlight.current.delete(key);
            return;
          }
        } catch { /* Retry while the optimistic acknowledgement stays visible. */ }
        await new Promise(resolve => window.setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 30000);
      }
      inFlight.current.delete(key);
      if (actorRef.current !== actor) return;
      setPending(current => {
        if (!current.has(entry)) return current;
        const next = new Set(current);
        next.delete(entry);
        return next;
      });
    })();
  }, [actor]);
  // Migrate acknowledgements stored by an older service or browser into the account.
  useEffect(() => {
    if (!supported) return;
    const confirmed = new Set(serverKey ? serverKey.split(",") as Entry[] : []);
    for (const entry of welcomeEntries) {
      if (local[entry] && !confirmed.has(entry) && !pendingRef.current.has(entry)) send(entry);
    }
  }, [supported, serverKey, local, send]);
  useEffect(() => {
    if (!supported) return;
    const confirmed = new Set(serverKey ? serverKey.split(",") as Entry[] : []);
    setPending(current => {
      const next = new Set([...current].filter(entry => !confirmed.has(entry)));
      return next.size === current.size ? current : next;
    });
  }, [supported, serverKey]);
  const mark = useCallback((entry: Entry) => {
    if (supportedRef.current) send(entry);
    setLocalState(current => {
      const seen = current.prefix === prefix ? current.seen : readLocalSeen(prefix);
      if (seen[entry]) return { prefix, seen };
      try { localStorage.setItem(prefix + entry, "1"); } catch { /* Private browsing may only allow in-memory state. */ }
      return { prefix, seen: { ...seen, [entry]: true } };
    });
  }, [prefix, send]);
  useEffect(() => {
    const receive = (event: StorageEvent) => {
      if (!event.newValue) return;
      for (const entry of welcomeEntries) {
        if (event.key === prefix + entry) {
          setLocalState(current => {
            const seen = current.prefix === prefix ? current.seen : readLocalSeen(prefix);
            return seen[entry] ? { prefix, seen } : { prefix, seen: { ...seen, [entry]: true } };
          });
        }
      }
    };
    window.addEventListener("storage", receive);
    return () => window.removeEventListener("storage", receive);
  }, [prefix]);
  const confirmed = new Set(serverKey ? serverKey.split(",") as Entry[] : []);
  return {
    guide: supported ? confirmed.has("guide") || pending.has("guide") : local.guide,
    community: supported ? confirmed.has("community") || pending.has("community") : local.community,
    mark,
  };
}

// A self-hosted service without support must never forward a question to another deployment.
export function LocalGuide({ intro }: { intro: ReactNode }) {
  const [draft, setDraft] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (questions.length && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [questions]);
  const answer = (text: string) => {
    if (/mac|windows|linux|wsl|computer|connect|电脑|電腦|设备|裝置|连接|連接|パソコン|接続/i.test(text)) return t("webworkspace.welcome.connectHint");
    if (/group|community|群|来都来了|來都來了|グループ/i.test(text)) return t("webworkspace.welcome.officialGroup") + " · " + t("timeline.officialGroupName");
    if (/agent|bot|助手|助理|内置|內建|内蔵/i.test(text)) return t("webworkspace.welcome.agentHint");
    return t("webworkspace.welcome.localMiss");
  };
  const label = t("webworkspace.welcome.local");
  return <>
    <div className="web-welcome-scroll" ref={scroll}>
      {intro}
      <div className="web-guide-answers" role="log">
        {questions.map((text, index) => <div key={index}>
          <p dir="auto">{text}</p><p>{answer(text)}</p>
        </div>)}
      </div>
    </div>
    <form className="web-composer" onSubmit={event => {
      event.preventDefault();
      if (!draft.trim()) return;
      setQuestions(current => [...current, draft.trim()]);
      setDraft("");
    }}>
      <ChatComposer send={<ChatSendButton testId="web-agent-send" disabled={!draft.trim()} />}>
        <textarea rows={1} aria-label={label} placeholder={label} maxLength={4000} data-testid="web-agent-input"
          value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={submitComposerOnEnter} />
      </ChatComposer>
    </form>
  </>;
}
